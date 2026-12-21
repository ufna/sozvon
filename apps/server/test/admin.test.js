import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

process.env.LIVE_SECRET = "L".repeat(64);
process.env.SIGNALING_SECRET = "S".repeat(64);
const { createConfig } = await import("../src/config.js");
const { createApp } = await import("../src/app.js");
const { createHistory, createMonitoring } = await import("../src/services/monitoring.js");
const { stagePlans } = await import("../src/services/stage-plans.js");

const admin = "owner@example.test", email = "test@example.test";
const origin = "https://app.example.test";
const env = { LIVE_SECRET: process.env.LIVE_SECRET, SIGNALING_SECRET: process.env.SIGNALING_SECRET, STAGE_PUBLIC_TRIAL: "true",
	ADMIN_EMAILS: admin, ALLOWED_ORIGINS: origin };

async function fixture(t, options = {}) {
	const dir = mkdtempSync(join(tmpdir(), "admin-sozvon-"));
	const config = createConfig({ ...env, STAGE_DB: join(dir, "accounts.sqlite"), ...options });
	let code;
	const erased = [];
	const server = createApp(config, {
		mailer: { async sendMail({ text }) {
			code = text.match(/\d{6}/)[0];
		} },
		media: { async listRooms() {
			return [ { name: "private-name", numParticipants: 3 } ];
		} },
		recorder: { async erase(id) {
			erased.push(id);
		} },
	}).listen(0, "127.0.0.1");
	await once(server, "listening");
	const db = new DatabaseSync(config.stage.database);
	t.after(() => {
		db.close();
		server.close();
		rmSync(dir, { recursive: true, force: true });
	});
	const url = "http://127.0.0.1:" + server.address().port + "/room/stage/";
	function send(path, body, cookie = "", extra = {}) {
		return fetch(url + path, { method: "POST", headers: { "content-type": "application/json", origin, cookie, ...extra }, body: JSON.stringify(body) });
	}
	async function login(address) {
		assert.equal((await send("account/request", { email: address })).status, 200);
		const result = await send("account/verify", { email: address, code });
		assert.equal(result.status, 200);
		return result.headers.get("set-cookie").split(";")[0];
	}
	const cookie = await login(admin);
	async function manage(op, data = {}, status = 200, session = cookie) {
		const response = await send("admin", { op, ...data }, session, { "X-Sozvon-Admin": "1" });
		assert.equal(response.status, status, op);
		assert.match(response.headers.get("cache-control"), /no-store/);
		return response.json();
	}
	return { db, cookie, send, login, erased, manage };
}

test("admin is opt-in and disabled with a shared test inbox", async(t) => {
	for (const opt of [ { ADMIN_EMAILS: "" }, { DEV_MODE: "true", STAGE_MAILPIT: "true" } ]) {
		const { send, cookie } = await fixture(t, opt);
		assert.equal((await send("admin", { op: "users" }, cookie, { "X-Sozvon-Admin": "1" })).status, 404);
	}
});
test("admin requires the existing allowlisted session, exact origin and explicit JSON requests", async(t) => {
	const { send, manage, login, cookie } = await fixture(t);
	assert.equal((await send("admin", { op: "users" }, cookie)).status, 403);
	assert.equal((await send("admin", { op: "users" }, cookie, { origin: "", "X-Sozvon-Admin": "1" })).status, 403);
	await manage("users", {}, 401, "");
	await manage("users", {}, 403, await login(email));
	assert.equal((await manage("session")).email, admin);
	const snapshot = await manage("now");
	assert.deepEqual(snapshot.people, { sfu: 3, stage: 0, p2p: 0 });
	assert.ok(!JSON.stringify(snapshot).includes("private-name"));
	assert.deepEqual(await manage("overview"), { status: "unconfigured" });
	await manage("profile", { email: "mailpit:" + email }, 400);
});

test("a private admin origin excludes the ordinary site even for a verified admin", async(t) => {
	const privateSite = "https://internal.example.test:8443";
	const { send, cookie } = await fixture(t, { ADMIN_ORIGIN: privateSite });
	const headers = { "X-Sozvon-Admin": "1" };
	assert.equal((await send("admin", { op: "session" }, cookie, headers)).status, 403);
	assert.equal((await send("admin", { op: "session" }, cookie, { ...headers, origin: privateSite })).status, 200);
	assert.throws(() => createConfig({ ...env, ADMIN_ORIGIN: privateSite + "/" }), /ADMIN_ORIGIN/);
});

