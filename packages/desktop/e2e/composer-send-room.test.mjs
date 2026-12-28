// A message of several lines makes the box shorter the moment it is sent. The conversation is given
// that room in the same frame, so the new message is not painted off its place and then moved.
// Real Electron app, real CLI host, scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/composer-send-room.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;

test("the room kept for the box is the new box's when the sent message is first there", { timeout: 200000 }, async () => {
	const world = await createWorld({
		rules: [
			{ match: /many lines/, steps: [{ text: "Taken." }] },
			{ match: /first question/, steps: [{ text: "First answer" }] },
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const { page } = world;
		await send(world, "first question");
		await expect(page.getByText("First answer", { exact: true })).toBeVisible({ timeout: T });
		const box = page.getByRole("textbox", { name: "Message Namzu" });
		await box.fill(`many lines\n${"and one more\n".repeat(7)}the last`);
		await page.evaluate(() => {
			const prompts = () => document.querySelectorAll('.normal-transcript [data-message-role="user"]').length;
			const before = prompts();
			const dock = document.querySelector("[data-composer-dock]");
			const stage = dock.parentElement.parentElement;
			window.__room = { tall: dock.getBoundingClientRect().height };
			// Runs after the page's own work on the change that draws the message, and before a frame.
			const seen = new MutationObserver(() => {
				if (prompts() === before) return;
				seen.disconnect();
				window.__room.kept = stage.style.getPropertyValue("--composer-height");
				window.__room.now = dock.getBoundingClientRect().height;
			});
			seen.observe(document.body, { childList: true, subtree: true });
		});
		await page.getByRole("button", { name: "Send message" }).click();
		await expect(page.getByText("Taken.", { exact: true })).toBeVisible({ timeout: T });
		const room = await page.evaluate(() => window.__room);
		assert.ok(room.now < room.tall - 60, `the box got shorter: ${room.tall} to ${room.now}`);
		assert.equal(room.kept, `${room.now}px`);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
