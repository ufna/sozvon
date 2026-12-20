import { randomUUID } from "node:crypto";

const pageSize = 30;

export function stageDiscussion(db) {
	db.exec(`CREATE TABLE IF NOT EXISTS discussion (
		event TEXT, id TEXT, parent TEXT, name TEXT, body TEXT, hidden INTEGER DEFAULT 0, answered INTEGER,
		PRIMARY KEY(event,id));
		CREATE INDEX IF NOT EXISTS thread ON discussion(event,parent,hidden);
		CREATE TABLE IF NOT EXISTS votes (event TEXT, post TEXT, guest TEXT, PRIMARY KEY(event,post,guest));`);
	const insert = db.prepare("INSERT INTO discussion(event,id,parent,name,body,answered) VALUES(?,?,?,?,?,?)");
	const vote = db.prepare("INSERT OR IGNORE INTO votes VALUES(?,?,?)");
	// Move older pilot questions out of the meeting JSON and the presence response.
	for (const { body } of db.prepare("SELECT body FROM events WHERE json_type(body,'$.questions')='array'").all()) {
		const room = JSON.parse(body);
		db.exec("BEGIN");
		try {
			for (const q of room.questions) {
				insert.run(room.id, q.id, null, q.name, q.question, q.answerAt ?? null);
				for (const voter of q.votes) vote.run(room.id, q.id, voter);
			}
			delete room.questions;
			db.prepare("UPDATE events SET body=? WHERE id=?").run(JSON.stringify(room), room.id);
			db.exec("COMMIT");
		} catch (error) {
			db.exec("ROLLBACK");
			throw error;
		}
	}
	const get = db.prepare("SELECT * FROM discussion WHERE event=? AND id=?");
	const count = db.prepare("SELECT COUNT(*) AS n FROM discussion WHERE event=? AND parent IS NULL AND hidden=0 AND answered IS NULL");
	const marks = db.prepare("SELECT body AS question,answered AS answerAt FROM discussion WHERE event=? AND parent IS NULL AND hidden=0 AND answered IS NOT NULL ORDER BY answered");
	function check(ok) {
		if (!ok) throw Object.assign(new Error("Invalid discussion action"), { status: 403 });
	}
	function list(event, p, data, host) {
		const parent = typeof data.parent === "string" ? data.parent : null;
		if (parent) {
			const question = get.get(event, parent);
			check(question && !question.parent && (host || !question.hidden));
		}
		const offset = Number.isSafeInteger(data.offset) && data.offset > 0 ? data.offset : 0;
		const search = typeof data.search === "string" ? data.search.trim().toLowerCase().slice(0, 100) : "";
		const hidden = host && data.filter === "hidden";
		const where = [ "d.event=?", "d.parent IS ?" ];
		if (!parent || !host) where.push("d.hidden=" + Number(hidden && !parent));
		if (!parent && data.filter === "answered") where.push("d.answered IS NOT NULL");
		const order = parent ? "d.rowid" : data.filter === "new" ? "d.rowid DESC" : "d.answered IS NOT NULL, count DESC, d.rowid DESC";
		const rows = db.prepare(`SELECT d.id,d.name,d.body AS question,d.answered AS answerAt,d.hidden,
			(SELECT count(*) FROM votes WHERE event=d.event AND post=d.id) AS count,
			EXISTS(SELECT 1 FROM votes WHERE event=d.event AND post=d.id AND guest=?) AS voted,
			(SELECT count(*) FROM discussion r WHERE r.event=d.event AND r.parent=d.id AND (r.hidden=0 OR ?)) AS replies
			FROM discussion d WHERE ${where.join(" AND ")} AND (?='' OR instr(fold(d.name || ' ' || d.body), ?)>0)
			ORDER BY ${order} LIMIT ? OFFSET ?`).all(p.id, Number(host), event, parent, search, search, pageSize + 1, offset);
		return { rows: rows.slice(0, pageSize), more: rows.length > pageSize, pageSize };
	}
	db.function("fold", { deterministic: true }, (value) => value.toLowerCase());
	function change(room, p, op, data, host) {
		const event = room.id;
		const target = typeof data.target === "string" && get.get(event, data.target);
		if (op === "question" || op === "comment") {
			check(op === "question" || (target && !target.parent && !target.hidden));
			check(typeof data.value === "string" && data.value.trim() && data.value.length <= 1000);
			const id = randomUUID();
			insert.run(event, id, op === "comment" ? target.id : null, p.name, data.value.trim(), null);
			if (op === "question") vote.run(event, id, p.id);
		} else if (op === "vote") {
			check(target && !target.parent && !target.hidden);
			if (!db.prepare("DELETE FROM votes WHERE event=? AND post=? AND guest=?").run(event, target.id, p.id).changes) vote.run(event, target.id, p.id);
		} else {
			check(host && target);
			if (op === "answer") {
				check(room.phase === "live" && !target.parent && !target.hidden);
				db.prepare("UPDATE discussion SET answered=? WHERE event=? AND id=?")
					.run(target.answered == null ? Math.floor((Date.now() - room.started) / 1000) : null, event, target.id);
			} else if (op === "hide") {
				db.prepare("UPDATE discussion SET hidden=? WHERE event=? AND id=?").run(Number(data.value === true), event, target.id);
			} else if (op === "delete") {
				db.prepare("DELETE FROM discussion WHERE event=? AND (id=? OR parent=?)").run(event, target.id, target.id);
				db.prepare("DELETE FROM votes WHERE event=? AND post=?").run(event, target.id);
			} else check(false);
		}
		room.revision = (room.revision || 0) + 1;
	}
	return { list, change, count: (event) => count.get(event).n, marks: (event) => marks.all(event) };
}
