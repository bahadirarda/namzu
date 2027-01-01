// A conversation picked in the sidebar takes words while its history is still being read: they go
// into that conversation's box, after the words it already kept, and Enter is carried out once the
// read ends. With the strip of tabs off, as it is for a new person, and with it on.
// Real Electron, real CLI host, scripted model. No paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/picked-conversation-typing.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { ALLOWED } from "./log-allowlist.mjs";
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

/** Opening a tab is not answered before `go`: the box that is in front until then is still the one before. */
async function holdMove(w) {
	await w.app.evaluate(({ ipcMain }) => {
		const channel = "namzu:workspaceAction";
		const answer = ipcMain._invokeHandlers.get(channel);
		const held = new Promise((done) => (globalThis.__move = done));
		globalThis.__moves = 0;
		ipcMain._invokeHandlers.set(channel, async (event, action, ...rest) => {
			if (action?.kind === "open" || action?.kind === "activate") {
				globalThis.__moves++;
				await held;
			}
			return answer(event, action, ...rest);
		});
	});
	return {
		asked: () => expect.poll(() => w.app.evaluate(() => globalThis.__moves), { timeout: T }).toBeGreaterThan(0),
		go: () => w.app.evaluate(() => globalThis.__move()),
	};
}
/** Types without a pause, letter by letter, until `until` says so and a little longer; answers what was typed. */
async function typeOn(w, until) {
	let typed = "";
	const words = "the quick brown fox jumps ";
	const letter = async () => {
		const next = words[typed.length % words.length];
		typed += next;
		await w.page.keyboard.type(next);
	};
	await letter();
	while (!(await until(typed.length))) {
		assert.ok(typed.length < 1000, "the pressed conversation's box comes");
		await letter();
	}
	for (let more = 0; more < 12; more++) await letter();
	return typed;
}

