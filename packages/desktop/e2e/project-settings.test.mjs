import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, pictureDir, picture } from "./harness.mjs";

const shots = pictureDir(process.env.NAMZU_PROJECT_SETTINGS_SHOTS, "e2e-pictures/project-settings");

test("Project settings: General saves, Memory writes the instructions and asks Namzu to change memory", { timeout: 240000 }, async () => {
	const first = "gpt-e2e-1";
	const second = "gpt-e2e-2";
	const world = await createWorld({
		model: first,
		models: [first, second],
		rules: [{ match: /^Please update project memory files\. What to change: forget the old plan$/, steps: [{ text: "Memory updated." }] }],
		answerHistory: "memory history",
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const { page } = world;
		await page.setViewportSize({ width: 1180, height: 760 });
		await page.getByRole("button", { name: /^Open / }).first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Project settings" });
		await expect(dialog).toBeVisible();
		const nav = dialog.getByRole("navigation", { name: "Project settings sections" });
		await expect(nav.getByRole("button")).toHaveText(["General", "Memory", "Environment", "Schedules", "Usage", "Advanced"]);

		// General: the note, its counter, the icon and the main model.
		const brief = dialog.getByRole("textbox", { name: "What do you want to work on?" });
		await brief.fill("Ship the settings");
		await expect(dialog.getByText("17 / 8,000")).toBeVisible();
		await dialog.getByRole("textbox", { name: "Project name" }).click();
		await dialog.getByRole("button", { name: "Project icon" }).click();
		await page.getByRole("button", { name: "rocket" }).click();
		await page.getByRole("button", { name: "blue" }).click();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeVisible();
		await picture(page, { path: join(shots, "general.png") });
		// Nothing chosen: the button names the model in effect, with a Default entry that clears a choice.
		const mainModel = dialog.getByRole("button", { name: /^Default \(/ }).first();
		await expect(mainModel).toBeVisible();
		await mainModel.click();
		await page.getByRole("radio", { name: new RegExp(second) }).click();
		await expect(dialog.getByRole("button", { name: new RegExp(`^${second}$`) }).first()).toBeVisible();

		// A new conversation starts on the project's main model (checked before any turn runs).
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(page.getByRole("button", { name: /^Model:/ })).toHaveAccessibleName(new RegExp(second));
		await page.getByRole("button", { name: /^Open / }).first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Edit", exact: true }).click();

		// Memory: instructions go to the project's AGENTS.md.
		await nav.getByRole("button", { name: "Memory" }).click();
		const instructions = dialog.getByRole("textbox", { name: "Project instructions" });
		await instructions.fill("Answer in short sentences.");
		await dialog.getByRole("textbox", { name: "Tell Namzu what to change or remove" }).click();
		await expect(dialog.getByText("Saved")).toBeVisible();
		assert.equal(readFileSync(join(world.project, "AGENTS.md"), "utf8"), "Answer in short sentences.\n");
		await expect(dialog.getByText("No other files yet.")).toBeVisible();
		await picture(page, { path: join(shots, "memory.png") });

		// The change request opens a new conversation that carries the exact text.
		const ask = dialog.getByRole("textbox", { name: "Tell Namzu what to change or remove" });
		await ask.fill("forget the old plan");
		await dialog.getByRole("button", { name: "Send" }).click();
		await expect(page.getByText("Memory updated.", { exact: true })).toBeVisible({ timeout: 60000 });
		assert.deepEqual(world.faults, []);

		// Closing with Escape while a field is focused still saves it.
		await page.getByRole("button", { name: /^Open / }).first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
		const again = page.getByRole("dialog", { name: "Project settings" });
		await again.getByRole("button", { name: "Memory" }).click();
		await again.getByRole("textbox", { name: "Project instructions" }).fill("Kept after Escape.");
		await page.keyboard.press("Escape");
		await expect(again).toBeHidden();
		await expect.poll(() => readFileSync(join(world.project, "AGENTS.md"), "utf8")).toBe("Kept after Escape.\n");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
