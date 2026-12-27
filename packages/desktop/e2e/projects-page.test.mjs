// The Projects section, the Projects page and the new-project dialog, in the real Electron app with the
// scripted model: the page is empty at first, a project made from the page and one made from the
// sidebar "+" both show up as cards and as rows of the one Projects list, search and sort
// work and the keyboard moves between them, a pin from a card's menu moves a project under "Pinned"
// and survives a restart, and the layout holds at 1280 and 760 px wide.
// Pictures (opt in): PROJECTS_SHOTS=<folder>.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/projects-page.test.mjs
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, picture, pictureDir, relaunch, repoRoot } from "./harness.mjs";

const T = 90_000;
const SHOTS = pictureDir(process.env.PROJECTS_SHOTS, resolve(repoRoot, "e2e-pictures/projects-page"));

const settled = (w) =>
	w.page.evaluate(async () => {
		const ending = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
		await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	});
const shot = async (w, name) => {
	await settled(w);
	await picture(w.page, { path: join(SHOTS, `${name}.png`) });
};
async function resize(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, size) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(size.width, size.height);
		},
		{ width, height },
	);
	await expect.poll(() => w.page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(width);
}

const navRow = (w) => w.page.locator('aside.sidebar [data-control="projects"], [data-control="projects"]').first();
const cards = (w) => w.page.locator("[data-project-card]");
const cardNames = (w) => cards(w).locator(".projects-card-name").allTextContents();
const section = (w, label) => w.page.locator(`[data-sidebar-section="${label}"]`);

async function openPage(w) {
	await navRow(w).click();
	await expect(w.page.locator(".projects-page")).toBeVisible({ timeout: T });
}
const card = (w, name) => cards(w).filter({ hasText: name });
const actionsOf = (w, name) => card(w, name).getByRole("button", { name: `Actions for ${name}`, exact: true });
/** The names under each heading of the page, by the heading's words. */
const under = (w, label) => w.page.getByRole("list", { name: label, exact: true }).locator(".projects-card-name").allTextContents();
/** Fills the form on screen and creates; waits for the project to be listed under Projects. */
async function create(w, name, { icon, color, goal } = {}) {
	await expect(w.page.locator(".new-project-dialog")).toBeVisible({ timeout: T });
	await w.page.getByLabel("Project name").fill(name);
	if (goal) await w.page.getByLabel("Goal", { exact: true }).fill(goal);
	if (icon || color) {
		await w.page.getByRole("button", { name: "Project icon" }).click();
		// The popup is still settling when it opens; the buttons answer a click event directly.
		if (icon) await w.page.getByRole("button", { name: icon, exact: true }).dispatchEvent("click");
		if (color) await w.page.getByRole("button", { name: color, exact: true }).dispatchEvent("click");
		await w.page.keyboard.press("Escape");
	}
	await w.page.getByRole("button", { name: "Create project" }).click();
	await expect(section(w, "Projects").locator("[data-project-group]", { hasText: name })).toBeVisible({ timeout: T });
}
async function audit(w, tag) {
	const fit = await w.page.evaluate(() => {
		const box = (el) => el?.getBoundingClientRect().toJSON();
		const page = document.querySelector(".projects-page");
		const grid = document.querySelector(".projects-grid");
		const content = document.querySelector(".projects-content");
		const tools = document.querySelector(".projects-tools");
		const title = document.querySelector(".projects-title");
		return {
			scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
			page: box(page),
			content: box(content),
			grid: box(grid),
			tools: box(tools),
			title: box(title),
			cards: [...document.querySelectorAll("[data-project-card]")].map((n) => box(n)),
			over: [...document.querySelectorAll(".projects-card-name")].some((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).textOverflow !== "ellipsis"),
			viewport: window.innerWidth,
		};
	});
	assert.ok(fit.scroll <= 0, `${tag}: nothing scrolls sideways`);
	assert.ok(fit.content.left >= fit.page.left && fit.content.right <= fit.page.right + 1, `${tag}: content inside the page`);
	for (const c of fit.cards) assert.ok(c.left >= fit.content.left - 1 && c.right <= fit.content.right + 1, `${tag}: a card inside the content`);
	for (let i = 0; i < fit.cards.length; i++)
		for (let j = i + 1; j < fit.cards.length; j++) {
			const a = fit.cards[i];
			const b = fit.cards[j];
			const apart = a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5;
			assert.ok(apart, `${tag}: cards ${i} and ${j} do not overlap`);
		}
	if (fit.cards.length > 1) assert.ok(fit.grid.width / fit.cards[0].width < 4, `${tag}: cards use the width`);
	// The title and the tools never overlap on a row.
	const sameRow = fit.title.top < fit.tools.bottom && fit.tools.top < fit.title.bottom;
	if (sameRow) assert.ok(fit.title.right <= fit.tools.left + 1, `${tag}: title and tools do not overlap`);
	assert.equal(fit.over, false, `${tag}: names are cut with an ellipsis, not clipped`);
}

