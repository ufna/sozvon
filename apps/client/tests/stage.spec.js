import { execFileSync } from "node:child_process";

import { expect, test } from "@playwright/test";

test.skip(!process.env.TEST_STAGE, "Requires a local stage-enabled API and LiveKit");
const button = (page, name) => page.getByRole("button", { name, exact: true });

const openPro = (page) => page.getByRole("button", { name: /Presentation/ }).click();

async function signIn(page, trial = false) {
	const response = page.waitForResponse((res) => res.url().endsWith("/room/stage/options"));
	await openPro(page);
	const options = await (await response).json();
	test.skip(options.localMail !== true, "Use the local Mailpit pilot for browser tests");
	await expect(page.getByRole("heading", { name: "Sign in to Sozvon Pro" })).toBeVisible();
	await expect(button(page, "Create")).toHaveCount(0);
	await expect(button(page, "Recent meetings")).toHaveCount(0);
	const email = "test-" + crypto.randomUUID().slice(0, 12) + "@sozvon.test";
	await page.getByPlaceholder("Email").fill(email);
	await button(page, "Send code").click();
	const pin = page.getByPlaceholder("Code from email");
	await expect(pin).toBeVisible();
	const inbox = "http://127.0.0.1:8025/api/v1/";
	let id;
	await expect.poll(async() => {
		const { messages } = await (await page.request.get(inbox + "messages")).json();
		id = messages.find((m) => m.To.some((to) => to.Address === email))?.ID;
		return !!id;
	}).toBe(true);
	try {
		const { Text } = await (await page.request.get(inbox + "message/" + id)).json();
		await pin.fill(Text.match(/\b\d{6}\b/)[0]);
		await button(page, "Sign in").click();
		await expect(page.getByText(email, { exact: true })).toBeVisible();
		await expect(button(page, "Create")).toHaveCount(0);
		await expect(button(page, "Start free trial")).toBeVisible();
	} finally {
		await page.request.delete(inbox + "messages", { data: { IDs: [ id ] } });
	}
	if (trial) {
		await button(page, "Start free trial").click();
		await expect(page.getByText(/Trial until/)).toBeVisible();
	} else {
		await page.getByText("Pro", { exact: true }).last().click();
		await button(page, "Get Pro").click();
		await expect(page.getByText("$12", { exact: true })).toBeVisible();
		await button(page, "Confirm test payment").click();
		await expect(page.getByText(/Pro until/)).toBeVisible();
	}
	await expect(button(page, "Create")).toBeVisible();
	return email;
}

test("public pilot offers Trial and email inquiries without a checkout", async({ page }) => {
	test.skip(process.env.TEST_TRIAL !== "1", "Requires public trial mode with Mailpit");
	await page.goto("/");
	await openPro(page);
	await button(page, "Compare plans").click();
	const form = page.getByRole("dialog");
	for (const name of [ "Pro", "Studio" ]) {
		await form.getByText(name, { exact: true }).click();
		await expect(form.getByRole("link", { name: /dev@sozvon.now/ })).toHaveAttribute("href", "mailto:dev@sozvon.now?subject=Sozvon%20" + name);
	}
	await page.keyboard.press("Escape");
	await signIn(page, true);
	await button(page, "Plans").click();
	await expect(form.getByRole("link", { name: /dev@sozvon.now/ })).toBeVisible();
	await expect(button(page, "Confirm test payment")).toHaveCount(0);
});

