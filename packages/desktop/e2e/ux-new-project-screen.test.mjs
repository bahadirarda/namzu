// The new-project dialog against the real Electron app, the real CLI host and the scripted model:
// the sidebar "+" opens it over the view that was open, Create stays off until there is a name, a project
// made without a folder has none (its own files live under the Namzu home), a chosen folder is used as it is,
// the goal is saved, Escape and Cancel close it, a press outside does not, and a question it raises is
// answered without losing what was typed.
// Pictures (opt in): NEW_PROJECT_SHOTS=<folder>.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-new-project-screen.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createWorld, dispose, expect, launch, picture, pictureDir, repoRoot } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.NEW_PROJECT_SHOTS, resolve(repoRoot, "e2e-pictures/new-project-screen"));

function flow(name, options, body) {
	test(name, { timeout: 240000 }, async () => {
		const world = await createWorld(options);
		let failed = true;
		try {
			await launch(world);
			await body(world);
			assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

async function settled(w) {
	await w.page.evaluate(async () => {
		const ending = document
			.getAnimations()
			.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
		await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	});
}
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
const pickNext = (w, path) =>
	w.app.evaluate((_e, folder) => {
		globalThis.__e2eDialog.open = [folder];
	}, path);
const screen = (w) => w.page.locator(".new-project-dialog");
const openScreen = async (w) => {
	await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
	await expect(screen(w)).toBeVisible({ timeout: T });
};
const create = (w) => w.page.getByRole("button", { name: "Create project" });

flow("the sidebar plus opens the dialog, Create waits for a name, Escape closes it", {}, async (w) => {
	await openScreen(w);
	await expect(w.page.getByRole("heading", { name: "New project" })).toBeVisible();
	await expect(w.page.getByLabel("Project name")).toBeFocused();
	await expect(w.page.getByLabel("Project name")).toHaveAttribute("placeholder", "Copenhagen Trip");
	await expect(create(w)).toBeDisabled();
	await expect(w.page.getByText("Default memory")).toHaveCount(0);
	await shot(w, "new-project-screen");
	await w.page.getByLabel("Project name").fill("Copenhagen Trip");
	await expect(create(w)).toBeEnabled();
	// A press outside, on what the dialog covers, keeps it and what was typed.
	await w.page.mouse.click(8, 400);
	await settled(w);
	await expect(screen(w)).toBeVisible();
	await expect(w.page.getByLabel("Project name")).toHaveValue("Copenhagen Trip");
	// A window shortcut opens nothing behind it.
	await w.page.keyboard.press("ControlOrMeta+k");
	await settled(w);
	await expect(w.page.locator(".command-palette-popup")).toHaveCount(0);
	await w.page.keyboard.press("Escape");
	await expect(screen(w)).toHaveCount(0);
	await expect(w.page.getByRole("button", { name: "New project", exact: true }).first()).toBeFocused();
	// The same shortcut works once it is gone.
	await w.page.keyboard.press("ControlOrMeta+k");
	await expect(w.page.locator(".command-palette-popup")).toBeVisible({ timeout: T });
	await w.page.keyboard.press("Escape");
	await expect(w.page.locator(".command-palette-popup")).toHaveCount(0);
	// Cancel does the same, and the next dialog starts empty.
	await openScreen(w);
	await expect(w.page.getByLabel("Project name")).toHaveValue("");
	await w.page.getByRole("button", { name: "Cancel" }).click();
	await expect(screen(w)).toHaveCount(0);
	assert.equal(existsSync(join(w.osHome, "Namzu")), false, "nothing was made on disk");
});

flow("a broad folder's question over the dialog is answered without losing what was typed", {}, async (w) => {
	const other = join(w.root, "my-work");
	mkdirSync(other, { recursive: true });
	await pickNext(w, w.osHome);
	await openScreen(w);
	await w.page.getByLabel("Project name").fill("Work");
	await w.page.getByLabel("Goal", { exact: true }).fill("Keep the work together.");
	await w.page.getByRole("button", { name: "Add", exact: true }).click();
	await expect(screen(w).locator(".new-project-chip")).toHaveCount(1, { timeout: T });
	await create(w).click();
	const question = w.page.getByRole("dialog", { name: /Allow access to your whole home folder\?/ });
	await expect(question).toBeVisible({ timeout: T });
	// Escape answers the question only.
	await w.page.keyboard.press("Escape");
	await expect(question).toHaveCount(0);
	await expect(w.page.getByLabel("Project name")).toHaveValue("Work");
	await expect(w.page.getByLabel("Goal", { exact: true })).toHaveValue("Keep the work together.");
	// "Choose another folder" opens the picker, and the form takes the folder in place of the refused one.
	await create(w).click();
	await expect(question).toBeVisible({ timeout: T });
	await pickNext(w, other);
	await question.getByRole("button", { name: "Choose another folder" }).click();
	await expect(screen(w).locator(".new-project-chip")).toHaveCount(1);
	await expect(screen(w).locator(".new-project-chip")).toContainText("my-work", { timeout: T });
	await expect(w.page.getByLabel("Project name")).toHaveValue("Work");
	// The focus is back in the form, not on what the dialog covers.
	await expect(screen(w).locator(".new-project-add")).toBeFocused();
	await shot(w, "new-project-other-folder");
	await create(w).click();
	await w.page.getByRole("dialog", { name: "Trust this folder?" }).getByRole("button", { name: "Trust this folder" }).click();
	await expect(screen(w)).toHaveCount(0, { timeout: T });
	await expect(w.page.locator("[data-project-group]")).toHaveCount(1);
	await expect(w.page.locator("[data-project-group]").first()).toContainText("Work");
});

flow("a project without a folder has no folder; its goal is kept by the app and shown on the welcome card", {}, async (w) => {
	await openScreen(w);
	await w.page.getByLabel("Project name").fill("Trip: Copenhagen/Malmö");
	await w.page.getByLabel("Goal", { exact: true }).fill("Plan a week in Copenhagen.");
	await shot(w, "new-project-filled");
	await create(w).click();
	await expect(w.page.locator("[data-project-group]").first()).toContainText("Trip: Copenhagen/Malmö", {
		timeout: T,
	});
	await expect(screen(w)).toHaveCount(0);
	// The project's own files are under the Namzu home, never in Documents or the projects folder.
	const record = JSON.parse(readFileSync(join(w.userData, "project-records.json"), "utf8"));
	assert.equal(record.projects.length, 1);
	assert.deepEqual(record.projects[0].folders, []);
	const files = record.projects[0].filesFolder;
	assert.ok(files.startsWith(join(w.home, "projects")) && files.endsWith("files"), files);
	// The goal is the app's to keep: it is on the welcome card, and no instructions file is written for it.
	await expect(w.page.locator("[data-project-welcome-goal]")).toHaveText("Goal Plan a week in Copenhagen.", {
		timeout: T,
	});
	assert.equal(existsSync(join(files, "AGENTS.md")), false, "nothing was written for the goal");
	assert.ok(
		readFileSync(join(w.userData, "project-settings.json"), "utf8").includes("Plan a week in Copenhagen."),
		"the app keeps the goal",
	);
	assert.equal(existsSync(join(w.userData, "projects")), false, "no folder was made for it");
	assert.equal(existsSync(join(w.osHome, "Namzu")), false);
});

flow("a folder the person adds is used as it is and keeps its name on disk", {}, async (w) => {
	const mine = join(w.root, "my-notes");
	mkdirSync(mine, { recursive: true });
	await pickNext(w, mine);
	await openScreen(w);
	await w.page.getByLabel("Project name").fill("Notes");
	await w.page.getByRole("button", { name: "Add", exact: true }).click();
	await expect(screen(w).locator(".new-project-chip")).toContainText("my-notes", { timeout: T });
	await shot(w, "new-project-folder");
	await create(w).click();
	// A folder the person chose asks "Trust this folder?" before the project exists, and keeps the name and the
	// instructions while it waits.
	const consent = w.page.getByRole("dialog", { name: "Trust this folder?" });
	await expect(consent).toBeVisible({ timeout: T });
	await consent.getByRole("button", { name: "Trust this folder" }).click();
	await expect(w.page.locator("[data-project-group]").first()).toContainText("Notes", { timeout: T });
	assert.equal(existsSync(join(w.osHome, "Namzu")), false, "no folder was made in Documents");
	// Edit opens Project settings, which says the folder keeps its name; the project is renamed, the folder is not.
	const group = w.page.locator("[data-project-group]").first();
	// The "..." shows while the project's own name line is hovered, not the group's middle (the pinned Overview row
	// is part of the group now).
	await group.locator(".sidebar-project-heading").hover();
	await group.getByRole("button", { name: /^Actions for / }).click();
	await w.page.getByRole("menuitem", { name: "Edit", exact: true }).click();
	const rename = w.page.getByRole("dialog", { name: "Project settings" });
	await expect(rename).toContainText("Your folder keeps its name, and an empty name shows it again.", { timeout: T });
	await shot(w, "rename");
	await rename.getByLabel("Project name", { exact: true }).fill("Notes 2");
	// There is no Save button: the name is saved as the field is left, and the dialog closes once it is.
	await rename.getByRole("button", { name: "Close project settings" }).click();
	await expect(rename).toHaveCount(0, { timeout: T });
	await expect(group).toContainText("Notes 2", { timeout: T });
	assert.equal(existsSync(mine), true);
});

flow("the dialog fits a narrow window and holds no picture", {}, async (w) => {
	await openScreen(w);
	await w.page.getByLabel("Project name").fill("Copenhagen Trip");
	await resize(w, 700, 800);
	await settled(w);
	await expect(screen(w).locator("img")).toHaveCount(0);
	const fit = await w.page.evaluate(() => {
		const dialog = document.querySelector(".new-project-dialog");
		const box = dialog.getBoundingClientRect();
		return { overflow: dialog.scrollWidth - dialog.clientWidth, left: box.left, right: box.right, width: window.innerWidth };
	});
	assert.ok(fit.overflow <= 0, "the form never scrolls sideways");
	assert.ok(fit.left >= 0 && fit.right <= fit.width, `the dialog is inside the window ${JSON.stringify(fit)}`);
	await shot(w, "new-project-narrow");
});

flow("the dialog says a folder is optional, and nothing is made until Create", {}, async (w) => {
	await openScreen(w);
	await expect(screen(w)).toContainText("Optional. Add a folder, or drop one here.", { timeout: T });
	await shot(w, "new-project-no-folder");
	assert.equal(existsSync(join(w.home, "projects")), false, "nothing is made until Create");
});