test("Projects page: empty, create from the page and from the sidebar, search, sort, pin, restart", { timeout: 600_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules: [] });
	let failed = true;
	try {
		await launch(w);
		// Projects are one list with its own "+": there is no separate list of folders.
		await expect(section(w, "Projects")).toBeVisible({ timeout: T });
		await expect(section(w, "Folders")).toHaveCount(0);
		await expect(section(w, "Projects").locator(".sidebar-add-project")).toBeVisible();
		await expect(section(w, "Projects").locator("[data-sidebar-projects-empty]")).toBeVisible();
		await shot(w, "sidebar-empty-1280");

		// The page is empty: one line, and the one New project button, with nothing to search or sort.
		await openPage(w);
		await expect(w.page.locator("[data-projects-empty]")).toBeVisible({ timeout: T });
		await expect(w.page.locator("[data-projects-new]")).toHaveCount(1);
		await expect(w.page.getByRole("button", { name: "Search projects" })).toHaveCount(0);
		await expect(w.page.getByRole("button", { name: "Sort projects" })).toHaveCount(0);
		await expect(w.page.locator('main[data-page="projects"]')).toBeVisible();
		await shot(w, "page-empty-1280");
		await resize(w, 760, 820);
		await shot(w, "page-empty-760");
		await resize(w, 1280, 820);

		// From the page: the dialog opens over it and Cancel returns to the page.
		await w.page.locator("[data-projects-new]").click();
		await expect(w.page.locator(".new-project-dialog")).toBeVisible({ timeout: T });
		await expect(w.page.locator(".projects-page")).toBeVisible();
		await shot(w, "create-dialog-1280");
		await w.page.getByRole("button", { name: "Cancel" }).click();
		await expect(w.page.locator(".projects-page")).toBeVisible();
		await w.page.locator("[data-projects-new]").click();
		await create(w, "Garden", { icon: "leaf", color: "green", goal: "Keep notes about the garden." });
		// A project made in the app is a row of that one list, once.
		await expect(section(w, "Projects").locator("[data-project-group]", { hasText: "Garden" })).toHaveCount(1);
		await expect(w.page.locator("[data-project-group]", { hasText: "Garden" })).toHaveCount(1);

		// From the sidebar "+": the same form.
		await section(w, "Projects").locator(".sidebar-add-project").click();
		await create(w, "Orchard", { icon: "bolt", color: "orange" });
		await section(w, "Projects").locator(".sidebar-add-project").click();
		await create(w, "Harbor", { icon: "rocket", color: "blue" });

		await openPage(w);
		await expect(cards(w)).toHaveCount(3, { timeout: T });
		await expect(w.page.locator("[data-project-card]").first()).toBeVisible();
		await expect(w.page.locator("[data-projects-count]")).toHaveCount(0);
		// Nothing pinned: one list, no headings.
		await expect(w.page.locator(".projects-heading")).toHaveCount(0);
		await shot(w, "page-three-1280");
		await audit(w, "three at 1280");
		await resize(w, 760, 820);
		await shot(w, "page-three-760");
		await audit(w, "three at 760");
		await resize(w, 1280, 820);

		// Search narrows the cards and says so when nothing matches.
		await w.page.getByRole("button", { name: "Search projects" }).click();
		await w.page.getByRole("searchbox", { name: "Search projects" }).fill("ORCH");
		await expect(cards(w)).toHaveCount(1);
		assert.deepEqual(await cardNames(w), ["Orchard"]);
		// Down Arrow goes to the results, Escape there comes back, and what was typed stays.
		await w.page.keyboard.press("ArrowDown");
		await expect(w.page.getByRole("button", { name: "Open Orchard" }).and(w.page.locator(".projects-card-main"))).toBeFocused();
		await w.page.keyboard.press("Escape");
		await expect(w.page.getByRole("searchbox", { name: "Search projects" })).toBeFocused();
		await expect(w.page.getByRole("searchbox", { name: "Search projects" })).toHaveValue("ORCH");
		await w.page.getByRole("searchbox", { name: "Search projects" }).fill("zzz");
		await expect(w.page.locator("[data-projects-no-match]")).toBeVisible();
		await w.page.getByRole("button", { name: "Close search" }).click();
		await expect(cards(w)).toHaveCount(3);

		// Sort A to Z.
		await w.page.getByRole("button", { name: "Sort projects" }).click();
		await w.page.getByRole("menuitemcheckbox", { name: "A to Z" }).click();
		await expect.poll(() => cardNames(w)).toEqual(["Garden", "Harbor", "Orchard"]);

		// Pin from the card's menu: Harbor goes under "Pinned", the focus goes with it, and the sidebar lists it first.
		await actionsOf(w, "Harbor").focus();
		await w.page.keyboard.press("Enter");
		await w.page.getByRole("menuitem", { name: "Pin" }).click();
		await expect.poll(() => under(w, "Pinned")).toEqual(["Harbor"]);
		await expect.poll(() => under(w, "Other projects")).toEqual(["Garden", "Orchard"]);
		await expect(actionsOf(w, "Harbor")).toBeFocused();
		await shot(w, "page-pinned-1280");
		await audit(w, "pinned at 1280");
		const sidebarOrder = await section(w, "Projects").locator(".sidebar-project-name").allTextContents();
		assert.equal(sidebarOrder[0], "Harbor");

		// The card menu offers the project's own actions.
		await card(w, "Harbor").hover();
		await actionsOf(w, "Harbor").click();
		// Edit is the way to the project's settings.
		await expect(w.page.getByRole("menuitem", { name: "Edit", exact: true })).toBeVisible();
		await expect(w.page.getByRole("menuitem", { name: "Unpin" })).toBeVisible();
		await expect(w.page.getByRole("menuitem", { name: "Remove project…" })).toBeVisible();
		await w.page.keyboard.press("Escape");

		// A card opens the project.
		await cards(w).filter({ hasText: "Garden" }).locator(".projects-card-main").click();
		await expect(w.page.locator(".projects-page")).toHaveCount(0);

		// Restart: the same cards, the pin and the icons are still there.
		await relaunch(w);
		await expect(section(w, "Projects").locator("[data-project-group]")).toHaveCount(3, { timeout: T });
		await expect(section(w, "Projects").locator("[data-sidebar-project-tile]")).toHaveCount(3);
		await openPage(w);
		await expect.poll(() => cardNames(w)).toEqual(["Harbor", "Garden", "Orchard"]);
		await expect.poll(() => under(w, "Pinned")).toEqual(["Harbor"]);
		await shot(w, "page-after-restart-1280");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
