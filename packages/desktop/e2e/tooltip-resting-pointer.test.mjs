// A tooltip opens when the pointer is moved onto its trigger, never because the trigger appeared
// under a pointer that is resting. The newest reply's row stays in view, so the row used here is an earlier
// reply's, which is shown only once the pointer is over its reply.
// Scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/tooltip-resting-pointer.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 90000;
const popups = (w) => w.page.evaluate(() => document.querySelectorAll('[data-slot="tooltip-popup"]').length);

test("the time's tooltip opens on a moved pointer, not on a resting one", { timeout: 300000 }, async () => {
	const w = await createWorld({
		tabs: "hidden",
		files: { "notes.txt": "x\n" },
		rules: [
			{ match: /hello/, steps: [{ text: "A short answer.\n\nSecond paragraph." }] },
			{ match: /ikinci-mesaj/, steps: [{ text: "A later answer." }] },
		],
	});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await send(w, "hello there");
		await expect(w.page.getByText("Second paragraph.", { exact: true })).toBeVisible({ timeout: T });
		await send(w, "ikinci-mesaj");
		await expect(w.page.getByText("A later answer.", { exact: true })).toBeVisible({ timeout: T });
		const row = w.page.locator("[data-message-role=assistant] .message-footer").first();
		const time = row.locator(".message-time");
		await time.waitFor({ state: "attached", timeout: T });
		await w.page.waitForTimeout(1000);
		const box = await time.boundingBox();
		assert.ok(box);
		const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
		// A pointer that arrives without moving (the row appeared under it) shows nothing.
		await w.page.mouse.move(x, y);
		await w.page.waitForTimeout(1000);
		assert.equal(await popups(w), 0, "no tooltip before the pointer moves over the time");
		// Moving it a little over the time is pointing at it.
		await w.page.mouse.move(x + 2, y);
		await w.page.mouse.move(x, y);
		await expect.poll(() => popups(w), { timeout: T }).toBe(1);
		// Moving on to the neighbouring button while one tooltip is open opens the next at once, on the
		// enter, before any movement is reported for it; that one must not be lost.
		const first = await w.page.evaluate(() => document.querySelector('[data-slot="tooltip-popup"]')?.textContent);
		const buttons = row.locator("[data-slot=tooltip-trigger]:not(.message-time)");
		assert.ok((await buttons.count()) > 0, "the reply row has a button with a tooltip");
		{
			const neighbour = await buttons.last().boundingBox();
			assert.ok(neighbour);
			await w.page.mouse.move(neighbour.x + neighbour.width / 2, neighbour.y + neighbour.height / 2, { steps: 8 });
			await expect
				.poll(() => w.page.evaluate(() => document.querySelector('[data-slot="tooltip-popup"]')?.textContent), { timeout: T })
				.not.toBe(first);
		}
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
