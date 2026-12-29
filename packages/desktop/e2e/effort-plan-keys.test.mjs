// The keys a person may give to raising and lowering the effort and to plan mode: none is set at the
// start, each acts with words in the box and leaves them there.
// Real Electron, real CLI host, scripted model. No paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/effort-plan-keys.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;
const KEYS = [["Raise effort", "Control+F9", "Ctrl+F9"], ["Lower effort", "Control+F10", "Ctrl+F10"], ["Toggle plan mode", "Control+F8", "Ctrl+F8"]];

test("effort and plan mode have no key until one is given, then act without touching the words", { timeout: 360000 }, async () => {
	// A model with effort levels, named by the provider that knows them.
	const w = await createWorld({
		providers: [{ id: "anthropic", model: "claude-sonnet-5-5" }],
		messagesRules: [{ match: /first words/, steps: [{ text: "Ready." }] }],
	});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await send(w, "first words");
		const page = w.page;
		await expect(page.getByText("Ready.", { exact: true })).toBeVisible({ timeout: T });

		await page.keyboard.press("ControlOrMeta+,");
		await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Keyboard", exact: true }).click();
		for (const [label, chord, shown] of KEYS) {
			await page.getByRole("searchbox", { name: "Search command shortcuts" }).fill(label);
			const change = page.getByRole("button", { name: new RegExp(`^${label}: .*Press to change`) });
			await expect(change).not.toHaveAccessibleName(/Ctrl|⌘|⌃/);
			await change.click();
			await page.keyboard.press(chord);
			await expect(page.getByRole("button", { name: `${label}: ${shown}. Press to change.` })).toBeEnabled();
		}
		await page.keyboard.press("Escape");

		const box = page.getByRole("textbox", { name: "Message Namzu" });
		const model = page.getByRole("button", { name: /^Model: / }).first();
		const permissions = page.getByRole("button", { name: /^Permissions: / }).first();
		await expect(model).toBeEnabled({ timeout: T });
		await box.fill("words still being written");
		// The model's levels are read after the box opens; a press before that does nothing.
		await expect
			.poll(async () => {
				const label = await model.getAttribute("aria-label");
				if (/effort: /.test(label)) return true;
				await box.press("Control+F9");
				return false;
			}, { timeout: T })
			.toBe(true);
		const raised = await model.getAttribute("aria-label");
		await box.press("Control+F10");
		await expect(model).not.toHaveAttribute("aria-label", raised);
		const lowered = await model.getAttribute("aria-label");
		assert.match(lowered, /effort: /);
		await box.press("Control+F9");
		await expect(model).toHaveAttribute("aria-label", raised);
		// The lowest level is the end: another press changes nothing.
		await box.press("Control+F10");
		await box.press("Control+F10");
		await expect(model).toHaveAttribute("aria-label", lowered);

		const before = await permissions.getAttribute("aria-label");
		assert.doesNotMatch(before, /Plan/);
		await box.press("Control+F8");
		await expect(permissions).toHaveAttribute("aria-label", /Plan/);
		await box.press("Control+F8");
		await expect(permissions).toHaveAttribute("aria-label", before);
		await expect(box).toHaveValue("words still being written");

		await page.keyboard.press("ControlOrMeta+/");
		const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
		for (const [label] of KEYS) await expect(sheet.getByText(label, { exact: true })).toBeVisible();
		assert.equal(w.messages.requests.length, 1, "no key sent anything");
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
