import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { createRecorder } from "../src/services/recording.js";
import { stageRecordings } from "../src/services/stage-recordings.js";

function archive(t) {
	const db = new DatabaseSync(":memory:");
	t.after(() => db.close());
	t.mock.timers.enable({ apis: [ "setInterval" ] });
	db.exec(`CREATE TABLE events (body TEXT);
		CREATE TABLE subscriptions (reserved TEXT);
		INSERT INTO subscriptions VALUES('pending')`);
	stageRecordings(db, {}, {}, true);
	const insert = (id, state, expiresAt) => db.prepare("INSERT INTO recordings VALUES(?,?,?,?,?,?)")
		.run(id, "event", state, 1, JSON.stringify({ id, expiresAt }), JSON.stringify({ summary: "Test" }));
	return { db, insert };
}

test("startup clears overdue files, AI answers and abandoned work without touching later takes", async(t) => {
	const { db, insert } = archive(t);
	const directory = mkdtempSync(join(tmpdir(), "sozvon-retention-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const recorder = createRecorder({ liveKit: { serverUrl: "http://localhost", key: "test", secret: "test" }, stage: { directory } });
	const expired = Date.now() - 1;
	for (const state of [ "ready", "pending", "failed" ]) insert(state, state, expired);
	insert("later", "ready", Date.now() + 3600000);
	insert("live", "recording");
	db.exec("INSERT INTO recording_answers VALUES('ready','question','answer')");
	for (const name of [ "ready.mp4", "ready.m4a", "pending.ogg", "failed.mp4", "later.mp4", "live.ogg" ]) {
		writeFileSync(join(directory, name), "data");
	}
	const finish = t.mock.method(recorder, "finish", () => {});
	const service = stageRecordings(db, recorder, {}, true);
	service.monitor(() => {});
	for (let tries = 0; tries < 100 && db.prepare("SELECT COUNT(*) AS n FROM recordings").get().n > 2; tries++) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	assert.equal(finish.mock.callCount(), 0);
	assert.equal(db.prepare("SELECT reserved FROM subscriptions").get().reserved, null);
	assert.equal(db.prepare("SELECT COUNT(*) AS n FROM recordings").get().n, 2);
	assert.equal(db.prepare("SELECT COUNT(*) AS n FROM recording_answers").get().n, 0);
	assert.deepEqual(readdirSync(directory).sort(), [ ".sozvon-volume", "later.mp4", "live.ogg" ]);
	assert.equal(service.active("event").id, "live");
	assert.equal(service.list("event", true)[0].id, "later");
});

test("an expired clip stays inaccessible during a filesystem failure and is retried", async(t) => {
	const { db, insert } = archive(t);
	let now = Date.now();
	t.mock.method(Date, "now", () => now);
	insert("old", "ready", now + 100);
	let attempts = 0;
	const recorder = { async erase() {
		if (!attempts++) throw new Error("Temporary filesystem failure");
	} };
	const service = stageRecordings(db, recorder, {}, true);
	service.monitor(() => {});
	assert.ok(service.get("event", "old", false));
	now += 100;
	t.mock.timers.tick(15000);
	await setImmediate();
	assert.equal(attempts, 1);
	assert.equal(service.get("event", "old", true), null);
	assert.equal(service.status("event", false).hasRecordings, false);
	t.mock.timers.tick(15000);
	await setImmediate();
	assert.equal(attempts, 2);
	assert.equal(db.prepare("SELECT COUNT(*) AS n FROM recordings").get().n, 0);
});

test("losing the storage mount keeps the private row for a later deletion attempt", async(t) => {
	const { db, insert } = archive(t);
	const directory = mkdtempSync(join(tmpdir(), "sozvon-volume-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const config = { liveKit: { serverUrl: "http://localhost", key: "test", secret: "test" }, stage: { directory } };
	insert("first", "ready", 0);
	insert("second", "ready", 0);
	writeFileSync(join(directory, "first.mp4"), "data");
	writeFileSync(join(directory, "second.mp4"), "data");
	const recordings = stageRecordings(db, createRecorder(config), {}, true);
	await recordings.erase("first");
	const marker = join(directory, ".sozvon-volume");
	rmSync(marker);
	const restarted = stageRecordings(db, createRecorder(config), {}, true);
	await assert.rejects(restarted.erase("second"));
	assert.equal(db.prepare("SELECT count(*) n FROM recordings").get().n, 1);
	writeFileSync(marker, db.prepare("SELECT id FROM recording_volume").get().id);
	await restarted.erase("second");
	assert.equal(db.prepare("SELECT count(*) n FROM recordings").get().n, 0);
});

test("an unmarked empty mount cannot claim an interrupted legacy recording", async(t) => {
	const { db, insert } = archive(t);
	const directory = mkdtempSync(join(tmpdir(), "sozvon-upgrade-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const config = { liveKit: { serverUrl: "http://localhost", key: "test", secret: "test" }, stage: { directory } };
	insert("interrupted", "failed", 0);
	const recordings = stageRecordings(db, createRecorder(config), {}, true);
	await assert.rejects(recordings.erase("interrupted"), /Cannot verify/);
	assert.equal(db.prepare("SELECT count(*) n FROM recordings").get().n, 1);
	assert.deepEqual(readdirSync(directory), []);
	writeFileSync(join(directory, "interrupted.ogg"), "restored");
	await recordings.erase("interrupted");
	assert.equal(db.prepare("SELECT count(*) n FROM recordings").get().n, 0);
});
