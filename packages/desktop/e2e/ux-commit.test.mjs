// Commit changes from the session panel: in a trusted folder, the dialog lists the folder's changes with
// this conversation's ticked. A written message is used as it is; a blank one is written by the small
// model when Commit is pressed (a plain one when it cannot). Never pushing and never skipping a hook. Real Electron, real CLI host, real git in a throwaway
// repository with its own identity; the model is scripted.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/ux-commit.test.mjs
// Pictures: e2e-pictures/sess-panel-20261117/<name>.png.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, picture, repoRoot, send } from "./harness.mjs";

const T = 90000;
const SHOTS = resolve(repoRoot, "e2e-pictures/sess-panel-20261117");
mkdirSync(SHOTS, { recursive: true });
const shot = (w, name) => picture(w.page, { path: join(SHOTS, `${name}.png`) });
const AUDIT = "I did not run a check: it is a plain text file.";

const git = (cwd, ...args) =>
	execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
	});

function repoWorld(options = {}) {
	return createWorld({
		answerHistory: true,
		answerAudit: AUDIT,
		tabs: "hidden",
		files: { "b.txt": "one\n", "notes.txt": "one\n" },
		rules: [{ match: /make the file/i, steps: [{ tool: "write", args: { path: "added.txt", content: "one\ntwo\n" } }, { text: "Made the file." }] }],
		seed: (w) => {
			// The check before a turn may end is off unless the project asks for it; this flow is about that check.
			writeFileSync(join(w.project, "namzu.config.json"), JSON.stringify({ sandbox: { enabled: false }, limits: { doneGate: true } }));
			git(w.project, "init", "-q", "-b", "trunk");
			git(w.project, "config", "user.name", "Fixture");
			git(w.project, "config", "user.email", "fixture@example.invalid");
			git(w.project, "config", "commit.gpgsign", "false");
			git(w.project, "add", "-A");
			git(w.project, "commit", "-q", "-m", "Start");
		},
		...options,
	});
}

const panel = (w) => w.page.getByTestId("session-panel");
const dialog = (w) => w.page.locator("[data-commit-dialog]");

async function makeTheFile(w) {
	await send(w, "make the file");
	const accept = w.page.getByRole("region", { name: "Permission to act" }).getByRole("button", { name: "Allow once", exact: true });
	await accept.click({ timeout: T }).catch(() => {});
	await expect(w.page.getByText(AUDIT).first()).toBeVisible({ timeout: T });
	await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
}