test("plans are visible before login, a trial can upgrade and cannot be reclaimed", async({ page }) => {
	await page.goto("/");
	await openPro(page);
	await button(page, "Compare plans").click();
	await expect(page.getByText("Studio", { exact: true })).toBeVisible();
	await expect(page.getByText(/\$30 \/ 30 days/)).toBeVisible();
	await expect(page.getByText(/30 min of transcription/)).toBeVisible();
	await expect(page.getByText(/20 hr of transcription/)).toBeVisible();
	await expect(page.getByText(/100 hr of transcription/)).toBeVisible();
	await expect(page.getByText("500 AI questions")).toBeVisible();
	await page.keyboard.press("Escape");
	const email = await signIn(page, true);
	await button(page, "Plans").click();
	await expect(page.getByRole("button", { name: /Trial/ })).toBeDisabled();
	await page.getByText("Studio", { exact: true }).click();
	await button(page, "Get Studio").click();
	await button(page, "Confirm test payment").click();
	await expect(page.getByText(/Studio until/)).toBeVisible();
	await page.getByText(email, { exact: true }).click();
	await button(page, "End demo access").click();
	await expect(page.getByRole("button", { name: /Trial/ })).toBeDisabled();
});

test("Pro requires login and a plan, survives reload and supports expiry, renewal and logout", async({ page }) => {
	await page.goto("/");
	const email = await signIn(page);
	await page.reload();
	await openPro(page);
	await expect(button(page, "Create")).toBeVisible();
	await page.getByText(email, { exact: true }).click();
	await button(page, "End demo access").click();
	await expect(button(page, "Create")).toHaveCount(0);
	await expect(page.getByText("Plan expired")).toBeVisible();
	await button(page, "Renew Pro").click();
	await button(page, "Sozvon Pro").click();
	await expect(button(page, "Create")).toHaveCount(0);
	await button(page, "Renew Pro").click();
	await button(page, "Confirm test payment").click();
	await expect(button(page, "Create")).toBeVisible();
	await page.getByText(email, { exact: true }).click();
	await button(page, "Sign out").click();
	await expect(page.getByPlaceholder("Email")).toBeVisible();
	await expect(page.getByText(email, { exact: true })).toHaveCount(0);
	await expect(button(page, "Create")).toHaveCount(0);
	await page.reload();
	await openPro(page);
	await expect(page.getByPlaceholder("Email")).toBeVisible();
});

test("save a Pro invitation to an empty account and reopen it after reload", async({ browser, page }) => {
	await page.goto("/");
	await signIn(page, true);
	await page.getByPlaceholder("Meeting title").fill("Invited presentation");
	if (process.env.TEST_STAGE_CODE) await page.getByPlaceholder("Organizer code").fill(process.env.TEST_STAGE_CODE);
	await button(page.getByRole("dialog"), "Create").click();
	await page.waitForURL("**/stage/*");
	const guest = await browser.newPage();
	try {
		await guest.goto("/");
		await signIn(guest, true);
		await button(guest, "Recent meetings").click();
		await button(guest, "Add by link").click();
		await guest.getByPlaceholder("Pro meeting link").fill(page.url());
		await button(guest, "Add").click();
		const link = guest.getByRole("link", { name: "Invited presentation" });
		await expect(link).toHaveAttribute("href", new URL(page.url()).pathname);
		await guest.reload();
		await openPro(guest);
		await button(guest, "Recent meetings").click();
		await link.click();
		await expect(guest).toHaveURL(page.url());
		await expect(guest.getByRole("heading", { name: "Invited presentation" })).toBeVisible();
	} finally {
		await guest.close();
	}
});

async function join(page, name) {
	await button(page, "Click to edit name").click();
	const input = page.getByRole("textbox", { name: "Your name" });
	await input.fill(name);
	await input.press("Enter");
	const agree = page.getByRole("checkbox");
	if (await agree.count()) {
		await expect(button(page, "Join")).toBeDisabled();
		await agree.focus();
		await agree.press("Space");
		await expect(agree).toBeChecked();
	}
	await button(page, "Join").click();
}

