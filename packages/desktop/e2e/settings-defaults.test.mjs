// The defaults of the sleep, sound and Changes pane settings, and that each stays switchable.
// Pictures go to $NAMZU_PICTURES_DIR (default e2e-pictures/settings-defaults/).
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/settings-defaults.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, repoRoot } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.NAMZU_PICTURES_DIR, resolve(repoRoot, "e2e-pictures/settings-defaults"));

async function shot(w, name) {
	mkdirSync(SHOTS, { recursive: true });
	await picture(w.page, { path: join(SHOTS, `${name}.png`) });
}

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

test("sleep and sound start on, and each is switched off in Settings", { timeout: 240000 }, async () => {
	const w = await createWorld({});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await openSettings(w, "Notifications");
		const sound = w.page.getByRole("combobox", { name: "Notification sound" });
		await expect(sound).toHaveText("System sound");
		await shot(w, "after-notifications");
		await sound.click();
		await w.page.getByRole("option", { name: "None", exact: true }).click();
		await expect(sound).toHaveText("None");
		await shot(w, "before-notifications");

		await openSettings(w, "Desktop app");
		const working = w.page.getByRole("switch", { name: "Keep awake while Namzu works", exact: true });
		const battery = w.page.getByRole("switch", { name: "Keep awake on battery", exact: true });
		await expect(working).toBeChecked();
		await expect(battery).toBeChecked();
		await expect(battery).toBeEnabled();
		await shot(w, "after-agent");
		await working.click();
		await expect(working).not.toBeChecked();
		await expect(battery).toBeDisabled();
		await shot(w, "before-agent");
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("background runs of scheduled tasks are a switch in Settings, System", { timeout: 240000 }, async () => {
	const w = await createWorld({});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await openSettings(w, "Desktop app");
		const row = w.page.getByRole("switch", { name: "Run scheduled tasks in the background" });
		await expect(row).toBeVisible({ timeout: T });
		await expect(w.page.getByText("Tasks keep running when Namzu is closed.")).toBeVisible();
		for (const [width, height] of [
			[1280, 900],
			[760, 900],
		]) {
			await w.app.evaluate(
				({ BrowserWindow }, [x, y]) => {
					for (const win of BrowserWindow.getAllWindows()) win.setSize(x, y);
				},
				[width, height],
			);
			await w.page.waitForFunction((x) => window.innerWidth === x, width);
			await w.page.evaluate(
				() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
			);
			await row.scrollIntoViewIfNeeded();
			const box = await row.boundingBox();
			assert.ok(box && box.x >= 0 && box.x + box.width <= width, "the switch stays inside the window");
			await shot(w, `after-schedule-background-${width}`);
		}
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
