import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

// Pictures are written only when NAMZU_E2E_SHOTS names a folder.
const shots = process.env.NAMZU_E2E_SHOTS;
async function shoot(page, name) {
	if (!shots) return;
	mkdirSync(shots, { recursive: true });
	await page.screenshot({ path: join(shots, `${name}.png`) });
}

test("the shortcuts sheet opens on Ctrl+/ and from the Help menu, lists every group and follows a changed shortcut", { timeout: 180000 }, async () => {
	const world = await createWorld({
		rules: [{ match: /sheet exercise/, steps: [{ text: "Ready for sheet exercise." }] }],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await send(world, "sheet exercise");
		const page = world.page;
		await expect(page.getByText("Ready for sheet exercise.", { exact: true })).toBeVisible({ timeout: 60000 });

		await page.keyboard.press("ControlOrMeta+/");
		const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
		await expect(sheet).toBeVisible();
		for (const group of ["General", "Conversation", "Composer", "Navigation", "Panels"])
			await expect(sheet.getByRole("region", { name: group })).toBeVisible();
		await expect(sheet.locator('[data-command="command-palette"]')).toContainText("Open command palette");
		await shoot(page, "sheet-default");

		const search = sheet.getByRole("searchbox", { name: "Search shortcuts" });
		await search.fill("sidebar");
		await expect(sheet.locator('[data-command="toggle-sidebar"]')).toBeVisible();
		await expect(sheet.locator('[data-command="send-message"]')).toBeHidden();
		await shoot(page, "sheet-search");
		await search.fill("nothing like this");
		await expect(sheet.getByText("No matching shortcuts.")).toBeVisible();
		await shoot(page, "sheet-empty");

		// Escape closes the sheet and does not stop anything behind it.
		await page.keyboard.press("Escape");
		await expect(sheet).toBeHidden();
		await page.keyboard.press("ControlOrMeta+/");
		await expect(sheet).toBeVisible();
		await page.keyboard.press("ControlOrMeta+/");
		await expect(sheet).toBeHidden();

		// The Help menu opens the same sheet.
		const items = await world.app.evaluate(({ Menu }) =>
			Menu.getApplicationMenu()
				?.items.find((item) => item.label === "Help")
				?.submenu?.items.map((item) => item.label),
		);
		assert.ok(items?.some((label) => label.startsWith("Keyboard shortcuts")), `Help menu: ${items}`);
		await world.app.evaluate(({ Menu }) => {
			const help = Menu.getApplicationMenu()?.items.find((item) => item.label === "Help");
			help?.submenu?.items.find((item) => item.label.startsWith("Keyboard shortcuts"))?.click();
		});
		await expect(sheet).toBeVisible();
		await page.keyboard.press("Escape");

		// The sheet reads the saved bindings.
		await page.keyboard.press("ControlOrMeta+,");
		await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Keyboard", exact: true }).click();
		await page.getByRole("searchbox", { name: "Search command shortcuts" }).fill("Toggle sidebar");
		await page.getByRole("button", { name: /^Toggle sidebar: .*Press to change/ }).click();
		await page.keyboard.press("Control+F9");
		await expect(page.getByRole("button", { name: "Toggle sidebar: Ctrl+F9. Press to change." })).toBeEnabled();
		await page.keyboard.press("Escape");
		await page.keyboard.press("ControlOrMeta+/");
		await expect(sheet.locator('[data-command="toggle-sidebar"]')).toContainText("F9");

		// Narrow window: nothing spills out of a row.
		await world.app.evaluate(({ BrowserWindow }) => {
			for (const window of BrowserWindow.getAllWindows()) window.setSize(900, 700);
		});
		await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(900);
		for (const row of await sheet.locator(".shortcuts-sheet-row").all())
			assert.ok(await row.evaluate((node) => node.scrollWidth <= node.clientWidth), "a row overflows");
		assert.ok(await sheet.locator(".shortcuts-sheet-list").evaluate((node) => node.scrollWidth <= node.clientWidth));
		await shoot(page, "sheet-900");
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
