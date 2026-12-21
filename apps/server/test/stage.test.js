import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import jwt from "jsonwebtoken";
import { EgressStatus, TrackSource } from "livekit-server-sdk";

process.env.LIVE_SECRET = "l".repeat(64);
process.env.SIGNALING_SECRET = "s".repeat(64);
const { createConfig } = await import("../src/config.js");
const { createApp } = await import("../src/app.js");
const { awaitCapture, claudeText } = await import("../src/services/recording.js");
const { stageMailer } = await import("../src/services/stage-accounts.js");

async function fixture(t, options = {}, mailer) {
	const config = createConfig({ LIVE_SECRET: process.env.LIVE_SECRET, SIGNALING_SECRET: process.env.SIGNALING_SECRET,
		STAGE_DB: ":memory:", BIND_ADDRESS: "127.0.0.1", DEV_MODE: "true", STAGE_DEMO_BILLING: "true", ...options });
	const calls = [];
	const media = {
		async updateParticipant(...args) {
			calls.push(args);
		},
		async removeParticipant(...args) {
			calls.push(args);
		},
		async getParticipant() {
			return { tracks: [ { sid: "mic", source: TrackSource.MICROPHONE }, { sid: "camera", source: TrackSource.CAMERA } ] };
		},
		async mutePublishedTrack(...args) {
			calls.push(args);
		},
		async deleteRoom(...args) {
			calls.push(args);
		},
	};
	const recorder = {
		async start(clip) {
			calls.push([ "record", clip.id, clip.aiLimit ]);
			return clip.id;
		},
		async stop(id) {
			calls.push([ "stop", id ]);
		},
		async ended() {
			return false;
		},
		async finish(clip) {
			return { processing: "ready", notes: { minutes: Math.min(clip.aiLimit || 1, 6), summary: "Private", transcript: [ { at: 0, text: "Friday" } ] } };
		},
		async ask(transcript) {
			return transcript[0].text;
		},
		async erase(id) {
			calls.push([ id ]);
		},
	};
	let code;
	const inbox = { async sendMail({ text }) {
		code = text.match(/\b\d{6}\b/)[0];
	} };
	const server = createApp(config, { media, recorder, mailer: mailer === undefined ? inbox : mailer }).listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => server.close());
	const origin = "http://127.0.0.1:" + server.address().port + "/room/";
	const owner = Symbol("owner");
	let cookie;
	async function send(path, secret, body = {}, status = 200) {
		const res = await fetch(origin + path, { method: "POST", headers: { "Content-Type": "application/json",
			...(secret === owner ? { cookie } : secret && { Authorization: "Bearer " + secret }) }, body: JSON.stringify(body) });
		assert.equal(res.status, status, path);
		if (path === "stage/account/verify") cookie = res.headers.get("set-cookie")?.split(";")[0];
		return res.json();
	}
	const email = "organizer@example.test";
	const login = async() => {
		await send("stage/account/request", null, { email });
		await send("stage/account/verify", null, { email, code });
		return owner;
	};
	const plan = (action, plan = "pro", status = 200) => send("stage/account/demo", owner, { email, action, plan }, status);
	const create = async(data = {}, status = 200) => {
		if (!cookie) {
			await login();
			await plan("activate");
		}
		const { id } = await send("stage/create", owner, { title: "Test", mode: "presentation", ...data }, status);
		const post = (op, key, body, status) => send("stage/" + id + "/" + op, key, body, status);
		return { id, owner, post };
	};
	return { calls, create, send, origin, login, plan, get cookie() {
		return cookie;
	} };
}

