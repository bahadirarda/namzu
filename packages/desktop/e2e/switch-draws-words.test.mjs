// Switching to a conversation draws what is known of it at once: its saved words, with sending held
// until it is ready, and so does a start of the app. The draft, the reading place and a
// second press while the first is still being read behave as they did. The words stand where they were
// left from the first frame that shows them, and can be scrolled while the conversation is being read.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/switch-draws-words.test.mjs
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, launch, openProjectHome, relaunch, send } from "./harness.mjs";

const T = 60000;
const HOLD_READY = resolve(dirname(fileURLToPath(import.meta.url)), "hold-ready.cjs");
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const row = (w, name) =>
	w.page.locator("nav.conversations li[data-thread-item]", { hasText: `${name} question` }).locator(".sidebar-conversation-button");
const transcript = (w) => w.page.locator(".transcript");
const top = (w) => transcript(w).evaluate((node) => Math.round(node.scrollTop));
const hold = (w, name = "readyConversation") => w.app.evaluate((_electron, call) => globalThis.__hold(call), name);
const release = (w, name = "readyConversation") => w.app.evaluate((_electron, call) => globalThis.__release(call), name);
const skeleton = (w) => w.page.locator('[data-skeleton="restore"]');
const lines = (name) => Array.from({ length: 60 }, (_, i) => `${name} answer line ${i + 1}.`).join("\n\n");

