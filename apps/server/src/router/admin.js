import { rateLimit } from "express-rate-limit";

import { createHistory } from "../services/monitoring.js";
import { plans } from "../services/stage-plans.js";

const pageSize = 20;
const fields = "account, plan, expires, blocked, minutesUsed, questionsUsed, extraMinutes, extraQuestions";
const own = "SELECT event FROM ownership WHERE email=?";
const day = 86400000;

function check(condition, status = 400) {
	if (!condition) throw Object.assign(new Error("Admin request declined"), { status });
}

function transaction(db, fn) {
	db.exec("BEGIN IMMEDIATE");
	try {
		fn();
		db.exec("COMMIT");
	} catch (error) {
		db.exec("ROLLBACK");
		throw error;
	}
}

// Account management never needs the stage profile, a guest credential, a
// recording body or an invitation URL. Project response fields explicitly.
export function mountAdmin(router, { config, db, accounts, recordings, monitor, serial, pending }) {
	const demo = Number(config.stage.demoBilling);
	const prefix = accounts.owner("");
	const scoped = prefix ? "account LIKE 'mailpit:%'" : "account NOT LIKE 'mailpit:%'";
	const history = createHistory(config.monitoring);
	const limit = rateLimit({ windowMs: 60000, limit: 120, legacyHeaders: false });
	const byEmail = db.prepare("SELECT " + fields + ",reserved FROM subscriptions WHERE account=? AND demo=?");
	const read = (email) => byEmail.get(accounts.owner(email), demo);
	db.exec(`CREATE INDEX IF NOT EXISTS sessions_by_email ON login_sessions(email,expires);
		CREATE INDEX IF NOT EXISTS saved_by_event ON saved_events(event);
		CREATE INDEX IF NOT EXISTS plans_by_mode ON subscriptions(demo,plan,blocked,expires,account);`);
	let aggregate;
	function view(row) {
		const plan = plans.find((p) => p.id === row.plan);
		const minutes = (plan?.minutes || 0) + row.extraMinutes;
		const questions = (plan?.questions || 0) + row.extraQuestions;
		return {
			email: row.account.slice(prefix.length), plan: row.plan, end: row.expires, blocked: !!row.blocked,
			minutes, questions, minutesLeft: Math.max(0, minutes - row.minutesUsed), questionsLeft: Math.max(0, questions - row.questionsUsed),
		};
	}
	function list(body) {
		const now = Date.now();
		const filters = [ "demo=?", scoped ];
		const args = [ demo ];
		if (body.plan) {
			check(plans.some((p) => p.id === body.plan));
			filters.push("plan=?");
			args.push(body.plan);
		}
		if (body.search) {
			check(typeof body.search === "string" && body.search.length <= 254);
			filters.push("instr(account,?)>0");
			args.push(body.search.trim().toLowerCase());
		}
		if (body.access === "blocked") filters.push("blocked=1");
		if ([ "active", "expired" ].includes(body.access)) {
			filters.push("blocked=0", body.access === "active" ? "expires>?" : "expires<=?");
			args.push(now);
		}
		const page = body.page ?? 0;
		check(Number.isSafeInteger(page) && page >= 0 && page <= 10000000);
		const where = " FROM subscriptions WHERE " + filters.join(" AND ");
		const total = db.prepare("SELECT count(*) AS n" + where).get(...args).n;
		const order = body.reverse === true ? " DESC" : " ASC";
		const rows = db.prepare("SELECT " + fields + where + " ORDER BY account" + order + " LIMIT ? OFFSET ?")
			.all(...args, pageSize, pageSize * page);
		if (body.fresh === true || !aggregate || now - aggregate.at > 15000) aggregate = { at: now, counts: db.prepare(`SELECT plan,count(*) AS total,sum(blocked=0 AND expires>?) AS active
			FROM subscriptions WHERE demo=? AND ${scoped} GROUP BY plan`).all(now, demo) };
		return { rows: rows.map(view), pageSize, total, counts: aggregate.counts };
	}
	function details(row) {
		const profile = view(row);
		const sessions = db.prepare("SELECT count(*) AS n FROM login_sessions WHERE email=? AND expires>?").get(profile.email, Date.now()).n;
		const clips = db.prepare(`SELECT count(*) AS n FROM recordings WHERE event IN (${own}) AND state IN ('ready','failed')`).get(row.account).n;
		return { ...profile, sessions, clips, protected: config.admins.includes(profile.email) };
	}
	function revoke(email) {
		db.prepare("DELETE FROM login_codes WHERE email=?").run(email);
		db.prepare("DELETE FROM login_sessions WHERE email=?").run(email);
	}
	function removeAccount(account) {
		const rooms = db.prepare(own).all(account);
		check(!rooms.some(({ event }) => pending.has(event)), 409);
		check(!db.prepare(`SELECT 1 FROM recordings WHERE event IN (${own}) LIMIT 1`).get(account), 409);
		check(!db.prepare(`SELECT 1 FROM guests WHERE event IN (${own}) AND seen>? LIMIT 1`).get(account, Date.now() - 90000), 409);
		for (const table of [ "votes", "discussion", "guests", "saved_events" ]) {
			db.prepare(`DELETE FROM ${table} WHERE event IN (${own})`).run(account);
		}
		db.prepare(`DELETE FROM events WHERE id IN (${own})`).run(account);
		db.prepare("DELETE FROM saved_events WHERE account=?").run(account);
		db.prepare("DELETE FROM ownership WHERE email=?").run(account);
		db.prepare("DELETE FROM subscriptions WHERE account=? AND demo=?").run(account, demo);
	}
	async function manage(op, body) {
		const email = accounts.emailOf({ body });
		check(email.length <= 254 && (/^[a-z0-9_+.-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/).test(email));
		const row = read(email);
		check(row, 404);
		if (op === "profile") return details(row);
		check(!byEmail.get(row.account, 1 - demo), 409);
		const key = [ row.account, demo ];
		if (op === "purge") {
			check(body.confirm === email);
			const clips = db.prepare(`SELECT id,event FROM recordings WHERE event IN (${own}) AND state IN ('ready','failed')`).all(row.account);
			for (const { id, event } of clips) {
				await serial(event, async() => {
					if (db.prepare(`SELECT 1 FROM recordings WHERE id=? AND event IN (${own}) AND state IN ('ready','failed')`).get(id, row.account)) {
						await recordings.erase(id);
					}
				});
			}
			return {};
		}
		transaction(db, () => {
			if (op === "plan") {
				const plan = plans.find((p) => p.id === body.plan);
				check(plan);
				check(!row.reserved, 409);
				db.prepare(`UPDATE subscriptions SET plan=?, expires=?, period=period+1, minutesUsed=0, questionsUsed=0, extraMinutes=0, extraQuestions=0
					WHERE account=? AND demo=?`).run(plan.id, Date.now() + plan.days * day, ...key);
			} else if (op === "extend") {
				check(Number.isSafeInteger(body.end) && body.end >= 0 && body.end < Date.now() + 3653 * day);
				check(!row.reserved, 409);
				db.prepare("UPDATE subscriptions SET expires=? WHERE account=? AND demo=?").run(body.end, ...key);
			} else if (op === "add") {
				check([ body.minutes, body.questions ].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 100000));
				check(body.minutes + body.questions > 0);
				db.prepare("UPDATE subscriptions SET extraMinutes=extraMinutes+?,extraQuestions=extraQuestions+? WHERE account=? AND demo=?")
					.run(body.minutes, body.questions, ...key);
			} else {
				check(!config.admins.includes(email), 403);
				if (op === "block") {
					check(typeof body.blocked === "boolean");
					db.prepare("UPDATE subscriptions SET blocked=? WHERE account=? AND demo=?").run(Number(body.blocked), ...key);
				} else if (op === "remove") {
					check(body.confirm === email);
					check(!row.reserved, 409);
					removeAccount(row.account);
				} else if (op === "email") {
					const next = typeof body.next === "string" ? body.next.toLowerCase().trim() : "";
					check(next.length <= 254 && (/^[a-z0-9_+.-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/).test(next));
					check(!config.admins.includes(next), 403);
					// Never transfer another user's invitations or media by changing a login.
					for (const identity of [ row.account, accounts.owner(next) ]) {
						check(!db.prepare(own + " LIMIT 1").get(identity) &&
							!db.prepare("SELECT 1 FROM saved_events WHERE account=? LIMIT 1").get(identity), 409);
					}
					check(!read(next) && !byEmail.get(accounts.owner(next), 1 - demo) && !row.reserved, 409);
					revoke(next);
					db.prepare("UPDATE subscriptions SET account=? WHERE account=? AND demo=?").run(accounts.owner(next), ...key);
				} else check(op === "logout");
				revoke(email);
			}
		});
		aggregate = null;
		return {};
	}
	router.post("/admin", limit, async(req, res, next) => {
		try {
			const origin = req.get("Origin");
			check(req.is("application/json") && req.get("X-Sozvon-Admin") === "1" &&
				(config.adminOrigin ? origin === config.adminOrigin : config.allowedOrigins.includes(origin)), 403);
			const email = accounts.account(req);
			check(email, 401);
			check(config.admins.includes(email), 403);
			const { op, metric, period } = req.body;
			if (op === "session") return res.json({ email, node: !!config.monitoring.node });
			const fresh = req.body.fresh === true;
			if (op === "now") return res.json(await monitor.snapshot(fresh, true));
			if ([ "overview", "activity" ].includes(op)) return res.json(await history(op, metric, period, fresh));
			if (op === "users") return res.json(list(req.body));
			if (op === "sweep") await recordings.purgeExpired();
			if ([ "storage", "sweep" ].includes(op)) return res.json(recordings.counts());
			res.json(await manage(op, req.body));
		} catch (error) {
			next(error);
		}
	});
}
