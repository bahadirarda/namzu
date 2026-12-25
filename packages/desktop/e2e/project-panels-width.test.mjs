// A project's Threads panel and a side pane (Files) open together keep the chat usable: at 1280 and
// 1024 wide the chat keeps at least 360 px that nothing covers, and the panel and the pane never overlap.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-panels-width.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, picture, pictureDir } from "./harness.mjs";

const T = 90_000;
const shots = pictureDir(process.env.NAMZU_E2E_PANELS_PICTURES, undefined);
const seed = (w) => {
	mkdirSync(w.home, { recursive: true });
	writeFileSync(join(w.home, "config.yaml"), "coordinator:\n  firstTurn: false\n");
};
async function resize(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, size) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(size.width, size.height);
		},
		{ width, height },
	);
	await expect.poll(() => w.page.evaluate(() => window.innerWidth), { timeout: T }).toBe(width);
}

/** The boxes that matter: the chat, what covers it, and the side panes. */
const boxes = (w) =>
	w.page.evaluate(() => {
		const rect = (el) => {
			if (!el) return null;
			const r = el.getBoundingClientRect();
			return r.width > 0 && r.height > 0 ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width } : null;
		};
		const chat = rect(document.querySelector(".workspace > .chat-stage"));
		const card = rect(document.querySelector(".pane-session"));
		const tiles = [...document.querySelectorAll(".pane-grid > .pane-tile")].map(rect).filter(Boolean);
		return { chat, card, tiles, innerWidth: window.innerWidth };
	});

async function audit(w, label) {
	await expect.poll(async () => (await boxes(w)).chat !== null, { timeout: T }).toBe(true);
	await w.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
	if (shots) await picture(w.page, { path: join(shots, `${label.replace(/[^a-z0-9]+/gi, "-")}.png`) });
	const b = await boxes(w);
	assert.ok(b.chat, `${label}: the chat is drawn`);
	// What of the chat nothing covers: its width less a floating card over it and less the panes beside it.
	let visibleRight = b.chat.right;
	for (const tile of b.tiles) visibleRight = Math.min(visibleRight, tile.left);
	const covered = b.card ? Math.max(0, Math.min(b.card.right, visibleRight) - Math.max(b.card.left, b.chat.left)) : 0;
	const usable = visibleRight - b.chat.left - covered;
	assert.ok(usable >= 360, `${label}: the chat keeps ${Math.round(usable)} px, under 360`);
	// The panel and a pane never draw over each other.
	if (b.card)
		for (const tile of b.tiles)
			assert.ok(b.card.right <= tile.left + 1 || b.card.left >= tile.right - 1, `${label}: the Threads panel overlaps a pane`);
	assert.ok(b.chat.width >= 360, `${label}: the chat column is ${Math.round(b.chat.width)} px wide`);
	return b;
}

test("the Threads panel and the Files pane together leave the chat 360 px at 1280 and 1024", { timeout: 600_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules: [], seed, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await resize(w, 1280, 800);
		await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
		await w.page.getByLabel("Project name").fill("Garden");
		await w.page.getByRole("button", { name: "Create project" }).click();
		await expect(w.page.locator("[data-project-group]").first()).toContainText("Garden", { timeout: T });
		const panel = w.page.locator("[data-project-threads-panel]");
		await expect(panel).toBeVisible({ timeout: T });
		await audit(w, "1280, panel only");
		await w.page.keyboard.press("ControlOrMeta+Shift+F");
		await expect(w.page.locator(".pane-grid > .pane-tile")).toHaveCount(1, { timeout: T });
		await new Promise((r) => setTimeout(r, 600));
		await audit(w, "1280, panel and Files");
		await resize(w, 1024, 800);
		await new Promise((r) => setTimeout(r, 600));
		await audit(w, "1024, panel and Files");
		// Too narrow for both, the Files pane is stored but not drawn: its button shows it (the panel
		// closes) instead of closing it unseen, and pressing it again closes it.
		await expect(w.page.locator(".pane-grid > .pane-tile")).toHaveCount(0, { timeout: T });
		await w.page.keyboard.press("ControlOrMeta+Shift+F");
		await expect(w.page.locator(".pane-grid > .pane-tile")).toHaveCount(1, { timeout: T });
		await expect(w.page.locator("[data-project-threads-panel]")).toHaveCount(0, { timeout: T });
		await new Promise((r) => setTimeout(r, 600));
		await audit(w, "1024, Files after the panel gave way");
		await w.page.keyboard.press("ControlOrMeta+Shift+F");
		await expect(w.page.locator(".pane-grid > .pane-tile")).toHaveCount(0, { timeout: T });
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
