import { timingSafeEqual } from "node:crypto";
import http from "node:http";

import { Counter, Gauge, Histogram, Registry } from "@prometheus-io/client";

const formats = [ "sfu", "p2p", "stage" ];
const counts = () => ({ sfu: 0, p2p: 0, stage: 0 });

// An isolated registry makes the complete set of public metric labels auditable.
// Only finite server-defined values are labels. Never accept a URL or account.
export function createMonitoring(options, media) {
	const registry = new Registry();
	const registers = [ registry ];
	const metric = (Type, name, help, labelNames = []) => new Type({ name: "sozvon_" + name, help, labelNames, registers });
	const active = metric(Gauge, "rooms", "Rooms with at least two connections", [ "format" ]);
	const occupied = metric(Gauge, "occupied_rooms", "Rooms with at least one connection", [ "format" ]);
	const connections = metric(Gauge, "connections", "Current connections", [ "format" ]);
	const starts = metric(Counter, "calls_total", "Observed starts of occupied rooms", [ "format" ]);
	const seconds = metric(Counter, "participant_seconds_total", "Estimated connection seconds in occupied rooms", [ "format" ]);
	const available = options.callsPort ? null : metric(Gauge, "sfu_sample_ok", "Whether the SFU responded to the last sample");
	const requests = metric(Counter, "requests_total", "HTTP responses by status class", [ "code" ]);
	const duration = new Histogram({ name: "sozvon_request_duration_seconds", help: "API response time", registers,
		buckets: [ 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10 ] });
	const deleted = metric(Counter, "recordings_deleted_total", "Recordings removed");
	const answers = metric(Counter, "ai_answers_total", "Completed AI answers");
	const minutes = metric(Counter, "ai_minutes_total", "Minutes of transcription settled");
	const recording = metric(Gauge, "recordings", "Number of takes in each state", [ "state" ]);
	for (const format of options.callsPort ? [] : formats) {
		starts.inc({ format }, 0);
		seconds.inc({ format }, 0);
	}
	for (const code of [ "2xx", "3xx", "4xx", "5xx" ]) requests.inc({ code }, 0);

	let p2p = new Map(), storage, latest, pending, sampling, refreshing;
	const previous = new Map();
	const lastAt = new Map();
	async function collect(fresh) {
		const now = Date.now();
		const rooms = counts(), people = counts(), open = counts();
		const takes = storage?.();
		if (takes) for (const [ state, count ] of Object.entries(takes)) recording.set({ state }, count);
		// In split deployments only the signaling process observes calls.
		// Keep the recording metrics local and never count the same SFU twice.
		if (options.callsPort) {
			try {
				const response = await fetch("http://127.0.0.1:" + options.callsPort + (fresh ? "/calls?fresh=1" : "/calls"), {
					redirect: "error", signal: AbortSignal.timeout(3500),
				});
				if (!response.ok) throw new Error();
				const data = await response.json();
				if (!data.live || Math.abs(now - data.at) > 30000) throw new Error();
				for (const key of formats) {
					if (![ data.rooms[key], data.people[key], data.open[key] ].every(Number.isSafeInteger)) throw new Error();
					open[key] = data.open[key];
					rooms[key] = data.rooms[key];
					people[key] = data.people[key];
				}
				return latest = { at: data.at, live: true, rooms, people, open, takes };
			} catch {
				return latest = { at: now, live: false, rooms: counts(), people: counts(), takes };
			}
		}
		// Dedupe open rooms in memory only. Discard IDs as soon as the room closes.
		function sample(format, members) {
			const seen = new Set();
			const elapsed = Math.min(30, Math.max(0, now - (lastAt.get(format) ?? now)) / 1000);
			for (const [ id, size ] of members) {
				people[format] += size;
				if (size > 0) open[format]++;
				if (size < 2) continue;
				rooms[format]++;
				if (!sampling) continue;
				seen.add(id);
				if (!previous.get(format)?.has(id)) starts.inc({ format });
				else seconds.inc({ format }, size * elapsed);
			}
			lastAt.set(format, now);
			previous.set(format, seen);
			active.set({ format }, rooms[format]);
			occupied.set({ format }, open[format]);
			connections.set({ format }, people[format]);
		}
		sample("p2p", Array.from(p2p, ([ id, peers ]) => [ id, peers.size ]));
		let live = true;
		try {
			const snapshot = await Promise.race([ media.listRooms(), new Promise((_, reject) => {
				setTimeout(reject, 3000).unref();
			}) ]);
			const data = { sfu: [], stage: [] };
			for (const room of snapshot) data[room.name.startsWith("stage-") ? "stage" : "sfu"].push([ room.name, room.numParticipants ]);
			sample("sfu", data.sfu);
			sample("stage", data.stage);
		} catch {
			live = false;
			for (const format of [ "sfu", "stage" ]) {
				previous.delete(format);
				lastAt.delete(format);
				active.remove(format);
				occupied.remove(format);
				connections.remove(format);
				rooms[format] = people[format] = open[format] = null;
			}
		}
		available.set(Number(live));
		return latest = { at: now, live, rooms, people, open, takes };
	}
	function sampleNow(fresh = false) {
		if (pending) {
			// A scheduled read may still be fetching cached signaling totals.
			if (fresh && options.callsPort && !refreshing) return pending.then(() => sampleNow(true));
			return pending;
		}
		refreshing = fresh;
		return pending = collect(fresh).finally(() => {
			pending = null;
		});
	}
	function snapshot(fresh = false, dashboard = false) {
		// Avoid compounding the signaling cache with a second 10s cache.
		if (fresh || (dashboard && options.callsPort)) return sampleNow(fresh);
		if (latest && (sampling || Date.now() - latest.at < 9500)) return latest;
		return sampleNow();
	}
	function listen() {
		if (!options.port) return;
		const expected = Buffer.from("Bearer " + options.scrapeToken);
		const server = http.createServer(async(req, res) => {
			const fresh = req.url === "/calls?fresh=1";
			const calls = (req.url === "/calls" || fresh) && options.bind === "127.0.0.1" && !options.callsPort;
			if (req.method !== "GET" || (!calls && req.url !== "/metrics")) return res.writeHead(404).end();
			const auth = Buffer.from(req.headers.authorization || "");
			if (options.scrapeToken && (auth.length !== expected.length || !timingSafeEqual(auth, expected))) return res.writeHead(401).end();
			try {
				const sample = await snapshot(fresh);
				if (calls) {
					const { at, live, rooms, people, open } = sample;
					return res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
						.end(JSON.stringify({ at, live, rooms, people, open }));
				}
				const body = await registry.metrics();
				res.writeHead(200, { "Content-Type": registry.contentType, "Cache-Control": "no-store" }).end(body);
			} catch {
				res.writeHead(503).end();
			}
		});
		const tick = () => sampleNow().catch(() => {
			latest = null;
		});
		server.once("listening", () => {
			sampling = setInterval(tick, 10000);
			sampling.unref();
			tick();
		});
		const stop = () => {
			clearInterval(sampling);
			sampling = null;
			previous.clear();
			lastAt.clear();
		};
		server.on("error", () => {
			stop();
			console.warn("Prometheus exporter unavailable");
		});
		server.once("close", stop);
		return server.listen(options.port, options.bind);
	}
	return {
		listen, snapshot, deleted, answers, minutes,
		attachP2P(rooms) {
			p2p = rooms;
		},
		attachStorage(read) {
			storage = read;
		},
		observe(req, res, next) {
			const stop = duration.startTimer();
			res.once("finish", () => {
				stop();
				requests.inc({ code: Math.floor(res.statusCode / 100) + "xx" });
			});
			next();
		},
	};
}

