// Project settings opened while a start still connects the project shows its worktree setup command
// once it is connected, not an error that stays. Scripted model, no paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && node --test e2e/worktree-setup-connecting.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, relaunch, send } from "./harness.mjs";

const T = 60000;

test("the worktree setup command is read once the project has connected", { timeout: 300000 }, async () => {
	const w = await createWorld({ tabs: "hidden", rules: [{ match: /alpha question/, steps: [{ text: "alpha answer" }] }] });
	const gates = join(w.root, "gates");
	const hold = join(gates, `${basename(w.project)}.connect.hold`);
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await send(w, "alpha question");
		await expect(w.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		mkdirSync(gates, { recursive: true });
		writeFileSync(hold, "");
		w.env = { ...w.env, NAMZU_E2E_GATE_DIR: gates };
		await relaunch(w);
		// Counts the reads of the setup command that reach the app.
		await w.app.evaluate(({ ipcMain }) => {
			const read = ipcMain._invokeHandlers.get("namzu:worktreeSetup");
			globalThis.__setupAsked = 0;
			ipcMain._invokeHandlers.set("namzu:worktreeSetup", (...args) => {
				globalThis.__setupAsked++;
				return read(...args);
			});
		});
		await w.page.locator("#namzu-sidebar .project-row").first().click({ button: "right" });
		await w.page.getByRole("menuitem", { name: "Edit", exact: true }).click();
		const dialog = w.page.locator("[data-project-settings]");
		await dialog
			.getByRole("navigation", { name: "Project settings sections" })
			.getByRole("button", { name: "Environment" })
			.click();
		await expect.poll(() => w.app.evaluate(() => globalThis.__setupAsked), { timeout: T }).toBeGreaterThan(0);
		rmSync(hold);
		await expect(dialog.getByPlaceholder("For example: npm install")).toBeVisible({ timeout: T });
		await expect(dialog.getByRole("alert")).toHaveCount(0);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
