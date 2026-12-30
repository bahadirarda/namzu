// A message from Quick Entry goes by itself only as it was written there: what is done to the message
// box while its files are still being added makes it wait for Enter. Real Electron app, real CLI host,
// scripted model; the message is handed to the window as the app does it, so no key is registered.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/quick-entry-send.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const T = 60000;
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const chip = (w, name) => w.page.locator("[data-slot=composer-shell] [data-attachment-id]", { hasText: name });

/** Hands the window a Quick Entry message with one file, whose copy is made when the flow says. */
async function quickEntry(w, text) {
	const projectId = await w.page.evaluate(async () => (await window.namzu.projects()).find((item) => item.name === "project").id);
	await w.app.evaluate(
		({ BrowserWindow, ipcMain }, { text, projectId }) => {
			const add = ipcMain._invokeHandlers.get("namzu:addAttachments");
			const held = new Promise((release) => {
				globalThis.__copied = release;
			});
			globalThis.__copying = false;
			ipcMain._invokeHandlers.set("namzu:addAttachments", async (...args) => {
				globalThis.__copying = true;
				await held;
				return add(...args);
			});
			const take = ipcMain._invokeHandlers.get("namzu:takePendingEntries");
			let item = { text, projectId, files: [{ name: "notes.txt", bytes: new TextEncoder().encode("plain notes") }] };
			ipcMain._invokeHandlers.set("namzu:takePendingEntries", async (...args) => {
				const taken = await take(...args);
				const quickEntries = item ? [item] : [];
				item = undefined;
				return { ...taken, quickEntries: [...(taken?.quickEntries ?? []), ...quickEntries] };
			});
			for (const window of BrowserWindow.getAllWindows()) window.webContents.send("namzu:event", { kind: "pending-entry" });
		},
		{ text, projectId },
	);
	await expect.poll(() => w.app.evaluate(() => globalThis.__copying), { timeout: T }).toBe(true);
	await expect(box(w)).toHaveValue(text, { timeout: T });
}

function flow(name, body) {
	test(name, { timeout: 240000 }, async () => {
		const world = await createWorld({ env: { SHELL: "/bin/sh" }, rules: [{ match: /./, steps: [{ text: "An answer." }] }] });
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			await body(world);
			assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

flow("a Quick Entry message goes with its file once that is copied", async (w) => {
	await quickEntry(w, "look at this");
	await w.app.evaluate(() => globalThis.__copied());
	await expect(w.page.getByText("An answer.", { exact: true })).toBeVisible({ timeout: T });
	await expect(box(w)).toHaveValue("");
	assert.match(JSON.stringify(w.model.requests), /plain notes/);
	await expect(w.page.getByText(/Quick Entry message not sent/)).toHaveCount(0);
});

flow("words written over a Quick Entry message are not sent or run for it", async (w) => {
	await quickEntry(w, "touch ran-here");
	await box(w).click();
	await box(w).fill("");
	await w.page.keyboard.type("!touch ran-here");
	await expect(box(w)).toHaveValue("touch ran-here");
	await expect(w.page.getByTitle("Runs as a shell command")).toBeVisible();
	await w.app.evaluate(() => globalThis.__copied());
	await expect(w.page.getByText(/Quick Entry message not sent/).first()).toBeVisible({ timeout: T });
	await expect(chip(w, "notes.txt")).toBeVisible({ timeout: T });
	await expect(box(w)).toHaveValue("touch ran-here");
	assert.equal(existsSync(join(w.project, "ran-here")), false, "nothing ran without an Enter");
	assert.equal(w.model.requests.length, 0);
});
