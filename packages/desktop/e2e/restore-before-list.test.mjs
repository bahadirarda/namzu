// Starting on a new conversation does not wait for the list of all conversations: its screen stands
// with its draft and takes words, sending opens once the engine is ready, and the list fills the
// sidebar when it arrives. A conversation that turns out to be gone keeps what was typed and leaves no
// record behind, and stored words that are read late are not lost to letters typed meanwhile. One that
// was written in from another window comes back with those words, not the ones it left with. A
// conversation with words in it is shown before the list too.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/restore-before-list.test.mjs
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProjectHome, relaunch, send } from "./harness.mjs";

const T = 60000;
const HOLD_LIST = resolve(dirname(fileURLToPath(import.meta.url)), "hold-list.cjs");
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const sendButton = (w) => w.page.getByRole("button", { name: "Send message" });
const home = (w) => w.page.locator("[data-composer-home]");
const skeleton = (w) => w.page.locator('[data-skeleton="restore"]');
const main = (w, name) => w.app.evaluate((_electron, name) => globalThis[name](), name);
/** The answer this flow makes main give for the gone conversation is logged as any refused call. */
const GONE = {
	source: "main",
	pattern: /Error occurred in handler for 'namzu:openConversation': Error: This conversation does not belong/,
	reason: "hold-list.cjs answers so for the case of a conversation the engine no longer has.",
};

test("a new conversation is drawn before the list of conversations arrives", { timeout: 300000 }, async () => {
	const world = await createWorld({
		tabs: "hidden",
		mainPreload: HOLD_LIST,
		rules: [{ match: /alpha question/, steps: [{ text: "alpha answer" }] }],
	});
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		await send(world, "alpha question");
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(home(world)).toBeVisible({ timeout: T });
		await box(world).fill("half a thought");

		const env = world.env;
		world.env = { ...env, NAMZU_E2E_HOLD_LIST: "1" };
		await relaunch(world);
		await expect(home(world)).toBeVisible({ timeout: T });
		await expect(box(world)).toHaveValue("half a thought", { timeout: T });
		await expect(box(world)).toBeEnabled({ timeout: T });
		await expect(skeleton(world)).toHaveCount(0);
		// The engine has not said it is ready: words are taken, nothing is sent.
		await expect(sendButton(world)).toBeDisabled();
		await box(world).press("End");
		await world.page.keyboard.type(" and more");
		await expect(box(world)).toHaveValue("half a thought and more");
		await main(world, "__releaseReady");
		await expect(sendButton(world)).toBeEnabled({ timeout: T });
		await main(world, "__releaseList");
		await expect(world.page.locator("nav.conversations li[data-thread-item]", { hasText: "alpha question" })).toHaveCount(1, { timeout: T });
		await expect(box(world)).toHaveValue("half a thought and more");
		await expect(home(world)).toBeVisible();

		// The stored words are answered late: no box takes letters before it holds them.
		world.env = { ...env, NAMZU_E2E_HOLD_LIST: "1", NAMZU_E2E_HOLD_DRAFT: "1" };
		await relaunch(world);
		await expect.poll(() => main(world, "__draftHeld"), { timeout: T }).toBe(true);
		await expect.poll(() => main(world, "__openAnswered"), { timeout: T }).toBe(true);
		await world.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		// A person types as soon as there is a box that takes letters.
		if ((await box(world).isVisible()) && (await box(world).isEditable()))
			await box(world).pressSequentially("early ");
		await main(world, "__releaseDraft");
		await expect(box(world)).toHaveValue("half a thought and more", { timeout: T });
		await expect(box(world)).toBeEnabled({ timeout: T });
		await main(world, "__releaseReady");
		await main(world, "__releaseList");

		// The engine says the conversation is gone: its tab closes and the words stay with the person.
		const listed = () =>
			world.page.evaluate(async () => {
				const project = (await window.namzu.projects()).find((row) => !row.isChat);
				return (await window.namzu.conversations(project.id)).map((row) => row.id);
			});
		const gone = await world.page.evaluate(async (ids) => {
			// Only the conversation in this window's tab is its to read.
			const drafts = await Promise.all(ids.map((id) => window.namzu.draft(id).catch(() => "")));
			return ids.filter((_id, at) => drafts[at] === "half a thought and more");
		}, await listed());
		assert.equal(gone.length, 1);
		world.env = { ...env, NAMZU_E2E_GONE_AT_OPEN: "1" };
		await relaunch(world);
		await expect(box(world)).toHaveValue("half a thought and more", { timeout: T });
		await box(world).press("End");
		await world.page.keyboard.type(", kept");
		await main(world, "__releaseOpen");
		await expect(sendButton(world)).toBeEnabled({ timeout: T });
		await expect(box(world)).toHaveValue("half a thought and more, kept", { timeout: T });
		// Its words moved on, so nothing is left to keep the gone conversation's record for.
		await expect.poll(async () => (await listed()).filter((id) => gone.includes(id)), { timeout: T }).toEqual([]);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED, GONE] });
	}
});

