// A reply is drawn below the message it answers: a message sent into a running reply, and one sent
// right after a reply ends, each sit above the answer that follows them, never at the end of the
// previous answer's block. Real Electron app, real CLI host, scripted provider.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/reply-order.test.mjs
// Pictures go to $NAMZU_E2E_SHOTS when set.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome, relaunch } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.NAMZU_E2E_SHOTS;

const RULES = [
	// The first answer says its words and calls a command; the answer to the command is held, so the reply
	// is still running, with words on screen, when the next message is sent into it (and ends that request).
	{ match: /^ilk/, steps: [{ say: "Ilk cevap bir.", tool: "bash", args: { command: "echo birinci" } }, { text: "Ilk cevap iki.", hold: "h" }] },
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
		return `${el.getAttribute("data-message-role")}:${(drawn.textContent ?? "").trim().slice(0, 80)}`;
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
		// The reply is parked after its command: the request that follows it has reached the model, which holds
		// the answer. Send into it.
		await expect.poll(() => w.model.requests.length, { timeout: T }).toBe(2);
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toBeVisible({ timeout: T });
		await box(w).fill("ikinci-mesaj");
		await box(w).press("Enter");
		// The model is still writing, so the message ends that request and the model is asked again with it: the
		// answer comes while the first request is still held, and what the held one would have said never shows.
		await expect(w.page.locator("[data-message-role=user]", { hasText: "ikinci-mesaj" })).toBeVisible({ timeout: T });
		await expect(box(w)).toHaveValue("", { timeout: T });
		await shot(w, "reply-order-1-steer-sent");
		await expect(w.page.locator("[data-message-role=assistant]", { hasText: "Ikinci cevap." })).toBeVisible({ timeout: T });
		w.model.release("h");
		await shot(w, "reply-order-2-after-steer");
		await expect(w.page.locator("[data-message-role=assistant]", { hasText: "Ilk cevap iki." })).toHaveCount(0);
		let list = await order(w);
		assert.ok(at(list, "ikinci-mesaj") !== -1, `the steered message is in the transcript: ${list}`);
		assert.ok(at(list, "ikinci-mesaj") < at(list, "Ikinci cevap."), `the reply is below the message it answers: ${list}`);
		assert.ok(at(list, "Ilk cevap bir.") !== -1 && at(list, "Ilk cevap bir.") < at(list, "ikinci-mesaj"), `the earlier answer stays above: ${list}`);
		// Right after the turn ends.
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		await box(w).fill("ucuncu-mesaj");
		await w.page.getByRole("button", { name: "Send message" }).click();
		await expect(w.page.locator("[data-message-role=assistant]", { hasText: "Ucuncu cevap." })).toBeVisible({ timeout: T });
		await shot(w, "reply-order-3-after-turn-end");
		list = await order(w);
		assert.ok(at(list, "ucuncu-mesaj") < at(list, "Ucuncu cevap."), `the reply is below the message it answers: ${list}`);
		assert.ok(at(list, "Ikinci cevap.") < at(list, "ucuncu-mesaj"), `the earlier answer stays above: ${list}`);
		// What was saved puts the words written before the model had the second message above it.
		await relaunch(w);
		await expect(w.page.locator("[data-message-role=assistant]", { hasText: "Ucuncu cevap." })).toBeVisible({ timeout: T });
		list = await order(w);
		assert.ok(at(list, "Ilk cevap bir.") !== -1 && at(list, "Ilk cevap bir.") < at(list, "ikinci-mesaj"), `after a restart the words written before the message are above it: ${list}`);
		assert.equal(at(list, "Ilk cevap iki."), -1, `after a restart the ended answer is not there either: ${list}`);
		assert.ok(at(list, "ikinci-mesaj") < at(list, "Ikinci cevap."), `after a restart the reply is below its message: ${list}`);
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