test("lobby recognizes presenters and exposes only transient reduced frames from the live stage", async(t) => {
	const { create } = await fixture(t);
	const { owner, post } = await create();
	assert.equal((await post("info", owner)).role, "owner");
	assert.equal((await post("info")).role, "viewer");
	const admin = await post("enter", owner, { name: "Organizer" });
	const guest = await post("enter", null, { name: "Guest" });
	const frame = { pixels: "A".repeat(2304) };
	await post("state", owner, { frame });
	assert.deepEqual((await post("info")).frames, []);
	assert.equal((await post("info", owner)).me, undefined);
	await post("token", null, {}, 403);
	await post("start", owner);
	assert.deepEqual((await post("info", null, { preview: false })).frames, []);
	const lobby = await post("info");
	assert.deepEqual(lobby.frames, [ null ]);
	assert.equal(lobby.people, undefined);
	assert.equal(lobby.token, undefined);
	await post("state", guest.secret, { frame });
	assert.deepEqual((await post("info")).frames, [ null ]);
	assert.equal((await post("state", owner, { frame })).previewRequested, true);
	assert.deepEqual((await post("info")).frames, [ frame.pixels ]);
	await post("moderate", owner, { target: guest.me, role: "speaker" });
	assert.equal((await post("info", guest.secret)).role, "speaker");
	const screen = { pixels: "B".repeat(2304), screen: true };
	await post("state", guest.secret, { frame: screen });
	assert.deepEqual((await post("info")).frames, [ screen.pixels ]);
	await post("moderate", owner, { target: guest.me, role: "voice" });
	assert.deepEqual((await post("info")).frames, [ frame.pixels, null ]);
	assert.equal((await post("info", guest.secret)).role, "voice");
	await post("state", owner, { frame: { pixels: "invalid" } });
	assert.deepEqual((await post("info")).frames, [ null, null ]);
	assert.equal((await post("state", owner)).people.length, 2);
	await post("state", owner, { frame });
	await post("leave", owner);
	assert.deepEqual((await post("info")).frames, [ null ]);
	assert.equal((await post("enter", owner, { name: "Returned" })).me, admin.me);
	await post("end", owner);
	assert.equal((await post("info")).frames, undefined);
});

test("viewers cannot hear rehearsal, self-promote, spoof another identity or acquire stage credentials from legacy endpoints", async(t) => {
	const { calls, create, send } = await fixture(t);
	const { id, owner, post } = await create();
	const admin = await post("enter", owner, { name: "Owner" });
	const guest = await post("enter", null, { identity: admin.me, role: "owner", name: "Owner" });
	assert.notEqual(guest.me, admin.me);
	assert.equal(guest.role, "viewer");
	assert.equal(guest.people.length, 2);
	assert.equal(guest.allowed, false);
	assert.equal((await post("info")).people, undefined);
	await post("token", guest.secret, {}, 403);
	await post("start", guest.secret, {}, 403);
	await post("moderate", guest.secret, { target: guest.me, role: "host" }, 403);
	for (const mode of [ "livekit", "p2p" ]) await send("token/" + mode + "/stage-" + id, null, {}, 400);
	const plain = jwt.decode((await send("token/livekit/" + id)).token);
	assert.equal(plain.video.room, id);
	await post("start", owner);
	const grant = jwt.decode((await post("token", guest.secret, { identity: admin.me })).token);
	assert.equal(grant.sub, guest.me);
	assert.equal(grant.video.room, "stage-" + id);
	assert.equal(grant.video.canPublish, false);
	assert.equal(grant.video.canSubscribe, false);
	assert.equal(grant.exp - grant.nbf, 30);
	await post("activate", guest.secret);
	assert.equal(calls.at(-1)[2].permission.canSubscribe, true);
	assert.equal(calls.at(-1)[2].permission.canPublish, false);
});

test("hand order, reactions, delegated voice, mute, demotion, reconnect and removal", async(t) => {
	const { create, calls } = await fixture(t);
	const { owner, post } = await create();
	const admin = await post("enter", owner, { name: "Alex" });
	const first = await post("enter", null, { name: "A" });
	const second = await post("enter", null, { name: "B" });
	const assign = (target, role, status) => post("moderate", first.secret, { target, role }, status);
	await post("moderate", owner, { target: first.me, role: "host" });
	await post("start", first.secret);
	await assign(admin.me, "viewer", 403);
	await assign(second.me, "host", 403);
	await post("hand", second.secret, { value: true });
	await post("react", second.secret, { value: "🔥" });
	await post("react", second.secret, { value: "🔥" }, 429);
	await post("react", first.secret, { value: "free text" }, 400);
	const state = await post("state", owner);
	assert.equal(state.people[0].id, second.me);
	assert.ok(state.people[0].hand);
	assert.equal(state.people[0].reaction, "🔥");
	await assign(second.me, "voice");
	assert.deepEqual(calls.at(-1)[2].permission.canPublishSources, [ TrackSource.MICROPHONE ]);
	assert.equal((await post("state", second.secret)).people.find((u) => u.id === second.me).hand, 0);
	await post("moderate", first.secret, { target: second.me, action: "mute" });
	assert.deepEqual(calls.at(-1).slice(1), [ second.me, "mic", true ]);
	await assign(second.me, "speaker");
	assert.ok(calls.at(-1)[2].permission.canPublishSources.includes(TrackSource.SCREEN_SHARE));
	await assign(second.me, "viewer");
	await post("activate", second.secret);
	assert.equal(calls.at(-1)[2].permission.canPublish, false);
	await assign(second.me, "removed");
	await post("state", second.secret, {}, 403);
	await post("enter", second.secret, { name: "New" }, 403);
	assert.equal((await post("state", owner)).people.length, 2);
	await post("leave", first.secret);
	assert.equal((await post("state", owner)).people.length, 1);
});

