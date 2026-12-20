import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { makeNotes, openAIResponse } from "../src/services/recording.js";
import { speechExcerpt } from "../src/services/recording-audio.js";

test("muted input stays local and quiet speech keeps its original time", () => {
	const pcm = Buffer.alloc(32000 * 30);
	assert.equal(speechExcerpt(pcm, 30), null);
	pcm.writeInt16LE(-16, 32000 * 9);
	const { at, wav } = speechExcerpt(pcm, 30);
	assert.equal(at, 38);
	assert.equal(wav.toString("ascii", 0, 4), "RIFF");
	assert.equal(wav.readUInt32LE(4) + 8, wav.length);
	assert.equal(wav.readUInt32LE(24), 16000);
	assert.equal(wav.readUInt32LE(40), 16002);
	assert.equal(wav.readInt16LE(8044), -16);
});

test("decode once, skip muted chunks, clip at quota and retain a partial final chunk", async(t) => {
	if (spawnSync("ffmpeg", [ "-version" ]).status !== 0) return t.skip("Requires FFmpeg");
	const directory = mkdtempSync(join(tmpdir(), "sozvon-audio-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const source = join(directory, "test.ogg");
	execFileSync("ffmpeg", [ "-v",
		"error",
		"-f",
		"lavfi",
		"-i",
		"sine=frequency=300:duration=66",
		"-af",
		"volume=enable='lt(t,31)':volume=0",
		"-c:a",
		"libopus",
		source ]);
	const sizes = [];
	const ask = async(options, instructions, content) => {
		if (content[0].type === "input_text") return "Notes";
		const wav = Buffer.from(content[0].input_audio.data, "base64");
		assert.equal(wav.readUInt32LE(40) + 44, wav.length);
		sizes.push(wav.length);
		return "Speech";
	};
	const notes = await makeNotes(source, {}, ask, 1);
	assert.equal(notes.minutes, 1);
	assert.ok(notes.truncated);
	assert.equal(notes.transcript.length, 1);
	assert.equal(notes.transcript[0].at, 30);
	const values = [];
	const all = await makeNotes(source, {}, ask, 2, (n) => values.push(n));
	assert.deepEqual(values, [ 45, 90, 100 ]);
	assert.equal(all.minutes, 2);
	assert.equal(all.truncated, false);
	assert.deepEqual(all.transcript.map((row) => row.at), [ 30, 60 ]);
	assert.equal(sizes.length, 3);
	assert.ok(sizes[2] <= 6 * 32000 + 44);
	let sent = 0;
	const partial = await makeNotes(source, {}, async(options, instructions, content) => {
		if (content[0].type === "input_text") return "Partial notes";
		if (++sent === 2) throw new Error("Persistent gateway failure");
		return "First part";
	});
	assert.equal(partial.interruptedAt, 60);
	assert.equal(partial.minutes, 1);
	assert.equal(partial.summary, "Partial notes");
	assert.deepEqual(partial.transcript, [ { at: 30, text: "First part" } ]);
	await assert.rejects(makeNotes(source, {}, async() => {
		throw new Error("Provider unavailable");
	}), /Provider unavailable/);
});

test("OpenAI uses low effort on Astra and retries only short explicit throttles or unavailability", async() => {
	const options = { model: "gpt-6.3-astra", key: "test" };
	const input = [ { type: "input_text", text: "Sample" } ];
	const delays = [];
	const responses = [ 502, 429, 200 ];
	const send = async(url, opts) => {
		assert.equal(url, "https://api.rout.im/v1/responses");
		assert.equal(opts.redirect, "error");
		const body = JSON.parse(opts.body);
		assert.deepEqual(body.reasoning, { effort: "low" });
		assert.equal(body.store, false);
		assert.deepEqual(body.input[0].content, input);
		const status = responses.shift();
		if (status !== 200) return new Response(null, { status, headers: { "Retry-After": "3" } });
		return Response.json({ output: [ { content: [ { type: "output_text", text: "Confirmed" } ] } ] });
	};
	const answer = await openAIResponse(options, "Notes", input, send, (n) => delays.push(n));
	assert.equal(answer, "Confirmed");
	assert.deepEqual(delays, [ 3000, 3000 ]);
	responses.push(403, 429);
	await assert.rejects(openAIResponse(options, "Notes", input, send, (n) => delays.push(n)), /unavailable/);
	assert.deepEqual(responses, [ 429 ]);
	responses.push(503, 504, 200);
	await assert.rejects(openAIResponse(options, "Notes", input, send, (n) => delays.push(n)), /unavailable/);
	assert.deepEqual(responses, [ 200 ]);
});

test("audio retries only the interrupted excerpt, allowing recovery between gateway failures", async() => {
	const attempts = [], delays = [];
	const content = [ { type: "input_audio", input_audio: { format: "wav", data: "test" } } ];
	const send = async(url, opts) => {
		attempts.push(opts.body);
		if (attempts.length < 3) return new Response(null, { status: 502 });
		return Response.json({ output: [ { content: [ { type: "output_text", text: "Recovered" } ] } ] });
	};
	const answer = await openAIResponse({ model: "gpt-6.3-astra", key: "test" }, "Transcribe", content, send, (n) => delays.push(n));
	assert.equal(answer, "Recovered");
	assert.deepEqual(delays, [ 3000, 15000 ]);
	assert.equal(new Set(attempts).size, 1);
});
