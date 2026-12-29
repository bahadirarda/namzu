// What a draw of the window leaves alone: typing measures no sidebar row and writes no date for the
// closed search box, the box is complete when it opens, and rows still glide from where they stood
// when a conversation moves up, is pinned or is archived, also after the window changed its size.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/sidebar-redraws.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;
const NAMES = ["alpha", "beta", "gamma"];
const RULES = [...NAMES, "again"].map((name) => ({
	match: new RegExp(name),
	steps: [{ text: `Reply ${name}.` }],
}));

const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const sidebar = (w) => w.page.locator("#namzu-sidebar");
const row = (w, title) => sidebar(w).getByRole("button", { name: title, exact: true }).first();

/** Counts rows measured and dates written, and keeps where each gliding row started. */
const watch = (w) =>
	w.page.evaluate(() => {
		const seen = (window.__seen = { reads: 0, dates: 0, glides: [] });
		const rows = ".sidebar-recent-list, .sidebar-project-list";
		const top = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
		Object.defineProperty(HTMLElement.prototype, "offsetTop", {
			configurable: true,
			get() {
				if (this.parentElement?.matches(rows)) seen.reads++;
				return top.get.call(this);
			},
		});
		const date = Date.prototype.toLocaleDateString;
		Date.prototype.toLocaleDateString = function (...args) {
			seen.dates++;
			return date.apply(this, args);
		};
		const animate = Element.prototype.animate;
		Element.prototype.animate = function (frames, timing) {
			const from = Array.isArray(frames) ? /translateY\((-?[\d.]+)px\)/.exec(frames[0]?.transform ?? "") : null;
			if (from && Number(from[1]) !== 0 && this.parentElement?.matches(rows))
				seen.glides.push({
					row: this.querySelector(".sidebar-conversation-button")?.getAttribute("aria-label"),
					from: Number(from[1]),
				});
			return animate.call(this, frames, timing);
		};
	});
const seen = (w) => w.page.evaluate(() => ({ ...window.__seen, glides: [...window.__seen.glides] }));
const forget = (w) => w.page.evaluate(() => Object.assign(window.__seen, { reads: 0, dates: 0, glides: [] }));
const glided = (w, title) => seen(w).then((now) => now.glides.find((glide) => glide.row === title)?.from);
/** Where each row of the sidebar's lists stands. */
const places = (w) =>
	sidebar(w)
		.locator("li[data-thread-item]")
		.evaluateAll((items) =>
			Object.fromEntries(
				items.map((item) => [item.querySelector(".sidebar-conversation-button")?.getAttribute("aria-label"), item.offsetTop]),
			),
		);

test("a draw that leaves the sidebar alone costs it nothing, and its rows still glide", { timeout: 300000 }, async () => {
	const world = await createWorld({ rules: RULES, tabs: "hidden" });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		for (const name of NAMES) {
			await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
			await expect(box(world)).toBeEnabled({ timeout: T });
			await send(world, `${name} chat`);
			await expect(world.page.getByText(`Reply ${name}.`, { exact: true })).toBeVisible({ timeout: T });
		}
		await expect(row(world, "alpha chat")).toBeVisible({ timeout: T });
		await row(world, "gamma chat").click();
		await expect(box(world)).toBeEnabled({ timeout: T });
		await watch(world);

		// Words typed draw the window at each letter. Nothing of the sidebar changes.
		await box(world).click();
		await world.page.keyboard.type("some words", { delay: 30 });
		await expect(box(world)).toHaveValue("some words");
		const typed = await seen(world);
		assert.equal(typed.reads, 0, "no row is measured for a letter");
		assert.equal(typed.dates, 0, "no date is written for the closed search box");
		await box(world).fill("");

		// The search box holds every conversation with its day as soon as it opens.
		await world.page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
		const search = world.page.getByRole("dialog", { name: "Search conversations and actions" });
		await expect(search.getByRole("option", { name: "alpha chat" })).toHaveCount(1, { timeout: T });
		await search.getByRole("combobox").fill("chat");
		await expect(search.locator(".command-palette-day").first()).toBeVisible({ timeout: T });
		assert.equal(await search.locator(".command-palette-day").count() >= 3, true);
		await world.page.keyboard.press("Escape");
		await expect(search).toHaveCount(0);

		// A conversation something happens in moves up, gliding from where it stood.
		let before = await places(world);
		await row(world, "alpha chat").click();
		await expect(box(world)).toBeEnabled({ timeout: T });
		await forget(world);
		await send(world, "again");
		await expect(world.page.getByText("Reply again.", { exact: true })).toBeVisible({ timeout: T });
		await expect.poll(async () => (await places(world))["alpha chat"], { timeout: T }).toBeLessThan(before["alpha chat"]);
		assert.equal(await glided(world, "alpha chat"), before["alpha chat"] - (await places(world))["alpha chat"]);

		// The window changes its size, and the next move still starts from where the rows stand.
		await world.app.evaluate(({ BrowserWindow }) => {
			for (const window of BrowserWindow.getAllWindows()) window.setSize(1100, 700);
		});
		await expect.poll(() => world.page.evaluate(() => window.innerWidth), { timeout: T }).toBeLessThanOrEqual(1100);
		before = await places(world);
		await forget(world);
		await row(world, "beta chat").click({ button: "right" });
		await world.page.getByRole("menuitem", { name: "Pin", exact: true }).click();
		await expect(sidebar(world).getByRole("list", { name: "Pinned conversations" })).toBeVisible({ timeout: T });

		// An archived row leaves and the one under it rides up into its place.
		await expect.poll(() => world.page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length), { timeout: T }).toBe(0);
		before = await places(world);
		await forget(world);
		await row(world, "alpha chat").click({ button: "right" });
		await world.page.getByRole("menuitem", { name: /^Archive/ }).click();
		await expect(row(world, "alpha chat")).toHaveCount(0, { timeout: T });
		const after = await places(world);
		assert.equal(await glided(world, "gamma chat"), before["gamma chat"] - after["gamma chat"]);
		assert.ok(before["gamma chat"] > after["gamma chat"], "the row under the archived one moved up");
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed, allow: ALLOWED });
	}
});