test("paid capture needs credentials, consent and explicit publication", async(t) => {
	const { send, create } = await fixture(t, { STAGE_RECORDINGS: "/recordings", STAGE_ACCESS_CODE: "pilot", ROUTIM_API_KEY: "test" });
	await send("stage/create", null, { code: "pilot", mode: "call", title: "Test" }, 401);
	await create({ mode: "call" }, 403);
	const { owner, post } = await create({ code: "pilot", ai: true, mode: "call" });
	await post("enter", owner, { name: "Alex" });
	const audience = await post("enter", null, { name: "A", agree: true });
	const live = await post("start", owner);
	assert.equal(live.recording, undefined);
	assert.equal((await post("state", audience.secret)).role, "speaker");
	await post("record", audience.secret, { video: true }, 403);
	await post("record", owner, {}, 400);
	const { preparing } = await post("record", owner, { ai: true });
	assert.equal(preparing.count, 1);
	assert.ok((await post("state", audience.secret)).consentUntil > Date.now());
	await post("consent", audience.secret, { clip: "wrong" }, 403);
	const { recording } = await post("consent", audience.secret, { clip: preparing.id });
	await post("enter", null, { name: "Late" }, 409);
	await post("enter", null, { name: "Late", consent: recording.id });
	const clip = recording.id;
	assert.equal((await post("state", audience.secret)).recording.ai, true);
	await post("record", owner, { audio: true }, 409);
	await post("question", audience.secret, { value: "Why?" });
	const target = (await post("discussion", owner)).rows[0].id;
	await post("vote", owner, { target });
	await post("answer", audience.secret, { target }, 403);
	await post("answer", owner, { target });
	await post("stop", audience.secret, { clip }, 403);
	const stopped = await post("stop", owner, { clip });
	assert.equal(stopped.phase, "live");
	assert.equal(stopped.recording, undefined);
	assert.equal((await post("clip", owner, { clip })).notes.summary, "Private");
	assert.deepEqual(await post("recordings", audience.secret), []);
	await post("clip", audience.secret, { clip }, 403);
	await post("publish", audience.secret, { clip, value: true }, 403);
	await post("publish", owner, { clip, value: true });
	await post("ask", audience.secret, { clip, question: "When?" }, 403);
	assert.equal((await post("ask", owner, { clip, question: "When?" })).answer, "Friday");
	const published = await post("clip", null, { clip });
	assert.equal(published.notes.summary, "Private");
	assert.equal(published.questions[0].question, "Why?");
	assert.equal(published.questions[0].name, undefined);
	await post("publish", owner, { clip, value: false });
	await post("clip", null, { clip }, 403);
	await post("erase", owner, { clip });
	assert.deepEqual(await post("recordings", owner), []);
	await post("end", owner);
	assert.equal((await post("state", audience.secret)).phase, "ended");
	await post("token", owner, {}, 403);
});

test("capture survives go-live, host can manage distinct takes, ending saves only the current take", async(t) => {
	const { calls, create } = await fixture(t, { STAGE_RECORDINGS: "/recordings", STAGE_ACCESS_CODE: "pilot" });
	const { owner, post } = await create({ code: "pilot" });
	await post("enter", owner, { name: "Organizer", agree: true });
	const host = await post("enter", null, { name: "Host", agree: true });
	await post("moderate", owner, { target: host.me, role: "host" });
	await post("record", host.secret, { ai: true }, 403);
	const start = async(actor, other, formats) => {
		const { preparing } = await post("record", actor, formats);
		return (await post("consent", other, { clip: preparing.id })).recording;
	};
	const first = await start(host.secret, owner, { audio: true });
	assert.equal((await post("start", owner)).recording.id, first.id);
	await post("stop", owner, { clip: first.id });
	const second = await start(owner, host.secret, { video: true });
	assert.notEqual(second.id, first.id);
	await post("stop", host.secret, { clip: first.id }, 409);
	assert.equal((await post("state", owner)).recording.id, second.id);
	await post("stop", host.secret, { clip: second.id });
	assert.deepEqual(calls.filter(([ op ]) => op === "stop"), [ [ "stop", first.id ], [ "stop", second.id ] ]);
	assert.equal((await post("recordings", owner)).length, 2);
	const third = await start(host.secret, owner, { video: true, audio: true });
	await post("end", owner);
	await post("record", owner, { audio: true }, 403);
	await post("erase", owner, { clip: second.id });
	assert.deepEqual((await post("recordings", owner)).map((item) => item.id), [ third.id, first.id ]);
});