test("Commit changes commits only this conversation's files with the edited message, and never pushes", { timeout: 280000 }, async () => {
	const world = await repoWorld({ commitMessage: "Add a two-line file for the notes" });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const w = world;
		await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.setSize(1280, 820)));
		// The details panel is an ordinary conversation's; the project's own chat has its threads there.
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await send(w, "hello");
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		// The panel the project's chat had open stays open beside the next conversation.
		await expect(w.page.getByTestId("session-panel-toggle")).toHaveAttribute("aria-pressed", "true");
		const button = w.page.getByTestId("session-commit");
		// No edits yet: it opens all the same, since the box lists whatever the folder has changed. Here
		// that is nothing, so there is nothing to tick and nothing to commit.
		await expect(button).toBeEnabled({ timeout: T });
		await button.click();
		await expect(dialog(w).locator("[data-commit-branch]")).toHaveText("On trunk", { timeout: T });
		await expect(dialog(w).getByRole("checkbox", { checked: true })).toHaveCount(0);
		await expect(dialog(w).getByRole("button", { name: "Commit", exact: true })).toBeDisabled();
		await w.page.keyboard.press("Escape");
		await expect(dialog(w)).toHaveCount(0);
		await makeTheFile(w);
		writeFileSync(join(w.project, "b.txt"), "changed by hand\n");
		await expect(button).toBeEnabled({ timeout: T });
		const configBefore = git(w.project, "config", "--list", "--local");
		await button.click();
		await expect(dialog(w)).toBeVisible({ timeout: T });
		// Every change of the folder is listed: this conversation's ticked, the hand edit not.
		const files = dialog(w).getByRole("list", { name: "Changed by this conversation" }).locator("li");
		await expect(files).toHaveCount(1, { timeout: T });
		await expect(files.first()).toContainText("added.txt");
		await expect(files.first().getByRole("checkbox")).toBeChecked();
		const others = dialog(w).getByRole("list", { name: "Other changes in this folder" }).locator("li");
		await expect(others).toHaveCount(1);
		await expect(others.first()).toContainText("b.txt");
		await expect(others.first().getByRole("checkbox")).not.toBeChecked();
		await expect(dialog(w)).toContainText("This repository has no remote to push to.");
		await expect(dialog(w).locator("[data-commit-branch]")).toHaveText("On trunk");
		// The box opens at once: a blank message is written when Commit is pressed, not before.
		const box = dialog(w).getByRole("textbox", { name: "Commit message" });
		await expect(box).toHaveValue("");
		await expect(dialog(w)).toContainText("A blank message is written when you commit.");
		assert.equal(w.model.sideRequests.filter((r) => r.kind === "commit").length, 0, "nothing was asked before Commit");
		await shot(w, "commit-dialog");
		await dialog(w).getByRole("button", { name: "Commit", exact: true }).click();
		await expect(dialog(w).locator("[data-commit-result]")).toContainText("Add a two-line file for the notes", { timeout: T });
		await shot(w, "commit-done");
		// The model was asked once, with this file's change and not the hand edit.
		const asked = w.model.sideRequests.filter((r) => r.kind === "commit");
		assert.equal(asked.length, 1);
		const sent = JSON.stringify(asked[0].request);
		assert.ok(sent.includes("added.txt"), "the conversation's file is named");
		assert.ok(!sent.includes("changed by hand"), "an unticked change is never sent");
		assert.equal(git(w.project, "log", "-1", "--format=%s").trim(), "Add a two-line file for the notes");
		assert.deepEqual(git(w.project, "show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean), ["added.txt"]);
		assert.equal(git(w.project, "status", "--porcelain").trim(), "M b.txt", "the hand edit is still dirty");
		await dialog(w).getByRole("button", { name: "Close" }).click();
		await expect(dialog(w)).toHaveCount(0);

		// The hand edit is committed only when it is ticked, under the person's own words.
		await button.click();
		await expect(others).toHaveCount(1, { timeout: T });
		await others.first().getByRole("checkbox").check();
		await box.fill("Change b by hand");
		await dialog(w).getByRole("button", { name: "Commit", exact: true }).click();
		await expect(dialog(w).locator("[data-commit-result]")).toContainText("Change b by hand", { timeout: T });
		assert.equal(git(w.project, "log", "-1", "--format=%s").trim(), "Change b by hand");
		assert.deepEqual(git(w.project, "show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean), ["b.txt"]);
		assert.equal(w.model.sideRequests.filter((r) => r.kind === "commit").length, 1, "a written message asks no model");
		assert.equal(git(w.project, "remote"), "", "there was nowhere to push, and nothing tried");
		assert.equal(git(w.project, "config", "--list", "--local"), configBefore, "no setting changed");
		await dialog(w).getByRole("button", { name: "Close" }).click();
		await expect(dialog(w)).toHaveCount(0);
		assert.deepEqual(world.faults ?? [], [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a failing hook is shown as it said it and nothing is committed; a missing small model gives the plain message", { timeout: 280000 }, async () => {
	const world = await repoWorld();
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const w = world;
		await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.setSize(1280, 820)));
		// The details panel is an ordinary conversation's; the project's own chat has its threads there.
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await send(w, "hello");
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		const hook = join(world.project, ".git", "hooks", "pre-commit");
		mkdirSync(join(world.project, ".git", "hooks"), { recursive: true });
		writeFileSync(hook, '#!/bin/sh\necho "the hook says no" >&2\nexit 1\n');
		chmodSync(hook, 0o755);
		// The panel the project's chat had open stays open beside the next conversation.
		await expect(w.page.getByTestId("session-panel-toggle")).toHaveAttribute("aria-pressed", "true");
		await makeTheFile(w);
		await w.page.getByTestId("session-commit").click();
		await expect(dialog(w)).toBeVisible({ timeout: T });
		await expect(dialog(w).getByRole("textbox", { name: "Commit message" })).toHaveValue("", { timeout: T });
		await dialog(w).getByRole("button", { name: "Commit", exact: true }).click();
		await expect(dialog(w).getByRole("alert")).toContainText("the hook says no", { timeout: T });
		await shot(w, "commit-hook-failed");
		assert.equal(git(world.project, "log", "--format=%s").trim(), "Start", "nothing was committed");
		// The dialog is still open and usable. The scripted model refuses the request, so once the hook
		// lets it through, the commit carries the plain, deterministic message.
		await expect(dialog(w).getByRole("button", { name: "Commit", exact: true })).toBeEnabled();
		rmSync(hook);
		await dialog(w).getByRole("button", { name: "Commit", exact: true }).click();
		await expect(dialog(w).locator("[data-commit-result]")).toContainText("Add added.txt", { timeout: T });
		assert.equal(git(world.project, "log", "-1", "--format=%s").trim(), "Add added.txt");
		await dialog(w).getByRole("button", { name: "Close" }).click();
		await expect(dialog(w)).toHaveCount(0);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
