// The action row under a message is a compact toolbar: 24 px hit targets close together, icons 16 px, and the
// time a little further from the first icon. Checked on a user message and an assistant reply, with pictures.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-action-row-spacing.test.mjs
// Pictures go to $NAMZU_ACTION_ROW_SHOTS (default e2e-pictures/ux-20261207/action-row/).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createWorld, dispose, expect, launch, openProject, picture, repoRoot } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.NAMZU_ACTION_ROW_SHOTS ?? resolve(repoRoot, "e2e-pictures/ux-20261207/action-row");

/** Buttons, their icons and the time of one row, left to right. */
async function measure(row) {
	return row.evaluate((element) => {
		const rect = (node) => {
			const r = node.getBoundingClientRect();
			return { left: r.left, right: r.right, width: r.width, height: r.height };
		};
		const buttons = [...element.querySelectorAll("button")].map((button) => ({
			name: button.getAttribute("aria-label") || button.textContent?.trim() || "?",
			box: rect(button),
			icon: button.querySelector("svg") ? rect(button.querySelector("svg")) : null,
		}));
		const time = element.parentElement?.querySelector("time");
		return { buttons, time: time ? rect(time) : null };
	});
}

function check(m, label) {
	const tools = m.buttons.filter((b) => b.icon);
	assert.ok(tools.length >= 3, `${label}: the row has its icon buttons`);
	for (const b of m.buttons) {
		assert.ok(b.box.width >= 24 && b.box.height >= 24, `${label}: "${b.name}" hit target ${b.box.width}x${b.box.height} is at least 24 px`);
		if (b.icon) assert.ok(b.icon.width >= 14 && b.icon.width <= 16, `${label}: "${b.name}" icon ${b.icon.width} px is 14-16`);
	}
	for (let i = 1; i < tools.length; i++) {
		const gap = tools[i].box.left - tools[i - 1].box.right;
		assert.ok(gap >= -0.5 && gap <= 4, `${label}: gap ${gap} between "${tools[i - 1].name}" and "${tools[i].name}" is at most 4 px`);
		const apart = tools[i].icon.left - tools[i - 1].icon.right;
		assert.ok(apart <= 10, `${label}: icons are ${apart} px apart, at most 10`);
	}
	if (m.time) {
		const lead = m.time.left < tools[0].box.left ? tools[0].box.left - m.time.right : m.time.left - tools[tools.length - 1].box.right;
		assert.ok(lead >= 4 && lead <= 8, `${label}: time is ${lead} px from the nearest button (4-8)`);
	}
}

test("the action row under a message is compact", { timeout: 240000 }, async () => {
	const world = await createWorld({
		rules: [{ match: /hello/i, steps: [{ text: "Scripted hello back." }] }],
	});
	let failed = true;
	try {
		await launch(world);
		const w = world;
		await openProject(w);
		await w.page.getByRole("textbox", { name: "Message Namzu" }).fill("hello there");
		await w.page.getByRole("button", { name: "Send message" }).click();
		await expect(w.page.getByText("Scripted hello back.", { exact: true })).toBeVisible({ timeout: T });
		mkdirSync(SHOTS, { recursive: true });
		for (const [name, text] of [
			["user", "hello there"],
			["assistant", "Scripted hello back."],
		]) {
			const message = w.page.locator(".message", { hasText: text }).last();
			// The turn's hidden heading repeats the words; the pointer goes to the ones on screen.
			await message.getByText(text, { exact: true }).first().hover();
			const footer = message.locator(".message-footer");
			await expect(footer.getByRole("button").first()).toBeVisible({ timeout: T });
			await w.page.waitForTimeout(400);
			const m = await measure(footer);
			console.log(name, JSON.stringify(m));
			if (process.env.NAMZU_ACTION_ROW_TAG !== "before") check(m, name);
			await picture(footer, { path: join(SHOTS, `${process.env.NAMZU_ACTION_ROW_TAG ?? "after"}-${name}.png`) });
		}
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
