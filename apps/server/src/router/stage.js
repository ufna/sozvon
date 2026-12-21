import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import express from "express";
import { rateLimit } from "express-rate-limit";
import { AccessToken, TrackSource } from "livekit-server-sdk";

import { createRecorder } from "../services/recording.js";
import { stageAccounts } from "../services/stage-accounts.js";
import { stageDiscussion } from "../services/stage-discussion.js";
import { plans } from "../services/stage-plans.js";
import { recordingHours, stageRecordings } from "../services/stage-recordings.js";
import { mountAdmin } from "./admin.js";

const digest = (key) => createHash("sha256").update(key).digest("hex");
const initialRole = (room) => room.mode === "call" && room.phase === "live" ? "speaker" : "viewer";
const canPresent = (role) => [ "owner", "host", "speaker" ].includes(role);
const isHost = (p) => p.role === "owner" || p.role === "host";
const allowed = (room, member) => room.phase === "live" || room.phase === "backstage" && (isHost(member) || member.role === "speaker");
const mediaName = (id) => "stage-" + id;
const sources = [ TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO ];
const reactions = [ "👏", "❤️", "👍", "🔥", "😂", "🎉" ];

function requireThat(condition, status = 403) {
	if (!condition) throw Object.assign(new Error("Stage request denied"), { status });
}

function grants(room, p) {
	const canSubscribe = allowed(room, p);
	const canPublish = canSubscribe && p.role !== "viewer" && !room.waiting?.[p.id];
	return { canSubscribe, canPublish, canPublishData: canSubscribe, canUpdateMetadata: canSubscribe,
		canPublishSources: canPublish ? p.role === "voice" ? [ TrackSource.MICROPHONE ] : sources : [] };
}

function text(value, limit) {
	requireThat(typeof value === "string" && value.trim() && value.length <= limit, 400);
	return value.trim();
}