for (const [by, press] of [
	["its row", (w) => row(w.page, "alpha chat").click()],
	["the keys, from the box before", async (w) => {
		await box(w).click();
		const tabs = w.page.locator(".conversation-tab");
		await w.page.keyboard.press(`ControlOrMeta+${(await tabs.allTextContents()).findIndex((title) => title.includes("alpha chat")) + 1}`);
	}],
]) test(`no letter typed at once after picking a conversation by ${by} is lost`, { timeout: 360000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "shown" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await converse(w, "alpha chat", "Reply alpha.");
		await box(w).fill("kept words, ");
		const alpha = await box(w).getAttribute("data-draft-owner");
		await converse(w, "beta chat", "Reply beta.");
		const beta = await box(w).getAttribute("data-draft-owner");
		await box(w).fill("of beta");
		await relaunch(w);
		await expect(w.page.getByText("Reply beta.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(box(w)).toHaveValue("of beta", { timeout: T });
		await expect(row(w.page, "alpha chat")).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Send message" })).toBeVisible({ timeout: T });

		const moved = await holdMove(w);
		await press(w);
		const there = () => box(w).evaluate((field, id) => field.getAttribute("data-draft-owner") === id, alpha);
		const typed = await typeOn(w, async (many) => {
			if (many === 8) {
				await moved.asked();
				// The box before is still in front. Pressed before its project has listed it, as may be this soon
				// after a start, the conversation has the letters shown there until its own box comes.
				const front = await box(w).getAttribute("data-draft-owner");
				assert.ok(front === beta || front.startsWith("typed-ahead:"), front);
				await moved.go();
			}
			return there();
		});
		assert.ok(typed.length > 8, "some were typed while the box before was still in front");
		await expect(box(w)).toHaveValue(`kept words, ${typed}`, { timeout: T });
		await expect(box(w)).toBeFocused();
		await row(w.page, "beta chat").click();
		await expect(box(w)).toHaveAttribute("data-draft-owner", beta, { timeout: T });
		await expect(box(w)).toHaveValue("of beta", { timeout: T });
		// What is typed after New, and its Enter, go with the new conversation.
		await w.page.getByRole("button", { name: "New conversation" }).first().click();
		await w.page.keyboard.type("gamma at once");
		await w.page.keyboard.press("Enter");
		await expect(w.page.getByText("Reply gamma.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(w.page.getByText("gamma at once", { exact: true }).first()).toBeVisible({ timeout: T });
		await row(w.page, "beta chat").click();
		await expect(box(w)).toHaveValue("of beta", { timeout: T });
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

/** Two conversations with unsent words, the second in front after a start; `move` holds the next change of tabs. */
const between = (name, body, { tabs = "shown", allow } = {}) => test(name, { timeout: 360000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await converse(w, "alpha chat", "Reply alpha.");
		await box(w).fill("words of alpha");
		const alpha = await box(w).getAttribute("data-draft-owner");
		await converse(w, "beta chat", "Reply beta.");
		await box(w).fill("words of beta");
		const beta = await box(w).getAttribute("data-draft-owner");
		await body(w, { alpha, beta });
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed, allow });
	}
});
const kept = (w, id) => w.page.evaluate((owner) => window.namzu.draft(owner), id);
/** A paste as the keyboard makes one, of words and, with `file`, of a file. */
const paste = (w, text, file) =>
	w.page.evaluate(([words, name]) => {
		const clipboardData = new DataTransfer();
		if (words) clipboardData.setData("text/plain", words);
		if (name) clipboardData.items.add(new File(["inside"], name, { type: "text/plain" }));
		document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
	}, [text, file]);

between("keys that edit, and a paste, go with the letters to the conversation picked, and leave the box before as it is", async (w, { alpha, beta }) => {
	await box(w).click();
	const moved = await holdMove(w);
	const tabs = w.page.locator(".conversation-tab");
	await w.page.keyboard.press(`ControlOrMeta+${(await tabs.allTextContents()).findIndex((title) => title.includes("alpha chat")) + 1}`);
	await moved.asked();
	const word = process.platform === "darwin" ? "Alt+Backspace" : "Control+Backspace";
	await w.page.keyboard.type(", hello wrold");
	await w.page.keyboard.press(word);
	await w.page.keyboard.type("world");
	await paste(w, " and\r\nmore", undefined);
	await paste(w, "", "extra.txt");
	// None of these has anything to do in the box that is being left.
	for (const keys of ["ControlOrMeta+Enter", "ArrowUp", "Delete", "ControlOrMeta+z", "ControlOrMeta+a", "ControlOrMeta+x"])
		await w.page.keyboard.press(keys);
	assert.equal(await box(w).getAttribute("data-draft-owner"), beta);
	await expect(box(w)).toHaveValue("words of beta");
	await moved.go();
	await expect(box(w)).toHaveAttribute("data-draft-owner", alpha, { timeout: T });
	await expect(box(w)).toHaveValue("words of alpha, hello world and\nmore", { timeout: T });
	await expect(w.page.locator("[title='extra.txt'], .attachment-name", { hasText: "extra" }).first()).toBeVisible({ timeout: T });
	await expect(w.page.getByText("words of beta", { exact: true })).toHaveCount(0);
	assert.equal(await kept(w, beta), "words of beta");
});

between("what is typed after an Enter that is not carried out stays behind the words it did not send", async (w, { beta }) => {
	await w.page.getByRole("button", { name: "New conversation" }).first().click();
	await expect(box(w)).toHaveValue("", { timeout: T });
	await expect(box(w)).toBeEditable({ timeout: T });
	await box(w).fill("kept ");
	const draft = await box(w).getAttribute("data-draft-owner");
	await expect.poll(() => kept(w, draft), { timeout: T }).toBe("kept ");
	await row(w.page, "beta chat").click();
	await expect(box(w)).toHaveAttribute("data-draft-owner", beta, { timeout: T });
	await expect(box(w)).toBeEditable({ timeout: T });
	const asked = w.model.requests.length;
	const moved = await holdMove(w);
	await w.page.getByRole("button", { name: "New conversation" }).first().click();
	await moved.asked();
	await w.page.keyboard.type("abc");
	await w.page.keyboard.press("Enter");
	await w.page.keyboard.type("def");
	await moved.go();
	await expect(box(w)).toHaveAttribute("data-draft-owner", draft, { timeout: T });
	await expect(box(w)).toHaveValue("kept abcdef", { timeout: T });
	assert.equal(w.model.requests.length, asked, "nothing is sent");
});

between("letters for a conversation that is open in the other pane go into its box, and nothing older is saved over it later", async (w, { alpha, beta }) => {
	// In a narrow pane the title is cut where its letters no longer fit, and covers the button until the
	// pointer is on the tab.
	const closeTab = () => w.page.locator(`.conversation-tab[data-tab-id="${beta}"]`).getByRole("button", { name: /^Close tab/ }).dispatchEvent("click");
	const boxOf = (n) => w.page.locator(".workspace-canvas-pane").nth(n).locator("textarea");
	await closeTab();
	await expect(box(w)).toHaveAttribute("data-draft-owner", alpha, { timeout: T });
	await w.page.getByRole("button", { name: "New conversation tab" }).first().click({ button: "right" });
	await w.page.getByRole("menuitem", { name: "New conversation to the right" }).click();
	await expect(boxOf(1)).toBeEditable({ timeout: T });
	await boxOf(1).click();
	await row(w.page, "beta chat").click();
	await expect(boxOf(1)).toHaveAttribute("data-draft-owner", beta, { timeout: T });
	await expect(boxOf(1)).toHaveValue("words of beta", { timeout: T });
	await expect(boxOf(0)).toHaveAttribute("data-draft-owner", alpha, { timeout: T });
	await boxOf(0).click();
	await expect(boxOf(0)).toBeFocused();
	const moved = await holdMove(w);
	await row(w.page, "beta chat").click();
	await moved.asked();
	let typed = "";
	for (const letter of " hello there again") {
		typed += letter;
		await w.page.keyboard.type(letter);
		if (typed === " hello") await moved.go();
	}
	await expect(boxOf(1)).toHaveValue(`words of beta${typed}`, { timeout: T });
	// And typing goes on there.
	await w.page.keyboard.type("!");
	await expect(boxOf(1)).toHaveValue(`words of beta${typed}!`, { timeout: T });
	await expect(boxOf(1)).toBeFocused();
	await expect(boxOf(0)).toHaveValue("words of alpha");
	await boxOf(1).fill("newer words");
	await expect.poll(() => kept(w, beta), { timeout: T }).toBe("newer words");
	// Closed there and opened here.
	await closeTab();
	await expect(boxOf(1)).not.toHaveAttribute("data-draft-owner", beta, { timeout: T });
	await boxOf(0).click();
	await row(w.page, "beta chat").click();
	await expect(boxOf(0)).toHaveAttribute("data-draft-owner", beta, { timeout: T });
	await expect(boxOf(0)).toHaveValue("newer words", { timeout: T });
	assert.equal(await kept(w, beta), "newer words");
});

const REFUSED = { source: "main", pattern: /Error occurred in handler for 'namzu:openConversation': Error: not readable now/, reason: "The flow refuses the history itself." };
between("a conversation that cannot be read does not keep the keys: its row can be pressed again with them", async (w, { alpha }) => {
	await relaunch(w);
	await expect(w.page.getByText("Reply beta.", { exact: true }).first()).toBeVisible({ timeout: T });
	await expect(w.page.getByRole("button", { name: "Send message" })).toBeVisible({ timeout: T });
	await w.app.evaluate(({ ipcMain }) => {
		const channel = "namzu:openConversation";
		const answer = ipcMain._invokeHandlers.get(channel);
		globalThis.__refused = 0;
		ipcMain._invokeHandlers.set(channel, async () => {
			globalThis.__refused++;
			throw new Error("not readable now");
		});
		globalThis.__readable = () => ipcMain._invokeHandlers.set(channel, answer);
	});
	await row(w.page, "alpha chat").getByRole("button").first().press("Enter");
	await expect.poll(() => w.app.evaluate(() => globalThis.__refused), { timeout: T }).toBeGreaterThan(0);
	await expect(w.page.getByRole("alert").first()).toBeVisible({ timeout: T });
	await w.app.evaluate(() => globalThis.__readable());
	await row(w.page, "alpha chat").getByRole("button").first().press("Enter");
	await expect(w.page.getByText("Reply alpha.", { exact: true }).first()).toBeVisible({ timeout: T });
	await expect(box(w)).toHaveAttribute("data-draft-owner", alpha);
}, { allow: [...ALLOWED, REFUSED] });