test("only an active organizer plan can create, go live or start a take, including through a co-host", async(t) => {
	const { login, send, plan, create } = await fixture(t, { STAGE_RECORDINGS: "/recordings", STAGE_ACCESS_CODE: "pilot", ROUTIM_API_KEY: "test" });
	await send("stage/account/demo", null, { action: "activate" }, 401);
	const owner = await login();
	await send("stage/account/demo", owner, { email: "another@example.test", action: "activate" }, 409);
	assert.equal((await send("stage/options", owner)).subscription.active, false);
	await create({ mode: "call", code: "pilot", subscription: { active: true } }, 402);
	const paid = await plan("activate");
	assert.ok(paid.subscription.active);
	assert.equal((await plan("activate")).subscription.until, paid.subscription.until);
	assert.equal((await send("stage/options")).subscription, undefined);
	const { post } = await create({ code: "pilot" });
	await post("enter", owner, { name: "Organizer" });
	const host = await post("enter", null, { name: "Host" });
	await post("moderate", owner, { target: host.me, role: "host" });
	await plan("expire");
	await post("start", host.secret, {}, 402);
	await post("record", owner, { video: true }, 402);
	await plan("activate");
	await post("start", host.secret);
	await post("leave", host.secret);
	const clip = (await post("record", owner, { ai: true })).recording.id;
	await plan("expire");
	const state = await post("state", owner);
	assert.equal(state.phase, "live");
	assert.equal(state.proExpired, true);
	assert.equal(state.recording.id, clip);
	await post("stop", owner, { clip });
	await post("record", owner, { audio: true }, 402);
	await post("ask", owner, { clip, question: "What?" }, 402);
	await post("end", owner);
	assert.equal((await post("recordings", owner)).length, 1);
	assert.equal((await send("stage/options", owner)).history.length, 1);
	await create({ code: "pilot" }, 402);
});

test("an expired plan preserves the live conversation until the room empties and renewal reopens the link", async(t) => {
	const { create, plan } = await fixture(t);
	const { owner, post } = await create({ mode: "call" });
	await post("enter", owner, { name: "Organizer" });
	await post("start", owner);
	await plan("expire");
	const guest = await post("enter", null, { name: "Guest" });
	await post("leave", owner);
	assert.equal((await post("state", guest.secret)).phase, "live");
	await post("leave", guest.secret);
	assert.equal((await post("info", owner)).phase, "paused");
	await post("enter", null, { name: "Visitor" }, 402);
	await plan("activate");
	assert.equal((await post("info", owner)).phase, "live");
});

test("trial minutes are shared across rooms, survive deletion, and do not reset on replay", async(t) => {
	const { calls, login, send, plan, create } = await fixture(t, { STAGE_RECORDINGS: "/recordings", STAGE_ACCESS_CODE: "pilot", ROUTIM_API_KEY: "test" });
	const owner = await login();
	await plan("activate", "unknown", 400);
	const { subscription } = await plan("activate", "trial");
	assert.equal(subscription.minutesLeft, 30);
	assert.equal(subscription.questionsLeft, 5);
	const first = await create({ code: "pilot" });
	const second = await create({ code: "pilot" });
	for (const room of [ first, second ]) await room.post("enter", owner, { name: "Organizer" });
	const status = async() => (await send("stage/options", owner)).subscription;
	for (let i = 0; i < 5; i++) {
		const room = i % 2 === 0 ? first : second;
		const other = i % 2 === 0 ? second : first;
		const { recording } = await room.post("record", owner, { ai: true, aiLimit: 999 });
		assert.deepEqual(calls.at(-1), [ "record", recording.id, 30 - i * 6 ]);
		await other.post("record", owner, { ai: true }, 409);
		await room.post("stop", owner, { clip: recording.id });
		if (!i) {
			const ask = (question, code = 200) => room.post("ask", owner, { clip: recording.id, question }, code);
			const answers = await Promise.all([ ask("What day?"), ask(" What  day? ") ]);
			assert.deepEqual(answers, Array(2).fill({ answer: "Friday", questionsLeft: 4 }));
			for (let n = 0; n < 4; n++) await ask("Who " + n + "?");
			assert.equal((await ask("What day?")).questionsLeft, 0);
			await ask("When?", 409);
		}
		await room.post("erase", owner, { clip: recording.id });
		assert.equal((await status()).minutesLeft, 24 - i * 6);
	}
	assert.equal((await plan("activate", "trial")).subscription.minutesLeft, 0);
	await first.post("record", owner, { ai: true }, 409);
	const plain = await first.post("record", owner, { audio: true });
	await first.post("stop", owner, { clip: plain.recording.id });
	await plan("expire");
	await plan("activate", "trial", 409);
	const pro = (await plan("activate", "pro")).subscription;
	assert.equal(pro.minutesLeft, 1200);
	assert.equal(pro.questionsLeft, 100);
	const studio = (await plan("activate", "studio")).subscription;
	assert.equal(studio.minutesLeft, 6000);
	assert.equal(studio.questionsLeft, 500);
	await plan("activate", "pro", 409);
});

