// The head of the sidebar in the real app: the sidebar button, back and forward in the title band, the word
// Namzu in its own row under them, and no row moving when the sidebar is hidden, peeked and shown again.
// On a Mac back and forward stand at the docked sidebar's right end; elsewhere they follow the button.
// Where no traffic lights come first, the first button's icon stands on the column of the rows' icons.
// A button's bubble starts at the button, so under the docked sidebar's button it leaves the word whole.
// Under the pointer: an arrow with nowhere to go does nothing at all, the closed sidebar answers its button
// without a bubble over it, and it stays while the pointer is on the title bar above it.
// Scripted model, no paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/ux-sidebar-head.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome } from "./harness.mjs";

const T = 60000;
const MAC = process.platform === "darwin";

const settled = (w) =>
	w.page.evaluate(() =>
		Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))),
	);
const box = (w, selector) =>
	w.page.evaluate((s) => {
		const b = document.querySelector(s)?.getBoundingClientRect();
		return b ? { x: b.left, y: b.top, w: b.width, h: b.height, right: b.right, bottom: b.bottom } : null;
	}, selector);
const named = (label) => `.window-titlebar [aria-label="${label}"]`;
const bubbles = (w) => w.page.locator('[data-slot="tooltip-popup"]');
/** The pointer comes onto a control with a movement, from somewhere in the page. */
async function point(w, selector) {
	const b = await box(w, selector);
	await w.page.mouse.move(b.x + b.w / 2, b.y + b.h / 2, { steps: 6 });
}
const away = (w) => w.page.mouse.move(900, 500, { steps: 4 });

