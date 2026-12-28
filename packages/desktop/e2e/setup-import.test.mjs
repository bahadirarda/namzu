// Bringing over another program's setup, in real Electron and the real CLI host: offered for a project
// that was just added and left alone when the person says not now, then taken from Settings. The other
// program's files are in the run's own home folder.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/setup-import.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch } from "./harness.mjs";

const T = 60000;
const SKILL = "---\nname: release-notes\ndescription: Writes release notes\n---\nList what changed.\n";

function seed(world) {
	for (const [name, text] of [
		[".claude/CLAUDE.md", "Answer briefly.\n"],
		[".claude/skills/release-notes/SKILL.md", SKILL],
	]) {
		const path = join(world.osHome, name);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, text);
	}
}

/** Adds the world's folder. Unlike the harness's own, it does not wait for the box the offer covers. */
async function addProject(w) {
	await w.page.getByRole("button", { name: "Add new project", exact: true }).last().click();
	await w.page.getByRole("menuitem", { name: "Use an existing folder" }).click();
	const consent = w.page.getByRole("dialog", { name: "Trust this folder?" });
	await consent.getByRole("button", { name: "Trust this folder" }).click({ timeout: T });
}

test("a setup is offered, listed before anything is written, and taken from Settings", { timeout: 240000 }, async () => {
	const w = await createWorld({ seed, files: { "CLAUDE.md": "Use pnpm.\n" } });
	const skill = join(w.home, "skills", "release-notes", "SKILL.md");
	const agents = join(w.project, "AGENTS.md");
	let failed = true;
	try {
		await launch(w);
		await addProject(w);

		const offer = w.page.getByRole("dialog", { name: "Choose what to import" });
		await expect(offer).toBeVisible({ timeout: T });
		await expect(offer.getByRole("switch").first()).toBeChecked();
		await offer.getByRole("button", { name: "Not now" }).click();
		await expect(offer).toHaveCount(0);
		assert.deepEqual([existsSync(agents), existsSync(skill)], [false, false]);

		await w.page.getByRole("button", { name: "Settings", exact: true }).click();
		const settings = w.page.getByRole("dialog", { name: "Settings" });
		await settings.getByRole("searchbox").fill("Import your setup");
		await settings.getByRole("button", { name: /^Import your setup/ }).click({ timeout: T });
		await settings.getByRole("button", { name: "Import", exact: true }).click({ timeout: T });
		const dialog = w.page.getByRole("dialog", { name: "Choose what to import" });
		await expect(dialog).toContainText("release-notes", { timeout: T });
		assert.equal(existsSync(skill), false, "listing writes nothing");
		await dialog.getByRole("button", { name: "Import", exact: true }).click();
		const done = w.page.getByRole("dialog", { name: "Imported" });
		await expect(done).toContainText("release-notes", { timeout: T });
		await done.getByRole("button", { name: "Done" }).click();

		assert.equal(readFileSync(skill, "utf8"), SKILL);
		assert.equal(readFileSync(join(w.osHome, ".claude", "skills", "release-notes", "SKILL.md"), "utf8"), SKILL);
		// Taken once, there is nothing left to take.
		await expect(settings.getByText("Nothing to import", { exact: true })).toBeVisible({ timeout: T });
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("the first run offers to bring a setup over", { timeout: 240000 }, async () => {
	const w = await createWorld({ seed, firstRun: "show" });
	let failed = true;
	try {
		await launch(w);
		const band = w.page.getByRole("region", { name: "Import" });
		await expect(band).toBeVisible({ timeout: T });
		await band.getByRole("button", { name: "Review" }).click();
		const dialog = w.page.getByRole("dialog", { name: "Choose what to import" });
		await expect(dialog).toContainText("release-notes", { timeout: T });
		await dialog.getByRole("button", { name: "Not now" }).click();
		await expect(dialog).toHaveCount(0);
		assert.equal(existsSync(join(w.home, "skills", "release-notes")), false);
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
