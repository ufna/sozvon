export const recordingHours = 8;

// Older installations may have recordings made before a deadline was announced.
const deadline = "json_extract(body, '$.expiresAt')";
const unexpired = `(${deadline} IS NULL OR ${deadline} > ?)`;
const visible = `state!='recording' AND (published=1 OR ?) AND ${unexpired}`;

// Recording lifetimes are independent of the stage. Keep the large transcript
// out of presence updates and let a new take start while an earlier one finishes.
export function stageRecordings(db, recorder, billing, publicTrial, metrics) {
	db.exec(`CREATE TABLE IF NOT EXISTS recordings (
		id TEXT PRIMARY KEY, event TEXT NOT NULL, state TEXT NOT NULL,
		published INTEGER DEFAULT 0, body TEXT NOT NULL, notes TEXT);
		CREATE INDEX IF NOT EXISTS recording_event ON recordings(event, state);
		CREATE INDEX IF NOT EXISTS recording_expiry ON recordings(${deadline});
		CREATE UNIQUE INDEX IF NOT EXISTS one_active ON recordings(event) WHERE state='recording';
		CREATE TABLE IF NOT EXISTS recording_answers (
			clip TEXT REFERENCES recordings(id) ON DELETE CASCADE,
			prompt TEXT NOT NULL, answer TEXT NOT NULL, PRIMARY KEY(clip,prompt));`);
	recorder.bindStorage?.(db);

	function insert(event, clip, state, published = false, notes = null) {
		db.prepare("INSERT INTO recordings VALUES(?,?,?,?,?,?)")
			.run(clip.id, event, state, Number(published), JSON.stringify(clip), JSON.stringify(notes));
	}

	// Preserve recordings made before the pilot supported multiple takes.
	for (const { body } of db.prepare("SELECT body FROM events WHERE json_type(body,'$.published') IS NOT NULL").all()) {
		const { capture, audio, video, ai, published, files, notes, processing, ...room } = JSON.parse(body);
		db.exec("BEGIN");
		try {
			if (capture && processing !== "deleted") {
				insert(room.id, { id: room.id, capture, audio, video, ai, files, started: room.started }, processing || "recording", published, notes);
			}
			db.prepare("UPDATE events SET body=? WHERE id=?").run(JSON.stringify(room), room.id);
			db.exec("COMMIT");
		} catch (error) {
			db.exec("ROLLBACK");
			throw error;
		}
	}

	const active = (event) => {
		const row = db.prepare("SELECT body FROM recordings WHERE event=? AND state='recording'").get(event);
		return row && JSON.parse(row.body);
	};
	function status(event, owner) {
		const clip = active(event);
		const available = db.prepare(`SELECT 1 FROM recordings WHERE event=? AND ${visible} LIMIT 1`).get(event, Number(owner), Date.now());
		return { hasRecordings: !!available, recording: clip && { id: clip.id, started: clip.started, audio: clip.audio, video: clip.video, ai: clip.ai, localSpeech: clip.localSpeech } };
	}
	const progress = new Map();
	function list(event, owner) {
		const now = Date.now();
		return db.prepare(`SELECT state, published, body FROM recordings WHERE event=? AND ${visible} ORDER BY rowid DESC`)
			.all(event, Number(owner), now).map(({ state, published, body }) => {
				const { capture, aiLimit, ...clip } = JSON.parse(body);
				if (clip.expiresAt) clip.expiresInMs = clip.expiresAt - now;
				return { ...clip, progress: progress.get(clip.id), processing: state, published: !!published };
			});
	}
	function get(event, id, owner) {
		if (typeof id !== "string") return null;
		const row = db.prepare(`SELECT * FROM recordings WHERE event=? AND id=? AND ${visible}`).get(event, id, Number(owner), Date.now());
		if (!row) return null;
		const { capture, aiLimit, ...clip } = JSON.parse(row.body);
		return { ...clip, notes: JSON.parse(row.notes), processing: row.state, published: !!row.published };
	}
	function publish(id, value) {
		db.prepare("UPDATE recordings SET published=? WHERE id=?").run(Number(value), id);
	}
	const stats = db.prepare(`SELECT count(*) FILTER (WHERE state='recording') AS recording,
		count(*) FILTER (WHERE state='pending') AS pending,
		count(*) FILTER (WHERE state IN ('ready','failed') AND ${unexpired}) AS finished,
		count(*) FILTER (WHERE state!='recording' AND ${deadline} <= ?) AS expired,
		count(*) FILTER (WHERE state IN ('ready','failed') AND ${deadline} IS NULL) AS legacy
		FROM recordings`);
	function counts() {
		const now = Date.now();
		return stats.get(now, now);
	}
	metrics?.attachStorage(() => {
		const { recording, pending, finished, expired } = counts();
		return { recording, pending, finished, expired };
	});
	async function erase(id) {
		await recorder.erase(id);
		if (db.prepare("DELETE FROM recordings WHERE id=?").run(id).changes) metrics?.deleted.inc();
	}
	// Deny access at the deadline even if removing a file needs another pass.
	// Keep the row until all files are gone. Deletion cascades to private answers.
	let sweeping = false;
	async function purgeExpired() {
		if (sweeping) return;
		sweeping = true;
		try {
			const rows = db.prepare(`SELECT id FROM recordings WHERE ${deadline} <= ? AND state!='recording'`).all(Date.now());
			for (const { id } of rows) {
				try {
					await erase(id);
				} catch {
					console.warn("Could not remove expired recording, will retry");
				}
			}
		} finally {
			sweeping = false;
		}
	}

	// Answers belong to the organizer. Never attach them to a published clip.
	const pendingAnswers = new Map();
	async function ask(event, clip, fingerprint, question) {
		const saved = db.prepare("SELECT answer FROM recording_answers WHERE clip=? AND prompt=?").get(clip.id, fingerprint);
		if (saved) return saved.answer;
		const key = clip.id + "/" + fingerprint;
		if (pendingAnswers.has(key)) return pendingAnswers.get(key);
		const task = billing.ask(event, async() => {
			const answer = await recorder.ask(clip.notes.transcript, question);
			const result = db.prepare(`INSERT INTO recording_answers SELECT id,?,? FROM recordings WHERE id=? AND event=? AND ${unexpired}`)
				.run(fingerprint, answer, clip.id, event, Date.now());
			if (!result.changes) throw Object.assign(new Error("Recording deleted"), { status: 404 });
			metrics?.answers.inc();
			return answer;
		});
		pendingAnswers.set(key, task);
		try {
			return await task;
		} finally {
			pendingAnswers.delete(key);
		}
	}

	async function process(clip) {
		let used = 0;
		try {
			const { processing, files, notes } = await recorder.finish(clip, (value) => progress.set(clip.id, value));
			if (clip.ai && processing === "ready") used = Math.min(clip.aiLimit || 240, notes?.minutes || 1);
			db.prepare("UPDATE recordings SET state=?, body=?, notes=? WHERE id=?")
				.run(processing, JSON.stringify({ ...clip, files }), JSON.stringify(notes || null), clip.id);
		} catch {
			db.prepare("UPDATE recordings SET state='failed' WHERE id=?").run(clip.id);
		} finally {
			progress.delete(clip.id);
			if (used) metrics?.minutes.inc(used);
			if (clip.ai) billing.settle(clip.id, used);
		}
	}
	// A crash can happen between reserving minutes and persisting the take.
	db.prepare(`UPDATE subscriptions SET reserved=NULL WHERE reserved IS NOT NULL AND reserved NOT IN
		(SELECT id FROM recordings WHERE state IN ('recording','pending') AND ${unexpired})`).run(Date.now());
	for (const { body } of db.prepare(`SELECT body FROM recordings WHERE state='pending' AND ${unexpired}`).all(Date.now())) process(JSON.parse(body));

	let starting = false;
	async function start(event, name, formats) {
		const clip = { ...formats };
		if (publicTrial && (starting || db.prepare("SELECT 1 FROM recordings WHERE state='recording' LIMIT 1").get())) {
			throw Object.assign(new Error("Recorder busy"), { status: 409 });
		}
		if (clip.ai) clip.aiLimit = billing.reserve(event, clip.id);
		starting = true;
		try {
			clip.capture = await recorder.start(clip, name);
			clip.started = Date.now();
			insert(event, clip, "recording");
		} catch (error) {
			if (clip.ai) billing.settle(clip.id, 0);
			if (clip.capture) await recorder.stop(clip.capture);
			throw error;
		} finally {
			starting = false;
		}
	}
	async function stop(clip, alreadyStopped = false) {
		if (!alreadyStopped) await recorder.stop(clip.capture);
		clip.stopped = Date.now();
		clip.expiresAt = clip.stopped + recordingHours * 3600000;
		db.prepare("UPDATE recordings SET state='pending', body=? WHERE id=?").run(JSON.stringify(clip), clip.id);
		process(clip);
	}
	function monitor(serial) {
		const sweep = () => purgeExpired().catch(() => console.warn("Could not check recording deadlines"));
		sweep();
		// Egress may reach its own limit or the last person may leave. Neither
		// condition closes the event. Never stop a subsequent recording by mistake.
		setInterval(() => {
			sweep();
			for (const { event, id } of db.prepare("SELECT event,id FROM recordings WHERE state='recording'").all()) {
				serial(event, async() => {
					const clip = active(event);
					if (clip?.id !== id) return;
					if (await recorder.ended(clip.capture)) await stop(clip, true);
					else if (publicTrial && Date.now() >= clip.started + 30 * 60000) await stop(clip);
					else if (clip.aiLimit && !clip.audio && !clip.video && Date.now() >= clip.started + clip.aiLimit * 60000) await stop(clip);
				}).catch(() => console.warn("Could not check recording status"));
			}
		}, 15000).unref();
	}
	return { active, status, list, get, publish, erase, ask, start, stop, monitor, counts, purgeExpired };
}
