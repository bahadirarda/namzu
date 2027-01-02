// The newest page of a very long conversation is drawn from the end of its log while the whole of it is read.
// What was drawn first stays where it is, also for a person who scrolled meanwhile, and words typed by then
// stay in the box. Where the end of the log does not hold that whole page, nothing is drawn before the rest.
// The conversations are written by long-conversation-seed.ts; scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && node --test --test-concurrency=1 e2e/long-conversation.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, desktopRoot, dispose, expect, launch, openProjectHome, send } from "./harness.mjs";

const T = 60000;
const HOLD = resolve(dirname(fileURLToPath(import.meta.url)), "hold-ready.cjs");
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const row = (w, name) => w.page.locator("nav.conversations li[data-thread-item]", { hasText: name }).locator(".sidebar-conversation-button");
const seed = (w, name, turns, bytes) =>
	execFileSync(
		process.execPath,
		["--import", "tsx", join(desktopRoot, "e2e/long-conversation-seed.ts"), w.home, w.project, name, String(turns), String(bytes), "12"],
		{ cwd: join(desktopRoot, "../cli"), env: { PATH: process.env.PATH, HOME: w.osHome, NAMZU_NETWORK: "off" }, stdio: "pipe" },
	);
/** How many turns are drawn, and the first line in view with its place. */
const look = (w) =>
	w.page.evaluate(() => {
		const view = document.querySelector(".transcript");
		const top = view.getBoundingClientRect().top;
		const line = [...view.querySelectorAll(".transcript-turn p")].find((item) => item.getBoundingClientRect().bottom > top);
		return {
			turns: view.querySelectorAll(".transcript-turn").length,
			line: line?.textContent,
			at: line && Math.round(line.getBoundingClientRect().top - top),
		};
	});
/** The place once it has been the same over ten drawings. */
const settled = async (w) => {
	let was;
	let same = 0;
	await expect
		.poll(
			async () => {
				await w.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
				const now = JSON.stringify(await look(w));
				same = now === was ? same + 1 : 0;
				was = now;
				return same;
			},
			{ timeout: T, intervals: [0] },
		)
		.toBeGreaterThanOrEqual(10);
	return JSON.parse(was);
};

test("the newest page of a long conversation stays where it is when the whole of it has been read", { timeout: 300_000 }, async () => {
	const w = await createWorld({
		tabs: "hidden",
		mainPreload: HOLD,
		rules: [{ match: /short question/, steps: [{ text: "A short answer." }] }],
		env: { NAMZU_NETWORK: "off" },
	});
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await send(w, "short question");
		await expect(w.page.getByText("A short answer.", { exact: true })).toBeVisible({ timeout: T });
		// The process has ended after this: until then no other one starts.
		await w.app.close();
		// Of a log of 32 MB or more the last 4 MB are read first. A page is a hundred turns: that end
		// holds them, or some forty of them.
		seed(w, "held", 1_200, 30_000);
		seed(w, "part", 330, 110_000);
		await launch(w);
		await expect(w.page.getByText("A short answer.", { exact: true })).toBeVisible({ timeout: T });
		await expect(box(w)).toBeEnabled({ timeout: T });

		await w.app.evaluate(() => globalThis.__hold("openConversation"));
		await row(w, "held turn 1.").click();
		await expect(w.page.getByText("held turn 1200 line 12.", { exact: true })).toBeVisible({ timeout: T });
		await w.page.locator(".transcript").hover();
		await w.page.mouse.wheel(0, -5000);
		await expect(w.page.getByText("held turn 1200 line 12.", { exact: true })).not.toBeInViewport({ timeout: T });
		const told = await settled(w);
		assert.equal(told.turns, 100);
		await box(w).focus();
		await w.page.keyboard.type("typed meanwhile");
		await w.app.evaluate(() => globalThis.__release("openConversation"));
		await expect(w.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
		assert.deepEqual(await settled(w), told);
		await expect(box(w)).toHaveValue("typed meanwhile");
		await expect(box(w)).toBeFocused();

		await w.app.evaluate(() => globalThis.__hold("openConversation"));
		await row(w, "part turn 1.").click();
		await expect(w.page.locator(".conversation-body")).toHaveAttribute("aria-busy", "true", { timeout: T });
		assert.equal((await settled(w)).turns, 0);
		await w.app.evaluate(() => globalThis.__release("openConversation"));
		await expect(w.page.getByText("part turn 330 line 12.", { exact: true })).toBeInViewport({ timeout: T });
		assert.equal((await settled(w)).turns, 100);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
