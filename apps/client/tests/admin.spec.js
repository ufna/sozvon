import { expect, test } from "@playwright/test";

const email = "test@example.test";
const formats = { sfu: 20, p2p: 7, stage: 3 };

async function preview(page) {
	await page.route("**/room/stage/admin", (route) => {
		const req = route.request();
		expect(req.method()).toBe("POST");
		expect(req.headers()["x-sozvon-admin"]).toBe("1");
		const { op, period } = req.postDataJSON();
		const series = Array.from({ length: period === 7 ? 7 : 30 }, (_, i) => ({ at: Date.UTC(2026, 1, i + 1), ...formats }));
		const row = { email, plan: "trial", end: Date.UTC(2040, 0, 1), minutes: 30, minutesLeft: 20, questions: 5, questionsLeft: 3 };
		const data = {
			session: { email: "owner@example.test", node: false },
			now: { at: Date.now(), people: formats, open: formats, rooms: formats, live: true },
			overview: { status: "ok", series },
			users: { total: 1, rows: [ row ], counts: [ { plan: "trial", total: 1, active: 1 } ], pageSize: 20 },
			profile: { ...row, sessions: 1, clips: 2 },
			storage: { expired: 0, pending: 0, finished: 2, recording: 0 },
			activity: { status: "unconfigured" },
		}[op];
		return route.fulfill({ json: data, headers: { "Access-Control-Allow-Origin": new URL(page.url()).origin, "Access-Control-Allow-Credentials": "true" } });
	});
	await page.addInitScript(() => localStorage.setItem("admin.lang", "en"));
	await page.goto("/admin");
}

test("admin navigation, ring highlights and locale changes stay inside the dashboard", async({ page }) => {
	await preview(page);
	const legend = page.locator(".legend button");
	await expect(page.locator(".donut strong")).toHaveText("210");
	await legend.nth(1).hover();
	await expect(page.locator(".arc.selected")).toHaveAttribute("data-format", "p2p");
	await expect(page.locator(".donut strong")).toHaveText("49");
	await page.locator("h1").hover();
	await expect(page.locator(".donut strong")).toHaveText("210");
	await legend.last().focus();
	await expect(page.locator(".arc.selected")).toHaveAttribute("data-format", "stage");
	await page.getByRole("button", { name: "Users", exact: true }).click();
	await page.getByText(email).click();
	await expect(page.getByRole("heading", { name: email })).toBeVisible();
	await page.getByRole("button", { name: "Delete materials" }).click();
	await expect(page.getByRole("dialog")).toBeVisible();
	await page.getByRole("button", { name: "Cancel" }).click();
	await page.getByRole("button", { name: "RU", exact: true }).click();
	await expect(page.getByRole("button", { name: "Удалить материалы" })).toBeVisible();
	await page.locator("a.brand").click();
	await expect(page).toHaveURL(/\/admin$/);
	await expect(page.getByRole("heading", { name: "Сейчас в Sozvon" })).toBeVisible();
	expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(email);
	for (const width of [ 320, 390, 768, 1024 ]) {
		await page.setViewportSize({ width, height: 800 });
		for (const key of [ "Обзор", "Нагрузка", "Хранение", "Пользователи" ]) {
			await page.getByRole("navigation").getByRole("button", { name: key }).click();
			await expect(page.locator(".admin-shell")).toBeVisible();
			expect(await page.locator(".admin-shell").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		}
	}
});
test("refresh updates a solo room immediately without clearing the selected period", async({ page }) => {
	await preview(page);
	await page.getByRole("button", { name: "30 days" }).click();
	await expect(page.locator(".donut strong")).toHaveText("900");
	const ops = [];
	await page.route("**/room/stage/admin", (route) => {
		const { op, fresh, period } = route.request().postDataJSON();
		if (!fresh) return route.fallback();
		ops.push([ op, period ]);
		if (op !== "now") return route.fallback();
		const one = { sfu: 1, stage: 0, p2p: 0 };
		return route.fulfill({ json: { at: Date.now(), people: one, open: one, rooms: { ...one, sfu: 0 }, live: true },
			headers: { "Access-Control-Allow-Origin": new URL(page.url()).origin, "Access-Control-Allow-Credentials": "true" } });
	});
	await page.getByRole("button", { name: "Refresh" }).click();
	await expect(page.getByText("Data refreshed")).toBeVisible();
	await expect(page.locator(".kpi .big").first()).toHaveText("1");
	await expect(page.getByText("With 2+ connections — 0")).toBeVisible();
	expect(ops).toContainEqual([ "overview", 30 ]);
	await expect(page.locator(".donut strong")).toHaveText("900");
});

test("the signed-out session check finishes before the admin waits for email", async({ page }) => {
	await page.route("**/room/stage/admin", (route) => route.fulfill({
		status: 401, json: { error: "Admin request declined" },
		headers: { "Access-Control-Allow-Origin": new URL(page.url()).origin, "Access-Control-Allow-Credentials": "true" },
	}));
	const done = page.waitForEvent("requestfinished", (req) => req.method() === "POST" && req.url().endsWith("/room/stage/admin"));
	await page.goto("/admin");
	await expect(page.getByRole("textbox", { name: "Email" })).toBeVisible();
	await done;
	await expect(page.getByRole("navigation")).toHaveCount(0);
});

test("an ordinary verified user gets no admin content", async({ page }) => {
	const ops = [];
	await page.route("**/room/stage/admin", (route) => {
		ops.push(route.request().postDataJSON().op);
		return route.fulfill({ status: 403, json: {}, headers: { "Access-Control-Allow-Origin": new URL(page.url()).origin, "Access-Control-Allow-Credentials": "true" } });
	});
	await page.goto("/admin#users");
	await expect(page.getByText("Admin access denied")).toBeVisible();
	await expect(page.getByRole("navigation")).toHaveCount(0);
	expect(ops.every((op) => op === "session")).toBe(true);
});
