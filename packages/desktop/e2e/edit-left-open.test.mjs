// A message being edited where it stands, and another one sent from the message box before the edit
// was sent: the changed words go to the box and the earlier message stays as it was.
// Scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/edit-left-open.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;

test("an edit not sent yet goes to the message box when another message is sent; a sent one leaves the box empty", async () => {
	const world = await createWorld({
		tabs: "hidden",
		rules: [
			{ match: /original question/, steps: [{ text: "First answer" }] },
			{ match: /another question/, steps: [{ text: "Second answer" }] },
			{ match: /a better question/, steps: [{ text: "Third answer" }] },
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const { page } = world;
		const prompts = page.locator('.normal-transcript [data-message-role="user"]');
		const box = page.getByRole("textbox", { name: "Message Namzu" });
		const editor = page.getByRole("textbox", { name: "Edit your message" });
		await send(world, "original question");
		await expect(page.getByText("First answer", { exact: true })).toBeVisible({ timeout: T });

		await prompts.first().hover();
		await prompts.first().getByRole("button", { name: "Edit message" }).click();
		await expect(editor).toHaveValue("original question");
		await editor.fill("changed words nobody sent");
		await send(world, "another question");
		await expect(page.getByText("Second answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(box).toHaveValue("changed words nobody sent");
		await expect(editor).toHaveCount(0);
		await expect(prompts).toHaveCount(2);
		await expect(prompts.first()).toContainText("original question");

		await box.fill("");
		await prompts.nth(1).hover();
		await prompts.nth(1).getByRole("button", { name: "Edit message" }).click();
		await editor.fill("a better question");
		await editor.press("Enter");
		await expect(page.getByText("Third answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(editor).toHaveCount(0);
		await expect(prompts).toHaveCount(2);
		await expect(prompts.nth(1)).toContainText("a better question");
		await expect(box).toHaveValue("");
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