test("backstage, audience, audience interaction and role changes", async({ browser, page }) => {
	test.setTimeout(120000);
	await page.context().grantPermissions([ "microphone", "camera" ]);
	const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
	const errors = [];
	await guest.addInitScript(() => {
		const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
		window.captureRequests = 0;
		navigator.mediaDevices.getUserMedia = (constraints) => {
			window.captureRequests++;
			return capture(constraints);
		};
	});
	for (const tab of [ page, guest ]) {
		tab.on("pageerror", (e) => errors.push(e.message.slice(0, 100)));
	}
	await page.addInitScript(() => {
		navigator.mediaDevices.getDisplayMedia = () => navigator.mediaDevices.getUserMedia({ video: true, audio: false });
		const oscillator = AudioContext.prototype.createOscillator;
		window.tones = 0;
		AudioContext.prototype.createOscillator = function() {
			window.tones++;
			return oscillator.call(this);
		};
	});
	await page.goto("/");
	await page.evaluate(() => localStorage.setItem("stage.history", JSON.stringify([ { id: crypto.randomUUID(), title: "Previous meeting" } ])));
	await signIn(page);
	const title = page.getByPlaceholder("Meeting title");
	const create = page.getByRole("dialog");
	await expect(title).toHaveValue(/^[A-Za-z]+ [A-Za-z]+ [A-Za-z]+$/);
	const generated = await title.inputValue();
	await button(create, "Standard").click();
	await expect(title).toHaveValue(generated);
	await button(create, "Another name").click();
	await expect(title).not.toHaveValue(generated);
	await title.fill("Winter release");
	const icons = create.locator("header button");
	await expect(icons.first()).toBeVisible();
	for (const icon of await icons.all()) {
		const box = await icon.boundingBox();
		const glyph = await icon.locator("svg").boundingBox();
		expect(Math.abs(box.x + box.width / 2 - glyph.x - glyph.width / 2)).toBeLessThan(1);
		expect(Math.abs(box.y + box.height / 2 - glyph.y - glyph.height / 2)).toBeLessThan(1);
	}
	await icons.first().click();
	await expect(create.getByText("Previous meeting")).toBeVisible();
	await button(create, "Add by link").click();
	await page.getByPlaceholder("Pro meeting link").fill("https://example.net/stage/" + crypto.randomUUID());
	await button(create, "Add").click();
	await expect(create.getByRole("alert")).toBeVisible();
	await button(create, "New meeting").click();
	await expect(title).toHaveValue("Winter release");
	await button(create, "Presentation").click();
	await expect(title).toHaveValue("Winter release");
	if (process.env.TEST_STAGE_CODE) await page.getByPlaceholder("Organizer code").fill(process.env.TEST_STAGE_CODE);
	await expect(page.getByRole("dialog").getByRole("checkbox")).toHaveCount(0);
	await expect(page.getByRole("dialog").locator("p, section")).toHaveCount(0);
	await page.getByRole("dialog").getByRole("button", { name: "Create", exact: true }).click();
	await expect(page.getByRole("heading", { name: "Winter release" })).toBeVisible();
	await expect(page.getByRole("checkbox")).toHaveCount(0);
	await button(page, "Custom color").click();
	const picker = page.locator("dialog.bird-picker");
	await picker.getByLabel("HEX").fill("#8d3e2d");
	await picker.locator("button[type=submit]").click();
	await page.mouse.move(0, 0);
	const bird = page.getByRole("group", { name: "Preview" }).locator("svg.songbird").first();
	await expect(bird).toHaveCSS("filter", "none");
	expect(await bird.evaluate((svg) => getComputedStyle(svg).getPropertyValue("--bird").trim())).toBe("#8d3e2d");
	const pencil = button(page, "Click to edit name").locator("span").last();
	expect(await pencil.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeGreaterThan(0.7);
	await page.evaluate(() => {
		const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
		navigator.mediaDevices.getUserMedia = async() => {
			navigator.mediaDevices.getUserMedia = capture;
			throw new DOMException("Denied", "NotAllowedError");
		};
	});
	await button(page, "Camera").click();
	await expect(page.getByRole("alert")).toContainText("Camera unavailable");
	await expect(button(page, "Camera")).toHaveAttribute("aria-pressed", "false");
	await button(page, "Camera").click();
	const preview = page.getByRole("group", { name: "Preview" }).locator("video");
	await expect.poll(() => preview.evaluate((el) => el.videoWidth)).toBeGreaterThan(0);
	await expect(page.getByRole("alert")).toHaveCount(0);
	await button(page, "Microphone").click();
	await join(page, "Presenter");
	await expect(page.getByRole("region", { name: "Before you join" })).toHaveCount(0);
	await expect(button(page, "Camera")).toHaveAttribute("aria-pressed", "true");
	await expect(button(page, "Microphone")).toHaveAttribute("aria-pressed", "true");
	await page.mouse.move(0, 0);
	expect(await pencil.first().evaluate((el) => Number(getComputedStyle(el).opacity))).toBeGreaterThan(0.7);
	const rename = button(page, "Rename meeting");
	const input = page.locator("header").getByRole("textbox", { name: "Meeting title" });
	await rename.click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await input.fill("Cancelled");
	await input.press("Escape");
	await expect(rename).toHaveText("Winter release");
	await rename.click();
	await input.fill("Spring release");
	await input.press("Enter");
	await expect(rename).toHaveText("Spring release");
	await rename.click();
	await input.fill("Summer release");
	await button(page, "Save").click();
	await expect(button(page, "Rename meeting")).toHaveText("Summer release");
	await button(page, "Invite").click();
	await expect(page.getByText("Invitation copied")).toBeVisible();
	await guest.goto(page.url());
	await expect(guest.getByRole("group", { name: "Preview" })).toBeVisible();
	await expect(button(guest, "Camera")).toHaveCount(0);
	await expect(button(guest, "Microphone")).toHaveCount(0);
	await expect(guest.locator("canvas")).toHaveCount(0);
	const exit = await button(guest, "Leave").boundingBox();
	expect(exit.width).toBe(48);
	expect(exit.y).toBe((await button(guest, "Join").boundingBox()).y);
	await guest.keyboard.press("v");
	await guest.keyboard.press("Space");
	expect(await guest.evaluate(() => window.captureRequests)).toBe(0);
	await expect(button(page, "Participants 1")).toBeVisible();
	await join(guest, "Listener");
	await expect(guest.getByText(/Starting soon/)).toBeVisible();
	await expect(button(page, "Participants 2")).toBeVisible();
	await expect(button(guest, "Leave")).toBeVisible();
	const before = await button(guest, "Questions").boundingBox();
	await button(guest, "Raise hand").click();
	await expect(button(guest, "Lower hand")).toBeVisible();
	expect(await button(guest, "Questions").boundingBox()).toEqual(before);
	await button(page, "Participants 2").click();
	await expect(page.getByRole("dialog")).toContainText("Listener");
	await expect(page.getByRole("dialog")).toContainText("✋");
	const search = page.getByPlaceholder("Find by name");
	await search.fill("LIST");
	await expect(page.getByRole("dialog")).not.toContainText("Presenter");
	await expect(page.getByRole("dialog")).toContainText("Listener");
	await button(page, "Close").click();
	const beforeAudience = await page.evaluate(() => window.tones);
	await button(page, "Go live").click();
	await expect(button(guest, "Leave")).toBeVisible({ timeout: 20000 });
	await expect(button(guest, "Microphone")).toHaveCount(0);
	await expect(button(guest, "Participants 2")).toBeVisible();
	await expect(guest.locator("audio[data-track-sid]")).toHaveCount(1);
	expect(await page.evaluate(() => window.tones)).toBe(beforeAudience);
	await expect(button(guest, "Start recording")).toHaveCount(0);
	await expect(button(page, "Stop recording")).toHaveCount(0);
	if (process.env.TEST_CAPTURE) {
		await button(page, "Start recording").click();
		const panel = page.getByRole("dialog", { name: "Recording" });
		await expect(panel.getByLabel("Save video")).toBeChecked();
		await panel.getByText("Save video").click();
		await expect(button(panel, "Start recording")).toBeDisabled();
		await panel.getByText("Save audio").click();
		if (process.env.TEST_CAPTURE === "video") await panel.getByText("Save video").click();
		await expect(panel.getByLabel("Save audio")).toBeChecked();
		await button(panel, "Start recording").click();
		await expect(button(page, "Stop recording")).toBeVisible({ timeout: 20000 });
		await expect(guest.getByRole("status", { name: "Recording" })).toBeVisible();
	}
	await button(page, "Screen share").click();
	const strip = guest.getByRole("separator", { name: "Participant panel size" });
	await expect(strip).toBeVisible();
	await strip.press("ArrowDown");
	await expect(strip).toHaveAttribute("aria-valuenow", "144");
	await button(page, "Screen share").click();
	await expect(strip).toHaveCount(0);
	await button(guest, "Reactions").click();
	await button(guest, "🔥").click();
	await expect(page.getByText("🔥 Listener")).toBeVisible();
	let resume;
	const held = new Promise((resolve) => {
		resume = resolve;
	});
	await guest.route("**/room/stage/*/discussion", async(route) => {
		await held;
		await route.continue();
	}, { times: 1 });
	await button(guest, "Questions").click();
	const field = guest.getByPlaceholder("Ask a question");
	await expect(guest.getByRole("dialog").locator("[aria-busy=true]")).toBeVisible();
	const beforeLoad = await field.boundingBox();
	resume();
	await expect(guest.getByText("No questions yet")).toBeVisible();
	expect(await field.boundingBox()).toEqual(beforeLoad);
	await field.fill("When is the launch?");
	await button(guest, "Send").click();
	await expect(guest.getByText("When is the launch?")).toBeVisible();
	await button(guest, "Comments 0").click();
	await guest.getByPlaceholder("Comment").fill("Great question");
	await guest.getByPlaceholder("Comment").press("Enter");
	await expect(guest.getByText("Great question")).toBeVisible();
	await button(page, "Questions").click();
	await button(page, "Actions Listener").click();
	await button(page, "Hide").click();
	await expect(guest.getByText("When is the launch?")).toHaveCount(0);
	await page.getByRole("combobox").selectOption("hidden");
	await button(page, "Actions Listener").click();
	await button(page, "Restore").click();
	await expect(guest.getByText("When is the launch?")).toBeVisible();
	await button(guest, "Close").click();
	await button(page, "Participants 2").click();
	await button(page, "Actions Listener").click();
	await button(page, "Give the floor").click();
	if (process.env.TEST_CAPTURE) await button(guest, "Agree").click();
	await expect(button(guest, "Microphone")).toHaveAttribute("aria-pressed", "false");
	await expect(button(guest, "Camera")).toHaveCount(0);
	expect(await guest.evaluate(() => window.captureRequests)).toBe(0);
	await guest.reload();
	await expect(guest.getByRole("region", { name: "Before you join" })).toBeVisible();
	await expect(button(guest, "Microphone")).toBeVisible();
	await expect(guest.getByRole("checkbox")).toHaveCount(process.env.TEST_CAPTURE ? 1 : 0);
	await expect(button(guest, "Camera")).toHaveCount(0);
	await guest.keyboard.press("v");
	expect(await guest.evaluate(() => window.captureRequests)).toBe(0);
	await join(guest, "Listener");
	await expect(guest.getByRole("region", { name: "Before you join" })).toHaveCount(0);
	await expect(button(guest, "Microphone")).toHaveAttribute("aria-pressed", "false");
	await guest.context().grantPermissions([ "microphone", "camera" ]);
	await button(guest, "Microphone").click();
	await expect(button(guest, "Microphone")).toHaveAttribute("aria-pressed", "true");
	await expect(page.locator("audio[data-track-sid]")).toHaveCount(1);
	await button(page, "Actions Listener").click();
	await button(page, "Mute microphone").click();
	await expect(button(guest, "Microphone")).toHaveAttribute("aria-pressed", "false");
	await button(guest, "Microphone").click();
	await expect(button(guest, "Microphone")).toHaveAttribute("aria-pressed", "true");
	await button(page, "Actions Listener").click();
	await button(page, "Revoke voice").click();
	await expect(button(guest, "Microphone")).toHaveCount(0);
	await expect(page.locator("audio[data-track-sid]")).toHaveCount(0);
	const beforeLeave = await page.evaluate(() => window.tones);
	await guest.reload();
	await expect(guest.getByRole("region", { name: "Before you join" })).toBeVisible();
	await expect(button(guest, "Camera")).toHaveCount(0);
	await expect(button(guest, "Microphone")).toHaveCount(0);
	await expect(guest.getByRole("checkbox")).toHaveCount(0);
	const backdrop = guest.locator("canvas[width='32']");
	await expect(backdrop).toBeVisible({ timeout: 12000 });
	const read = () => backdrop.evaluate((el) => el.toDataURL());
	const frame = await read();
	await expect.poll(read, { timeout: 8000 }).not.toEqual(frame);
	await expect(guest.locator("audio")).toHaveCount(0);
	expect(await page.evaluate(() => window.tones)).toBe(beforeLeave);
	await expect(button(page, "Participants 1")).toBeVisible();
	await guest.keyboard.press("v");
	expect(await guest.evaluate(() => window.captureRequests)).toBe(0);
	await join(guest, "Listener");
	await expect(button(guest, "Leave")).toBeVisible();
	await expect(button(guest, "Microphone")).toHaveCount(0);
	await button(page, "Close").click();
	await button(page, "Camera").click();
	await expect(button(page, "Camera")).toHaveAttribute("aria-pressed", "false");
	await button(page, "Participants 2").click();
	await button(page, "Actions Listener").click();
	await button(page, "Make speaker").click();
	if (process.env.TEST_CAPTURE) await button(guest, "Agree").click();
	await expect(button(guest, "Camera")).toBeVisible();
	await button(guest, "Camera").click();
	await expect(button(guest, "Camera")).toHaveAttribute("aria-pressed", "true");
	await expect.poll(() => page.locator("video").evaluateAll((els) => els.some((el) => el.videoWidth > 0))).toBe(true);
	await button(page, "Actions Listener").click();
	await button(page, "Make host").click();
	await expect(button(guest, "End")).toBeVisible();
	await button(page, "Close").click();
	if (process.env.TEST_CAPTURE) {
		await button(guest, "Stop recording").click();
		await expect(button(page, "Start recording")).toBeVisible();
		await expect(button(page, "End")).toBeVisible();
		await button(page, "Recordings").click();
		const archive = page.getByRole("dialog", { name: "Recordings" });
		await expect(archive.locator("video, audio")).toBeVisible({ timeout: 35000 });
		await expect.poll(() => archive.locator("video, audio").evaluate((el) => el.duration)).toBeGreaterThan(1);
		await button(archive, "Close").click();
		await button(guest, "Start recording").click();
		const panel = guest.getByRole("dialog", { name: "Recording" });
		await panel.getByText("Save video").click();
		await panel.getByText("Save audio").click();
		await button(panel, "Start recording").click();
		await button(page, "Agree").click();
		await expect(button(page, "Stop recording")).toBeVisible({ timeout: 20000 });
		await page.waitForTimeout(2000);
	}
	page.once("dialog", (dialog) => dialog.accept());
	await button(page, "End").click();
	await expect(page.getByText("Meeting ended")).toBeVisible();
	await expect(guest.getByText("Meeting ended")).toBeVisible();
	if (process.env.TEST_CAPTURE) {
		await expect(page.locator("video, audio")).toBeVisible({ timeout: 45000 });
		await expect.poll(() => page.locator("video, audio").evaluate((el) => el.duration)).toBeGreaterThan(1);
		await expect(guest.locator("video, audio")).toHaveCount(0);
	}
	if (process.env.TEST_CAPTURE) {
		await expect(page.getByRole("button", { name: /\d+:\d+:\d+/ })).toHaveCount(2);
		page.on("dialog", (dialog) => dialog.accept());
		await button(page, "Delete materials").click();
		await expect(page.getByRole("button", { name: /\d+:\d+:\d+/ })).toHaveCount(1);
		await button(page, "Delete materials").click();
		await expect(button(page, "Delete materials")).toHaveCount(0);
	}
	await guest.close();
	expect(errors).toEqual([]);
});

test("the open player and transcript disappear when the server deadline passes", async({ page }) => {
	const id = crypto.randomUUID();
	const clip = { id: crypto.randomUUID(), started: Date.now(), video: true, files: [ "mp4" ], processing: "ready",
		expiresAt: Date.now() + 60000, expiresInMs: 60000, notes: { transcript: [ { at: 0, text: "Sample text" } ], summary: "Sample summary" } };
	let expired = false, transfers = 0;
	await page.clock.install();
	await page.route("**/room/stage/" + id + "/*", (route) => {
		const op = route.request().url().split("/").pop();
		if (op === "file") {
			transfers++;
			return route.fulfill({ contentType: "video/mp4", body: "test" });
		}
		const info = { id, title: "Test", phase: "ended", hasRecordings: true };
		return route.fulfill({ json: op === "info" ? info : op === "recordings" ? (expired ? [] : [ clip ]) : clip });
	});
	await page.goto("/stage/" + id);
	await expect(page.locator("video")).toBeVisible();
	await expect(page.getByText("Sample text", { exact: false })).toBeVisible();
	await expect(page.getByText(/Download before/)).toBeVisible();
	const download = page.waitForEvent("download");
	await page.getByRole("button", { name: /MP4/ }).click();
	expect((await download).suggestedFilename()).toMatch(/\.mp4$/);
	expect(transfers).toBe(1);
	expired = true;
	await page.clock.fastForward(61000);
	await expect(page.getByText(/materials have expired/)).toBeVisible();
	await expect(page.locator("video")).toHaveCount(0);
	await expect(page.getByText(/Sample text|Sample summary|Markdown/)).toHaveCount(0);
});

test("a silent rehearsal records before anyone shares a device", async({ page }) => {
	test.skip(process.env.TEST_CAPTURE !== "video", "Needs local Egress");
	test.setTimeout(80000);
	await page.goto("/");
	await signIn(page, process.env.TEST_TRIAL === "1");
	await page.getByPlaceholder("Meeting title").fill("Silent rehearsal");
	if (process.env.TEST_STAGE_CODE) await page.getByPlaceholder("Organizer code").fill(process.env.TEST_STAGE_CODE);
	await button(page.getByRole("dialog"), "Create").click();
	await join(page, "Studio");
	await expect(button(page, "Microphone")).toHaveAttribute("aria-pressed", "false");
	await expect(button(page, "Camera")).toHaveAttribute("aria-pressed", "false");
	await button(page, "Start recording").click();
	const form = page.getByRole("dialog");
	await expect(form.getByText(/8 hours after it stops/)).toBeVisible();
	await form.getByText("Save audio").click();
	await button(form, "Start recording").click();
	await expect(button(page, "Stop recording")).toBeVisible({ timeout: 20000 });
	await page.waitForTimeout(2100);
	await button(page, "Stop recording").click();
	await button(page, "Recordings").click();
	await expect(form.locator("video")).toBeVisible({ timeout: 30000 });
	await expect.poll(() => form.locator("video").evaluate((el) => el.duration)).toBeGreaterThan(1);
	await expect(form.getByText(/M4A/)).toBeVisible();
	const deadline = form.locator("time");
	await expect(deadline).toBeVisible();
	const remaining = Date.parse(await deadline.getAttribute("datetime")) - Date.now();
	expect(remaining).toBeGreaterThan(8 * 3600000 - 60000);
	expect(remaining).toBeLessThanOrEqual(8 * 3600000);
	page.on("dialog", (dialog) => dialog.accept());
	await button(page, "Delete materials").click();
	await expect(button(page, "Delete materials")).toHaveCount(0);
	if (await button(page, "Close").isVisible()) await button(page, "Close").click();
	await button(page, "Go live").click();
	await button(page, "End").click();
	await expect(page.getByText("Meeting ended")).toBeVisible();
});

test("local GigaAM, text notes and transcript questions with synthetic sound", async({ page }) => {
	test.skip(process.env.TEST_GIGAAM !== "1", "Opt in to the local GPU and real Routim text endpoint");
	test.setTimeout(220000);
	const speech = execFileSync("espeak", [ "-v", "ru", "-s", "140", "--stdout", "Мы договорились, что в понедельник будет новая встреча. В понедельник все будут в офисе." ]);
	const wav = execFileSync("ffmpeg", [ "-v", "error", "-i", "pipe:0", "-ar", "48000", "-f", "wav", "pipe:1" ], { input: speech, maxBuffer: 2 * 1024 * 1024 });
	await page.addInitScript((data) => {
		const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
		navigator.mediaDevices.getUserMedia = async(options) => {
			if (!options.audio) return real(options);
			const audio = new AudioContext();
			const source = audio.createBufferSource();
			source.buffer = await audio.decodeAudioData(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer);
			source.loop = true;
			const destination = audio.createMediaStreamDestination();
			source.connect(destination);
			window.startSpeech = () => source.start();
			await audio.resume();
			return destination.stream;
		};
	}, wav.toString("base64"));
	await page.goto("/");
	await signIn(page, true);
	await page.getByPlaceholder("Meeting title").fill("Synthetic voice test");
	await button(page.getByRole("dialog"), "Create").click();
	await button(page, "Microphone").click();
	await join(page, "Test");
	await button(page, "Start recording").click();
	const form = page.getByRole("dialog");
	await form.getByText("Save video").click();
	await form.getByText("AI notes and transcript").click();
	await expect(form.getByText(/transcribes audio locally/)).toBeVisible();
	await button(form, "Start recording").click();
	await expect(button(page, "Stop recording")).toBeVisible({ timeout: 20000 });
	await page.evaluate(() => window.startSpeech());
	await page.waitForTimeout(16000);
	await button(page, "Stop recording").click();
	await button(page, "Recordings").click();
	await expect(form.getByRole("heading", { name: "Transcript", exact: true })).toBeVisible({ timeout: 100000 });
	await expect(form.getByText(/понедельник/i).first()).toBeVisible();
	await expect(form.getByText(/Notes unavailable/)).toHaveCount(0);
	const ask = form.getByPlaceholder("Ask about this meeting");
	await ask.fill("В какой день встреча?");
	const answer = page.waitForResponse((response) => response.url().endsWith("/ask"), { timeout: 60000 });
	await ask.press("Enter");
	const first = await (await answer).json();
	expect(first.answer).toMatch(/понедельник/i);
	expect(first.questionsLeft).toBe(4);
	const repeated = page.waitForResponse((response) => response.url().endsWith("/ask"));
	await expect(button(form, "Ask about this meeting")).toBeEnabled();
	await ask.press("Enter");
	expect(await (await repeated).json()).toEqual(first);
	page.on("dialog", (dialog) => dialog.accept());
	await button(form, "Delete materials").click();
	await expect(button(form, "Delete materials")).toHaveCount(0);
	if (await button(page, "Close").isVisible()) await button(page, "Close").click();
	await button(page, "Go live").click();
	await button(page, "End").click();
	await expect(page.getByText("Meeting ended")).toBeVisible();
});