test("plan, credit, block, revoke, edit and delete affect the intended subscriber", async(t) => {
	const { send, manage, login, db } = await fixture(t);
	const session = await login(email);
	await send("account/trial", { action: "activate", email, plan: "trial" }, session);
	const page = await manage("users", { search: "TEST@", plan: "trial", access: "active" });
	assert.equal(page.total, 1);
	assert.equal(page.rows[0].email, email);
	const end = Date.now() + 100000000;
	await manage("plan", { email, plan: "pro" });
	await manage("extend", { email, end });
	await manage("add", { email, minutes: -1, questions: 1 }, 400);
	await manage("add", { email, minutes: 25, questions: 2 });
	const { subscription } = await (await send("options", {}, session)).json();
	assert.equal(subscription.until, end);
	assert.equal(subscription.minutesLeft, 1225);
	assert.equal(subscription.questionsLeft, 102);
	await manage("block", { email, blocked: true });
	assert.equal((await (await send("options", {}, session)).json()).email, undefined);
	assert.equal((await manage("profile", { email })).blocked, true);
	assert.equal((await manage("users", { access: "blocked" })).total, 1);
	await manage("block", { email, blocked: false });
	await manage("logout", { email });
	await manage("email", { email, next: admin }, 403);
	const next = "new@example.test";
	await manage("email", { email, next });
	await manage("profile", { email }, 404);
	await manage("remove", { email: next, confirm: email }, 400);
	await manage("remove", { email: next, confirm: next });
	assert.equal(db.prepare("SELECT count(*) n FROM subscriptions").get().n, 0);
});

test("blind cleanup does not expose media, erase live work or remove a different owner's data", async(t) => {
	const { db, manage, erased } = await fixture(t);
	db.prepare("INSERT INTO subscriptions(account,demo,expires) VALUES(?,0,?)").run(email, Date.now() + 86400000);
	db.prepare("INSERT INTO ownership VALUES('sensitive-room',?)").run(email);
	for (const [ id, event, state ] of [ [ "complete", "sensitive-room", "ready" ], [ "busy", "sensitive-room", "pending" ], [ "live", "sensitive-room", "recording" ], [ "other", "another-room", "ready" ] ]) {
		db.prepare("INSERT INTO recordings VALUES(?,?,?,?,?,?)").run(id, event, state, 0, JSON.stringify({ id, capture: "sensitive-file" }), '{"transcript":"private data"}');
	}
	db.exec("INSERT INTO recording_answers VALUES('complete','question','answer')");
	for (const op of [ "profile", "users", "storage" ]) assert.doesNotMatch(JSON.stringify(await manage(op, { email })), /sensitive|private data|transcript|capture/);
	await manage("file", { email }, 400);
	await manage("email", { email, next: "another@example.test" }, 409);
	await manage("remove", { email, confirm: email }, 409);
	await manage("purge", { email }, 400);
	await manage("purge", { email, confirm: email });
	assert.deepEqual(erased, [ "complete" ]);
	assert.equal(db.prepare("SELECT count(*) n FROM recording_answers").get().n, 0);
	assert.equal(db.prepare("SELECT count(*) n FROM recordings").get().n, 3);
	db.prepare("INSERT INTO subscriptions(account,demo,expires) VALUES(?,1,?)").run(email, Date.now());
	await manage("purge", { email, confirm: email }, 409);
});