export function createStageRouter(config, media, recorder = createRecorder(config), mailer, monitor) {
	const options = config.stage;
	const db = new DatabaseSync(options.database);
	db.exec(`PRAGMA journal_mode = WAL;
		CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, body TEXT NOT NULL);
		CREATE TABLE IF NOT EXISTS guests (event TEXT, credential TEXT, id TEXT, name TEXT, role TEXT,
			seen INTEGER DEFAULT 0, hand INTEGER DEFAULT 0, reaction TEXT DEFAULT '', reacted INTEGER DEFAULT 0,
			PRIMARY KEY(event, credential), UNIQUE(event, id));
		CREATE INDEX IF NOT EXISTS presence ON guests(event, seen);`);
	const read = (id) => {
		const row = db.prepare("SELECT body FROM events WHERE id=?").get(id);
		requireThat(row, 404);
		return JSON.parse(row.body);
	};
	const save = (room) => db.prepare("INSERT OR REPLACE INTO events VALUES(?,?)").run(room.id, JSON.stringify(room));
	const member = (id, hash) => db.prepare("SELECT * FROM guests WHERE event=? AND credential=?").get(id, hash);
	function add(id, hash, name, role) {
		db.prepare("INSERT INTO guests(event,credential,id,name,role) VALUES(?,?,?,?,?)").run(id, hash, randomUUID(), name, role);
		return member(id, hash);
	}
	// Keep role changes and LiveKit updates ordered, including during reconnect.
	const pending = new Map();
	function serial(id, action) {
		const next = (pending.get(id) || Promise.resolve()).then(action, action);
		pending.set(id, next);
		const done = () => {
			if (pending.get(id) === next) pending.delete(id);
		};
		next.then(done, done);
		return next;
	}
	const discussion = stageDiscussion(db);
	const router = express.Router();
	const capture = !!(options.directory && (options.code || options.publicTrial || config.devMode && config.bind === "127.0.0.1"));
	const localSpeech = !!options.gigaPython;
	const ai = capture && !!options.key && (!!options.code || options.publicTrial || (localSpeech && options.demoBilling));
	const features = { capture, recordingHours, ai, publicTrial: options.publicTrial, localSpeech: ai && localSpeech, protected: !!options.code };
	router.use((req, res, next) => {
		res.set("Cache-Control", "private, no-store");
		next();
	});
	const accounts = stageAccounts(db, router, config, mailer);
	const recordings = stageRecordings(db, recorder, accounts.billing, options.publicTrial, monitor);
	if (config.admins.length && !options.localMail) mountAdmin(router, { config, db, accounts, recordings, monitor, serial, pending });
	recordings.monitor(serial);
	function identify(id, req) {
		if (accounts.owns(id, req)) return db.prepare("SELECT * FROM guests WHERE event=? AND role='owner'").get(id);
		return member(id, digest(req.get("authorization") || ""));
	}
	router.post("/options", (req, res) => res.json({ ...features, plans, ...accounts.profile(req), loginRequired: true }));
	router.post("/create", rateLimit({ windowMs: 60000, limit: 12 }), (req, res) => {
		const { code, title, mode } = req.body;
		requireThat(accounts.enabled, 503);
		const email = accounts.account(req);
		requireThat(email, 401);
		requireThat(accounts.subscription(email).active, 402);
		requireThat(!options.code || options.code === code);
		requireThat([ "presentation", "call" ].includes(mode), 400);
		const id = randomUUID();
		const room = { id, title: text(title, 100), mode, created: Date.now(), phase: "backstage", revision: 0, started: 0 };
		save(room);
		add(id, digest(randomUUID()), "", "owner");
		accounts.attach(id, email);
		res.json({ id });
	});

	// Tiny, anonymous RGB previews travel with the existing presence poll. Invitation
	// holders never get a LiveKit token, raw media, chat or the roster before joining.
	const previews = new Map();
	const present = db.prepare("SELECT 1 FROM guests WHERE event=? AND seen>? LIMIT 1");
	const onStage = db.prepare(`SELECT id FROM guests WHERE event=? AND seen>? AND role IN ('owner','host','speaker','voice')
		ORDER BY rowid LIMIT 4`);
	function lobbyFrames(id) {
		let entry = previews.get(id);
		if (!entry) {
			entry = { frames: new Map(), timer: setTimeout(() => previews.delete(id), 6000).unref() };
			previews.set(id, entry);
		}
		entry.timer.refresh();
		for (const [ key, f ] of entry.frames) {
			if (f.at <= Date.now() - 5000) entry.frames.delete(key);
		}
		const recent = [ ...entry.frames.values() ];
		const screen = recent.find((f) => f.screen);
		if (screen) return [ screen.pixels ];
		// Fill the remaining tiles with anonymous avatars when presenters have no video.
		const tiles = recent.map((f) => f.pixels);
		const count = onStage.all(id, Date.now() - 90000).length;
		while (tiles.length < count) tiles.push(null);
		return tiles;
	}
	function updatePreview(id, p, frame) {
		const frames = previews.get(id)?.frames;
		if (!frames || !canPresent(p.role)) return;
		// 32 × 18 RGB, base64. Never accept arbitrary image URLs or encoded files.
		if (typeof frame?.pixels !== "string" || !(/^[A-Za-z0-9+/]{2304}$/).test(frame.pixels)) {
			frames.delete(p.id);
			return;
		}
		if (frames.size >= 4 && !frames.has(p.id)) {
			if (frame.screen !== true) return;
			frames.delete(frames.keys().next().value);
		}
		frames.set(p.id, { pixels: frame.pixels, screen: frame.screen === true, at: Date.now() });
	}

	function snapshot(room, p) {
		const { id, title, mode, phase, started } = room;
		const owner = p?.role === "owner";
		const info = { id, title, mode, phase, started, owner, features, ...recordings.status(id, owner) };
		if (p && isHost(p)) {
			const quota = accounts.billing.room(id);
			if (!quota.active) info.proExpired = true;
			if (features.ai) info.aiQuota = { minutes: quota.minutesLeft, questions: quota.questionsLeft, busy: quota.busy };
		}
		if (room.pending) info.preparing = { ...room.pending, count: Object.keys(room.waiting).length };
		if (room.waiting?.[p?.id]) info.consentUntil = room.waiting[p.id];
		if (room.failedAt && p && isHost(p) && Date.now() - room.failedAt < 12000) info.recordFailed = true;
		if (phase === "ended" || phase === "paused" || !p?.seen) return info;
		const now = Date.now();
		const { total, hands } = db.prepare(`SELECT count(*) AS total,count(*) FILTER (WHERE hand>0) AS hands
			FROM guests WHERE event=? AND seen>?`).get(id, now - 90000);
		// In large rooms send only the stage, self and recent reactions on every heartbeat.
		const people = db.prepare(`SELECT id, name, role, hand, reaction, reacted FROM guests
			WHERE event=? AND seen>? AND (?<=40 OR role!='viewer' OR id=? OR reacted>?)
			ORDER BY hand=0, hand, rowid`).all(id, now - 90000, total, p.id, now - 4000);
		for (const person of people) {
			if (person.reacted < now - 4000) person.reaction = "";
		}
		return { ...info, previewRequested: canPresent(p.role) && previews.has(id), me: p.id, role: p.role, allowed: allowed(room, p), people, total, hands,
			questionCount: discussion.count(id), revision: room.revision || 0 };
	}

	function clearConsent(room) {
		delete room.pending;
		delete room.waiting;
		save(room);
	}
	function invitePublisher(room, guest) {
		if (!room.pending && !recordings.active(room.id)) return;
		room.waiting ??= {};
		room.waiting[guest.id] = Date.now() + 60000;
	}
	async function settle(room) {
		if (!room.waiting || Object.keys(room.waiting).length) return;
		const take = room.pending;
		clearConsent(room);
		if (!take) return;
		try {
			requireThat(accounts.canHost(room.id), 402);
			requireThat(!take.ai || features.ai && !!take.localSpeech === localSpeech, 409);
			await recordings.start(room.id, mediaName(room.id), take);
		} catch (error) {
			room.failedAt = Date.now();
			save(room);
			throw error;
		}
	}
	async function dismiss(room, target) {
		try {
			await media.removeParticipant(mediaName(room.id), target);
		} catch (error) {
			if (error.status !== 404 && error.code !== "not_found") throw error;
		}
		db.prepare("UPDATE guests SET seen=0,hand=0 WHERE event=? AND id=?").run(room.id, target);
		previews.get(room.id)?.frames.delete(target);
		if (room.waiting) {
			delete room.waiting[target];
			save(room);
		}
	}
	// A backgrounded browser may never run its own timer.
	setInterval(() => {
		for (const { id } of db.prepare("SELECT id FROM events WHERE json_type(body,'$.waiting') IS NOT NULL").all()) {
			serial(id, async() => {
				const room = read(id);
				if (!room.waiting) return;
				if (!room.pending && !recordings.active(id)) return clearConsent(room);
				for (const [ target, deadline ] of Object.entries(room.waiting)) {
					if (deadline <= Date.now()) await dismiss(room, target);
				}
				await settle(room);
			}).catch(() => console.warn("Could not finalize recording consent"));
		}
	}, 1000).unref();

	async function end(room) {
		try {
			await media.deleteRoom(mediaName(room.id));
		} catch (error) {
			if (error.status !== 404 && error.code !== "not_found") throw error;
		}
		room.phase = "ended";
		clearConsent(room);
		previews.delete(room.id);
		const clip = recordings.active(room.id);
		if (clip) await recordings.stop(clip, true);
	}

	async function moderate(room, actor, data) {
		const { target, role, action } = data;
		requireThat(isHost(actor) && typeof target === "string" && actor.id !== target);
		const guest = db.prepare("SELECT * FROM guests WHERE event=? AND id=?").get(room.id, target);
		requireThat(guest && guest.role !== "removed" && guest.role !== "owner");
		requireThat(actor.role === "owner" || guest.role !== "host" && role !== "host");
		const name = mediaName(room.id);
		if (action === "mute") {
			const participant = await media.getParticipant(name, target);
			for (const track of participant.tracks) {
				if (track.source === TrackSource.MICROPHONE) await media.mutePublishedTrack(name, target, track.sid, true);
			}
			return;
		}
		if (action === "lower") {
			db.prepare("UPDATE guests SET hand=0 WHERE event=? AND id=?").run(room.id, target);
			return;
		}
		requireThat([ "host", "speaker", "viewer", "voice", "removed" ].includes(role), 400);
		requireThat(role !== "voice" || room.phase === "live");
		const next = { ...guest, role };
		if (guest.role === "viewer" && (canPresent(role) || role === "voice")) invitePublisher(room, guest);
		if (room.waiting && [ "viewer", "removed" ].includes(role)) delete room.waiting[target];
		if (!canPresent(role)) previews.get(room.id)?.frames.delete(target);
		if (allowed(room, guest)) {
			try {
				if (role === "removed" || !allowed(room, next)) await media.removeParticipant(name, target);
				else await media.updateParticipant(name, target, { permission: grants(room, next) });
			} catch (error) {
				// A waiting participant may not have a media connection yet.
				if (error.status !== 404 && error.code !== "not_found") throw error;
			}
		}
		db.prepare("UPDATE guests SET hand=0, role=?, seen=? WHERE event=? AND id=?").run(role, role === "removed" ? 0 : guest.seen, room.id, target);
		if (room.waiting) save(room);
	}

	// Keep unauthenticated lobby polling on a shared network from consuming the admission budget.
	const lobbyLimit = rateLimit({ windowMs: 60000, limit: 1200, skip: (req) => req.params.op !== "info" || !!req.get("authorization") });
	const anonymous = rateLimit({ windowMs: 60000, limit: 120, skip: (req) => req.params.op === "info" || !!req.get("authorization") });
	const limit = rateLimit({ windowMs: 60000, limit: 180, skip: (req) => !req.get("authorization"), keyGenerator: (req) => digest(req.get("authorization")) });
	router.post("/:id/ask", rateLimit({ windowMs: 60000, limit: 10 }), async(req, res, next) => {
		try {
			const { id } = req.params;
			const room = read(id);
			requireThat(identify(id, req)?.role === "owner");
			requireThat(accounts.canHost(id), 402);
			const clip = recordings.get(id, req.body?.clip, true);
			requireThat(features.ai && clip?.ai && !!clip.localSpeech === localSpeech && clip.notes?.transcript?.length);
			const question = text(req.body?.question, 500).normalize("NFC").replace(/\s+/gu, " ");
			const answer = await recordings.ask(id, clip, digest(question), question);
			res.json({ answer, questionsLeft: accounts.billing.room(id).questionsLeft });
		} catch (error) {
			next(error);
		}
	});
	router.post("/:id/:op", lobbyLimit, anonymous, limit, async(req, res, next) => {
		const { id, op } = req.params;
		const data = req.body || {};
		try {
			await serial(id, async() => {
				const room = read(id);
				let p = identify(id, req);
				requireThat(!req.get("authorization") || p);
				requireThat(p?.role !== "removed");
				// Let an occupied room finish. A long-lived invitation cannot restart an idle room after expiry.
				const cutoff = Date.now() - 90000;
				if (room.phase !== "ended" && !(p?.seen > cutoff) && [ "info", "state", "enter", "token", "activate" ].includes(op) &&
					!accounts.canHost(id) && !present.get(id, cutoff)) {
					requireThat(op === "info" || op === "state", 402);
					return res.json(snapshot({ ...room, phase: "paused" }, p));
				}
				if (op === "info" || op === "state" && room.phase === "ended") {
					if (room.phase === "ended") return res.json(snapshot(room, p));
					// Identify returning hosts before admission, without exposing the roster or marking anyone present.
					const frames = room.phase === "live" && data.preview !== false ? lobbyFrames(id) : [];
					return res.json({ ...snapshot(room, null), role: p?.role || initialRole(room), frames });
				}
				const owner = p?.role === "owner";
				if (op === "recordings") return res.json(recordings.list(id, owner));
				if ([ "file", "clip", "publish", "erase" ].includes(op)) {
					const clip = recordings.get(id, data.clip, owner);
					requireThat(clip);
					if (op === "file") {
						requireThat(clip.files?.includes(data.format));
						return res.sendFile(clip.id + "." + data.format, { root: options.directory });
					}
					if (op === "clip") {
						const questions = discussion.marks(id)
							.map((q) => ({ question: q.question, answerAt: room.started + q.answerAt * 1000 - clip.started }))
							.filter((q) => q.answerAt >= -999 && (!clip.stopped || q.answerAt + clip.started <= clip.stopped))
							.map((q) => ({ ...q, answerAt: Math.max(0, Math.floor(q.answerAt / 1000)) }));
						return res.json({ ...clip, questions });
					}
					requireThat(owner && clip.processing !== "pending");
					if (op === "publish") recordings.publish(clip.id, data.value === true);
					else await recordings.erase(clip.id);
					return res.json(snapshot(room, p));
				}
				requireThat(room.phase !== "ended");
				if (op === "enter") {
					const name = text(data.name, 60);
					const take = recordings.active(id);
					if (take && (p?.role || initialRole(room)) !== "viewer") requireThat(data.consent === take.id, 409);
					if (take && room.waiting && p) {
						delete room.waiting[p.id];
						save(room);
						await settle(room);
					}
					let secret;
					if (!p) {
						secret = randomUUID() + randomUUID();
						p = add(id, digest("Bearer " + secret), name, initialRole(room));
					}
					if (room.pending && p.role !== "viewer" && !room.waiting[p.id] && p.seen < Date.now() - 90000) {
						invitePublisher(room, p);
						save(room);
					}
					p.name = name;
					p.seen = Date.now();
					db.prepare("UPDATE guests SET name=?, seen=? WHERE event=? AND id=?").run(name, p.seen, id, p.id);
					return res.json({ ...snapshot(room, p), secret });
				}
				requireThat(p?.seen);
				if (op === "state") {
					if (room.phase === "live") updatePreview(id, p, data.frame);
					const name = data.name ? text(data.name, 60) : p.name;
					db.prepare("UPDATE guests SET seen=?,name=? WHERE event=? AND id=?").run(Date.now(), name, id, p.id);
				} else if (op === "leave") {
					await dismiss(room, p.id);
					await settle(room);
					return res.json({});
				} else if (op === "consent") {
					const take = room.pending || recordings.active(id);
					requireThat(take && data.clip === take.id && room.waiting?.[p.id] > Date.now());
					delete room.waiting[p.id];
					if (allowed(room, p)) {
						try {
							await media.updateParticipant(mediaName(id), p.id, { permission: grants(room, p) });
						} catch (error) {
							if (error.status !== 404 && error.code !== "not_found") throw error;
						}
					}
					save(room);
					await settle(room);
				} else if (op === "rename") {
					requireThat(isHost(p));
					room.title = text(data.title, 100);
					save(room);
				} else if (op === "token") {
					requireThat(allowed(room, p));
					const token = new AccessToken(config.liveKit.key, config.liveKit.secret, { identity: p.id, name: p.name, ttl: "30s" });
					token.addGrant({ room: mediaName(id), roomJoin: true, canSubscribe: false, canPublish: false, canPublishData: false, canUpdateOwnMetadata: false });
					return res.json({ token: await token.toJwt(), identity: p.id, socket: config.liveKit.publicSocket });
				} else if (op === "activate") {
					requireThat(allowed(room, p));
					await media.updateParticipant(mediaName(id), p.id, { permission: grants(room, p) });
				} else if (op === "hand") {
					requireThat(p.role === "viewer");
					db.prepare("UPDATE guests SET hand=? WHERE event=? AND id=?").run(data.value ? p.hand || Date.now() : 0, id, p.id);
				} else if (op === "react") {
					requireThat(reactions.includes(data.value), 400);
					requireThat(Date.now() - p.reacted > 700, 429);
					db.prepare("UPDATE guests SET reaction=?, reacted=? WHERE event=? AND id=?").run(data.value, Date.now(), id, p.id);
				} else if (op === "moderate") {
					await moderate(room, p, data);
					await settle(room);
				} else if (op === "record") {
					requireThat(isHost(p) && features.capture);
					requireThat(accounts.canHost(id), 402);
					const audio = data.audio === true, video = data.video === true, ai = data.ai === true;
					requireThat(audio || video || ai, 400);
					requireThat(!ai || features.ai);
					if (ai) {
						const quota = accounts.billing.room(id);
						requireThat(quota.minutesLeft && !quota.busy, 409);
					}
					requireThat(!recordings.active(id) && !room.pending, 409);
					delete room.failedAt;
					room.pending = { id: randomUUID(), audio, video, ai, localSpeech: ai && localSpeech };
					const deadline = Date.now() + 60000;
					const connected = media.listParticipants ? await media.listParticipants(mediaName(id)).catch((error) => {
						if (error.status === 404 || error.code === "not_found") return [];
						throw error;
					}) : [];
					const active = new Set(connected.map((person) => person.identity));
					const speakers = db.prepare("SELECT id,seen FROM guests WHERE event=? AND id<>? AND role NOT IN ('viewer','removed')")
						.all(id, p.id).filter((guest) => guest.seen > Date.now() - 90000 || active.has(guest.id));
					room.waiting = Object.fromEntries(speakers.map((guest) => [ guest.id, deadline ]));
					save(room);
					await settle(room);
				} else if (op === "stop") {
					requireThat(isHost(p));
					const clip = recordings.active(id);
					requireThat((room.pending || clip)?.id === data.clip && data.clip, 409);
					if (clip) await recordings.stop(clip);
					const waiting = Object.keys(room.waiting || {});
					clearConsent(room);
					for (const target of waiting) {
						const guest = db.prepare("SELECT * FROM guests WHERE event=? AND id=?").get(id, target);
						if (guest && allowed(room, guest)) {
							await media.updateParticipant(mediaName(id), target, { permission: grants(room, guest) }).catch(() => {});
						}
					}
				} else if (op === "start") {
					requireThat(isHost(p) && room.phase === "backstage");
					requireThat(accounts.canHost(id), 402);
					room.phase = "live"; room.started = Date.now();
					if (room.mode === "call") {
						for (const guest of db.prepare("SELECT id FROM guests WHERE event=? AND role='viewer' AND seen>?").all(id, Date.now() - 90000)) invitePublisher(room, guest);
						db.prepare("UPDATE guests SET role='speaker',hand=0 WHERE event=? AND role='viewer'").run(id);
					}
					save(room);
				} else if (op === "end") {
					requireThat(isHost(p));
					await end(room);
				} else if (op === "roster") {
					const offset = Number.isSafeInteger(data.offset) && data.offset > 0 ? data.offset : 0;
					const search = typeof data.search === "string" ? data.search.trim().toLowerCase().slice(0, 100) : "";
					const rows = db.prepare(`SELECT id, name, role, hand, CASE WHEN reacted>? THEN reaction ELSE '' END AS reaction
						FROM guests WHERE event=? AND seen>? AND (? OR hand>0) AND (?='' OR instr(fold(name),?)>0)
						ORDER BY hand=0,hand,rowid LIMIT 41 OFFSET ?`)
						.all(Date.now() - 4000, id, Date.now() - 90000, Number(!data.hands), search, search, offset);
					return res.json({ rows: rows.slice(0, 40), more: rows.length > 40 });
				} else if (op === "discussion") {
					return res.json(discussion.list(id, p, data, isHost(p)));
				} else if ([ "question", "comment", "answer", "vote", "hide", "delete" ].includes(op)) {
					discussion.change(room, p, op, data, isHost(p));
					save(room);
				} else requireThat(false, 404);
				res.json(snapshot(room, p));
			});
		} catch (error) {
			next(error);
		}
	});
	return router;
}
