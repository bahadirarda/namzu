// A long conversation draws its last turns first and the rest right after, without moving what is on
// screen. The reading place and a search work on it as before.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/transcript-tail.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome, send } from "./harness.mjs";

const T = 60000;
const TURNS = 14;
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const row = (w, name) =>
	w.page.locator("nav.conversations li[data-thread-item]", { hasText: name }).locator(".sidebar-conversation-button");
const line = (turn, n) => `turn ${turn} answer line ${n}.`;
const lines = (turn) => Array.from({ length: 40 }, (_, i) => line(turn, i + 1)).join("\n\n");

/** Notes, after each painted frame that changed it, how many turns are drawn and where the last one is. */
const watch = (w) =>
	w.page.evaluate(() => {
		const drawn = [];
		window.__drawn = drawn;
		// Read where each frame reads it for its own resize observers: after the app has placed the view,
		// right before it is painted.
		const painted = () =>
			requestAnimationFrame(() => {
				const observer = new ResizeObserver(() => {
					observer.disconnect();
					look();
				});
				observer.observe(document.body);
			});
		const look = () => {
			const turns = document.querySelectorAll(".transcript .transcript-turn");
			const last = turns[turns.length - 1];
			// Only the long conversation: the one left behind has a single turn.
			if (turns.length > 1) {
				const at = { turns: turns.length, top: Math.round(last.getBoundingClientRect().top) };
				const before = drawn.at(-1);
				if (!before || before.turns !== at.turns || before.top !== at.top) drawn.push(at);
			}
			if (window.__drawn === drawn) painted();
		};
		painted();
	});
const drawn = (w) => w.page.evaluate(() => window.__drawn);
/** The first line still in view, and how far under the top edge of the conversation it is. */
const place = (w) =>
	w.page.locator(".transcript").evaluate((node) => {
		const top = node.getBoundingClientRect().top;
		for (const element of node.querySelectorAll(".transcript-turn p")) {
			const rect = element.getBoundingClientRect();
			if (rect.height > 0 && rect.bottom > top) return { words: element.textContent, offset: Math.round(rect.top - top) };
		}
		return undefined;
	});

