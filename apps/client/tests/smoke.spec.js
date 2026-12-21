import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

test("SFU and P2P reuse the local profile without sending preferences to the token API", async({ page }) => {
	const identity = randomUUID();
	const settings = {
		displayName: "Local preference", avatarColor: "#234abc", language: "en", masterVolume: 0.7,
		usersVolumes: { [randomUUID()]: 0.3 }, cameraQuality: 2, chatWidth: 377, participantsPanelHeight: 141,
	};
	const log = [];
	page.on("console", (message) => log.push(message.text()));
	await page.goto("/");
	await page.evaluate(({ identity, settings }) => {
		localStorage.setItem("user", identity);
		localStorage.setItem("settings", JSON.stringify(settings));
	}, { identity, settings });
	await page.route("**/room/token/**", (route) => route.fulfill({
		headers: { "Access-Control-Allow-Origin": "*" }, json: { error: "fixture-stop-before-media" },
	}));
	for (const url of [ "/" + randomUUID(), "/p2p/" + randomUUID() ]) {
		const token = page.waitForRequest((req) => req.method() === "POST" && req.url().includes("/room/token/"));
		await page.goto(url);
		const request = await token;
		expect(request.postDataJSON()).toEqual({ identity });
		await page.waitForURL((u) => u.pathname === "/");
		expect(await page.evaluate(() => localStorage.getItem("user"))).toBe(identity);
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("settings")))).toEqual(settings);
	}
	for (const value of [ identity, "fixture-stop-before-media" ]) expect(log.join("\n")).not.toContain(value);
});

test("home renders and toggles P2P with keyboard and pointer", async({ page }, testInfo) => {
	const errors = []; page.on("pageerror", (error) => errors.push(error.message));
	await page.goto("/");
	await expect(page).toHaveTitle(`sozvon ${process.env.VERSION || "local"}`);
	await expect(page.getByRole("button", { name: /Create meeting|Создать/ })).toBeVisible();
	await expect(page.locator("body")).toHaveCSS("background-color", "rgb(14, 17, 20)");
	const toggle = page.getByRole("switch", { name: "P2P" });
	await expect(toggle).toHaveAttribute("aria-checked", "false");
	await toggle.click(); await expect(toggle).toHaveAttribute("aria-checked", "true");
	await toggle.press("Space"); await expect(toggle).toHaveAttribute("aria-checked", "false");
	await page.screenshot({ path: testInfo.outputPath("home.png"), fullPage: true });
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(page.getByRole("button").first()).toBeVisible();
	await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
	expect(errors).toEqual([]);
});