test("the head of the sidebar: the buttons, the word's own row, and nothing moving or covered", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await w.app.evaluate(({ BrowserWindow }) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(1280, 820);
		});
		await expect.poll(() => w.page.evaluate(() => Math.abs(innerWidth - 1280)), { timeout: T }).toBeLessThanOrEqual(2);
		await away(w);
		await settled(w);

		// Docked: the word's row is under the band, on the rows' icons' edge, and the first row is 8 under it.
		const word = await box(w, ".sidebar-wordmark");
		const row = await box(w, ".sidebar-new-conversation");
		const chrome = await box(w, ".sidebar-chrome");
		assert.equal(chrome.y, 36);
		assert.equal(chrome.h, 36);
		assert.equal(row.y, 80);
		assert.equal((await box(w, ".sidebar-new-conversation svg")).x, 18);
		assert.equal(await w.page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector(".sidebar-wordmark")); return r.getBoundingClientRect().left; }), 18);
		assert.ok(word.y >= chrome.y && word.bottom <= chrome.bottom);

		const toggle = await box(w, named("Toggle sidebar"));
		const back = await box(w, named("Go back"));
		const forward = await box(w, named("Go forward"));
		if (MAC) {
			assert.equal(toggle.x, 88, "after the traffic lights");
			assert.equal(forward.right, 280, "8 inside the sidebar's right edge");
			assert.equal(forward.x - back.right, 8);
			// The room between the button and the arrows still drags the window.
			const region = await w.page.evaluate(([x]) => {
				let state = "none";
				for (const el of document.querySelectorAll("*")) {
					const kind = getComputedStyle(el).getPropertyValue("-webkit-app-region").trim();
					const b = el.getBoundingClientRect();
					if ((kind === "drag" || kind === "no-drag") && x >= b.left && x < b.right && 18 >= b.top && 18 < b.bottom) state = kind;
				}
				return state;
			}, [(toggle.right + back.x) / 2]);
			assert.equal(region, "drag");
		} else {
			assert.equal(back.x - toggle.right, 2);
			assert.equal(forward.x - back.right, 0);
		}

		// Where no traffic lights come first (full screen on a Mac, Windows and Linux always), the first
		// button's icon stands on the rows' icons' column.
		const fullScreen = (on) => w.app.evaluate(({ BrowserWindow }, value) => { for (const win of BrowserWindow.getAllWindows()) win.setFullScreen(value); }, on);
		if (MAC) {
			await fullScreen(true);
			await expect(w.page.locator("html")).toHaveAttribute("data-window-full-screen", /.*/, { timeout: T });
			await settled(w);
		}
		const first = MAC ? "Toggle sidebar" : "Menu";
		assert.equal((await box(w, `${named(first)} svg`)).x, 18);
		if (MAC) {
			await fullScreen(false);
			await expect(w.page.locator("html")).not.toHaveAttribute("data-window-full-screen", /.*/, { timeout: T });
			await settled(w);
		}

		// Pointed at, the docked sidebar's button says what it is, from its own left edge rightwards.
		await point(w, named("Toggle sidebar"));
		await expect(bubbles(w)).toContainText(MAC ? "Toggle sidebar · ⌘B" : "Toggle sidebar · Ctrl+B", { timeout: T });
		const bubble = await box(w, '[data-slot="tooltip-positioner"]');
		assert.equal(Math.round(bubble.x), toggle.x);
		if (MAC) {
			const wordEnd = await w.page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector(".sidebar-wordmark")); return r.getBoundingClientRect().right; });
			assert.ok(bubble.x >= wordEnd, `the bubble starts at ${bubble.x}, the word ends at ${wordEnd}`);
		}
		await away(w);
		await expect(bubbles(w)).toHaveCount(0);

		// Nowhere to go: no fill, no bubble, no press.
		const look = () => w.page.evaluate((s) => { const c = getComputedStyle(document.querySelector(s)); return { bg: c.backgroundColor, color: c.color, scale: c.scale, cursor: c.cursor }; }, named("Go forward"));
		const rest = await look();
		await point(w, named("Go forward"));
		await w.page.mouse.down();
		await settled(w);
		assert.deepEqual(await look(), rest);
		assert.equal(rest.cursor, "not-allowed");
		await w.page.mouse.up();
		await expect(bubbles(w)).toHaveCount(0);
		await away(w);

		// Hidden: the arrows follow the button.
		await w.page.locator("[data-sidebar-toggle]").click();
		await expect(w.page.locator(".app")).toHaveAttribute("data-sidebar-collapsed", "true", { timeout: T });
		await away(w);
		await w.page.evaluate(() => document.activeElement?.blur());
		await settled(w);
		assert.equal((await box(w, named("Toggle sidebar"))).x, toggle.x, "the button stays where it was");
		assert.equal((await box(w, named("Go back"))).x, toggle.right + 2);

		// Its button brings the sidebar over the page, with no bubble, and its rows where the docked ones are.
		await point(w, named("Toggle sidebar"));
		const sidebar = w.page.locator("#namzu-sidebar");
		await expect(sidebar).toHaveClass(/(^| )peek( |$)/, { timeout: T });
		await settled(w);
		assert.equal((await box(w, ".sidebar-new-conversation")).y, row.y, "nothing moved");
		assert.equal((await box(w, ".sidebar-wordmark")).y, word.y);
		await expect(bubbles(w)).toHaveCount(0);
		// Into the sidebar and back up to an arrow: it is still there.
		await w.page.mouse.move(120, 300, { steps: 6 });
		await point(w, named("Go back"));
		await w.page.mouse.move(130, 18, { steps: 4 });
		await expect(sidebar).toHaveClass(/(^| )peek( |$)/);
		// On into the page: it leaves.
		await away(w);
		await expect(sidebar).not.toHaveClass(/(^| )peek( |$)/, { timeout: T });

		// The keyboard still has the button's words.
		await w.page.locator("[data-sidebar-toggle]").focus();
		await w.page.keyboard.press("Tab");
		await w.page.keyboard.press("Shift+Tab");
		await expect(bubbles(w)).toContainText("Toggle sidebar", { timeout: T });
		// Made in place: it does not travel there from the window's corner.
		assert.equal(await w.page.evaluate(() => getComputedStyle(document.querySelector('[data-slot="tooltip-positioner"]')).transitionProperty), "none");

		// Shown again, everything is where it was.
		await w.page.keyboard.press("Enter");
		await expect(w.page.locator(".app")).toHaveAttribute("data-sidebar-collapsed", "false", { timeout: T });
		await away(w);
		await settled(w);
		assert.equal((await box(w, ".sidebar-new-conversation")).y, row.y);
		assert.equal((await box(w, named("Go forward"))).x, forward.x);

		// Narrow, the drawer's close button stands at the end of the word's row.
		await w.app.evaluate(({ BrowserWindow }) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(760, 720);
		});
		await expect.poll(() => w.page.evaluate(() => Math.abs(innerWidth - 760)), { timeout: T }).toBeLessThanOrEqual(2);
		await w.page.locator("[data-sidebar-toggle]").click();
		await expect(sidebar).toHaveClass(/(^| )open( |$)/, { timeout: T });
		await away(w);
		await settled(w);
		assert.equal((await box(w, ".sidebar-chrome")).right - (await box(w, ".sidebar-close")).right, 12);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
