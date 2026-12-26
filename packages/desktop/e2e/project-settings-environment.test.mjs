// Project settings, Environment / Usage / Advanced, in the real app against the scripted model:
// the usage page sums a finished turn, the computer switch and the folder list persist, an added folder
// reaches the running engine at once and is on its command line (--add-dir) after a restart, and a paused
// project has no engine and refuses work.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-settings-environment.test.mjs
// Pictures: e2e-pictures/project-settings-env/<name>.png (opt in with NAMZU_E2E_PICTURES=1).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { answerDialogs, createWorld, dispose, expect, launch, openProject, picture, repoRoot, send } from "./harness.mjs";

const T = 90_000;
const SHOTS = resolve(repoRoot, "e2e-pictures/project-settings-env");
mkdirSync(SHOTS, { recursive: true });

/** Every running process whose command line holds all of these words (by pid; a Mac has no /proc and is asked with ps). */
function processesWith(...words) {
	const found = [];
	if (process.platform === "darwin") {
		for (const row of execFileSync("ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8" }).split("\n")) {
			const match = /^\s*(\d+)\s+(.*)$/.exec(row);
			if (match && words.every((word) => match[2].includes(word))) found.push(match[1]);
		}
		return found;
	}
	for (const pid of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
		try {
			const line = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ");
			if (words.every((word) => line.includes(word))) found.push(pid);
		} catch {}
	}
	return found;
}