test("a switch shows the conversation's words at once and keeps sending held", { timeout: 240000 }, async () => {
	const world = await createWorld({
		tabs: "hidden",
		mainPreload: HOLD_READY,
		rules: ["alpha", "beta"].map((name) => ({ match: new RegExp(`${name} question`), steps: [{ text: lines(name) }] })),
	});
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		const first = (name) => world.page.getByText(`${name} answer line 1.`, { exact: true });
		const last = (name) => world.page.getByText(`${name} answer line 60.`, { exact: true });
		await send(world, "alpha question");
		await expect(last("alpha")).toBeVisible({ timeout: T });
		await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(box(world)).toBeEnabled({ timeout: T });
		await send(world, "beta question");
		await expect(last("beta")).toBeVisible({ timeout: T });

		// The reader leaves alpha part of the way up, with words typed and not sent.
		await row(world, "alpha").click();
		await expect(box(world)).toBeEnabled({ timeout: T });
		await expect(last("alpha")).toBeVisible({ timeout: T });
		await transcript(world).hover();
		await world.page.mouse.wheel(0, -600);
		await expect.poll(async () => await transcript(world).evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeGreaterThan(200);
		const place = await top(world);
		await box(world).fill("half a thought");
		await row(world, "beta").click();
		await expect(box(world)).toBeEnabled({ timeout: T });

		// A key saved or removed makes every conversation be read again on the next switch to it.
		await world.app.evaluate(({ BrowserWindow }) => {
			for (const window of BrowserWindow.getAllWindows())
				window.webContents.send("namzu:event", { kind: "providers-changed" });
		});
		await expect(box(world)).toBeEnabled({ timeout: T });
		await hold(world);
		await row(world, "alpha").click();
		await expect(first("alpha")).toHaveCount(1, { timeout: T });
		await expect(box(world)).toHaveValue("half a thought", { timeout: T });
		// The box of a conversation read before takes words; sending waits until it is ready.
		await expect(world.page.getByRole("button", { name: "Send message" })).toBeDisabled();
		await expect(skeleton(world)).toHaveCount(0);
		await expect(world.page.getByText("Updating conversation…")).toHaveCount(0);
		await expect.poll(async () => Math.abs((await top(world)) - place), { timeout: T }).toBeLessThan(50);

		// A second press while the first is still being read is kept, and goes where it says once the
		// first is ready.
		await row(world, "beta").click();
		await release(world);
		await expect(last("beta")).toBeVisible({ timeout: T });
		await expect(first("alpha")).toHaveCount(0);
		await expect(box(world)).toHaveValue("");
		await expect(box(world)).toBeEnabled({ timeout: T });
		await row(world, "alpha").click();
		await expect(box(world)).toHaveValue("half a thought", { timeout: T });
		await expect(box(world)).toBeEnabled({ timeout: T });
		await expect.poll(async () => Math.abs((await top(world)) - place), { timeout: T }).toBeLessThan(50);

		// The app's own start, too, draws the whole conversation and its draft before a message can go.
		world.env = { ...world.env, NAMZU_E2E_HOLD_READY: "1" };
		await relaunch(world);
		await expect(transcript(world)).toHaveAttribute("data-history-state", "early", { timeout: T });
		await expect(first("alpha")).toHaveCount(1, { timeout: T });
		await expect(last("alpha")).toHaveCount(1);
		await expect(box(world)).toHaveValue("half a thought", { timeout: T });
		await expect(world.page.getByRole("button", { name: "Send message" })).toBeDisabled();
		await expect(skeleton(world)).toHaveCount(0);
		await release(world);
		await expect(box(world)).toHaveValue("half a thought", { timeout: T });
		await expect(box(world)).toBeEnabled({ timeout: T });
		await expect(skeleton(world)).toHaveCount(0);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

/** The first line in view of the conversation, and how far under its top edge it is. */
const place = (w) => w.page.evaluate(() => window.__place());
/** Defines `__place`, and `__watch`, which keeps what each painted frame that shows a question shows. */
const lookAt = (w) =>
	w.page.evaluate(() => {
		window.__place = () => {
			const node = document.querySelector(".transcript");
			const top = node?.getBoundingClientRect().top;
			for (const element of node?.querySelectorAll(".transcript-turn p") ?? []) {
				const rect = element.getBoundingClientRect();
				if (rect.height > 0 && rect.bottom > top) return { words: element.textContent, offset: Math.round(rect.top - top) };
			}
			return undefined;
		};
		window.__watch = (question, answer) => {
			const frames = [];
			window.__frames = frames;
			// Where a frame's own resize observers run: after the app has placed the view, before it is painted.
			const painted = () =>
				requestAnimationFrame(() => {
					const observer = new ResizeObserver(() => {
						observer.disconnect();
						const text = document.querySelector(".transcript")?.textContent ?? "";
						if (text.includes(question))
							frames.push({ ...window.__place(), answered: text.includes(answer) });
						if (window.__frames === frames) painted();
					});
					observer.observe(document.body);
				});
			painted();
		};
	});
const watch = (w, question, answer) => w.page.evaluate((words) => window.__watch(...words), [question, answer]);
const frames = (w) => w.page.evaluate(() => window.__frames);
const historyIs = (w, state) => expect(transcript(w)).toHaveAttribute("data-history-state", state, { timeout: T });
/** Turns the wheel over the conversation and waits until it has heard it. */
const wheel = async (w, by) => {
	await transcript(w).hover();
	await w.page.evaluate(() => {
		window.__wheeled = new Promise((done) => document.querySelector(".transcript").addEventListener("wheel", done, { once: true }));
	});
	await w.page.mouse.wheel(0, by);
	await w.page.evaluate(async () => void (await window.__wheeled));
};
const tabsOpen = (w) =>
	w.page.evaluate(async () => (await window.namzu.workspace()).layout.windows[0].root.tabs.length);
const near = (seen, left) =>
	assert.ok(seen.words === left.words && Math.abs(seen.offset - left.offset) <= 2, `${JSON.stringify(seen)} is not ${JSON.stringify(left)}`);

test("the words stand where they were left from their first frame, and a wheel before the history is in does no harm", { timeout: 240000 }, async () => {
	const world = await createWorld({
		tabs: "hidden",
		mainPreload: HOLD_READY,
		rules: [
			{ match: /asked again/, steps: [{ text: "The late answer.", hold: "late" }] },
			...["alpha", "beta"].map((name) => ({ match: new RegExp(`${name} question`), steps: [{ text: lines(name) }] })),
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		await lookAt(world);
		const last = (name) => world.page.getByText(`${name} answer line 60.`, { exact: true });
		const fresh = async () => {
			await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
			await expect(box(world)).toBeEnabled({ timeout: T });
		};
		const goTo = async (name) => {
			await row(world, name).click();
			await historyIs(world, "authoritative");
			await expect(last(name)).toHaveCount(1, { timeout: T });
			await expect(box(world)).toBeEnabled({ timeout: T });
		};
		await send(world, "alpha question");
		await expect(last("alpha")).toBeVisible({ timeout: T });
		await fresh();
		await send(world, "beta question");
		await expect(last("beta")).toBeVisible({ timeout: T });
		await goTo("alpha");
		await wheel(world, -900);
		await world.page.waitForTimeout(600);
		const left = await place(world);
		assert.doesNotMatch(left.words, /line 1\.$/);
		await goTo("beta");

		// Main's history is held: what is on screen is what the window kept, where it was left.
		await hold(world, "openConversation");
		await watch(world, "alpha question", "alpha answer line");
		await row(world, "alpha").click();
		await historyIs(world, "saved");
		await expect.poll(async () => (await frames(world)).length, { timeout: T }).toBeGreaterThan(3);
		for (const frame of await frames(world)) near(frame, left);

		// The pane is not held still for the tab that is to close, and the wheel is the newer wish.
		assert.equal(await world.page.locator("main.workspace").evaluate((node) => node.inert), false);
		await wheel(world, -300);
		await expect.poll(async () => (await place(world)).words, { timeout: T }).not.toBe(left.words);
		await world.page.waitForTimeout(600);
		const moved = await place(world);
		await release(world, "openConversation");
		await historyIs(world, "authoritative");
		await expect(box(world)).toBeEnabled({ timeout: T });
		near(await place(world), moved);
		// The tab it replaced is closed once the conversation is open.
		await expect.poll(() => tabsOpen(world), { timeout: T }).toBe(1);

		// Nothing kept, so the conversation's own wait stands there: a wheel over it is not reading.
		await goTo("beta");
		await world.app.evaluate(({ BrowserWindow }) => {
			for (const window of BrowserWindow.getAllWindows()) window.webContents.send("namzu:event", { kind: "providers-changed" });
		});
		await expect(box(world)).toBeEnabled({ timeout: T });
		await hold(world, "openConversation");
		await watch(world, "alpha question", "alpha answer line");
		await row(world, "alpha").click();
		await historyIs(world, "loading");
		await wheel(world, 40);
		await release(world, "openConversation");
		await historyIs(world, "authoritative");
		await expect(box(world)).toBeEnabled({ timeout: T });
		near(await place(world), moved);
		for (const frame of await frames(world)) near(frame, moved);

		// A reply that ended while the person was away: its question is never shown without it.
		await send(world, "asked again");
		await expect(world.page.getByRole("button", { name: "Stop reply" })).toBeVisible({ timeout: T });
		await goTo("beta");
		await expect.poll(() => tabsOpen(world), { timeout: T }).toBe(1);
		await watch(world, "asked again", "The late answer.");
		await world.page.evaluate(() => {
			window.__ended = new Promise((done) => {
				const off = window.namzu.onEvent((event) => {
					if (event.kind !== "state" || event.running) return;
					off?.();
					done();
				});
			});
		});
		world.model.release("late");
		await world.page.evaluate(() => window.__ended);
		await hold(world, "openConversation");
		await row(world, "alpha").click();
		await historyIs(world, "loading");
		await release(world, "openConversation");
		await expect(world.page.getByText("The late answer.", { exact: true })).toBeVisible({ timeout: T });
		await expect.poll(async () => (await frames(world)).length, { timeout: T }).toBeGreaterThan(0);
		assert.deepEqual((await frames(world)).filter((frame) => !frame.answered), []);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("the place holds where the turns below it are far taller than they are first taken to be", { timeout: 240000 }, async () => {
	const turns = 8;
	const reply = (turn) => Array.from({ length: 40 }, (_, i) => `gamma ${turn} answer line ${i + 1}.`).join("\n\n");
	const world = await createWorld({
		tabs: "hidden",
		mainPreload: HOLD_READY,
		rules: [
			...Array.from({ length: turns }, (_, i) => ({ match: new RegExp(`gamma turn ${i + 1}\\.`), steps: [{ text: reply(i + 1) }] })),
			{ match: /short question/, steps: [{ text: "A short answer." }] },
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		await lookAt(world);
		for (let turn = 1; turn <= turns; turn++) {
			await send(world, `gamma turn ${turn}.`);
			await expect(world.page.getByText(`gamma ${turn} answer line 40.`, { exact: true })).toBeVisible({ timeout: T });
			await expect(box(world)).toBeEnabled({ timeout: T });
		}
		await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(box(world)).toBeEnabled({ timeout: T });
		await send(world, "short question");
		await expect(world.page.getByText("A short answer.", { exact: true })).toBeVisible({ timeout: T });
		const gamma = world.page.locator("nav.conversations li[data-thread-item]", { hasText: "gamma turn 1." }).locator(".sidebar-conversation-button");
		const short = world.page.locator("nav.conversations li[data-thread-item]", { hasText: "short question" }).locator(".sidebar-conversation-button");
		await gamma.click();
		await historyIs(world, "authoritative");
		await expect(box(world)).toBeEnabled({ timeout: T });

		// The reader stands at the foot of a long reply, with long ones below it.
		await wheel(world, -300);
		await world.page.getByText("gamma 4 answer line 39.", { exact: true }).evaluate((node) => node.scrollIntoView({ block: "start" }));
		await wheel(world, -40);
		await world.page.waitForTimeout(600);
		const left = await place(world);
		assert.match(left.words, /^gamma 4 answer/);
		await short.click();
		await expect(world.page.getByText("A short answer.", { exact: true })).toBeVisible({ timeout: T });

		await hold(world, "openConversation");
		await watch(world, `gamma turn ${turns}.`, "");
		await gamma.click();
		await historyIs(world, "saved");
		await expect.poll(async () => (await frames(world)).length, { timeout: T }).toBeGreaterThan(3);
		for (const frame of await frames(world)) near(frame, left);
		await release(world, "openConversation");
		await historyIs(world, "authoritative");
		await expect(box(world)).toBeEnabled({ timeout: T });
		for (const frame of await frames(world)) near(frame, left);
		near(await place(world), left);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
