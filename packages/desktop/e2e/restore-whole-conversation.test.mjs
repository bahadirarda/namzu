// The conversation a start brings back is drawn whole as soon as it is read, before it takes a message:
// what is sent, changed or answered still waits for it to be opened, and what the person scrolled to or
// selected meanwhile stays where it is when it has been.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/restore-whole-conversation.test.mjs
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, historySeenBy, launch, openProject, relaunch, send } from "./harness.mjs";

const T = 60000;
const HOLD_READY = resolve(dirname(fileURLToPath(import.meta.url)), "hold-ready.cjs");
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const transcript = (w) => w.page.locator(".transcript");
const opened = (w) => expect(transcript(w)).toHaveAttribute("data-history-state", "authoritative", { timeout: T });
const LINES = Array.from({ length: 400 }, (_, i) => `Line ${i} of a long answer.`);
const LAST = "The very last line.";

/** A start whose conversation is read, and is not told that it takes a message until `ready`. */
async function readNotReady() {
	const world = await createWorld({
		tabs: "hidden",
		mainPreload: HOLD_READY,
		rules: [
			{ match: /early words/, steps: [{ text: "beta answer" }] },
			// Longer than what is stored of a message for the first frame.
			{ match: /alpha question/, steps: [{ text: [...LINES, LAST].join("\n\n") }] },
		],
	});
	await launch(world);
	await openProject(world);
	await send(world, "alpha question");
	await expect(world.page.getByText(LAST, { exact: true })).toBeVisible({ timeout: T });
	await expect(world.page.getByRole("button", { name: "Send message" })).toBeVisible({ timeout: T });
	const id = await box(world).getAttribute("data-draft-owner");
	world.env = { ...world.env, NAMZU_E2E_HOLD_READY: "1" };
	await relaunch(world);
	await expect(transcript(world)).toHaveAttribute("data-history-state", "early", { timeout: T });
	return { world, id, ready: () => world.app.evaluate(() => globalThis.__release("readyConversation")) };
}

test("the whole conversation is on screen before it takes a message", { timeout: 300000 }, async () => {
	const { world, id, ready } = await readNotReady();
	let failed = true;
	try {
		await expect(world.page.getByText(LAST, { exact: true })).toBeVisible({ timeout: T });
		await expect(world.page.locator("[data-skeleton]")).toHaveCount(0);
		await expect(transcript(world).locator("[aria-busy=true]")).toHaveCount(1);
		// Nothing is offered on it yet.
		await expect(transcript(world).locator(".message-actions, .message-pin-action")).toHaveCount(0);
		const from = world.model.requests.length;
		await expect(box(world)).toBeFocused({ timeout: T });
		await world.page.keyboard.type("early words");
		await world.page.keyboard.press("Enter");
		await expect(box(world)).toHaveValue("early words");
		await expect(transcript(world)).toHaveAttribute("data-history-state", "early");
		assert.equal(world.model.requests.length, from);

		await ready();
		await expect(world.page.getByText("beta answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(box(world)).toHaveValue("", { timeout: T });
		await expect(box(world)).toHaveAttribute("data-draft-owner", id);
		const asked = world.model.requests.slice(from).filter((request) => historySeenBy(request, "early words").copies > 0);
		assert.equal(asked.length, 1);
		assert.equal(historySeenBy(asked[0], "early words").copies, 1);
		assert.equal(historySeenBy(asked[0], "alpha question").copies, 1);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("what was scrolled to and selected meanwhile stays", { timeout: 300000 }, async () => {
	const { world, ready } = await readNotReady();
	let failed = true;
	try {
		const line = () => world.page.getByText(LINES[200], { exact: true });
		// Up from the end in steps smaller than the view, so that the line is not passed.
		const above = () =>
			line().evaluate(async (node) => {
				await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
				return node.getBoundingClientRect().top < node.closest(".transcript").getBoundingClientRect().top + 40;
			});
		await transcript(world).hover();
		while (await above()) await world.page.mouse.wheel(0, -200);
		// The wheel's own scrolling is over once two frames in a row show the same place.
		const place = () =>
			line().evaluate(
				(node) =>
					new Promise((done) => {
						const top = () => Math.round(node.getBoundingClientRect().top);
						const look = (before) => requestAnimationFrame(() => (top() === before ? done(before) : look(top())));
						look(top());
					}),
			);
		const before = await place();
		await line().evaluate((node) => {
			window.__line = node;
			getSelection().selectAllChildren(node);
		});
		await ready();
		await opened(world);
		assert.equal(await place(), before);
		assert.equal(await line().evaluate((node) => node === window.__line), true);
		assert.equal(await world.page.evaluate(() => String(getSelection())), LINES[200]);
		await expect(transcript(world).getByRole("button", { name: /^Copy/ }).first()).toBeAttached({ timeout: T });

		// Left there, it comes back there: at once, and again once it has been opened.
		await relaunch(world);
		await expect(transcript(world)).toHaveAttribute("data-history-state", "early", { timeout: T });
		await expect.poll(place, { timeout: T }).toBe(before);
		await ready();
		await opened(world);
		assert.equal(await place(), before);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