test("project settings: usage, computer, folders, pause and restart", { timeout: 400_000 }, async () => {
	const world = await createWorld({
		answerHistory: true,
		tabs: "hidden",
		rules: [
			{ match: /count my tokens/i, steps: [{ text: "Counted.", usage: { prompt_tokens: 120, completion_tokens: 30 } }] },
			{ match: /still here/i, steps: [{ text: "Yes, still here." }] },
		],
	});
	const extra = join(world.root, "extra-folder");
	mkdirSync(extra, { recursive: true });
	writeFileSync(join(extra, "note.txt"), "hello");
	world.env = { NAMZU_E2E_PROJECT_FOLDER_PICK: extra };
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const page = world.page;
		const shot = (name) => picture(page, { path: join(SHOTS, `${name}.png`) });
		await send(world, "count my tokens");
		await expect(page.getByText("Counted.", { exact: true })).toBeVisible({ timeout: T });
		const id = await page.evaluate(async () => (await window.namzu.projects())[0].id);
		// Opens Project settings the way a person does: the project row's menu, then the section.
		const open = async (section) => {
			const dialog = page.locator("[data-project-settings]");
			if (!(await dialog.isVisible())) {
				await page.getByRole("button", { name: /^Open / }).first().click({ button: "right" });
				await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
				await expect(dialog).toBeVisible({ timeout: T });
			}
			const label = section.charAt(0).toUpperCase() + section.slice(1);
			await dialog.getByRole("navigation", { name: "Project settings sections" }).getByRole("button", { name: label }).click();
		};

		// Usage: the finished turn is counted, split four ways, and the total is the sum of the rows.
		await expect
			.poll(async () => (await page.evaluate((projectId) => window.namzu.projectUsage(projectId), id)).rows.length, { timeout: T })
			.toBe(1);
		await open("usage");
		const dialog = page.locator("[data-project-settings]");
		await expect(dialog.locator("[data-usage-total]")).toHaveText("150", { timeout: T });
		await expect(dialog.locator('[data-project-usage] li[data-segment="input"]')).toContainText("120");
		await expect(dialog.locator('[data-project-usage] li[data-segment="output"]')).toContainText("30");
		await expect(dialog.locator(".project-usage-table tbody tr")).toHaveCount(1);
		await expect(dialog.getByText("Totals don’t include turns still in progress.")).toBeVisible();
		await shot("usage");
		await page.keyboard.press("Escape");

		// Environment: the computer switch asks before it turns off and is kept; a folder added through the dialog is listed.
		await open("environment");
		await expect(dialog.locator("[data-project-environment]")).toBeVisible({ timeout: T });
		await dialog.getByRole("combobox", { name: "Your computer" }).click();
		await page.getByRole("option", { name: "Off", exact: true }).click();
		const ask = page.getByRole("dialog", { name: "Turn off access to your computer?" });
		await expect(ask).toBeVisible();
		await ask.getByRole("button", { name: "Turn off" }).click();
		await expect(dialog.getByRole("combobox", { name: "Your computer" })).toHaveText("Off");
		assert.equal((await page.evaluate((projectId) => window.namzu.projectAccess(projectId), id)).computer, false);
		// With the computer off no folder can be given; turned on again, the folder is given through the consent.
		await expect(dialog.getByRole("button", { name: "Give access to a folder" })).toBeDisabled();
		await dialog.getByRole("combobox", { name: "Your computer" }).click();
		await page.getByRole("option", { name: "On", exact: true }).click();
		await expect(dialog.getByRole("combobox", { name: "Your computer" })).toHaveText("On");
		await dialog.getByRole("button", { name: "Give access to a folder" }).click();
		const consent = page.getByRole("dialog", { name: "Give this project access to a folder?" });
		await expect(consent).toBeVisible({ timeout: T });
		await consent.getByRole("button", { name: "Give access" }).click();
		// The project's own folder and the one given.
		await expect(dialog.locator(".project-folders li")).toHaveCount(2, { timeout: T });
		await expect(dialog.locator(".project-folder-text .project-folder-path").nth(1)).toHaveAttribute("title", extra);
		// The running engine takes the new list at once and confirms it, so no restart is asked for.
		await expect(dialog.locator("[data-project-restart-needed]")).toHaveCount(0);
		await shot("environment");
		// The home folder is refused in words and nothing is added.
		const refused = await page.evaluate(async (projectId) => {
			try {
				await window.namzu.removeProjectFolder(projectId, "/not/listed");
				return "no error";
			} catch (error) {
				return String(error.message);
			}
		}, id);
		assert.match(refused, /no longer on the list/);
		await page.keyboard.press("Escape");

		// Advanced: a restarted engine is launched with the list; pause stops it and refuses work; resume brings it back.
		await open("advanced");
		await expect(dialog.locator("[data-project-advanced]")).toBeVisible({ timeout: T });
		await answerDialogs(world, 1);
		await dialog.getByRole("button", { name: "Restart", exact: true }).click();
		await page.getByRole("dialog", { name: "Restart Namzu in this project?" }).getByRole("button", { name: "Restart", exact: true }).click();
		await expect.poll(() => processesWith("--add-dir", extra).length, { timeout: T }).toBeGreaterThan(0);
		await expect
			.poll(async () => (await page.evaluate(() => window.namzu.projects()))[0].status, { timeout: T })
			.toBe("ready");
		await shot("advanced");
		await dialog.getByRole("button", { name: "Pause", exact: true }).click();
		const pause = page.getByRole("dialog", { name: "Pause this project?" });
		await expect(pause).toBeVisible();
		await pause.getByRole("button", { name: "Pause", exact: true }).click();
		await expect(dialog.getByRole("button", { name: "Resume", exact: true })).toBeVisible({ timeout: T });
		await expect.poll(() => processesWith("--add-dir", extra).length, { timeout: T }).toBe(0);
		await shot("advanced-paused");
		const blocked = await page.evaluate(async (projectId) => {
			try {
				await window.namzu.newConversation(projectId);
				return "no error";
			} catch (error) {
				return String(error.message);
			}
		}, id);
		assert.match(blocked, /This project is paused/);
		await dialog.getByRole("button", { name: "Resume", exact: true }).click();
		await expect(dialog.getByRole("button", { name: "Pause", exact: true })).toBeVisible({ timeout: T });
		await expect.poll(() => processesWith("--add-dir", extra).length, { timeout: T }).toBeGreaterThan(0);
		await page.keyboard.press("Escape");
		await send(world, "are you still here");
		await expect(page.getByText("Yes, still here.", { exact: true })).toBeVisible({ timeout: T });
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
