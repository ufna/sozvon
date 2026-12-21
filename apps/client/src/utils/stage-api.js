import appConfig from "@/config.js";

export const credential = (id) => "stage.key." + id;
export const isAdminPage = (/^\/admin\/?$/).test(location.pathname);
// A private panel must never send sign-in codes or sessions to the public API.
const base = isAdminPage && !appConfig.devMode && new URL(appConfig.serverUrl, location.href).origin !== location.origin ? "/" : appConfig.serverUrl;
const stageUrl = new URL(base + "room/stage/", location.href);
// Keep the session cookie same-site for either local development address.
const loopback = [ "127.0.0.1", "localhost" ];
if (appConfig.devMode && loopback.includes(location.hostname) && loopback.includes(stageUrl.hostname)) stageUrl.hostname = location.hostname;

export async function api(id, op, data = {}) {
	const secret = id && localStorage.getItem(credential(id));
	const res = await fetch(stageUrl.href + (id ? id + "/" : "") + op, {
		method: "POST", credentials: "include", keepalive: op === "leave", headers: { "Content-Type": "application/json", ...(op === "admin" && { "X-Sozvon-Admin": "1" }), ...(secret && { Authorization: "Bearer " + secret }) },
		body: JSON.stringify(data),
	});
	if (!res.ok) {
		// Chromium can leave the initial 401 pending while the body is unread.
		// Consume the response without showing provider details to the user.
		await res.text().catch(() => null);
		throw new Error(String(res.status));
	}
	return op === "file" ? res.blob() : res.json();
}
