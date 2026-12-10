// Edit project: the name and several source folders, the first one the primary. The extra
// folders reach the engine: a conversation started afterwards reads a file that lives only in the
// second folder, and the saved list survives a restart.
// Pictures (opt in): EDIT_PROJECT_SHOTS=<folder>.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-edit-project.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
const SHOTS = pictureDir(process.env.EDIT_PROJECT_SHOTS, resolve(repoRoot, "research/edit-project"));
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

async function openEdit(w) {
	const group = w.page.locator("[data-project-group]").first();
	// The actions button shows while the pointer is on the heading row; the group also holds the Overview and conversation rows below it.
	await group.locator(".sidebar-project-heading").hover();
	await group.getByRole("button", { name: /^Actions for / }).click();
	await w.page.getByRole("menuitem", { name: "Edit", exact: true }).click();
	const dialog = w.page.getByRole("dialog", { name: "Edit project" });
	await expect(dialog).toBeVisible({ timeout: T });
	await expect(dialog.getByRole("list", { name: "Source folders" }).locator("li")).not.toHaveCount(0, {
		timeout: T,
	});
	return dialog;
}

test("Edit project adds a second folder, makes it primary, and the engine reaches it", { timeout: 300000 }, async () => {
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
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const dialog1 = await openEdit(world);
		await expect(dialog1.getByRole("list", { name: "Source folders" }).locator("li")).toHaveCount(1);
		await expect(dialog1.getByText("Primary", { exact: true })).toBeVisible();
		await shot(world, "204-edit-project-one-folder");
		// Add folder opens the native dialog at once: the stub answers with the second folder.
		await world.app.evaluate((_e, folder) => {
			globalThis.__e2eDialog.open = [folder];
		}, second);
		await dialog1.getByRole("button", { name: "Add folder" }).click();
		const rows = dialog1.getByRole("list", { name: "Source folders" }).locator("li");
		await expect(rows).toHaveCount(2, { timeout: T });
		await expect(rows.nth(1).getByRole("button", { name: "Make primary" })).toBeVisible();
		await shot(world, "206-edit-project-two-folders");
		// The same folder again is refused with a reason, not added twice.
		await dialog1.getByRole("button", { name: "Add folder" }).click();
		await expect(dialog1.getByRole("status")).toContainText("already in the project", { timeout: T });
		await expect(rows).toHaveCount(2);
		await rows.nth(1).getByRole("button", { name: "Make primary" }).click();
		await expect(rows.nth(0)).toContainText("second-folder");
		await expect(rows.nth(0)).toContainText("Primary");
		await shot(world, "206-edit-project-make-primary");
		await dialog1.getByRole("button", { name: "Save" }).click();
		await expect(dialog1).toHaveCount(0, { timeout: T });
		// Kept on disk, and a new reading of the dialog shows the same order.
		const saved = JSON.parse(readFileSync(join(world.userData, "project-folders.json"), "utf8"));
		assert.equal(Object.values(saved).length, 1);
		const record = Object.values(saved)[0];
		assert.equal(record.primary, second);
		assert.deepEqual(record.extra, [second]);
		const again = await openEdit(world);
		await expect(again.getByRole("list", { name: "Source folders" }).locator("li").nth(0)).toContainText(
			"second-folder",
		);
		await again.getByRole("button", { name: "Cancel" }).click();
		await expect(again).toHaveCount(0, { timeout: T });
		// A conversation started after the save reaches the folder: it reads a file that is only there.
		await world.page.getByRole("button", { name: "New conversation" }).first().click();
		await expect(world.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: T });
		await send(world, "please read the notes");
		await expect(world.page.getByText("Read them.", { exact: true }).first()).toBeVisible({ timeout: T });
		const seen = JSON.stringify(world.model.requests.at(-1)?.messages ?? []);
		assert.ok(seen.includes(TOKEN), "the file in the second folder was read");
		// The list survives a restart.
		await relaunch(world);
		const afterRestart = await openEdit(world);
		await expect(
			afterRestart.getByRole("list", { name: "Source folders" }).locator("li").nth(0),
		).toContainText("second-folder", { timeout: T });
		await shot(world, "206-edit-project-after-restart");
		assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("the project folder cannot be removed from the list, and Remove local project asks first", { timeout: 240000 }, async () => {
	const world = await createWorld({ rules: [] });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const dialog = await openEdit(world);
		const rows = dialog.getByRole("list", { name: "Source folders" }).locator("li");
		await expect(rows.nth(0).getByRole("button", { name: /^Remove / })).toBeDisabled();
		await dialog.getByRole("button", { name: "Remove local project" }).click();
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