// Query only predefined numeric series. Never proxy PromQL, labels, provider
// errors or the configured endpoint to the browser.
export function createHistory(options) {
	const quote = JSON.stringify;
	const job = "job=" + quote(options.job);
	const node = "job=" + quote(options.nodeJob) + ",instance=" + quote(options.node);
	const network = node + ',device!~"lo|veth.*|docker.*|br-.*"';
	const load = {
		latency: "1000 * histogram_quantile(0.95,sum by(le)(rate(sozvon_request_duration_seconds_bucket{" + job + "}[5m])))",
		connections: "sum(sozvon_connections{" + job + "}) and (min(sozvon_sfu_sample_ok{" + job + "}) == 1)",
		...(options.node && {
			cpu: "100 * (1 - avg(rate(node_cpu_seconds_total{" + node + ',mode="idle"}[5m])))',
			ram: "100 * (1 - avg(node_memory_MemAvailable_bytes{" + node + "}) / avg(node_memory_MemTotal_bytes{" + node + "}))",
			net: "sum(rate(node_network_transmit_bytes_total{" + network + "}[5m])) * 8 / 1000000",
			disk: "100 * (1 - avg(node_filesystem_avail_bytes{" + node + ',mountpoint="/",fstype!="rootfs"}) / avg(node_filesystem_size_bytes{' + node + ',mountpoint="/",fstype!="rootfs"}))',
		}),
	};
	const cache = new Map();
	async function query(view, metric, period) {
		const daily = view === "overview";
		const seconds = daily ? period * 86400 : period;
		const step = daily ? 86400 : seconds / 60;
		const end = daily ? Math.floor(Date.now() / (step * 1000)) * step : Math.floor(Date.now() / 1000);
		const start = end - seconds + (daily ? step : 0);
		const expr = daily ? "sum by(format)(increase(sozvon_" + (metric === "calls" ? "calls" : "participant_seconds") +
			"_total{" + job + "}[1d]))" : load[metric];
		const url = new URL(options.url.replace(/\/$/, "") + "/api/v1/query_range");
		const response = await fetch(url, {
			method: "POST", redirect: "error", signal: AbortSignal.timeout(4500),
			headers: options.readToken ? { Authorization: "Bearer " + options.readToken } : {},
			body: new URLSearchParams({ query: expr, start, end, step, limit: 4, timeout: "3s" }),
		});
		if (!response.ok) throw new Error("Metrics unavailable");
		const result = await response.json();
		if (result.status !== "success" || result.data?.resultType !== "matrix") throw new Error("No metrics");
		const series = Array.from({ length: 1 + (end - start) / step }, (_, i) => ({ at: (start + i * step - (daily ? step : 0)) * 1000 }));
		for (const row of result.data.result) {
			const name = daily ? row.metric.format : "value";
			if (daily && !formats.includes(name)) continue;
			for (const [ at, value ] of row.values) {
				const target = series[(at - start) / step];
				if (target && Number.isFinite(Number(value))) target[name] = Number(value);
			}
		}
		return { status: result.data.result.length ? "ok" : "empty", series };
	}
	return async(view, metric, period, fresh = false) => {
		const daily = view === "overview";
		const metrics = daily ? [ "calls", "hours" ] : Object.keys(load);
		if (!options.url || !metrics.includes(metric) || !(daily ? [ 7, 30 ] : [ 3600, 86400, 604800 ]).includes(period)) return { status: "unconfigured" };
		const key = [ daily, metric, period ].join("/");
		if (!fresh && cache.get(key)?.until > Date.now()) return cache.get(key).value;
		const value = query(view, metric, period).catch(() => ({ status: "unavailable" }));
		cache.set(key, { value, until: Date.now() + (daily ? 60000 : 15000) });
		return value;
	};
}