test("a long conversation draws its end first and stays where it is", { timeout: 300000 }, async () => {
	const world = await createWorld({
		tabs: "hidden",
		rules: [
			...Array.from({ length: TURNS }, (_, i) => ({
				match: new RegExp(`long turn ${i + 1}\\.`),
				steps: [{ text: lines(i + 1) }],
			})),
			{ match: /short question/, steps: [{ text: "A short answer." }] },
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		for (let turn = 1; turn <= TURNS; turn++) {
			await send(world, `long turn ${turn}.`);
			await expect(world.page.getByText(line(turn, 40), { exact: true })).toBeVisible({ timeout: T });
			await expect(box(world)).toBeEnabled({ timeout: T });
		}
		await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(box(world)).toBeEnabled({ timeout: T });
		await send(world, "short question");
		await expect(world.page.getByText("A short answer.", { exact: true })).toBeVisible({ timeout: T });

		// At the end: the last turns come first, the others join above and nothing on screen moves.
		await watch(world);
		await row(world, "long turn 1.").click();
		await expect(world.page.locator(".transcript .transcript-turn")).toHaveCount(TURNS, { timeout: T });
		await expect(world.page.getByText(line(TURNS, 40), { exact: true })).toBeInViewport();
		const frames = await drawn(world);
		assert.ok(frames.length >= 2, JSON.stringify(frames));
		assert.ok(frames[0].turns < TURNS, JSON.stringify(frames));
		assert.equal(frames.at(-1).turns, TURNS, JSON.stringify(frames));
		// They join a few at a time, each piece in a painted frame of its own: 7, then at most 2 and 4 more.
		const counts = [...new Set(frames.map((frame) => frame.turns))];
		assert.ok(counts.length >= 3, JSON.stringify(frames));
		assert.deepEqual(counts, [...counts].sort((a, b) => a - b));
		for (const frame of frames) assert.ok(Math.abs(frame.top - frames[0].top) <= 1, JSON.stringify(frames));

		// Home before they have all joined finds every turn there when it acts, so it goes to the first one.
		await row(world, "short question").click();
		await expect(world.page.getByText("A short answer.", { exact: true })).toBeVisible({ timeout: T });
		await world.page.evaluate((all) => {
			const look = () => {
				const turns = document.querySelectorAll(".transcript .transcript-turn");
				// The second drawing: the first is on screen, and the rest is still to come.
				if (turns.length < 8 || turns.length >= all) return requestAnimationFrame(look);
				turns[turns.length - 1].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
				window.__home = {
					before: turns.length,
					after: document.querySelectorAll(".transcript .transcript-turn").length,
				};
			};
			look();
		}, TURNS);
		await row(world, "long turn 1.").click();
		await expect.poll(async () => await world.page.evaluate(() => window.__home?.after), { timeout: T }).toBe(TURNS);
		assert.ok((await world.page.evaluate(() => window.__home.before)) < TURNS);

		// A search reaches what joined afterwards.
		// The menu's Find is not taken while the tab this one replaced is closing.
		await expect(box(world)).toBeEnabled({ timeout: T });
		await world.app.evaluate(({ BrowserWindow }) => {
			for (const window of BrowserWindow.getAllWindows())
				window.webContents.send("namzu:event", { kind: "find", command: "open" });
		});
		const find = world.page.getByRole("form", { name: "Find in conversation" });
		await find.getByRole("searchbox", { name: "Find in conversation" }).fill(line(1, 7));
		await expect(find.getByText("1 of 1", { exact: true })).toBeVisible({ timeout: T });
		await expect(world.page.getByText(line(1, 7), { exact: true })).toBeInViewport();
		await find.getByRole("button", { name: "Close find" }).click();

		// Above what would be drawn first, then away and back: the same words are at the same height.
		const earlier = world.page.getByText(line(6, 20), { exact: true });
		await earlier.scrollIntoViewIfNeeded();
		await world.page.locator(".transcript").hover();
		await world.page.mouse.wheel(0, -40);
		await world.page.waitForTimeout(600);
		const left = await place(world);
		// The first drawing alone holds turns 8 to 14.
		assert.match(left.words, /^turn [3-7] answer/);
		await row(world, "short question").click();
		await expect(world.page.getByText("A short answer.", { exact: true })).toBeVisible({ timeout: T });
		await row(world, "long turn 1.").click();
		await expect(world.page.locator(".transcript .transcript-turn")).toHaveCount(TURNS, { timeout: T });
		await expect.poll(async () => (await place(world))?.words, { timeout: T }).toBe(left.words);
		await expect.poll(async () => Math.abs((await place(world)).offset - left.offset), { timeout: T }).toBeLessThan(3);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("turns drawn much shorter than their text is long do not move as the others join", { timeout: 240000 }, async () => {
	const turns = 12;
	// One short line on screen, with an address behind it that is counted as many lines.
	const link = (n) => `Answer ${n} is [here](https://example.invalid/${"a".repeat(9000)}).`;
	const world = await createWorld({
		tabs: "hidden",
		rules: [
			...Array.from({ length: turns }, (_, i) => ({ match: new RegExp(`link turn ${i + 1}\\.`), steps: [{ text: link(i + 1) }] })),
			{ match: /short question/, steps: [{ text: "A short answer." }] },
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		for (let turn = 1; turn <= turns; turn++) {
			await send(world, `link turn ${turn}.`);
			await expect(world.page.getByText(`Answer ${turn} is here.`, { exact: true })).toBeVisible({ timeout: T });
			await expect(box(world)).toBeEnabled({ timeout: T });
		}
		await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(box(world)).toBeEnabled({ timeout: T });
		await send(world, "short question");
		await expect(world.page.getByText("A short answer.", { exact: true })).toBeVisible({ timeout: T });
		await watch(world);
		await row(world, "link turn 1.").click();
		await expect(world.page.locator(".transcript .transcript-turn")).toHaveCount(turns, { timeout: T });
		await expect(box(world)).toBeEnabled({ timeout: T });
		const frames = await drawn(world);
		assert.ok(frames.length >= 1);
		for (const frame of frames) assert.ok(Math.abs(frame.top - frames[0].top) <= 1, JSON.stringify(frames));
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
