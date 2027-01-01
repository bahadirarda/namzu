// A start draws the box of the conversation it brings back before that conversation is read. Another
// place pressed from there takes what is typed next, or leaves this box; an Enter that waited in it
// is never turned into a message somewhere else, and words that stay unsent are said to.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/restore-box-press.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addFolderFromSearch, createWorld, dispose, expect, historySeenBy, launch, openProject, relaunch, send } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const T = 60000;
const HOLD_READY = resolve(dirname(fileURLToPath(import.meta.url)), "hold-ready.cjs");
const HOLD_LIST = resolve(dirname(fileURLToPath(import.meta.url)), "hold-list.cjs");
const NOT_SENT = /^Not sent/;
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const ownerOf = (w) => box(w).getAttribute("data-draft-owner");
const row = (w, id) =>
	w.page.locator(`[data-app-sidebar] [data-thread-item][data-session-id="${id}"] .sidebar-conversation-button`).first();
const project = (w, name) => w.page.locator("[data-project-group]").getByText(name, { exact: true }).first();
const stored = (w, id) => w.page.evaluate((id) => window.namzu.draft(id), id);

/**
 * Two projects: `charlie` and `alpha` are conversations of the first, which starts with alpha in
 * front. `hold` then starts it again with the first project's engine not answering. `bravo` asks for a
 * conversation of the second project as well, `listed: false` for a start whose lists do not answer.
 */
async function started({ bravo = false, listed = true } = {}) {
	const world = await createWorld({ tabs: "hidden", ...(listed ? {} : { mainPreload: HOLD_LIST }), rules: [{ match: /./, steps: [{ text: "an answer" }] }] });
	await launch(world);
	await openProject(world);
	const ids = {};
	for (const name of ["charlie", "alpha"]) {
		const before = await ownerOf(world);
		await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(box(world)).not.toHaveAttribute("data-draft-owner", before, { timeout: T });
		await send(world, `${name} question`);
		await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		ids[name] = await ownerOf(world);
	}
	const second = join(world.root, "second");
	mkdirSync(second, { recursive: true });
	await addFolderFromSearch(world, second);
	await expect(world.page.locator("[data-project-welcome]")).toContainText("second", { timeout: T });
	if (bravo) {
		const before = await ownerOf(world);
		await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(box(world)).not.toHaveAttribute("data-draft-owner", before, { timeout: T });
		await send(world, "bravo question");
		await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		ids.bravo = await ownerOf(world);
	}
	await row(world, ids.alpha).click();
	await expect(box(world)).toHaveAttribute("data-draft-owner", ids.alpha, { timeout: T });
	await expect(world.page.getByRole("button", { name: "Send message" })).toBeVisible({ timeout: T });

	const gates = join(world.root, "gates");
	mkdirSync(gates, { recursive: true });
	const held = join(gates, "project.connect.hold");
	writeFileSync(held, "");
	world.env = { ...world.env, NAMZU_E2E_GATE_DIR: gates, ...(listed ? {} : { NAMZU_E2E_HOLD_LIST: "1" }) };
	await relaunch(world);
	await expect(box(world)).toBeFocused({ timeout: T });
	await expect(box(world)).toHaveAttribute("data-draft-owner", ids.alpha);
	// Pressed while it still connects, the second project shows a page of its own, with no box.
	await expect
		.poll(() => world.page.evaluate(async () => (await window.namzu.projects()).some((item) => item.name === "second" && item.status === "ready")), { timeout: T })
		.toBe(true);
	return { world, ids, release: () => rmSync(held), from: world.model.requests.length };
}
/** The answer to a press of a project's name is held; it comes, or is refused, when the flow says. */
async function holdProjectChat(world) {
	await world.app.evaluate(({ ipcMain }) => {
		const name = "namzu:openOverview";
		const answer = ipcMain._invokeHandlers.get(name);
		const held = new Promise((release, refuse) => {
			globalThis.__chatComes = release;
			globalThis.__chatRefused = () => refuse(new Error("That could not be done."));
		});
		held.catch(() => {});
		globalThis.__chatAsked = 0;
		ipcMain._invokeHandlers.set(name, async (...args) => {
			globalThis.__chatAsked += 1;
			const value = await answer(...args);
			await held;
			return value;
		});
	});
	return {
		asked: (times) => expect.poll(() => world.app.evaluate(() => globalThis.__chatAsked), { timeout: T }).toBe(times),
		comes: () => world.app.evaluate(() => globalThis.__chatComes()),
		refused: () => world.app.evaluate(() => globalThis.__chatRefused()),
	};
}
const CHAT_REFUSED = {
	source: "main",
	pattern: /Error occurred in handler for 'namzu:openOverview': Error: That could not be done/,
	reason: "The flow refuses the held answer itself.",
};
const askedWith = (world, from, words) =>
	world.model.requests.slice(from).filter((request) => historySeenBy(request, words).copies > 0).length;

