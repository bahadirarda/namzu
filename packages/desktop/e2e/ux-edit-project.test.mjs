// Editing a project opens Project settings, which holds the name; the folders a project may use are given on
// its Environment page. A given folder reaches the engine: a conversation started afterwards reads a file that
// lives only there, and the list survives a restart.
// Pictures (opt in): EDIT_PROJECT_SHOTS=<folder>.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-edit-project.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
	createWorld,
	dispose,
	expect,
	launch,
	openProject,
	picture,
	pictureDir,
	relaunch,
	repoRoot,
	send,
} from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.EDIT_PROJECT_SHOTS, resolve(repoRoot, "e2e-pictures/edit-project"));
const TOKEN = "SECOND-FOLDER-TOKEN-4417";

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

async function openProjectMenu(w) {
	const group = w.page.locator("[data-project-group]").first();
	// The actions button shows while the pointer is on the heading row; the group also holds the Overview and conversation rows below it.
	await group.locator(".sidebar-project-heading").hover();
	await group.getByRole("button", { name: /^Actions for / }).click();
}
/** The menu's Edit opens Project settings, on the page that holds the name. */
async function openEdit(w) {
	await openProjectMenu(w);
	await w.page.getByRole("menuitem", { name: "Edit", exact: true }).click();
	const settings = w.page.locator("[data-project-settings]");
	await expect(settings).toBeVisible({ timeout: T });
	await expect(settings.getByRole("textbox", { name: "Project name", exact: true })).toBeVisible({ timeout: T });
	// Folders are listed in one place, Project settings, Environment.
	await expect(settings.getByRole("list", { name: "Folders Namzu can use without asking" })).toHaveCount(0);
	await expect(settings.getByRole("button", { name: "Give access to a folder" })).toHaveCount(0);
	return settings;
}
/** Project settings turned to the Environment page, with its list of folders. */
async function openFolders(w) {
	const settings = await openEdit(w);
	await settings
		.getByRole("navigation", { name: "Project settings sections" })
		.getByRole("button", { name: "Environment", exact: true })
		.click();
	await expect(settings.locator("[data-project-environment]")).toBeVisible({ timeout: T });
	const rows = settings.getByRole("list", { name: "Folders Namzu can use without asking" }).locator("li");
	await expect(rows).not.toHaveCount(0, { timeout: T });
	return { settings, rows };
}
async function closeSettings(w, settings) {
	await w.page.keyboard.press("Escape");
	await expect(settings).toHaveCount(0, { timeout: T });
}
const isDefault = (row) => row.locator(".project-folder-badge");

test("a folder given to the project in Environment and made the default is reached by the engine", { timeout: 300000 }, async () => {
	const root = mkdtempSync(join(tmpdir(), "namzu-e2e-editproject-"));
	const second = join(root, "second-folder");
	mkdirSync(second, { recursive: true });
	const notes = join(second, "notes.txt");
	writeFileSync(notes, `${TOKEN}\n`);
	const world = await createWorld({
		keepRoot: root,
		rules: [
			{ match: /read the notes/, steps: [{ tool: "read", args: { path: notes } }, { text: "Read them." }] },
		],
	});
	// What the folder chooser of "Give access to a folder" answers with.
	world.env = { NAMZU_E2E_PROJECT_FOLDER_PICK: second };
	const given = realpathSync(second);
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const id = await world.page.evaluate(async () => (await window.namzu.projects())[0].id);
		const { settings, rows } = await openFolders(world);
		await expect(rows).toHaveCount(1);
		await expect(isDefault(rows.nth(0))).toHaveText("Default");
		await shot(world, "204-edit-project-one-folder");
		const give = settings.getByRole("button", { name: "Give access to a folder" });
		await give.click();
		const consent = world.page.getByRole("dialog", { name: "Give this project access to a folder?" });
		await expect(consent).toBeVisible({ timeout: T });
		await consent.getByRole("button", { name: "Give access" }).click();
		await expect(rows).toHaveCount(2, { timeout: T });
		await expect(rows.nth(1).getByRole("button", { name: /^Set .*second-folder as default$/ })).toBeVisible();
		await shot(world, "206-edit-project-two-folders");
		// The same folder again is refused with a reason, not added twice.
		await give.click();
		await expect(settings.getByRole("alert")).toContainText("That folder is already on the list.", { timeout: T });
		await expect(consent).toHaveCount(0);
		await expect(rows).toHaveCount(2);
		await rows.nth(1).getByRole("button", { name: /^Set .*second-folder as default$/ }).click();
		await expect(isDefault(rows.nth(1))).toHaveText("Default", { timeout: T });
		await expect(isDefault(rows.nth(0))).toHaveCount(0);
		await shot(world, "206-edit-project-make-primary");
		await closeSettings(world, settings);
		// Kept by the app, in its record and in the file of given folders.
		const start = await world.page.evaluate(async (projectId) => (await window.namzu.projectAccess(projectId)).start, id);
		assert.deepEqual(start, { kind: "folder", path: given });
		const saved = JSON.parse(readFileSync(join(world.userData, "project-folders.json"), "utf8"));
		assert.equal(Object.values(saved).length, 1);
		assert.deepEqual(Object.values(saved)[0].extra, [given]);
		// A conversation started afterwards reaches the folder: it reads a file that is only there.
		await world.page.getByRole("button", { name: "New conversation" }).first().click();
		await expect(world.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: T });
		await send(world, "please read the notes");
		await expect(world.page.getByText("Read them.", { exact: true }).first()).toBeVisible({ timeout: T });
		const seen = JSON.stringify(world.model.requests.at(-1)?.messages ?? []);
		assert.ok(seen.includes(TOKEN), "the file in the second folder was read");
		// The list and the default survive a restart.
		await relaunch(world);
		const after = await openFolders(world);
		await expect(after.rows).toHaveCount(2, { timeout: T });
		await expect(after.rows.filter({ hasText: "second-folder" }).locator(".project-folder-badge")).toHaveText(
			"Default",
		);
		await shot(world, "206-edit-project-after-restart");
		await closeSettings(world, after.settings);
		assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("the project folder cannot be removed from the list, and Remove project asks first", { timeout: 240000 }, async () => {
	const world = await createWorld({ rules: [] });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const { settings, rows } = await openFolders(world);
		await expect(rows).toHaveCount(1);
		await expect(rows.nth(0).getByRole("button", { name: /^Remove / })).toHaveCount(0);
		await closeSettings(world, settings);
		await openProjectMenu(world);
		await world.page.getByRole("menuitem", { name: /^Remove project/ }).click();
		await expect(world.page.getByRole("alertdialog")).toContainText("Files on your computer", {
			timeout: T,
		});
		await world.page.getByRole("button", { name: "Cancel" }).click();
		assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
