// A project with a second repository it was given access to, in real Electron and the real CLI host:
// Changes offers a choice of repository only then, and Commit commits in the chosen one and no other.
// Real git in throwaway folders with their own identity; the model is scripted.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/added-folder-repository.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;

const git = (cwd, ...args) =>
	execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
	}).trim();

function repository(folder, file) {
	mkdirSync(folder, { recursive: true });
	git(folder, "init", "-q", "-b", "trunk");
	git(folder, "config", "user.name", "Fixture");
	git(folder, "config", "user.email", "fixture@example.invalid");
	git(folder, "config", "commit.gpgsign", "false");
	writeFileSync(join(folder, file), "one\n");
	git(folder, "add", "-A");
	git(folder, "commit", "-q", "-m", "Start");
}

async function giveAccess(w, folder) {
	await w.app.evaluate((_e, path) => {
		globalThis.__e2eDialog.open = [path];
	}, folder);
	await w.page.locator("[data-project-group]").first().getByRole("button", { name: /^Open / }).first().click({ button: "right" });
	await w.page.getByRole("menuitem", { name: "Edit", exact: true }).click();
	const settings = w.page.locator("[data-project-settings]");
	await settings.getByRole("navigation", { name: "Project settings sections" }).getByRole("button", { name: "Environment" }).click();
	await settings.getByRole("button", { name: "Give access to a folder" }).click({ timeout: T });
	const consent = w.page.getByRole("dialog", { name: "Give this project access to a folder?" });
	await consent.getByRole("button", { name: "Give access" }).click({ timeout: T });
	await expect(consent).toHaveCount(0, { timeout: T });
	await w.page.keyboard.press("Escape");
	await expect(settings).toHaveCount(0, { timeout: T });
}

test("Changes and Commit work in the repository that is chosen", { timeout: 280000 }, async () => {
	const w = await createWorld({
		tabs: "hidden",
		rules: [{ match: /hello/i, steps: [{ text: "Hello." }] }],
		seed: (world) => {
			repository(world.project, "app.txt");
			repository(join(world.root, "library"), "library.txt");
		},
	});
	const library = join(w.root, "library");
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await send(w, "hello");
		await expect(w.page.getByText("Hello.", { exact: true }).first()).toBeVisible({ timeout: T });
		// The words show while the reply is still running: these are saved after it, as a person's own.
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		writeFileSync(join(w.project, "app.txt"), "app changed\n");
		writeFileSync(join(library, "library.txt"), "library changed\n");

		const scope = w.page.getByRole("button", { name: /^Diff scope:/ });
		const choices = w.page.getByRole("menu", { name: "Diff scope" });
		const repositoryRow = choices.getByRole("menuitem", { name: /^Repository/ });
		await w.page.getByRole("button", { name: "Changes", exact: true }).click();
		await scope.click({ timeout: T });
		await expect(choices).toBeVisible();
		await expect(repositoryRow).toHaveCount(0);
		await w.page.keyboard.press("Escape");

		await giveAccess(w, library);
		await scope.click();
		await repositoryRow.click({ timeout: T });
		await w.page.getByRole("menu", { name: "Repository" }).getByRole("menuitemradio", { name: /library/ }).click();
		await expect(w.page.getByText("library.txt").first()).toBeVisible({ timeout: T });
		await expect(w.page.getByText("app.txt")).toHaveCount(0);

		await w.page.getByRole("button", { name: "Commit…", exact: true }).click({ timeout: T });
		const dialog = w.page.locator("[data-commit-dialog]");
		const file = dialog.locator("li").filter({ hasText: "library.txt" });
		await file.getByRole("checkbox").check({ timeout: T });
		await dialog.getByRole("textbox", { name: "Commit message" }).fill("Change the library");
		await dialog.getByRole("button", { name: "Commit", exact: true }).click();
		await expect.poll(() => git(library, "log", "-1", "--format=%s"), { timeout: T }).toBe("Change the library");
		assert.equal(git(library, "status", "--porcelain"), "");
		assert.equal(git(w.project, "log", "-1", "--format=%s"), "Start");
		assert.match(git(w.project, "status", "--porcelain"), /M app\.txt/);
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
