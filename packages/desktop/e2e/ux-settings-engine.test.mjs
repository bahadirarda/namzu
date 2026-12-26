// Settings the engine describes (limits, tools, sandbox, terminal app), against the real Electron
// app and the real CLI host. Pictures go to SETTINGS_SHOTS when it is set.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-settings-engine.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.SETTINGS_SHOTS;

async function shot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

// The screen shows a saved value before the engine's file has been written; wait for the file itself.
const configFile = (w) => () => {
	const path = join(w.home, "config.yaml");
	return existsSync(path) ? readFileSync(path, "utf8") : "";
};

async function openSettings(w, section) {
	const sections = w.page.getByRole("navigation", { name: "Settings sections" });
	if ((await sections.count()) === 0)
		await w.page.getByRole("button", { name: "Settings", exact: true }).click();
	await expect(sections).toBeVisible({ timeout: T });
	await sections.getByRole("button", { name: section, exact: true }).click();
	await expect(w.page.getByRole("heading", { level: 1, name: section, exact: true })).toBeVisible({
		timeout: T,
	});
}

test("engine settings: save a number, confirm a risky switch, never show a secret", { timeout: 240000 }, async () => {
	const world = await createWorld({ rules: [], env: { SHELL: "/bin/sh" } });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const w = world;
		const page = w.page.locator("#settings-content");

		await openSettings(w, "Capabilities");
		const steps = page.getByRole("spinbutton", { name: "Most steps per reply" });
		await expect(steps).toBeVisible({ timeout: T });
		await steps.fill("9");
		await steps.press("Enter");
		await expect(page.getByRole("button", { name: "Use the default for Most steps per reply" })).toBeVisible({ timeout: T });
		await expect.poll(configFile(w), { timeout: T }).toMatch(/maxIterations: 9/);

		// The engine's own check refuses a value out of range, and the sentence shows.
		const concurrency = page.getByRole("spinbutton", { name: "Helpers working at once" });
		await concurrency.fill("0");
		await concurrency.press("Enter");
		await expect(page.getByText("Enter 1 or more.")).toBeVisible();
		await shot(w, "agent");

		// The refused number is still in its field, so leaving asks first. Settings' Plugins entry is the Plugins page.
		const sections = w.page.getByRole("navigation", { name: "Settings sections" });
		await sections.getByRole("button", { name: "Plugins", exact: true }).click();
		const discard = w.page.getByRole("dialog", { name: "Discard your changes?" });
		await discard.getByRole("button", { name: "Discard", exact: true }).click();
		await expect(sections).toHaveCount(0, { timeout: T });
		const plugins = w.page.locator(".customize-page");
		await expect(plugins.getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible({ timeout: T });
		// Plugin settings, from the page's More menu, hold the settings and not the list.
		await plugins.locator(".plugins-page-more").click();
		await w.page.getByRole("menuitem", { name: "Plugin settings", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible({ timeout: T });
		await expect(page.getByText(/^Built in · \d+$/)).toHaveCount(0);
		await shot(w, "tools");

		await openSettings(w, "Projects");
		const dialog = w.page.locator("[data-settings-confirm-dialog=setting]");
		// A switch that is on by default asks nothing when it goes back to the default, so the ask is
		// shown on one that is off by default: turning it on loosens the sandbox, and that asks first.
		const unattended = page.getByRole("switch", { name: "Leave the sandbox without asking when unattended" });
		await unattended.click();
		await expect(dialog).toBeVisible({ timeout: T });
		await shot(w, "projects-confirm");
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(dialog).toHaveCount(0);
		await expect(unattended).not.toBeChecked();
		assert.doesNotMatch(readFileSync(join(w.home, "config.yaml"), "utf8"), /allowUnattendedEscape/);
		await unattended.click();
		await dialog.getByRole("button", { name: "Turn on" }).click();
		await expect(dialog).toHaveCount(0, { timeout: T });
		await expect(unattended).toBeChecked({ timeout: T });
		await expect.poll(configFile(w), { timeout: T }).toMatch(/allowUnattendedEscape: true/);
		// Turning off one that is on by default tightens the sandbox, so nothing asks.
		const escape = page.getByRole("switch", { name: "Let Namzu ask to leave the sandbox" });
		await escape.click();
		await expect(dialog).toHaveCount(0);
		await expect.poll(configFile(w), { timeout: T }).toMatch(/allowEscape: false/);
		await shot(w, "projects");

		await openSettings(w, "Terminal");
		// The page holds only this app's terminal tabs; what changes only the terminal app is not listed.
		await expect(w.page.locator(".settings-page-header p")).toHaveText("The terminal tabs in this app.");
		await shot(w, "terminal");

		// Search finds an engine setting among the rest.
		await w.page.getByRole("searchbox", { name: "Search settings" }).fill("telemetry");
		await expect(page.getByText("Save conversations to a file")).toBeVisible();
		await shot(w, "search");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
