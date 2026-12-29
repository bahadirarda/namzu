// A conversation picked in the sidebar takes words while its history is still being read: they go
// into that conversation's box, after the words it already kept, and Enter is carried out once the
// read ends. With the strip of tabs off, as it is for a new person, and with it on.
// Real Electron, real CLI host, scripted model. No paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/picked-conversation-typing.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, relaunch, send } from "./harness.mjs";

const T = 60000;
const RULES = [
	{ match: /gamma/, steps: [{ text: "Reply gamma." }] },
	{ match: /alpha/, steps: [{ text: "Reply alpha." }] },
	{ match: /beta/, steps: [{ text: "Reply beta." }] },
];
const row = (page, title) => page.locator("li[data-thread-item]", { hasText: title }).first();
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });

/** Holds the answers of one request until `release` is called. */
async function holdAnswers(w, channel) {
	await w.app.evaluate(({ ipcMain }, name) => {
		const answer = ipcMain._invokeHandlers.get(name);
		const held = new Promise((release) => (globalThis.__releaseHeld = release));
		globalThis.__heldAsked = false;
		ipcMain._invokeHandlers.set(name, async (...args) => {
			globalThis.__heldAsked = true;
			const value = await answer(...args);
			await held;
			return value;
		});
	}, channel);
	return {
		asked: () => expect.poll(() => w.app.evaluate(() => globalThis.__heldAsked === true), { timeout: T }).toBe(true),
		release: () => w.app.evaluate(() => globalThis.__releaseHeld()),
	};
}

async function converse(w, words, reply) {
	await w.page.getByRole("button", { name: "New conversation" }).first().click();
	await expect(w.page.getByText(/^Reply /)).toHaveCount(0, { timeout: T });
	await send(w, words);
	await expect(w.page.getByText(reply, { exact: true }).first()).toBeVisible({ timeout: T });
	await expect(w.page.getByRole("button", { name: "Stop" })).toHaveCount(0, { timeout: T });
}

for (const tabs of ["hidden", "shown"]) test(`words typed right after picking a conversation go into its box, tabs ${tabs}`, { timeout: 360000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs, env: { SHELL: "/bin/sh" } });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await converse(w, "alpha chat", "Reply alpha.");
		// Words the conversation keeps, unsent.
		await box(w).fill("kept words, ");
		await converse(w, "beta chat", "Reply beta.");
		await relaunch(w);
		await expect(w.page.getByText("Reply beta.", { exact: true }).first()).toBeVisible({ timeout: T });
		const asked = w.model.requests.length;

		const read = await holdAnswers(w, "namzu:openConversation");
		await row(w.page, "alpha chat").click();
		await read.asked();
		// No click on the box: what is typed next belongs to the conversation just picked.
		await w.page.keyboard.type("gamma now");
		await expect(box(w)).toHaveValue("kept words, gamma now", { timeout: 5000 });
		// Enter waits for the history; nothing is sent meanwhile.
		await w.page.keyboard.press("Enter");
		await expect(box(w)).toHaveValue("kept words, gamma now");
		assert.equal(w.model.requests.length, asked, "nothing is sent before the history is read");

		await read.release();
		await expect(w.page.getByText("Reply alpha.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(w.page.getByText("kept words, gamma now", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(w.page.getByText("Reply gamma.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(box(w)).toHaveValue("", { timeout: T });
		// The conversation that was in front before has none of it.
		await row(w.page, "beta chat").click();
		await expect(w.page.getByText("Reply beta.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(box(w)).toHaveValue("", { timeout: T });
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
