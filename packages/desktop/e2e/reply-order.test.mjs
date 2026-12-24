// A reply is drawn below the message it answers: a message sent into a running reply, and one sent
// right after a reply ends, each sit above the answer that follows them, never at the end of the
// previous answer's block. Real Electron app, real CLI host, scripted provider.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/reply-order.test.mjs
// Pictures go to $NAMZU_E2E_SHOTS when set.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.NAMZU_E2E_SHOTS;

const RULES = [
	{ match: /^ilk/, steps: [{ text: "Ilk cevap bir." }, { tool: "bash", args: { command: "echo birinci" }, hold: "h" }, { text: "Ilk cevap iki." }] },
	{ match: /^ikinci/, steps: [{ text: "Ikinci cevap." }] },
	{ match: /^ucuncu/, steps: [{ text: "Ucuncu cevap." }] },
];

const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const messages = (w) => w.page.locator("[data-message-role]");

async function shot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** The conversation's messages top to bottom as "role:first words". */
async function order(w) {
	return (await messages(w).evaluateAll((els) => els.map((el) => {
		// Each message starts with a heading only a screen reader meets ("You said: ..."); it repeats
		// the words and is taken out, so what is read here is what the message draws.
		const drawn = el.cloneNode(true);
		for (const heading of drawn.querySelectorAll("[data-turn-heading]")) heading.remove();
		return `${el.getAttribute("data-message-role")}:${(drawn.textContent ?? "").trim().slice(0, 24)}`;
	})));
}

const at = (list, text) => list.findIndex((line) => line.includes(text));

test("a message sent into a running reply and one sent right after it each sit above their answer", { timeout: 280000 }, async () => {
	const w = await createWorld({ rules: RULES });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await box(w).fill("ilk-mesaj");
		await w.page.getByRole("button", { name: "Send message" }).click();
		await expect(w.page.locator("[data-message-role=assistant]", { hasText: "Ilk cevap bir." })).toBeVisible({ timeout: T });
		// The reply is parked on a held tool call. Send into it.
		await box(w).fill("ikinci-mesaj");
		await box(w).press("Enter");
		await shot(w, "reply-order-1-steer-sent");
		w.model.release("h");
		await expect(w.page.locator("[data-message-role=assistant]", { hasText: "Ikinci cevap." })).toBeVisible({ timeout: T });
		await expect(w.page.locator("[data-message-role=assistant]", { hasText: "Ilk cevap iki." }).or(w.page.locator("[data-message-role=assistant]", { hasText: "Ikinci cevap." }))).not.toHaveCount(0);
		await shot(w, "reply-order-2-after-steer");
		let list = await order(w);
		assert.ok(at(list, "ikinci-mesaj") !== -1, `the steered message is in the transcript: ${list}`);
		assert.ok(at(list, "ikinci-mesaj") < at(list, "Ikinci cevap."), `the reply is below the message it answers: ${list}`);
		assert.ok(at(list, "Ilk cevap bir.") < at(list, "ikinci-mesaj"), `the earlier answer stays above: ${list}`);
		// Right after the turn ends.
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		await box(w).fill("ucuncu-mesaj");
		await w.page.getByRole("button", { name: "Send message" }).click();
		await expect(w.page.locator("[data-message-role=assistant]", { hasText: "Ucuncu cevap." })).toBeVisible({ timeout: T });
		await shot(w, "reply-order-3-after-turn-end");
		list = await order(w);
		assert.ok(at(list, "ucuncu-mesaj") < at(list, "Ucuncu cevap."), `the reply is below the message it answers: ${list}`);
		assert.ok(at(list, "Ikinci cevap.") < at(list, "ucuncu-mesaj"), `the earlier answer stays above: ${list}`);
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