test("demo activation and grants are disabled outside loopback development", async(t) => {
	const folder = mkdtempSync(join(tmpdir(), "sozvon-subscriptions-"));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	const options = { STAGE_DB: join(folder, "stage.sqlite") };
	const dev = await fixture(t, options);
	await dev.create();
	for (const settings of [ { DEV_MODE: "false" }, { BIND_ADDRESS: "0.0.0.0" }, { STAGE_DEMO_BILLING: "false" } ]) {
		const { origin } = await fixture(t, { ...options, ...settings });
		const post = (path) => fetch(origin + "stage/" + path, { method: "POST", headers: { cookie: dev.cookie,
			"Content-Type": "application/json" }, body: JSON.stringify({ email: "organizer@example.test", action: "activate" }) });
		const { subscription } = await (await post("options")).json();
		assert.equal(subscription.active, false);
		assert.equal(subscription.demo, false);
		assert.equal((await post("account/demo")).status, 404);
		assert.equal((await post("create")).status, 402);
	}
});

test("cold recording startup waits for active status and stops polling after failure or timeout", async() => {
	const info = { egressId: "test", status: EgressStatus.EGRESS_STARTING };
	let elapsed = 0;
	const advance = (ms) => {
		elapsed += ms;
	};
	const client = { listEgress: () => [ elapsed < 16500 ? info : { status: EgressStatus.EGRESS_ACTIVE } ] };
	assert.equal(await awaitCapture(client, info, advance), info.egressId);
	assert.equal(elapsed, 16500);
	await assert.rejects(awaitCapture(client, { ...info, status: EgressStatus.EGRESS_FAILED }, advance));
	assert.equal(elapsed, 16500);
	elapsed = 0;
	await assert.rejects(awaitCapture({ listEgress: () => [] }, info, advance));
	assert.equal(elapsed, 45000);
});

test("the public pilot activates one verified trial, never a paid plan or demo", async(t) => {
	const { send, login, create } = await fixture(t, {
		STAGE_PUBLIC_TRIAL: "true", STAGE_RECORDINGS: "/recordings", ROUTIM_API_KEY: "test",
	});
	const options = await send("stage/options");
	assert.ok(options.publicTrial && options.ai && options.capture && !options.protected && !options.localSpeech);
	const body = { email: "organizer@example.test", plan: "trial", action: "activate" };
	await send("stage/account/trial", null, body, 401);
	const owner = await login();
	await send("stage/account/demo", owner, body, 404);
	await send("stage/account/trial", owner, { ...body, email: "someone@example.test" }, 409);
	for (const plan of [ "pro", "studio" ]) await send("stage/account/trial", owner, { ...body, plan }, 403);
	await send("stage/account/trial", owner, { ...body, action: "expire" }, 403);
	await create({}, 402);
	const activate = async() => (await send("stage/account/trial", owner, body)).subscription;
	const trial = await activate();
	assert.equal(trial.demo, false);
	assert.equal(trial.minutesLeft, 30);
	const first = await create();
	const second = await create();
	for (const room of [ first, second ]) await room.post("enter", owner, { name: "Organizer" });
	const { recording } = await first.post("record", owner, { ai: true });
	assert.equal(recording.localSpeech, false);
	await second.post("record", owner, { video: true }, 409);
	await first.post("stop", owner, { clip: recording.id });
	const replay = await activate();
	assert.equal(replay.minutesLeft, 24);
	assert.equal(replay.until, trial.until);
});

