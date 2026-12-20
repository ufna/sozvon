import { spawn } from "node:child_process";

const samplesPerSecond = 16000;
const bytesPerSecond = samplesPerSecond * 2;
const secondsPerChunk = 30;
const bytesPerChunk = secondsPerChunk * bytesPerSecond;

// Trim the near-silent edges of muted mic tracks, retaining a quarter-second
// on either side of speech. Leave pauses inside an excerpt intact.
export function speechExcerpt(pcm, start) {
	let left = 0, right = pcm.length;
	while (left < right && Math.abs(pcm.readInt16LE(left)) <= 8) left += 2;
	if (left === right) return null;
	while (right > left && Math.abs(pcm.readInt16LE(right - 2)) <= 8) right -= 2;
	left = Math.max(0, left - bytesPerSecond / 4);
	right = Math.min(pcm.length, right + bytesPerSecond / 4);
	const size = right - left;
	// Each Responses request contains a standalone little-endian PCM WAV.
	const wav = Buffer.allocUnsafe(44 + size);
	wav.write("RIFF", 0);
	wav.writeUInt32LE(36 + size, 4);
	wav.write("WAVEfmt ", 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(samplesPerSecond, 24);
	wav.writeUInt32LE(bytesPerSecond, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write("data", 36);
	wav.writeUInt32LE(size, 40);
	pcm.copy(wav, 44, left, right);
	return { at: start + Math.floor(left / bytesPerSecond), wav, end: start + pcm.length / bytesPerSecond };
}

// Decode only the allowed part once. The pipe applies backpressure while a
// provider request is in flight, so even long recordings use bounded memory.
export async function* audioExcerpts(file, duration) {
	const proc = spawn("ffmpeg", [ "-nostdin",
		"-v",
		"error",
		"-i",
		file,
		"-t",
		String(duration),
		"-vn",
		"-ac",
		"1",
		"-ar",
		String(samplesPerSecond),
		"-f",
		"s16le",
		"pipe:1" ], { stdio: [ "ignore", "pipe", "ignore" ] });
	const finished = new Promise((resolve) => {
		proc.once("error", () => resolve(false));
		proc.once("close", (code) => resolve(code === 0));
	});
	const buffer = Buffer.allocUnsafe(bytesPerChunk);
	let size = 0, at = 0;
	try {
		for await (const data of proc.stdout) {
			let offset = 0;
			while (offset < data.length) {
				const bytes = data.copy(buffer, size, offset);
				size += bytes;
				offset += bytes;
				if (size === bytesPerChunk) {
					const excerpt = speechExcerpt(buffer, at);
					if (excerpt) yield excerpt;
					size = 0;
					at += secondsPerChunk;
				}
			}
		}
		if (!await finished) throw new Error("Audio decoding failed");
		if (size > 0) {
			const excerpt = speechExcerpt(buffer.subarray(0, size), at);
			if (excerpt) yield excerpt;
		}
	} finally {
		if (proc.exitCode === null) proc.kill();
		await finished;
	}
}
