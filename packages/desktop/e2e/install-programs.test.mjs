// A program that is not installed is installed from Settings with one button, in the background:
// no terminal, no command on screen. A stand-in `npm` (never the real one) writes a stand-in
// `codex` next to itself, or fails the way npm does, so nothing is installed on the machine.
// Pictures go to $NAMZU_PICTURES_DIR (default e2e-pictures/install-programs/).
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/install-programs.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, repoRoot } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.NAMZU_PICTURES_DIR, resolve(repoRoot, "e2e-pictures/install-programs"));

const FAKE_NPM = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const mode = fs.readFileSync(process.env.FAKE_NPM_MODE, "utf8").trim();
if (mode === "denied") { console.error("npm ERR! code EACCES\\nnpm ERR! permission denied"); process.exit(243); }
if (mode === "offline") { console.error("npm ERR! code ENOTFOUND registry.npmjs.org"); process.exit(1); }
const bin = path.dirname(process.argv[1]);
if (process.platform === "win32") fs.writeFileSync(path.join(bin, "codex.cmd"), "@echo codex-cli 0.200.0\\r\\n");
else fs.writeFileSync(path.join(bin, "codex"), '#!/bin/sh\\necho "codex-cli 0.200.0"\\n', { mode: 0o755 });
`;

const HIDE_INSTALLED = join(dirname(fileURLToPath(import.meta.url)), "hide-installed-engines.cjs");

async function shot(w, name) {
	mkdirSync(SHOTS, { recursive: true });
	await picture(w.page, { path: join(SHOTS, `${name}.png`) });
}

async function openDesktopApp(w) {
	const sections = w.page.getByRole("navigation", { name: "Settings sections" });
	if ((await sections.count()) === 0)
		await w.page.getByRole("button", { name: "Settings", exact: true }).click();
	await expect(sections).toBeVisible({ timeout: T });
	await sections.getByRole("button", { name: "Desktop app", exact: true }).click();
	await expect(w.page.getByRole("heading", { level: 1, name: "Desktop app", exact: true })).toBeVisible({ timeout: T });
}

function flow(name, mode, body) {
	test(name, { timeout: 240000 }, async () => {
		const control = mkdtempSync(join(tmpdir(), "namzu-e2e-install-"));
		const modeFile = join(control, "mode");
		writeFileSync(modeFile, mode);
		const pathPrefix = mkdtempSync(join(tmpdir(), "namzu-e2e-bin-"));
		// "Missing" has to be true on a developer's own computer too: nothing on PATH but the stand-ins,
		// Node (the stand-in npm is a script of it) and the system's own programs.
		// Windows starts a `.cmd`, which names Node itself; elsewhere the script is the program and finds Node on PATH.
		const windows = process.platform === "win32";
		if (windows) {
			writeFileSync(join(pathPrefix, "npm.js"), FAKE_NPM);
			writeFileSync(join(pathPrefix, "npm.cmd"), `@"${process.execPath}" "%~dp0npm.js" %*\r\n`);
		} else {
			writeFileSync(join(pathPrefix, "npm"), FAKE_NPM);
			chmodSync(join(pathPrefix, "npm"), 0o755);
			symlinkSync(process.execPath, join(pathPrefix, "node"));
		}
		const PATH = windows
			? `${pathPrefix};${join(process.env.SystemRoot ?? "C:\\Windows", "System32")}`
			: `${pathPrefix}:/usr/bin:/bin:/usr/sbin:/sbin`;
		const w = await createWorld({ pathPrefix, mainPreload: HIDE_INSTALLED, env: { FAKE_NPM_MODE: modeFile, PATH, ...(windows ? {} : { SHELL: "/bin/sh" }) } });
		let failed = true;
		try {
			await launch(w);
			await openProject(w);
			await openDesktopApp(w);
			await body(w);
			assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(w, { failed });
			rmSync(control, { recursive: true, force: true });
			rmSync(pathPrefix, { recursive: true, force: true });
		}
	});
}

flow("a fresh profile shows the download switch on, and a missing program installs in one click", "ok", async (w) => {
	const auto = w.page.getByRole("switch", { name: "Download updates automatically" });
	if ((await auto.count()) > 0) await expect(auto).toBeChecked();
	const row = w.page.locator("#setting-engine-codex-cli");
	await expect(row).toContainText("Not installed", { timeout: T });
	await expect(row.getByRole("button", { name: "Install Codex CLI" })).toBeVisible();
	const text = await w.page.locator(".engine-updates").innerText();
	assert.doesNotMatch(text, /npm install|install -g|curl |Copy/u, "no command is printed by default");
	await picture(row.locator("xpath=ancestor::section[1]"), { path: join(SHOTS, "before-install.png") });
	await row.getByRole("button", { name: "Install Codex CLI" }).click();
	await expect(row).toContainText("0.200.0", { timeout: T });
	await expect(row).not.toContainText("Not installed");
	await picture(row.locator("xpath=ancestor::section[1]"), { path: join(SHOTS, "after-install.png") });
});

flow("a refused install says why in plain words and offers to try again", "denied", async (w) => {
	const row = w.page.locator("#setting-engine-codex-cli");
	await row.getByRole("button", { name: "Install Codex CLI" }).click();
	await expect(row).toContainText("Install failed", { timeout: T });
	await expect(row).toContainText("permission");
	await expect(row.getByRole("button", { name: "Install Codex CLI" })).toBeVisible();
	await picture(row.locator("xpath=ancestor::section[1]"), { path: join(SHOTS, "failed-install.png") });
});

flow("the command is only behind Install another way, then Show the command", "ok", async (w) => {
	const row = w.page.locator("#setting-engine-codex-cli");
	await row.getByRole("button", { name: "Install Codex another way" }).click();
	const dialog = w.page.getByRole("dialog", { name: "Install Codex another way" });
	await expect(dialog).toBeVisible({ timeout: T });
	await expect(dialog).not.toContainText("npm install");
	await dialog.getByRole("button", { name: "Show the command" }).click();
	await expect(dialog).toContainText("npm install -g @openai/codex");
	await shot(w, "command-dialog");
});