test("the words of the conversation in front do not wait for the list, and one no list has is said to be", { timeout: 300000 }, async () => {
	const world = await createWorld({
		tabs: "hidden",
		mainPreload: HOLD_LIST,
		rules: [{ match: /alpha question/, steps: [{ text: "alpha answer" }] }],
	});
	const rows = () => world.page.locator("nav.conversations li[data-thread-item]", { hasText: "alpha question" });
	const said = () => world.page.getByText("This conversation could not be loaded. Reconnect its project or try again.").first();
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		await send(world, "alpha question");
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(rows()).toHaveCount(1, { timeout: T });
		const id = await box(world).getAttribute("data-draft-owner");

		const env = world.env;
		world.env = { ...env, NAMZU_E2E_HOLD_LIST: "1" };
		await relaunch(world);
		// The engine is ready; the lists are still held.
		await main(world, "__releaseReady");
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(box(world)).toHaveAttribute("data-draft-owner", id);
		await main(world, "__releaseList");
		await expect(rows()).toHaveCount(1, { timeout: T });
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible();
		await expect(said()).toHaveCount(0);

		// Its list comes back without it: the window says what it said when it waited for the list.
		world.env = { ...env, NAMZU_E2E_HOLD_LIST: "1", NAMZU_E2E_UNLISTED: id };
		await relaunch(world);
		await main(world, "__releaseReady");
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		await main(world, "__releaseList");
		await expect(said()).toBeVisible({ timeout: T });
		await expect(world.page.getByText("alpha answer", { exact: true })).toHaveCount(0);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a new conversation back from another window shows the words written there", { timeout: 300000 }, async () => {
	const world = await createWorld({ mainPreload: HOLD_LIST });
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		const one = world.page;
		await one.getByRole("button", { name: "New conversation", exact: true }).first().click();
		const tab = one.locator('.conversation-tab[data-active="true"]');
		await expect(box(world)).toBeEditable({ timeout: T });
		await box(world).fill("first words");
		const id = await tab.getAttribute("data-tab-id");

		await tab.hover();
		await tab.getByRole("button", { name: /^Actions for / }).click();
		await one.getByRole("menuitem", { name: "Move to new window" }).click();
		await expect.poll(() => world.app.windows().length, { timeout: T }).toBe(2);
		const two = world.app.windows().find((page) => page !== one);
		await two.waitForLoadState("domcontentloaded");
		const there = two.getByRole("textbox", { name: "Message Namzu" });
		await expect(there).toHaveValue("first words", { timeout: T });
		await expect(there).toBeEditable({ timeout: T });
		const words = "first words and a much longer second thought";
		await there.fill(words);
		await expect.poll(() => two.evaluate((id) => window.namzu.draft(id), id), { timeout: T }).toBe(words);
		// Closing that window brings the conversation back here. The read the opening makes of the
		// stored words is held: the box has to hold them without it.
		const first = await (await world.app.browserWindow(one)).evaluate((window) => window.webContents.id);
		await world.app.evaluate((_electron, [window, id]) => globalThis.__holdDraftOfOpening(window, id), [first, id]);
		await (await world.app.browserWindow(two)).evaluate((window) => window.close());
		await expect.poll(() => world.app.windows().length, { timeout: T }).toBe(1);
		await expect.poll(() => main(world, "__draftHeld"), { timeout: T }).toBe(true);
		await expect(tab).toHaveAttribute("data-tab-id", id);
		await expect(box(world)).toBeEditable({ timeout: T });
		await expect(box(world)).toHaveValue(words, { timeout: T });
		await box(world).press("End");
		await one.keyboard.type("!");
		await main(world, "__releaseDraft");
		await expect(box(world)).toHaveValue(`${words}!`, { timeout: T });
		await expect.poll(() => one.evaluate((id) => window.namzu.draft(id), id), { timeout: T }).toBe(`${words}!`);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED] });
	}
});

test("the box in front before takes no words for a new conversation that is being read", { timeout: 300000 }, async () => {
	const world = await createWorld({ mainPreload: HOLD_LIST, rules: [{ match: /alpha question/, steps: [{ text: "alpha answer" }] }] });
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		const start = () => world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		const tab = () => world.page.locator('.conversation-tab[data-active="true"]');
		await start();
		await send(world, "alpha question");
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		const sent = await tab().getAttribute("data-tab-id");
		await start();
		await expect(tab()).not.toHaveAttribute("data-tab-id", sent);
		await expect(box(world)).toBeEditable({ timeout: T });
		await box(world).fill("half a thought");
		const unsent = await tab().getAttribute("data-tab-id");
		await expect.poll(() => world.page.evaluate((id) => window.namzu.draft(id), unsent), { timeout: T }).toBe("half a thought");
		await world.page.locator(`.conversation-tab[data-tab-id="${sent}"] .conversation-tab-label`).click();
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });

		// Started again on the sent conversation, this window has not read the new one's words.
		await relaunch(world);
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(box(world)).toBeEditable({ timeout: T });
		const id = await (await world.app.browserWindow(world.page)).evaluate((window) => window.webContents.id);
		await world.app.evaluate((_electron, [window, id]) => globalThis.__holdDraftAfterFirst(window, id), [id, unsent]);
		// The tab in front is closed: the new conversation comes forward.
		await world.page.locator(`.conversation-tab[data-tab-id="${sent}"] .conversation-tab-label`).click({ button: "middle" });
		await expect.poll(() => main(world, "__draftHeld"), { timeout: T }).toBe(true);
		await world.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		// Whatever box takes letters now is the picked conversation's own.
		if ((await box(world).isVisible()) && (await box(world).isEditable()))
			assert.equal(await box(world).getAttribute("data-draft-owner"), unsent);
		await main(world, "__releaseDraft");
		await expect(box(world)).toHaveValue("half a thought", { timeout: T });
		await expect(box(world)).toBeEditable({ timeout: T });
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