test("the 8 hour deadline removes owner and published access even before the next cleanup pass", async(t) => {
	const { create, send } = await fixture(t, { STAGE_RECORDINGS: "/recordings", STAGE_ACCESS_CODE: "pilot", ROUTIM_API_KEY: "test" });
	assert.equal((await send("stage/options")).recordingHours, 8);
	const { owner, post } = await create({ code: "pilot" });
	await post("enter", owner, { name: "Organizer" });
	const { recording } = await post("record", owner, { video: true, audio: true, ai: true, expiresAt: 1 });
	const clip = recording.id;
	await post("stop", owner, { clip });
	await post("publish", owner, { clip, value: true });
	const { stopped, expiresAt } = await post("clip", null, { clip });
	assert.equal(expiresAt, stopped + 8 * 3600000);
	const ask = { clip, question: "When?" };
	await post("ask", owner, ask);
	let now = expiresAt - 1;
	t.mock.method(Date, "now", () => now);
	assert.equal((await post("recordings", null))[0].expiresInMs, 1);
	assert.ok((await post("clip", owner, { clip })).notes.summary);
	now++;
	for (const person of [ owner, null ]) {
		assert.deepEqual(await post("recordings", person), []);
		await post("clip", person, { clip }, 403);
		await post("file", person, { clip, format: "mp4" }, 403);
	}
	await post("publish", owner, { clip, value: true }, 403);
	await post("ask", owner, ask, 403);
	assert.equal((await post("info", owner)).hasRecordings, false);
});

test("local speech offers Claude text processing only on the explicit development pilot", async(t) => {
	const options = { STAGE_GIGAAM_PYTHON: "/path/to/python", ROUTIM_API_KEY: "test", STAGE_RECORDINGS: "/recordings" };
	const { send } = await fixture(t, options);
	const features = await send("stage/options");
	assert.ok(features.ai && features.localSpeech);
	assert.deepEqual(features.plans.map((p) => p.price), [ 0, 12, 30 ]);
	const hosted = await fixture(t, { ...options, DEV_MODE: "false" });
	assert.equal((await hosted.send("stage/options")).ai, false);
	const settings = { key: "test", textModel: "claude-haiku-5-5" };
	const request = async(url, opts) => {
		assert.equal(url, "https://api.rout.im/api/v1/messages");
		assert.equal(opts.redirect, "error");
		assert.equal(opts.headers.Authorization, "Bearer test");
		const body = JSON.parse(opts.body);
		assert.equal(body.output_config.effort, "low");
		assert.deepEqual(body.messages[0].content, [
			{ type: "text", text: "Synthetic speech", cache_control: { type: "ephemeral", ttl: "1h" } },
		]);
		assert.equal(body.messages[1].role, "assistant");
		assert.equal(body.messages[2].content, "Summarize");
		return Response.json({ content: [ { type: "thinking", thinking: "skip" }, { type: "text", text: "Summary" } ] });
	};
	const answer = await claudeText(settings, "Summarize", [
		{ type: "input_text", text: "Synthetic speech" }, { type: "input_text", text: "Summarize" },
	], request);
	assert.equal(answer, "Summary");
	await assert.rejects(claudeText(settings, "Summarize", [ { type: "input_audio" } ], request), /Text required/);
});

test("saved invitations appear once and grant no organizer rights", async(t) => {
	const folder = mkdtempSync(join(tmpdir(), "sozvon-invites-"));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	const options = { STAGE_DB: join(folder, "stage.sqlite") };
	const creator = await fixture(t, options);
	const guest = await fixture(t, { ...options, STAGE_MAILPIT: "true" });
	const { id } = await creator.create({ title: "Invitation" });
	const key = await guest.login();
	await guest.send("stage/account/save", null, { id }, 401);
	await guest.send("stage/account/save", key, { id: "missing" }, 404);
	await guest.send("stage/account/save", key, { id });
	await guest.send("stage/account/save", key, { id });
	assert.deepEqual((await guest.send("stage/options", key)).history, [ { id, title: "Invitation" } ]);
	assert.equal((await guest.send("stage/" + id + "/info", key)).role, "viewer");
	await guest.send("stage/" + id + "/start", key, {}, 403);
});

test("missing mail configuration does not allow anonymous creation", async(t) => {
	const { send } = await fixture(t, {}, null);
	assert.equal((await send("stage/options")).login, false);
	await send("stage/create", null, { title: "Test", mode: "presentation" }, 503);
});

test("a shared Mailpit inbox cannot grant access to real email accounts or their meetings", async(t) => {
	const folder = mkdtempSync(join(tmpdir(), "sozvon-accounts-"));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	const options = { DEV_MODE: "true", STAGE_DB: join(folder, "stage.sqlite") };
	const local = await fixture(t, { ...options, STAGE_MAILPIT: "true" });
	const real = await fixture(t, options);
	const rehearsal = await local.create();
	const event = await real.create();
	const profile = async(api, cookie) => (await fetch(api.origin + "stage/options", {
		method: "POST", headers: { cookie },
	})).json();
	assert.equal((await profile(real, local.cookie)).email, undefined);
	assert.equal((await profile(local, real.cookie)).email, undefined);
	assert.deepEqual((await profile(real, real.cookie)).history.map((item) => item.id), [ event.id ]);
	assert.deepEqual((await profile(local, local.cookie)).history.map((item) => item.id), [ rehearsal.id ]);
	assert.equal((await local.send("stage/" + event.id + "/info", rehearsal.owner)).role, "viewer");
	assert.equal((await real.send("stage/" + rehearsal.id + "/info", event.owner)).role, "viewer");
});