test("a project pressed by name takes the next letters, and the waiting Enter stays behind", { timeout: 300000 }, async () => {
	const { world, ids, release, from } = await started();
	let failed = true;
	try {
		await world.page.keyboard.type("early words");
		await world.page.keyboard.press("Enter");
		await project(world, "second").click();
		await world.page.keyboard.type("later words");
		await expect(world.page.getByText(NOT_SENT).first()).toBeVisible({ timeout: T });
		await expect(box(world)).toHaveValue("later words", { timeout: T });
		await expect(box(world)).not.toHaveAttribute("data-draft-owner", ids.alpha);
		assert.equal(await stored(world, ids.alpha), "early words");
		release();
		await row(world, ids.alpha).click();
		await expect(box(world)).toHaveValue("early words", { timeout: T });
		await expect(box(world)).toBeEditable({ timeout: T });
		assert.equal(askedWith(world, from, "early words"), 0);
		assert.equal(askedWith(world, from, "later words"), 0);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("another conversation pressed while its project connects gets nothing typed into the one in front", { timeout: 300000 }, async () => {
	const { world, ids, release, from } = await started();
	let failed = true;
	try {
		await world.page.keyboard.type("early words");
		await world.page.keyboard.press("Enter");
		await row(world, ids.charlie).click();
		await expect(world.page.getByText(NOT_SENT).first()).toBeVisible({ timeout: T });
		await expect(box(world)).toHaveCount(0);
		// The row has the keys, and no box is drawn: they wait for the one that comes.
		await world.page.keyboard.type("for charlie");
		release();
		await expect(box(world)).toHaveAttribute("data-draft-owner", ids.charlie, { timeout: T });
		await expect(box(world)).toHaveValue("for charlie", { timeout: T });
		assert.equal(await stored(world, ids.alpha), "early words");
		assert.equal(askedWith(world, from, "early words"), 0);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a press on the restored conversation's own row leaves the cursor in its box", { timeout: 300000 }, async () => {
	const { world, ids, release } = await started();
	let failed = true;
	try {
		await world.page.keyboard.type("first");
		await row(world, ids.alpha).click();
		await world.page.keyboard.type(" and second");
		await expect(box(world)).toHaveValue("first and second");
		await expect(box(world)).toBeFocused();
		release();
		await expect(world.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
		await expect(box(world)).toHaveValue("first and second");
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a number for a tab its project has not listed yet waits for it, and takes the box away", { timeout: 300000 }, async () => {
	const world = await createWorld({ tabs: "shown", rules: [{ match: /./, steps: [{ text: "an answer" }] }] });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await send(world, "alpha question");
		await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		const alpha = await ownerOf(world);
		await world.page.getByRole("button", { name: "New conversation tab" }).first().click();
		await expect(box(world)).not.toHaveAttribute("data-draft-owner", alpha, { timeout: T });
		await send(world, "bravo question");
		await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		const bravo = await ownerOf(world);
		await world.page.locator(`[data-tab-id="${alpha}"]`).first().click();
		await expect(box(world)).toHaveAttribute("data-draft-owner", alpha, { timeout: T });
		await expect(world.page.getByRole("button", { name: "Send message" })).toBeVisible({ timeout: T });

		const gates = join(world.root, "gates");
		mkdirSync(gates, { recursive: true });
		const held = join(gates, "project.connect.hold");
		writeFileSync(held, "");
		world.env = { ...world.env, NAMZU_E2E_GATE_DIR: gates };
		await relaunch(world);
		await expect(box(world)).toBeFocused({ timeout: T });
		await expect(box(world)).toHaveAttribute("data-draft-owner", alpha);
		await world.page.keyboard.press("ControlOrMeta+2");
		await expect(box(world)).toHaveCount(0);
		await world.page.keyboard.type("for bravo");
		rmSync(held);
		await expect(box(world)).toHaveAttribute("data-draft-owner", bravo, { timeout: T });
		await expect(box(world)).toHaveValue("for bravo", { timeout: T });
		assert.equal(await stored(world, alpha), "");
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

const pane = (w, n) => w.page.locator(".workspace-canvas-pane").nth(n);

/** The name is pressed `presses` times, with the project connected at once or only after that. */
for (const { presses, connecting } of [{ presses: 1, connecting: false }, { presses: 2, connecting: true }])
test(`a name pressed for a chat another pane holds${connecting ? ", twice while its project connects," : ""} leaves the start's conversation to be read here`, { timeout: 300000 }, async () => {
	const world = await createWorld({ tabs: "shown", rules: [{ match: /./, steps: [{ text: "an answer" }] }] });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await send(world, "alpha question");
		await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		const alpha = await ownerOf(world);
		const second = join(world.root, "second");
		mkdirSync(second, { recursive: true });
		await world.page.getByRole("button", { name: "New conversation tab" }).first().click({ button: "right" });
		await world.page.getByRole("menuitem", { name: "New conversation to the right" }).click();
		await expect(world.page.locator(".workspace-canvas-pane")).toHaveCount(2, { timeout: T });
		// The chat of `second` is the right pane's.
		await pane(world, 1).locator("textarea").click();
		await addFolderFromSearch(world, second);
		await expect(pane(world, 1).locator("[data-project-welcome]")).toContainText("second", { timeout: T });
		await pane(world, 0).locator("textarea").click();
		await expect(pane(world, 0).locator("textarea")).toHaveAttribute("data-draft-owner", alpha, { timeout: T });
		await expect(world.page.getByRole("button", { name: "Send message" }).first()).toBeVisible({ timeout: T });

		const gates = join(world.root, "gates");
		mkdirSync(gates, { recursive: true });
		const held = join(gates, "project.connect.hold");
		writeFileSync(held, "");
		const secondHeld = join(gates, "second.connect.hold");
		if (connecting) writeFileSync(secondHeld, "");
		world.env = { ...world.env, NAMZU_E2E_GATE_DIR: gates };
		await relaunch(world);
		const from = world.model.requests.length;
		const left = pane(world, 0).locator("textarea");
		await expect(left).toHaveAttribute("data-draft-owner", alpha, { timeout: T });
		await expect(left).toBeEditable({ timeout: T });
		await left.click();
		await world.page.keyboard.type("for alpha");
		await world.page.keyboard.press("Enter");
		for (let press = 1; press <= presses; press++) {
			await project(world, "second").click();
			// Pressed again on the page the first press brought.
			if (connecting) await expect(left).toHaveAttribute("data-draft-owner", /^project:/, { timeout: T });
		}
		if (connecting) rmSync(secondHeld);
		else await expect(world.page.getByText(NOT_SENT).first()).toBeVisible({ timeout: T });
		rmSync(held);
		await expect(pane(world, 0).getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(left).toBeEditable({ timeout: T });
		await expect(left).toHaveValue("for alpha");
		assert.equal(askedWith(world, from, "for alpha"), 0);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("Escape takes back a message given to a new conversation the start brings back", { timeout: 300000 }, async () => {
	const world = await createWorld({ tabs: "hidden", mainPreload: HOLD_READY, rules: [{ match: /./, steps: [{ text: "an answer" }] }] });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await send(world, "alpha question");
		await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		const before = await ownerOf(world);
		await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(box(world)).not.toHaveAttribute("data-draft-owner", before, { timeout: T });
		const id = await ownerOf(world);
		await box(world).fill("unsent");
		await expect.poll(() => stored(world, id), { timeout: T }).toBe("unsent");

		world.env = { ...world.env, NAMZU_E2E_HOLD_READY: "1" };
		await relaunch(world);
		const from = world.model.requests.length;
		await expect(box(world)).toHaveValue("unsent", { timeout: T });
		await expect(box(world)).toBeEditable({ timeout: T });
		await box(world).press("End");
		await world.page.keyboard.type(" words");
		await world.page.keyboard.press("Enter");
		await world.page.keyboard.press("Escape");
		await world.app.evaluate(() => globalThis.__release("readyConversation"));
		await expect(world.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
		// What is sent now is the first message there: nothing went while Escape's words waited.
		await box(world).press("End");
		await world.page.keyboard.type(", later");
		await world.page.keyboard.press("Enter");
		await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		assert.equal(askedWith(world, from, "unsent words, later"), 1);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

for (const gone of ["erased", "pasted over"]) test(`a "!" typed early and ${gone} does not make a command of what is put there next`, { timeout: 300000 }, async () => {
	const world = await createWorld({ tabs: "hidden", env: { SHELL: "/bin/sh" }, rules: [{ match: /./, steps: [{ text: "an answer" }] }] });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await send(world, "alpha question");
		await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		const gates = join(world.root, "gates");
		mkdirSync(gates, { recursive: true });
		const held = join(gates, "project.connect.hold");
		writeFileSync(held, "");
		world.env = { ...world.env, NAMZU_E2E_GATE_DIR: gates };
		await relaunch(world);
		await expect(box(world)).toBeFocused({ timeout: T });
		await world.page.keyboard.type("!");
		await world.page.keyboard.press(gone === "erased" ? "Backspace" : "ControlOrMeta+A");
		await world.page.keyboard.insertText("!echo pasted");
		rmSync(held);
		await expect(world.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
		await expect(box(world)).toHaveValue("!echo pasted");
		await expect(world.page.getByTitle("Runs as a shell command")).toHaveCount(0);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a message does not go without a file the box gave up on", { timeout: 300000 }, async () => {
	const { world, ids, release, from } = await started();
	let failed = true;
	try {
		await world.page.evaluate(() => {
			const transfer = new DataTransfer();
			transfer.items.add(new File(["plain notes"], "notes.txt", { type: "text/plain" }));
			for (const type of ["dragenter", "drop"])
				document.body.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true, clientX: 700, clientY: 300 }));
		});
		await world.page.keyboard.type("look at this file");
		await world.page.keyboard.press("Enter");
		// The box gives up on the file after its own wait.
		await expect(world.page.getByText(/files weren’t added/).first()).toBeVisible({ timeout: T });
		await expect(world.page.getByText(NOT_SENT).first()).toBeVisible({ timeout: T });
		release();
		await expect(world.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
		await expect(box(world)).toHaveValue("look at this file");
		await expect(box(world)).toHaveAttribute("data-draft-owner", ids.alpha);
		assert.equal(askedWith(world, from, "look at this file"), 0);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a conversation pressed after a project's name opens, also when the project's chat comes first", { timeout: 300000 }, async () => {
	const { world, ids, release, from } = await started();
	let failed = true;
	try {
		const chat = await holdProjectChat(world);
		await project(world, "second").click();
		await chat.asked(1);
		await world.page.keyboard.type("not for second");
		await world.page.keyboard.press("Enter");
		await row(world, ids.charlie).click();
		await chat.comes();
		await expect.poll(() => stored(world, ids.alpha), { timeout: T }).toBe("not for second");
		release();
		await expect(box(world)).toHaveAttribute("data-draft-owner", ids.charlie, { timeout: T });
		await expect(world.page.getByRole("button", { name: "Send message" })).toBeVisible({ timeout: T });
		await expect(box(world)).toHaveValue("");
		assert.equal(askedWith(world, from, "not for second"), 0);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

for (const presses of [1, 2])
	test(`a project's name pressed ${presses === 1 ? "once" : "twice"} at a start and refused: the start's conversation opens`, { timeout: 300000 }, async () => {
		const { world, ids, release } = await started();
		let failed = true;
		try {
			const chat = await holdProjectChat(world);
			for (let press = 1; press <= presses; press++) {
				await project(world, "second").click();
				await chat.asked(press);
			}
			await world.page.keyboard.type("kept");
			await chat.refused();
			await expect(box(world)).toHaveAttribute("data-draft-owner", ids.alpha, { timeout: T });
			await expect(box(world)).toHaveValue("kept");
			release();
			await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
			await expect(world.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
			await expect(box(world)).toHaveValue("kept");
			assert.deepEqual(world.faults, []);
			failed = false;
		} finally {
			await dispose(world, { failed, allow: [...ALLOWED, CHAT_REFUSED] });
		}
	});

test("a number for a tab not listed yet and then the number of the tab in front: it stays", { timeout: 300000 }, async () => {
	const world = await createWorld({ tabs: "shown", rules: [{ match: /./, steps: [{ text: "an answer" }] }] });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await send(world, "alpha question");
		await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		const alpha = await ownerOf(world);
		await world.page.getByRole("button", { name: "New conversation tab" }).first().click();
		await expect(box(world)).not.toHaveAttribute("data-draft-owner", alpha, { timeout: T });
		await send(world, "bravo question");
		await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		await world.page.locator(`[data-tab-id="${alpha}"]`).first().click();
		await expect(box(world)).toHaveAttribute("data-draft-owner", alpha, { timeout: T });
		await expect(world.page.getByRole("button", { name: "Send message" })).toBeVisible({ timeout: T });

		const gates = join(world.root, "gates");
		mkdirSync(gates, { recursive: true });
		const held = join(gates, "project.connect.hold");
		writeFileSync(held, "");
		world.env = { ...world.env, NAMZU_E2E_GATE_DIR: gates };
		await relaunch(world);
		await expect(box(world)).toBeFocused({ timeout: T });
		await world.page.keyboard.press("ControlOrMeta+2");
		await expect(box(world)).toHaveCount(0);
		await world.page.keyboard.press("ControlOrMeta+1");
		await expect(box(world)).toHaveAttribute("data-draft-owner", alpha, { timeout: T });
		rmSync(held);
		await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(world.page.getByRole("button", { name: "Send message" })).toBeVisible({ timeout: T });
		await expect(box(world)).toHaveAttribute("data-draft-owner", alpha);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("the name of the project whose chat a start brings back leaves that chat's box alone", { timeout: 300000 }, async () => {
	const world = await createWorld({ tabs: "hidden", rules: [{ match: /./, steps: [{ text: "an answer" }] }] });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const chat = await ownerOf(world);
		const gates = join(world.root, "gates");
		mkdirSync(gates, { recursive: true });
		const held = join(gates, "project.connect.hold");
		writeFileSync(held, "");
		world.env = { ...world.env, NAMZU_E2E_GATE_DIR: gates };
		await relaunch(world);
		await expect(box(world)).toBeFocused({ timeout: T });
		await world.page.keyboard.type("early");
		await project(world, "project").click();
		await world.page.keyboard.type(" words");
		await expect(box(world)).toHaveAttribute("data-draft-owner", chat);
		await expect(box(world)).toHaveValue("early words");
		rmSync(held);
		await expect(world.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
		await expect(box(world)).toHaveValue("early words");
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("New pressed at a start and then the conversation in front: its box can be written in and sent", { timeout: 300000 }, async () => {
	const { world, ids, release, from } = await started({ listed: false });
	let failed = true;
	try {
		await world.page.keyboard.type("early");
		// New waits for the lists, which do not answer yet.
		await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await row(world, ids.alpha).click();
		release();
		await world.app.evaluate(() => {
			globalThis.__releaseList();
			globalThis.__releaseReady();
		});
		await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(box(world)).toHaveAttribute("data-draft-owner", ids.alpha, { timeout: T });
		await expect(box(world)).toBeEditable({ timeout: T });
		await expect(box(world)).toHaveValue("early");
		await world.page.getByRole("button", { name: "Send message" }).click();
		await expect.poll(() => askedWith(world, from, "early"), { timeout: T }).toBe(1);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a listed conversation pressed at a start and then the one in front: it stays", { timeout: 300000 }, async () => {
	const { world, ids, release } = await started({ bravo: true });
	let failed = true;
	try {
		await expect(row(world, ids.bravo)).toBeVisible({ timeout: T });
		await expect
			.poll(() => world.page.evaluate(async (id) => {
				const second = (await window.namzu.projects()).find((item) => item.name === "second");
				return (await window.namzu.conversations(second.id)).some((item) => item.id === id);
			}, ids.bravo), { timeout: T })
			.toBe(true);
		// What the presses ask of the window's tabs is carried out in their order, once let through.
		await world.app.evaluate(({ ipcMain }) => {
			const name = "namzu:workspaceAction";
			const answer = ipcMain._invokeHandlers.get(name);
			let turn = new Promise((release) => {
				globalThis.__tabsMove = release;
			});
			globalThis.__tabsAsked = 0;
			ipcMain._invokeHandlers.set(name, (...args) => {
				if (args[1]?.kind === "open") globalThis.__tabsAsked += 1;
				const mine = turn.then(() => answer(...args));
				turn = mine.catch(() => {});
				return mine;
			});
		});
		await row(world, ids.bravo).click();
		await expect.poll(() => world.app.evaluate(() => globalThis.__tabsAsked), { timeout: T }).toBe(1);
		await row(world, ids.alpha).click();
		await world.page.keyboard.type("still here");
		await world.app.evaluate(() => globalThis.__tabsMove());
		release();
		await expect(world.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
		await expect(box(world)).toHaveAttribute("data-draft-owner", ids.alpha, { timeout: T });
		await expect(box(world)).toHaveValue("still here");
		await expect.poll(() => stored(world, ids.alpha), { timeout: T }).toBe("still here");
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

/** The settings file of a home where projects have no chat of their own. */
const seedOverviewOff = (w) => writeFileSync(join(w.home, "config.yaml"), "coordinator:\n  enabled: false\n");

for (const back of [false, true])
	test(`without project chats, a connecting project's name pressed at a start${back ? " and then the conversation in front" : ""}: the box takes words`, { timeout: 300000 }, async () => {
		const world = await createWorld({ tabs: "shown", seed: seedOverviewOff, rules: [{ match: /./, steps: [{ text: "an answer" }] }] });
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			const second = join(world.root, "second");
			mkdirSync(second, { recursive: true });
			await addFolderFromSearch(world, second);
			await expect
				.poll(() => world.page.evaluate(async () => (await window.namzu.projects()).some((item) => item.name === "second" && item.status === "ready")), { timeout: T })
				.toBe(true);
			await project(world, "project").click();
			await expect(box(world)).toBeEditable({ timeout: T });
			await send(world, "alpha question");
			await expect(world.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
			const alpha = await ownerOf(world);

			const gates = join(world.root, "gates");
			mkdirSync(gates, { recursive: true });
			const holds = ["project", "second"].map((name) => join(gates, `${name}.connect.hold`));
			for (const hold of holds) writeFileSync(hold, "");
			world.env = { ...world.env, NAMZU_E2E_GATE_DIR: gates };
			await relaunch(world);
			await expect(box(world)).toBeFocused({ timeout: T });
			await expect(box(world)).toHaveAttribute("data-draft-owner", alpha);
			await project(world, "second").click();
			await expect(box(world)).toHaveAttribute("data-draft-owner", /^project:/, { timeout: T });
			if (back) {
				await world.page.keyboard.press(`ControlOrMeta+${(await world.page.locator(".conversation-tab").evaluateAll((tabs, id) => tabs.findIndex((tab) => tab.dataset.tabId === id), alpha)) + 1}`);
				await expect(box(world)).toHaveAttribute("data-draft-owner", alpha, { timeout: T });
			}
			rmSync(holds[1]);
			if (!back) await expect(box(world)).toBeEditable({ timeout: T });
			rmSync(holds[0]);
			await expect(world.page.getByRole("button", { name: "Send message" })).toBeVisible({ timeout: T });
			await expect(box(world)).toBeEditable({ timeout: T });
			if (back) await expect(box(world)).toHaveAttribute("data-draft-owner", alpha);
			else await expect(box(world)).not.toHaveAttribute("data-draft-owner", alpha);
			const from = world.model.requests.length;
			await box(world).fill("written here");
			await expect(world.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
			await box(world).press("Enter");
			await expect.poll(() => askedWith(world, from, "written here"), { timeout: T }).toBe(1);
			assert.deepEqual(world.faults, []);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
