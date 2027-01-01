import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, relaunch, send } from "./harness.mjs";

async function keyboard(page) {
	await page.keyboard.press("ControlOrMeta+,");
	await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Keyboard", exact: true }).click();
	await expect(page.getByRole("heading", { level: 1, name: "Keyboard" })).toBeVisible();
}

async function bind(page, label, chord, shown) {
	await page.getByRole("searchbox", { name: "Search command shortcuts" }).fill(label);
	await page.getByRole("button", { name: new RegExp(`^${label}: .*Press to change`) }).click();
	await page.keyboard.press(chord);
	await expect(page.getByRole("button", { name: `${label}: ${shown}. Press to change.` })).toBeEnabled();
}

async function closeSettings(page) {
	await page.keyboard.press("Escape");
	await expect(page.getByRole("heading", { level: 1, name: "Keyboard" })).toBeHidden();
}

test("pane and conversation shortcuts update their dispatch, hints and saved settings", { timeout: 180000 }, async () => {
	const world = await createWorld({
		rules: [{ match: /shortcut exercise/, steps: [{ text: "Ready for shortcut exercise." }] }],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await send(world, "shortcut exercise");
		// The first turn starts the engine, which takes as long as the machine needs: wait for the reply itself.
		await expect(world.page.getByText("Ready for shortcut exercise.", { exact: true })).toBeVisible({ timeout: 60000 });
		const page = world.page;
		await keyboard(page);
		await bind(page, "Toggle Files pane", "Control+F9", "Ctrl+F9");
		await page.getByRole("searchbox", { name: "Search command shortcuts" }).fill("Toggle Browser pane");
		await page.getByRole("button", { name: /^Toggle Browser pane: .*Press to change/ }).click();
		await page.keyboard.press("Control+F9");
		await expect(page.getByRole("alert")).toHaveText("This shortcut is already used by Toggle Files pane.");
		await bind(page, "Rename conversation", "Control+F10", "Ctrl+F10");

		for (const width of [660, 1260]) {
			await world.app.evaluate(({ BrowserWindow }, value) => {
				for (const window of BrowserWindow.getAllWindows()) window.setSize(value, 810);
			}, width);
			await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
			const row = page.locator('[data-command="rename-conversation"]');
			assert.ok(await row.evaluate((node) => node.scrollWidth <= node.clientWidth));
		}
		await closeSettings(page);
		await page.keyboard.press("ControlOrMeta+k");
		const palette = page.getByRole("combobox", { name: "Search conversations and actions" });
		await palette.fill("Toggle Files pane");
		await expect(page.locator('[data-command-id="toggle-files"] .command-palette-shortcut')).toHaveText("Ctrl+F9");
		// The conversation action is read from the same saved bindings: its chord must have reached the
		// window before it is pressed, or the press finds the old binding and does nothing.
		await palette.fill("Rename conversation");
		await expect(page.locator('[data-command-id="rename-conversation"] .command-palette-shortcut')).toHaveText("Ctrl+F10");
		// The conversation actions are enabled once the window has the conversation in its list and has finished reading and restoring it:
		// that is the window's own statement that a conversation chord will run, so wait for it before any chord or focus below.
		await expect(page.locator('[data-command-id="rename-conversation"]')).not.toHaveAttribute("data-disabled");
		await page.keyboard.press("Escape");
		const files = page.locator('[data-pane-button="files"]');
		const filesTile = page.locator('.pane-tile[data-pane="files"]');
		await expect(files).toBeVisible();
		await files.focus();
		await page.keyboard.press("ControlOrMeta+Shift+f");
		await expect(filesTile).toBeHidden();
		await page.keyboard.press("Control+F9");
		await expect(filesTile).toBeVisible();

		const composer = page.getByRole("textbox", { name: "Message Namzu" });
		await composer.focus();
		await page.keyboard.press("Control+F10");
		await expect(composer).toBeFocused();
		const rename = page.getByRole("dialog", { name: "Rename conversation" });
		await expect(rename).toBeHidden();
		// A conversation action is dropped while the window is still opening or reading a conversation,
		// which the sidebar and the composer show: wait for them instead of pressing into that gap.
		// Focus is placed only after that, since the window may move it while it settles.
		await expect(page.getByRole("button", { name: "New conversation" }).first()).toBeEnabled();
		await expect(composer).toBeEnabled();
		// The window may still move focus (a pane that finishes opening, a menu handing focus back) after one
		// focus() call; ask again until the button has kept it through two frames, then press the chord.
		const close = filesTile.locator("[data-pane-close]");
		await expect
			.poll(async () => {
				await close.focus();
				return close.evaluate(
					(node) =>
						new Promise((done) =>
							requestAnimationFrame(() =>
								requestAnimationFrame(() => done(document.activeElement === node)),
							),
						),
				);
			})
			.toBe(true);
		await page.keyboard.press("Control+F10");
		await expect(rename).toBeVisible();
		await page.keyboard.press("Escape");

		await relaunch(world);
		// The page has loaded before the app has drawn anything or listens for a key, and a chord pressed
		// into that blank window goes nowhere: wait for the conversation to be back.
		await expect(world.page.getByText("Ready for shortcut exercise.", { exact: true })).toBeVisible({ timeout: 60000 });
		// Its words are there before it is opened, and a conversation action is dropped until it is.
		await expect(world.page.locator('.transcript[data-history-state="authoritative"]')).toBeVisible({ timeout: 60000 });
		await keyboard(world.page);
		const saved = world.page.locator('[data-command="toggle-files"]');
		await expect(saved.getByRole("button", { name: "Toggle Files pane: Ctrl+F9. Press to change." })).toBeVisible();
		await saved.getByRole("button", { name: "Reset Toggle Files pane" }).click();
		await expect(saved.getByRole("button", { name: /^Toggle Files pane: (Ctrl|Cmd)\+Shift\+F/ })).toBeEnabled();
		// Resetting all of them asks first; the button is grey once nothing is left to reset.
		await world.page.getByRole("button", { name: "Reset all shortcuts" }).click();
		const asked = world.page.getByRole("dialog", { name: "Reset all shortcuts?" });
		await asked.getByRole("button", { name: "Reset all", exact: true }).click();
		await expect(asked).toHaveCount(0);
		await expect(world.page.getByRole("button", { name: "Reset all shortcuts" })).toBeDisabled();
		await closeSettings(world.page);
		const restoredFiles = world.page.locator('.pane-tile[data-pane="files"]');
		// The Files pane was open when the app was closed, so it comes back open, once the conversation has
		// been read again. Wait for that before the chord: the pane is drawn after the window itself.
		await expect(restoredFiles).toBeVisible();
		await world.page.getByRole("textbox", { name: "Message Namzu" }).focus();
		await world.page.keyboard.press("ControlOrMeta+Shift+f");
		await expect(restoredFiles).toBeHidden();
		await world.page.getByRole("button", { name: "Toggle sidebar" }).focus();
		await world.page.keyboard.press("ControlOrMeta+Alt+r");
		await expect(world.page.getByRole("dialog", { name: "Rename conversation" })).toBeVisible();
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