test("email code is single-use, session restores only owned events, logout revokes access", async(t) => {
	let code;
	const { origin } = await fixture(t, { DEV_MODE: "true" }, { async sendMail({ text }) {
		code = text.match(/\b\d{6}\b/)[0];
	} });
	const post = async(path, data, cookie = "") => {
		const res = await fetch(origin + "stage/" + path, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(data) });
		if (!res.ok) return { status: res.status };
		return { data: await res.json(), cookie: res.headers.get("set-cookie")?.split(";")[0] };
	};
	const email = "test@example.test";
	assert.equal((await post("create", { title: "First", mode: "presentation" })).status, 401);
	await post("account/request", { email });
	assert.equal((await post("account/request", { email })).status, 429);
	assert.equal((await post("account/verify", { email, code: "invalid" })).status, 403);
	const { cookie } = await post("account/verify", { email, code });
	assert.ok(cookie);
	assert.equal((await post("account/verify", { email, code })).status, 403);
	assert.equal((await post("create", { title: "First", mode: "presentation" }, cookie)).status, 402);
	await post("account/demo", { email, action: "activate", plan: "pro" }, cookie);
	const { data } = await post("create", { title: "First", mode: "presentation" }, cookie);
	assert.equal(data.secret, undefined);
	const room = data.id + "/";
	assert.equal((await post(room + "info", {}, cookie)).data.role, "owner");
	assert.equal((await post(room + "info", {})).data.role, "viewer");
	await post(room + "enter", { name: "Me" }, cookie);
	await post(room + "rename", { title: "Second" }, cookie);
	assert.equal((await post("options", {}, cookie)).data.history[0].title, "Second");
	assert.equal((await post("options", {}, cookie)).data.email, email);
	await post("account/logout", {}, cookie);
	assert.equal((await post("options", {}, cookie)).data.email, undefined);
	assert.equal((await post("create", { title: "Second", mode: "call" }, cookie)).status, 401);
	assert.equal((await post(room + "info", {}, cookie)).data.role, "viewer");
	assert.equal((await post(room + "rename", { title: "Imposter" }, cookie)).status, 403);
});

test("discussion is paged, searchable, and moderation applies to comments and published timestamps", async(t) => {
	const { create } = await fixture(t);
	const { owner, post } = await create();
	await post("enter", owner, { name: "Admin" });
	await post("start", owner);
	const guest = await post("enter", null, { name: "Audience" });
	const host = await post("enter", null, { name: "Panelist" });
	await post("moderate", owner, { target: host.me, role: "host" });
	await post("rename", guest.secret, { title: "Blocked" }, 403);
	await post("rename", host.secret, { title: "Updated" });
	for (let i = 0; i < 204; i++) await post("question", i % 2 ? owner : guest.secret, { value: "Проверка " + i });
	const state = await post("state", guest.secret);
	assert.equal(state.title, "Updated");
	assert.equal(state.questions, undefined);
	assert.equal(state.questionCount, 204);
	const page = await post("discussion", host.secret);
	assert.equal(page.rows.length, 30);
	assert.ok(page.more);
	assert.equal((await post("discussion", host.secret, { offset: 180 })).rows.length, 24);
	const target = (await post("discussion", host.secret, { search: "ПРОВЕРКА 201" })).rows[0].id;
	await post("comment", guest.secret, { target, value: "More detail" });
	const reply = (await post("discussion", owner, { parent: target })).rows[0];
	await post("delete", guest.secret, { target }, 403);
	await post("hide", guest.secret, { target: reply.id, value: true }, 403);
	await post("hide", host.secret, { target: reply.id, value: true });
	assert.equal((await post("discussion", guest.secret, { parent: target })).rows.length, 0);
	await post("hide", owner, { target, value: true });
	assert.equal((await post("discussion", guest.secret, { search: "201" })).rows.length, 0);
	await post("discussion", guest.secret, { parent: target }, 403);
	await post("vote", guest.secret, { target }, 403);
	assert.equal((await post("discussion", host.secret, { filter: "hidden" })).rows[0].id, target);
	await post("hide", host.secret, { target, value: false });
	await post("delete", host.secret, { target });
	await post("discussion", owner, { parent: target }, 403);
	assert.equal((await post("state", owner)).questionCount, 203);
});

