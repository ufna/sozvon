import dotenv from "dotenv";

dotenv.config({ quiet: true });

export function createConfig(env = process.env) {
	const devMode = env.DEV_MODE === "true";
	const required = (name) => {
		const value = env[name];
		if (!value || value.length < 32) throw new Error(`${name} must contain at least 32 characters`);
		return value;
	};
	const integer = (name, fallback) => {
		const value = Number(env[name] || fallback);
		if (!Number.isSafeInteger(value) || value < 1 || value > 65535) throw new Error(`Invalid ${name}`);
		return value;
	};
	const host = env.HOST || "localhost";
	const liveKitServerUrl = env.LIVEKIT_SERVER_URL || "http://127.0.0.1:7880";
	const publicSocket = env.LIVEKIT_URL || `${devMode ? "ws" : "wss"}://${host}${devMode ? ":7880" : ""}`;
	for (const [ value, protocols ] of [ [ liveKitServerUrl, [ "http:", "https:" ] ], [ publicSocket, [ "ws:", "wss:" ] ] ]) {
		const url = new URL(value);
		if (!protocols.includes(url.protocol) || url.username || url.password) throw new Error("Invalid LiveKit URL");
	}
	if (!devMode && !publicSocket.startsWith("wss://")) throw new Error("Production LiveKit URL must use wss");
	const admins = (env.ADMIN_EMAILS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
	const adminOrigin = env.ADMIN_ORIGIN || "";
	if (adminOrigin && (new URL(adminOrigin).origin !== adminOrigin || !adminOrigin.startsWith("https://"))) throw new Error("Invalid ADMIN_ORIGIN");
	const monitoring = {
		callsPort: env.METRICS_CALLS_PORT ? integer("METRICS_CALLS_PORT") : 0,
		port: env.METRICS_PORT ? integer("METRICS_PORT") : 0,
		bind: env.METRICS_BIND || "127.0.0.1",
		scrapeToken: env.METRICS_TOKEN || "",
		url: env.PROMETHEUS_URL || "",
		readToken: env.PROMETHEUS_TOKEN || "",
		job: env.PROMETHEUS_JOB || "sozvon",
		node: env.PROMETHEUS_NODE_INSTANCE || "",
		nodeJob: env.PROMETHEUS_NODE_JOB || "node",
	};
	if (monitoring.port && (monitoring.scrapeToken || ![ "127.0.0.1", "::1" ].includes(monitoring.bind))) required("METRICS_TOKEN");
	if (monitoring.url) {
		const url = new URL(monitoring.url);
		if (![ "https:", "http:" ].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("Invalid PROMETHEUS_URL");
	}
	return {
		admins, adminOrigin, monitoring,
		stage: {
			database: env.STAGE_DB || "",
			publicTrial: env.STAGE_PUBLIC_TRIAL === "true",
			demoBilling: env.STAGE_PUBLIC_TRIAL !== "true" && devMode && env.BIND_ADDRESS === "127.0.0.1" && env.STAGE_DEMO_BILLING === "true",
			resendKey: env.STAGE_RESEND_API_KEY || "",
			smtp: env.STAGE_SMTP_URL || "",
			from: env.STAGE_MAIL_FROM || (env.STAGE_RESEND_API_KEY ? "Sozvon <noreply@sozvon.now>" : ""),
			localMail: devMode && !env.STAGE_RESEND_API_KEY && env.STAGE_MAILPIT === "true",
			template: env.STAGE_TEMPLATE_URL || "",
			directory: env.STAGE_RECORDINGS || "",
			code: env.STAGE_ACCESS_CODE || "",
			key: env.ROUTIM_API_KEY || "",
			model: env.ROUTIM_MODEL || "gpt-6.3-astra",
			gigaPython: env.STAGE_GIGAAM_PYTHON || "",
			textModel: env.ROUTIM_TEXT_MODEL || "claude-haiku-5-5",
		},
		devMode, host, version: env.VERSION || "local",
		bind: env.BIND_ADDRESS || "127.0.0.1", port: integer("PORT", 4001),
		allowedOrigins: (env.ALLOWED_ORIGINS || "http://localhost:4000,http://127.0.0.1:4000").split(",").map((s) => s.trim()),
		signalingSecret: required("SIGNALING_SECRET"),
		liveKit: { key: env.LIVE_KEY || "devkey", secret: required("LIVE_SECRET"), serverUrl: liveKitServerUrl, publicSocket },
	};
}

export const appConfig = createConfig();
export default appConfig;
