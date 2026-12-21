import { createHash, createHmac, randomBytes, randomInt } from "node:crypto";

import { rateLimit } from "express-rate-limit";
import nodemailer from "nodemailer";

import { stagePlans } from "./stage-plans.js";

const digest = (v) => createHash("sha256").update(v).digest("hex");
const cookie = "sozvon_pro";
const lifetime = 30 * 86400000;

class DeliveryError extends Error {}

export function stageMailer({ resendKey, smtp, from }, request = fetch) {
	if (!from) return null;
	if (!resendKey) return smtp ? nodemailer.createTransport(smtp, { disableFileAccess: true, disableUrlAccess: true }) : null;

	// Do not fall back to a test mailbox when the configured provider rejects a code.
	return {
		async sendMail({ to, subject, text }) {
			const res = await request("https://api.resend.com/emails", {
				method: "POST",
				headers: { Authorization: "Bearer " + resendKey, "Content-Type": "application/json" },
				body: JSON.stringify({ from, to: [ to ], subject, text }),
				redirect: "error", signal: AbortSignal.timeout(12000),
			});
			const result = await res.json().catch(() => null);
			if (!res.ok || !result?.id) {
				// Keep provider response bodies, recipients and credentials out of logs.
				const reason = (/^[a-z_]{1,48}$/).test(result?.name || "") ? " " + result.name : "";
				throw new DeliveryError("Email delivery failed (Resend " + res.status + reason + ")");
			}
		},
	};
}

