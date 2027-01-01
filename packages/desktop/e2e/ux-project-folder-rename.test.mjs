// Renaming a project whose folder Namzu made (an older install's: a new project has no folder, so the
// record of such folders is seeded here) renames its folder too: the conversation records follow the
// folder, the conversation still opens with its history and takes a new message. When something
// holds the folder (here a test copy's folder rename fails the way an open file does on Windows)
// only the shown name changes and the person is told why.
// Pictures (opt in): PROJECT_RENAME_SHOTS=<folder>.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-project-folder-rename.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { addFolderFromSearch, createWorld, dispose, expect, launch, picture, pictureDir, repoRoot, send } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.PROJECT_RENAME_SHOTS, resolve(repoRoot, "e2e-pictures/project-folder-rename"));
const RULES = [
	{ match: /first message/, steps: [{ text: "Reply first." }] },
	{ match: /second message/, steps: [{ text: "Reply second." }] },
];

function flow(name, options, body) {
	test(name, { timeout: 240000 }, async () => {
		const world = await createWorld({ rules: RULES, ...options });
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

/** The folder an older Namzu made for a project: recorded as Namzu's own, so renaming the project renames it. */
const namzuMade = (w, name) => {
	const folder = join(w.userData, "projects", name);
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(w.userData, "project-origins.json"), JSON.stringify({ version: 1, paths: [folder] }));
	return folder;
};
async function createProject(w, name) {
	await addFolderFromSearch(w, join(w.userData, "projects", name));
	await expect(w.page.locator("[data-project-group]").first()).toContainText(name, { timeout: T });
}

// The engine is back and the transient line about the rename is gone from the conversation.
async function settledAfterRename(w) {
	await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: T });
	await expect(w.page.getByText(/Namzu is renaming the project/)).toHaveCount(0, { timeout: T });
}

/** Types the new name in Project settings (the project menu's Edit) and closes it, which saves the field. */
async function renameTo(w, name) {
	const group = w.page.locator("[data-project-group]").first();
	// The actions button shows while the pointer is on the heading row; the group also holds the Overview and conversation rows below it.
	await group.locator(".sidebar-project-heading").hover();
	await group.getByRole("button", { name: /^Actions for / }).click();
	await w.page.getByRole("menuitem", { name: "Edit", exact: true }).click();
	const dialog = w.page.getByRole("dialog", { name: "Project settings" });
	await expect(dialog).toContainText("The folder is renamed too", { timeout: T });
	await dialog.getByLabel("Project name", { exact: true }).fill(name);
	await dialog.getByRole("button", { name: "Close project settings" }).click();
	return { group, dialog };
}

flow("renaming a Namzu project renames its folder and keeps its conversation", { seed: (w) => namzuMade(w, "Trip plan") }, async (w) => {
	await createProject(w, "Trip plan");
	const oldFolder = join(w.userData, "projects", "Trip plan");
	assert.equal(existsSync(oldFolder), true);
	await send(w, "first message");
	await expect(w.page.getByText("Reply first.", { exact: true }).first()).toBeVisible({ timeout: T });
	const records = () => readdirSync(join(w.home, "projects"));
	const before = records();
	assert.equal(before.length, 1, "one project's records");
	const { group, dialog } = await renameTo(w, "Copenhagen Trip");
	// The folder moved, so there is nothing to read about it and the dialog goes.
	await expect(dialog).toHaveCount(0, { timeout: T });
	await expect(group).toContainText("Copenhagen Trip", { timeout: T });
	const newFolder = join(w.userData, "projects", "Copenhagen Trip");
	await expect.poll(() => existsSync(newFolder), { timeout: T }).toBe(true);
	assert.equal(existsSync(oldFolder), false, "the old folder name is gone");
	const after = records();
	assert.equal(after.length, 1, "the records moved, none were left behind");
	assert.notEqual(after[0], before[0], "the records are filed under the new folder");
	// The conversation is still there, with its history, and takes a new message.
	await expect(w.page.getByText("Reply first.", { exact: true }).first()).toBeVisible({ timeout: T });
	await settledAfterRename(w);
	await shot(w, "rename-moved");
	await send(w, "second message");
	await expect(w.page.getByText("Reply second.", { exact: true }).first()).toBeVisible({ timeout: T });
	// A restart-free reopen: the conversation row is listed under the renamed project.
	await expect(w.page.locator("[data-project-group]").first()).toContainText("Copenhagen Trip");
});

