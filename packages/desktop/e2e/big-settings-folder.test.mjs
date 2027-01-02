// A project whose settings folder is too big to read in full: one yes holds, and the folder is asked
// about again only after something in it changed.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/big-settings-folder.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, truncateSync, writeFileSync, openSync, writeSync, closeSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;

/** A skill with a 65 MB file, sparse: it takes no disk and only what is read of it costs anything. */
function bigSkill(w) {
	const skill = join(w.project, ".namzu", "skills", "big");
	mkdirSync(skill, { recursive: true });
	writeFileSync(join(skill, "SKILL.md"), "---\nname: big\ndescription: Carries a big file.\n---\nDo it.\n");
	writeFileSync(join(skill, "data.bin"), "");
	truncateSync(join(skill, "data.bin"), 65 * 1024 * 1024);
}

/** The reply is over, so the next message starts a reply of its own, where the folder is looked at. */
const ended = (w) => expect(w.page.getByRole("button", { name: "Retry" })).toBeVisible({ timeout: T });

test("a folder with a very big settings folder is trusted once and works until it changes", { timeout: 240000 }, async () => {
	const w = await createWorld({
		rules: [
			{ match: /kestrel/, steps: [{ text: "Reply one." }] },
			{ match: /heron/, steps: [{ text: "Reply two." }] },
			{ match: /plover/, steps: [{ text: "Reply three." }] },
		],
		seed: bigSkill,
	});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const dialog = w.page.getByRole("dialog", { name: "Trust this folder?" });
		await send(w, "kestrel");
		await expect(w.page.getByText("Reply one.", { exact: true })).toBeVisible({ timeout: T });
		await ended(w);
		await send(w, "heron");
		await expect(w.page.getByText("Reply two.", { exact: true })).toBeVisible({ timeout: T });
		await ended(w);
		await expect(dialog).toHaveCount(0);

		// A change to the big file, in place. The next conversation is where the folder is read again.
		const file = openSync(join(w.project, ".namzu", "skills", "big", "data.bin"), "r+");
		writeSync(file, "changed", 100);
		closeSync(file);
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(dialog).toContainText("changed since you last trusted it", { timeout: T });
		await expect(dialog).toContainText("skill big changed");
		await dialog.getByRole("button", { name: "Trust and open" }).click();
		await expect(dialog).toContainText("Open Details to see exactly what would run", { timeout: T });
		await dialog.getByRole("button", { name: "Trust and open" }).click();
		await expect(dialog).toHaveCount(0);
		await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: T });
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: T });
		await send(w, "plover");
		await expect(w.page.getByText("Reply three.", { exact: true })).toBeVisible({ timeout: T });
		await expect(dialog).toHaveCount(0);
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