export function stageAccounts(db, router, config, mailer) {
	const { from, localMail, demoBilling, publicTrial } = config.stage;
	const transport = mailer || stageMailer(config.stage);
	const enabled = !!transport;
	// Mailpit is shared. Its codes, sessions and ownership must stay inside the test environment.
	const scope = localMail ? "mailpit:" : "email:";
	const owner = (email) => localMail ? scope + email : email;
	const sessionHash = (value) => digest(scope + value);
	const proof = (email, code) => createHmac("sha256", config.signalingSecret).update(scope + email + "\n" + code).digest("hex");
	const flags = { httpOnly: true, sameSite: "lax", secure: !config.devMode, path: "/room/stage" };
	db.exec("CREATE TABLE IF NOT EXISTS login_codes (email TEXT PRIMARY KEY, proof TEXT, expires INTEGER, attempts INTEGER);" +
		"CREATE TABLE IF NOT EXISTS login_sessions (hash TEXT PRIMARY KEY, email TEXT, expires INTEGER);" +
		"CREATE TABLE IF NOT EXISTS ownership (event TEXT PRIMARY KEY, email TEXT);" +
		"CREATE INDEX IF NOT EXISTS account_events ON ownership(email);" +
		"CREATE TABLE IF NOT EXISTS saved_events (account TEXT, event TEXT, added INTEGER NOT NULL, PRIMARY KEY(account,event));");
	const token = (req) => sessionHash(req.headers.cookie?.match(/(?:^|;\s*)sozvon_pro=([a-f0-9]{64})(?:;|$)/)?.[1] || "");
	function account(req) {
		const email = db.prepare("SELECT email FROM login_sessions WHERE hash=? AND expires>?").get(token(req), Date.now())?.email;
		return email && !billing.blocked(owner(email)) ? email : undefined;
	}
	function history(email) {
		const key = owner(email);
		return db.prepare(`WITH recent AS (
			SELECT event, NULL AS added FROM ownership WHERE email=?
			UNION ALL SELECT event, added FROM saved_events WHERE account=?
		)
		SELECT id, json_extract(body,'$.title') AS title FROM recent JOIN events ON event=id
		GROUP BY id ORDER BY coalesce(max(added),json_extract(body,'$.created'),0) DESC, events.rowid DESC LIMIT 100`).all(key, key);
	}
	// Saving an invitation only adds a shortcut. It never grants membership or ownership.
	router.post("/account/save", rateLimit({ windowMs: 60000, limit: 30 }), (req, res) => {
		const email = account(req);
		if (!email) return res.status(401).json({});
		const id = req.body?.id;
		if (typeof id !== "string" || !db.prepare("SELECT 1 FROM events WHERE id=?").get(id)) return res.status(404).json({});
		db.prepare("INSERT OR REPLACE INTO saved_events VALUES(?,?,?)").run(owner(email), id, Date.now());
		res.json({ history: history(email) });
	});
	const billing = stagePlans(db, demoBilling, publicTrial);
	const subscription = (email) => billing.subscription(owner(email));
	function profile(email) {
		return { email, history: history(email), subscription: subscription(email) };
	}
	if (demoBilling || publicTrial) {
		router.post(publicTrial ? "/account/trial" : "/account/demo", (req, res) => {
			const email = account(req);
			if (!email) return res.status(401).json({});
			if (req.body?.email !== email) return res.status(409).json({});
			const status = billing.change(owner(email), req.body.action, req.body.plan);
			if (status !== 200) return res.status(status).json({});
			res.json(profile(email));
		});
	}
	const emailOf = (req) => typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
	router.post("/account/request", rateLimit({ windowMs: 600000, limit: 12 }), async(req, res, next) => {
		const email = emailOf(req);
		if (!enabled) return res.sendStatus(503);
		if (billing.blocked(owner(email))) return res.json({ sent: true });
		if (email.length > 254 || !(/^[a-z0-9_+.-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/).test(email)) return res.sendStatus(400);
		const now = Date.now();
		db.prepare("DELETE FROM login_codes WHERE expires<=?").run(now);
		db.prepare("DELETE FROM login_sessions WHERE expires<=?").run(now);
		if (db.prepare("SELECT 1 FROM login_codes WHERE email=? AND expires>?").get(email, now + 540000)) return res.sendStatus(429);
		const code = String(randomInt(1000000)).padStart(6, "0");
		const hash = proof(email, code);
		db.prepare("INSERT OR REPLACE INTO login_codes VALUES(?,?,?,5)").run(email, hash, now + 600000);
		const ru = req.body.lang === "ru";
		try {
			await transport.sendMail({ from, to: email, subject: ru ? "Вход в Sozvon Pro" : "Sign in to Sozvon Pro",
				text: ru ? "Код для входа в Sozvon Pro\n\n" + code + "\n\nОн действует 10 минут. Если вы не запрашивали код, проигнорируйте письмо." :
					"Your Sozvon Pro sign-in code\n\n" + code + "\n\nIt expires in 10 minutes. Ignore this email if you did not request it." });
			res.json({ sent: true });
		} catch (error) {
			db.prepare("DELETE FROM login_codes WHERE email=? AND proof=?").run(email, hash);
			next(error instanceof DeliveryError ? error : new Error("Cannot deliver sign-in email"));
		}
	});
	router.post("/account/verify", rateLimit({ windowMs: 600000, limit: 30 }), (req, res) => {
		const email = emailOf(req);
		const row = db.prepare("SELECT * FROM login_codes WHERE email=? AND expires>? AND attempts>0").get(email, Date.now());
		if (!enabled || !row || billing.blocked(owner(email)) || row.proof !== proof(email, req.body.code)) {
			if (row) db.prepare("UPDATE login_codes SET attempts=attempts-1 WHERE email=?").run(email);
			return res.sendStatus(403);
		}
		const session = randomBytes(32).toString("hex");
		db.prepare("DELETE FROM login_codes WHERE email=?").run(email);
		db.prepare("DELETE FROM login_sessions WHERE hash=?").run(token(req));
		db.prepare("INSERT INTO login_sessions VALUES(?,?,?)").run(sessionHash(session), email, Date.now() + lifetime);
		res.cookie(cookie, session, { ...flags, maxAge: lifetime }).json(profile(email));
	});
	router.post("/account/logout", (req, res) => {
		db.prepare("DELETE FROM login_sessions WHERE hash=?").run(token(req));
		res.clearCookie(cookie, flags).json({});
	});
	return {
		account, enabled, subscription, billing, owner, emailOf,
		canHost(id) {
			return billing.room(id).active;
		},
		profile(req) {
			const email = account(req);
			return { login: enabled, localMail, ...(email ? profile(email) : { history: [] }) };
		},
		attach(id, email) {
			db.prepare("INSERT INTO ownership VALUES(?,?)").run(id, owner(email));
		},
		owns(id, req) {
			const email = account(req);
			return !!email && !!db.prepare("SELECT 1 FROM ownership WHERE event=? AND email=?").get(id, owner(email));
		},
	};
}
