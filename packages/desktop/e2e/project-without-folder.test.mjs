// Projects without a folder, in the real Electron app, the real CLI host and the scripted model:
// a project is created with a name only (no folder, nothing in Documents), its home says "No folder
// yet", a conversation in it works, and it is still there, with its conversation, after a restart.
// An older install (projects.json only) migrates: the project opens with its folder, projects.json is
// left as it was, and a record is written beside it.
// Pictures (opt in): FOLDERLESS_SHOTS=<folder>.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-without-folder.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, relaunch, repoRoot, send } from "./harness.mjs";

const T = 90_000;
const SHOTS = pictureDir(process.env.FOLDERLESS_SHOTS, resolve(repoRoot, "research/projects-without-a-folder"));

const settled = (w) =>
	w.page.evaluate(async () => {
		const ending = document
			.getAnimations()
			.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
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
async function setAppearance(w, value) {
	await w.page.evaluate((next) => {
		localStorage.setItem("namzu.appearance", next);
		window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: next }));
	}, value);
	await expect(w.page.locator("html")).toHaveClass(value === "dark" ? /dark/ : /^(?!.*dark)/);
}
const records = (w) => JSON.parse(readFileSync(join(w.userData, "project-records.json"), "utf8"));

async function createFolderless(w, name, brief) {
	await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
	await expect(w.page.locator(".new-project-page")).toBeVisible({ timeout: T });
	await w.page.getByLabel("Project name").fill(name);
	if (brief) await w.page.getByLabel("Goal", { exact: true }).fill(brief);
	await w.page.getByRole("button", { name: "Create project" }).click();
	await expect(w.page.locator("[data-project-group]").first()).toContainText(name, { timeout: T });
	// This flow is about the project's home (its draft conversation), which the project's own chat replaces
	// while the Overview is on; the chat has its own flows (project-overview, project-threads), so it is off here.
	await w.page.getByRole("button", { name: new RegExp(`^Open ${name}`) }).first().click();
}

const seedOverviewOff = (w) => {
	mkdirSync(w.home, { recursive: true });
	writeFileSync(join(w.home, "config.yaml"), "coordinator:\n  enabled: false\n");
};
const rules = [{ match: /hello garden/i, steps: [{ text: "Hello from the garden." }] }];

