// Settings is grouped by what a row does: 15 pages in four groups, no Agent page, old names still found.
// The Plugins entry is the Plugins page itself; its settings page is reached from that page's menu.
// Pictures go to $NAMZU_PICTURES_DIR (default e2e-pictures/settings-categories/).
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/settings-categories.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, repoRoot } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.NAMZU_PICTURES_DIR, resolve(repoRoot, "e2e-pictures/settings-categories"));

const PAGES = [
	"Models",
	"Usage",
	"General",
	"Appearance",
	"Your Namzu",
	"Capabilities",
	"Computer use",
	"Notifications",
	"Privacy",
	"Plugins",
	"Projects",
	"Terminal",
	"Keyboard",
	"Desktop app",
	"About",
];

async function shot(w, name) {
	mkdirSync(SHOTS, { recursive: true });
	await picture(w.page, { path: join(SHOTS, `${name}.png`) });
}

test("the 15 pages open, each under its own title, without overflow, and Agent is gone", { timeout: 300000 }, async () => {
	const w = await createWorld({});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await w.page.getByRole("button", { name: "Settings", exact: true }).click();
		const nav = w.page.getByRole("navigation", { name: "Settings sections" });
		await expect(nav).toBeVisible({ timeout: T });
		assert.deepEqual(await nav.getByRole("button").allInnerTexts(), PAGES);
		assert.equal(await nav.locator(".settings-nav-group").count(), 4);
		assert.equal(await nav.evaluate((el) => el.scrollHeight > el.clientHeight + 1), false, "the list never scrolls");
		await expect(nav.getByRole("button", { name: "Agent", exact: true })).toHaveCount(0);
		for (const name of PAGES) {
			await nav.getByRole("button", { name, exact: true }).click();
			if (name === "Plugins") {
				const plugins = w.page.locator(".customize-page");
				await expect(plugins.getByRole("heading", { level: 1, name, exact: true })).toBeVisible({ timeout: T });
				await expect(nav).toHaveCount(0);
				await plugins.getByRole("button", { name: "More", exact: true }).click();
				await w.page.getByRole("menuitem", { name: "Plugin settings", exact: true }).click();
				await expect(nav).toBeVisible({ timeout: T });
			}
			await expect(w.page.getByRole("dialog", { name: "Settings" }).getByRole("heading", { level: 1, name, exact: true })).toBeVisible({ timeout: T });
			const overflow = await w.page.evaluate(() => {
				const c = document.querySelector(".settings-page");
				return c ? c.scrollWidth > c.clientWidth + 1 : false;
			});
			assert.equal(overflow, false, `${name}: nothing overflows sideways`);
			await shot(w, `page-${name.toLowerCase().replace(/[^a-z]+/g, "-")}`);
		}
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("rows sit where their effect is, and the old names still find them", { timeout: 240000 }, async () => {
	const w = await createWorld({});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await w.page.getByRole("button", { name: "Settings", exact: true }).click();
		const nav = w.page.getByRole("navigation", { name: "Settings sections" });
		await expect(nav).toBeVisible({ timeout: T });
		const content = w.page.locator("#settings-content");
		await nav.getByRole("button", { name: "Your Namzu", exact: true }).click();
		await expect(content.getByRole("heading", { level: 2, name: "Memory", exact: true })).toBeVisible({ timeout: T });
		await expect(content.getByRole("heading", { level: 2, name: "Learning", exact: true })).toBeVisible({ timeout: T });
		await nav.getByRole("button", { name: "Capabilities", exact: true }).click();
		await expect(content.getByRole("heading", { level: 2, name: "Long conversations", exact: true })).toBeVisible({ timeout: T });
		await nav.getByRole("button", { name: "Computer use", exact: true }).click();
		await expect(content.getByRole("heading", { level: 2, name: "Computer Use bar", exact: true })).toBeVisible({ timeout: T });
		await expect(content.getByRole("switch", { name: "Full access" })).toBeVisible({ timeout: T });
		await nav.getByRole("button", { name: "Desktop app", exact: true }).click();
		await expect(content.getByRole("heading", { level: 2, name: "Keep awake", exact: true })).toBeVisible({ timeout: T });
		await expect(content.getByRole("switch", { name: "Keep awake while Namzu works", exact: true })).toBeVisible();
		await nav.getByRole("button", { name: "Keyboard", exact: true }).click();
		await expect(content.getByRole("heading", { level: 2, name: "Global shortcuts", exact: true })).toBeVisible({ timeout: T });

		// A search for an old page name lands on the rows that moved, and says where they are now.
		const search = w.page.getByRole("searchbox", { name: "Search settings" });
		for (const [word, page] of [
			["telemetry", "Privacy"],
			["speech", "Desktop app"],
			["long conversations", "Capabilities"],
			["full access", "Computer use"],
			["keep computer awake while namzu works", "Desktop app"],
		]) {
			await search.fill(word);
			const results = w.page.locator(".settings-results li");
			await expect(results.first()).toBeVisible({ timeout: T });
			const paths = await w.page.locator(".settings-result-section").allInnerTexts();
			assert.ok(
				paths.some((text) => text.startsWith(page)),
				`"${word}" finds a row on ${page} (${paths.slice(0, 6).join(" | ")})`,
			);
			await shot(w, `search-${word.replace(/\s+/g, "-")}`);
		}
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