test("the exporter exposes fixed aggregates only, with no identity labels", async(t) => {
	assert.throws(() => createConfig({ ...env, METRICS_PORT: "9101", METRICS_BIND: "0.0.0.0" }), /METRICS_TOKEN/);
	const token = "A".repeat(40);
	const monitor = createMonitoring({ port: "0", bind: "127.0.0.1", scrapeToken: token }, { listRooms: async() => [
		{ name: "stage-secret", numParticipants: 4 }, { name: email, numParticipants: 1 },
	] });
	monitor.attachP2P(new Map([ [ "not-public", new Map([ [ "a", {} ], [ "b", {} ] ]) ] ]));
	const server = monitor.listen();
	await once(server, "listening");
	t.after(() => server.close());
	const url = "http://127.0.0.1:" + server.address().port;
	assert.equal((await fetch(url + "/metrics")).status, 401);
	const text = await (await fetch(url + "/metrics", { headers: { Authorization: "Bearer " + token } })).text();
	assert.match(text, /sozvon_rooms\{format="p2p"\} 1/);
	assert.match(text, /sozvon_connections\{format="stage"\} 4/);
	assert.doesNotMatch(text, /stage-secret|example\.test|not-public|127\.0\.0\.1|room_id/);
});

test("separate recording and signaling processes share only live totals and count each call once", async(t) => {
	const options = { port: "0", bind: "127.0.0.1" };
	let members = 3;
	const main = createMonitoring(options, { listRooms: async() => [ { name: "private", numParticipants: members }, { name: "empty", numParticipants: 0 } ] });
	main.attachP2P(new Map([ [ "hidden", new Set([ 1, 2 ]) ] ]));
	const server = main.listen();
	await once(server, "listening");
	t.after(() => server.close());
	const stage = createMonitoring({ ...options, callsPort: server.address().port }, {});
	stage.attachStorage(() => ({ ready: 4 }));
	const secondary = stage.listen();
	await once(secondary, "listening");
	t.after(() => secondary.close());
	const current = await stage.snapshot();
	assert.deepEqual(current.people, { sfu: 3, stage: 0, p2p: 2 });
	assert.equal(current.takes.ready, 4);
	members = 1;
	const fresh = await stage.snapshot(true);
	assert.deepEqual(fresh.open, { sfu: 1, stage: 0, p2p: 1 });
	assert.deepEqual(fresh.rooms, { sfu: 0, stage: 0, p2p: 1 });
	assert.equal(fresh.people.sfu, 1);
	const metrics = await (await fetch("http://127.0.0.1:" + secondary.address().port + "/metrics")).text();
	assert.match(metrics, /sozvon_recordings\{state="ready"\} 4/);
	assert.doesNotMatch(metrics, /^sozvon_(calls|connections|rooms|participant|sfu)/m);
});

test("history issues bounded cached requests and returns no labels or upstream response text", async(t) => {
	let requests = 0;
	const fake = createServer(async(req, res) => {
		requests++;
		let input = "";
		for await (const chunk of req) input += chunk;
		const params = new URLSearchParams(input);
		assert.equal(req.url, "/api/v1/query_range");
		assert.match(params.get("query"), /sozvon_calls_total/);
		const values = [ [ Number(params.get("start")), "20" ] ];
		res.end(JSON.stringify({ status: "success", data: { resultType: "matrix", result: [ { metric: { format: "sfu", instance: "private" }, values } ] } }));
	}).listen(0, "127.0.0.1");
	await once(fake, "listening");
	t.after(() => fake.close());
	const history = createHistory({ url: "http://127.0.0.1:" + fake.address().port, job: "test", node: "", nodeJob: "node" });
	assert.deepEqual(await history("overview", "custom", 7), { status: "unconfigured" });
	const result = await history("overview", "calls", 7);
	assert.equal(result.series.length, 7);
	assert.equal(result.series[0].sfu, 20);
	assert.ok(!JSON.stringify(result).includes("private"));
	await history("overview", "calls", 7);
	assert.equal(requests, 1);
	await history("overview", "calls", 7, true);
	assert.equal(requests, 2);
});

test("extending the plan during a failed answer refunds the reserved question", async(t) => {
	const db = new DatabaseSync(":memory:");
	t.after(() => db.close());
	db.exec("CREATE TABLE ownership(event TEXT,email TEXT); INSERT INTO ownership VALUES('meeting','owner')");
	const billing = stagePlans(db, false, true);
	billing.change("owner", "activate", "trial");
	await assert.rejects(billing.ask("meeting", async() => {
		db.exec("UPDATE subscriptions SET expires=expires+86400000");
		throw new Error("provider unavailable");
	}));
	assert.equal(billing.subscription("owner").questionsLeft, 5);
});