test("a project with no folder: created by name, chat in it, still there after a restart", { timeout: 400_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, seed: seedOverviewOff });
	let failed = true;
	try {
		await launch(w);
		await createFolderless(w, "Garden", "Keep notes about the garden.");
		// Nothing was asked of the person and nothing was made in their folders.
		assert.equal(existsSync(join(w.osHome, "Namzu")), false);
		const made = records(w).projects;
		assert.equal(made.length, 1);
		const files = made[0].filesFolder;
		assert.deepEqual(made[0].folders, []);
		assert.ok(files.startsWith(join(w.home, "projects")), files);
		assert.equal(readFileSync(join(files, "AGENTS.md"), "utf8"), "Keep notes about the garden.\n");

		// The project's home says there is no folder yet, in the chip and in the card.
		const strip = w.page.locator("[data-project-folder-strip]");
		await expect(w.page.getByRole("heading", { name: "What should we work on in Garden?" })).toBeVisible({ timeout: T });
		await expect(strip.getByRole("button", { name: "No folder yet" })).toBeVisible({ timeout: T });
		await expect(strip.locator("[data-no-folder-card]")).toContainText("Chat, research, web and documents work now");
		await expect(strip.getByRole("button", { name: "Give access to a folder" })).toBeVisible();
		await shot(w, "after-folderless-home");

		// A conversation works with no folder.
		await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: T });
		await send(w, "hello garden");
		await expect(w.page.getByText("Hello from the garden.", { exact: true })).toBeVisible({ timeout: T });
		await shot(w, "after-folderless-chat");
		// The same screen at 1280 and 900 px wide, in both schemes: nothing overflows and nothing overlaps.
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(strip.getByRole("button", { name: "No folder yet" })).toBeVisible({ timeout: T });
		for (const width of [1280, 900]) {
			await resize(w, width, 820);
			for (const scheme of ["dark", "light"]) {
				await setAppearance(w, scheme);
				await settled(w);
				const fit = await w.page.evaluate(() => {
					const box = (el) => el?.getBoundingClientRect().toJSON();
					return {
						scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
						chip: box(document.querySelector(".project-folder-chip")),
						card: box(document.querySelector("[data-no-folder-card]")),
						viewport: window.innerWidth,
					};
				});
				assert.ok(fit.scroll <= 0, `nothing scrolls sideways at ${width}px`);
				assert.ok(fit.card.left >= 0 && fit.card.right <= fit.viewport, `the card is inside the window at ${width}px`);
				await shot(w, `no-folder-${width}-${scheme}`);
			}
		}
		await resize(w, 1280, 820);
		await setAppearance(w, "dark");
		// The chip starts "Give access to a folder": the consent opens for the folder picked, and Cancel gives nothing.
		await strip.getByRole("button", { name: "No folder yet" }).click();
		const consent = w.page.getByRole("dialog", { name: "Give this project access to a folder?" });
		await expect(consent).toBeVisible({ timeout: T });
		await consent.getByRole("button", { name: "Cancel" }).click();
		assert.deepEqual(records(w).projects[0].folders, []);
		// Project settings, Environment, says the same.
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click({ button: "right" });
		await w.page.getByRole("menuitem", { name: "Project settings" }).click();
		const settings = w.page.locator("[data-project-settings]");
		await settings.getByRole("navigation", { name: "Project settings sections" }).getByRole("button", { name: "Environment" }).click();
		await expect(settings.locator("[data-project-environment]")).toBeVisible({ timeout: T });
		await expect(settings.locator("[data-project-folders-empty]")).toContainText("No folder yet");
		await shot(w, "no-folder-environment");
		await w.page.keyboard.press("Escape");

		// Restart: the project and its conversation are still there, still without a folder.
		await relaunch(w);
		await expect(w.page.locator("[data-project-group]").first()).toContainText("Garden", { timeout: T });
		assert.equal(records(w).projects.length, 1);
		assert.equal(records(w).projects[0].id, made[0].id, "the project kept its id");
		// Its conversation is listed under it, named after the project (the project's own chat keeps the
		// project's name), and opens with its history.
		await w.page.locator("[data-project-group]").first().locator("li[data-thread-item]").first().getByRole("button").click();
		await expect(w.page.getByText("Hello from the garden.", { exact: true })).toBeVisible({ timeout: T });
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(w.page.locator("[data-project-folder-strip]").getByRole("button", { name: "No folder yet" })).toBeVisible({
			timeout: T,
		});
		await shot(w, "after-folderless-restart");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("an older install migrates: the folder project opens with its folder, projects.json is left alone", { timeout: 400_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		// What an older Namzu had: only projects.json (it is still written beside the record).
		await w.app.close().catch(() => undefined);
		const list = readFileSync(join(w.userData, "projects.json"), "utf8");
		assert.deepEqual(JSON.parse(list), [w.project]);
		rmSync(join(w.userData, "project-records.json"));
		await launch(w);
		await expect(w.page.locator("[data-project-group]").first()).toContainText("project", { timeout: T });
		const migrated = records(w);
		assert.equal(migrated.projects.length, 1);
		assert.deepEqual(migrated.projects[0].folders, [{ path: w.project, default: true, state: "active" }]);
		assert.equal(migrated.projects[0].filesFolder, undefined);
		assert.deepEqual(migrated.migrated.from, ["projects.json", "project-access.json"]);
		assert.equal(readFileSync(join(w.userData, "projects.json"), "utf8"), list, "the older file was not rewritten");
		await w.page.getByRole("button", { name: /^Open project/ }).first().click();
		const strip = w.page.locator("[data-project-folder-strip]");
		await expect(strip.getByRole("button", { name: "project" })).toBeVisible({ timeout: T });
		await expect(strip.locator("[data-no-folder-card]")).toHaveCount(0);
		await shot(w, "after-folder-project");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