test("consent excludes viewers, gates the floor, is scoped to one clip and expires on the server", async(t) => {
	const { create, calls } = await fixture(t, { STAGE_RECORDINGS: "/recordings", STAGE_ACCESS_CODE: "pilot" });
	const { owner, post } = await create({ code: "pilot" });
	await post("enter", owner, { name: "Owner" });
	await post("start", owner);
	const guest = await post("enter", null, { name: "Viewer" });
	const clip = (await post("record", owner, { video: true })).recording;
	const late = await post("enter", null, { name: "Late viewer" });
	assert.equal(late.consentUntil, undefined);
	await post("moderate", owner, { target: guest.me, role: "voice" });
	assert.equal(calls.at(-1)[2].permission.canPublish, false);
	const deadline = (await post("state", guest.secret)).consentUntil;
	assert.ok(deadline > Date.now() + 58000 && deadline <= Date.now() + 60000);
	await post("consent", guest.secret, { clip: clip.id });
	assert.equal(calls.at(-1)[2].permission.canPublish, true);
	await post("stop", owner, { clip: clip.id });
	const pending = (await post("record", owner, { audio: true })).preparing;
	assert.equal(pending.count, 1);
	await post("consent", guest.secret, { clip: clip.id }, 403);
	await post("stop", owner, { clip: pending.id });
	assert.equal((await post("state", guest.secret)).consentUntil, undefined);
	await post("record", owner, { video: true });
	const real = Date.now;
	try {
		const now = real() + 61000;
		Date.now = () => now;
		await new Promise((resolve) => setTimeout(resolve, 1250));
		await post("state", guest.secret, {}, 403);
		const result = await post("state", owner);
		assert.ok(result.recording);
		assert.equal(result.people.length, 2);
	} finally {
		Date.now = real;
	}
});

test("hundreds of viewers stay out of heartbeat payloads and remain searchable in the roster", async(t) => {
	const folder = mkdtempSync(join(tmpdir(), "sozvon-roster-"));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	const path = join(folder, "stage.sqlite");
	const { create } = await fixture(t, { STAGE_DB: path });
	const { id, owner, post } = await create();
	await post("enter", owner, { name: "Organizer" });
	const db = new DatabaseSync(path);
	try {
		const add = db.prepare("INSERT INTO guests(event,credential,id,name,role,seen,hand) VALUES(?,?,?,?,'viewer',?,?)");
		for (let i = 0; i < 500; i++) add.run(id, String(i), String(i), "Зритель " + i, Date.now(), i > 496 ? i : 0);
	} finally {
		db.close();
	}
	const state = await post("state", owner);
	assert.equal(state.total, 501);
	assert.equal(state.hands, 3);
	assert.equal(state.people.length, 1);
	const first = await post("roster", owner);
	assert.equal(first.rows.length, 40);
	assert.ok(first.more);
	assert.equal(first.rows[0].name, "Зритель 497");
	assert.equal((await post("roster", owner, { hands: true })).rows.length, 3);
	assert.equal((await post("roster", owner, { search: "зРИТЕЛЬ 401" })).rows.length, 1);
	assert.equal((await post("roster", owner, { offset: 480 })).rows.length, 21);
});

test("Pro uses the dedicated Resend sender and never sends a code to a second recipient", async() => {
	const { stage } = createConfig({ LIVE_SECRET: process.env.LIVE_SECRET, SIGNALING_SECRET: process.env.SIGNALING_SECRET,
		STAGE_RESEND_API_KEY: "test-resend", DEV_MODE: "true", STAGE_MAILPIT: "true", STAGE_SMTP_URL: "smtp://127.0.0.1:1025" });
	assert.equal(stage.localMail, false);
	const message = { to: "test@example.test", subject: "Pro", text: "test message" };
	const mailer = stageMailer(stage, async(url, opts) => {
		assert.equal(url, "https://api.resend.com/emails");
		assert.equal(opts.method, "POST");
		assert.equal(opts.headers.Authorization, "Bearer test-resend");
		assert.equal(opts.redirect, "error");
		assert.deepEqual(JSON.parse(opts.body), { from: "Sozvon <noreply@sozvon.now>", to: [ message.to ], subject: message.subject, text: message.text });
		return Response.json({ id: "accepted" });
	});
	await mailer.sendMail(message);
	const rejected = stageMailer(stage, async() => Response.json({ name: "validation_error", message: message.to }, { status: 403 }));
	await assert.rejects(rejected.sendMail(message), { message: "Email delivery failed (Resend 403 validation_error)" });
});