flow(
	"when something holds the folder only the shown name changes, and the person is told",
	{ env: { NAMZU_E2E_FOLDER_HELD: "1" }, seed: (w) => namzuMade(w, "Trip plan") },
	async (w) => {
		await createProject(w, "Trip plan");
		const folder = join(w.userData, "projects", "Trip plan");
		await send(w, "first message");
		await expect(w.page.getByText("Reply first.", { exact: true }).first()).toBeVisible({ timeout: T });
		const { group, dialog } = await renameTo(w, "Copenhagen Trip");
		// The dialog stays up over its own close press to say why the folder did not follow, and closes on the next.
		await expect(dialog).toContainText(
			"The folder keeps its name because something is using it. Only the name in Namzu changed.",
			{ timeout: T },
		);
		await expect(group).toContainText("Copenhagen Trip", { timeout: T });
		await dialog.getByRole("button", { name: "Close project settings" }).click();
		await expect(dialog).toHaveCount(0, { timeout: T });
		assert.equal(existsSync(folder), true, "the folder kept its name");
		assert.equal(existsSync(join(w.userData, "projects", "Copenhagen Trip")), false);
		await expect(w.page.getByText("Reply first.", { exact: true }).first()).toBeVisible({ timeout: T });
		await settledAfterRename(w);
		await shot(w, "rename-held");
		await send(w, "second message");
		await expect(w.page.getByText("Reply second.", { exact: true }).first()).toBeVisible({ timeout: T });
	},
);

const gates = mkdtempSync(join(tmpdir(), "namzu-e2e-connect-gate-"));
flow(
	"a renamed project keeps its new name while its folder is asked about again",
	{ env: { NAMZU_E2E_GATE_DIR: gates }, seed: (w) => namzuMade(w, "Trip plan") },
	async (w) => {
		await createProject(w, "Trip plan");
		await send(w, "first message");
		await expect(w.page.getByText("Reply first.", { exact: true }).first()).toBeVisible({ timeout: T });
		const hold = join(gates, "Copenhagen Trip.connect.hold");
		writeFileSync(hold, "");
		const { group } = await renameTo(w, "Copenhagen Trip");
		await expect.poll(() => existsSync(join(gates, "Copenhagen Trip.connect.held")), { timeout: T }).toBe(true);
		const newFolder = join(w.userData, "projects", "Copenhagen Trip");
		writeFileSync(join(newFolder, "namzu.config.json"), JSON.stringify({ permissions: { bash: "ask" } }));
		rmSync(hold);
		const dialog = w.page.getByRole("dialog", { name: "Trust this folder?" });
		await expect(dialog).toContainText("changed since you last trusted it", { timeout: T });
		await expect(dialog).toContainText("permission rules added");
		// The rename stands: the folder, its row and its conversation are all under the new name.
		assert.equal(existsSync(newFolder), true);
		assert.equal(existsSync(join(w.userData, "projects", "Trip plan")), false);
		await expect(group).toContainText("Copenhagen Trip");
		await shot(w, "rename-asked-again");
		await dialog.getByRole("button", { name: "Trust and open" }).click();
		await expect(dialog).toContainText("Open Details to see exactly what would run", { timeout: T });
		await dialog.getByRole("button", { name: "Trust and open" }).click();
		await expect(dialog).toHaveCount(0, { timeout: T });
		await expect(w.page.getByText("Reply first.", { exact: true }).first()).toBeVisible({ timeout: T });
		await settledAfterRename(w);
		await send(w, "second message");
		await expect(w.page.getByText("Reply second.", { exact: true }).first()).toBeVisible({ timeout: T });
	},
);

flow("the new-project dialog is the form alone, over the view that was open", {}, async (w) => {
	await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
	const dialog = w.page.getByRole("dialog", { name: "New project" });
	await expect(dialog).toBeVisible({ timeout: T });
	await expect(dialog.locator("img")).toHaveCount(0);
	await w.page.getByLabel("Project name").fill("Copenhagen Trip");
	await shot(w, "new-project-screen-2");
});
