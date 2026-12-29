// First run on a new machine: a project is added by each path a new person takes, and the message
// box takes keys in it, also after going to another conversation and back to the project by its
// name in the sidebar. Set TYPING_SHOTS=<dir> to write a picture of each step.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-first-run-project-typing.test.mjs
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const T = 60000;
const REFUSED = {
	source: "main",
	pattern: /Error occurred in handler for 'namzu:openOverview': Error: That could not be done/,
	reason: "The flow refuses the held answer itself.",
};
const SHOTS = process.env.TYPING_SHOTS;

async function shot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });

/** Keys reach the box: it is enabled, a click focuses it and what is typed is what it holds. */
async function typesInto(w, name) {
	await expect(box(w)).toBeVisible({ timeout: T });
	await shot(w, name);
	await expect(box(w)).toBeEnabled({ timeout: T });
	await box(w).click();
	await w.page.keyboard.type("hello there");
	await expect(box(w)).toHaveValue("hello there");
	await shot(w, `${name}-typed`);
	await box(w).fill("");
}

const addButton = (w) => w.page.getByRole("button", { name: "Add new project", exact: true });
async function addFolder(w) {
	await addButton(w).last().click();
	await w.page.getByRole("menuitem", { name: "Use an existing folder" }).click();
	await w.page
		.getByRole("dialog", { name: "Trust this folder?" })
		.getByRole("button", { name: "Trust this folder" })
		.click();
}
const projectRow = (w) => w.page.locator("[data-project-group]").first().getByText("project", { exact: true });

const FLOWS = {
	"a folder added from the home screen": async (w) => {
		await addFolder(w);
		await typesInto(w, "folder-added");
	},
	"a project made from the new-project screen": async (w) => {
		await addButton(w).last().click();
		await w.page.getByRole("menuitem", { name: "New project" }).click();
		await w.page.getByLabel("Project name").fill("Typing project");
		await w.page.getByRole("button", { name: "Create project" }).click();
		await typesInto(w, "from-scratch");
	},
	"a project's name clicked after a new conversation in it": async (w) => {
		await addFolder(w);
		await typesInto(w, "project-first");
		await w.page.getByRole("button", { name: "New conversation" }).first().click();
		await typesInto(w, "new-conversation");
		await projectRow(w).click();
		await typesInto(w, "project-name-clicked");
	},
	"a project's name clicked after two new conversations in it": async (w) => {
		await addFolder(w);
		await expect(box(w)).toBeVisible({ timeout: T });
		await w.page.getByRole("button", { name: "New conversation" }).first().click();
		await w.page.getByRole("button", { name: "New conversation" }).first().click();
		await typesInto(w, "two-new-conversations");
		await projectRow(w).click();
		await typesInto(w, "project-name-clicked-twice");
	},
};

test("first run: words typed while the project's chat is being made go to the chat with it", { timeout: 240000 }, async () => {
	const w = await createWorld({ noPrefs: true, rules: [] });
	let failed = true;
	try {
		await launch(w);
		await expect(addButton(w).first()).toBeVisible({ timeout: T });
		// The chat's own answer is held until the words are in the box, so it arrives after them on any machine.
		await w.app.evaluate(({ ipcMain }) => {
			const channel = "namzu:openOverview";
			const answer = ipcMain._invokeHandlers.get(channel);
			const held = new Promise((release) => (globalThis.__releaseChat = release));
			ipcMain._invokeHandlers.set(channel, async (...args) => {
				globalThis.__chatAsked = true;
				const view = await answer(...args);
				await held;
				return view;
			});
		});
		await addFolder(w);
		await expect.poll(() => w.app.evaluate(() => globalThis.__chatAsked === true), { timeout: T }).toBe(true);
		await expect(box(w)).toBeEnabled({ timeout: T });
		await box(w).fill("typed early");
		await w.app.evaluate(() => globalThis.__releaseChat());
		await expect(w.page.getByText("Welcome to project.", { exact: false })).toBeVisible({ timeout: T });
		await expect(box(w)).toHaveValue("typed early", { timeout: T });
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

/** Holds the answers of one request until `release` is called. */
async function holdAnswers(w, channel) {
	await w.app.evaluate(({ ipcMain }, name) => {
		const answer = ipcMain._invokeHandlers.get(name);
		const held = new Promise((release, refuse) => {
			globalThis[`__release ${name}`] = release;
			globalThis[`__fail ${name}`] = () => refuse(new Error("That could not be done."));
		});
		// Refused before anything was asked: the handler below still carries the refusal.
		held.catch(() => {});
		globalThis[`__asked ${name}`] = false;
		ipcMain._invokeHandlers.set(name, async (...args) => {
			globalThis[`__asked ${name}`] = true;
			const value = await answer(...args);
			await held;
			return value;
		});
	}, channel);
	return {
		asked: () => expect.poll(() => w.app.evaluate((_, name) => globalThis[`__asked ${name}`] === true, channel), { timeout: T }).toBe(true),
		release: () => w.app.evaluate((_, name) => globalThis[`__release ${name}`](), channel),
		fail: () => w.app.evaluate((_, name) => globalThis[`__fail ${name}`](), channel),
	};
}

test("first run: a person who goes on typing while the project's chat is read loses no letter", { timeout: 240000 }, async () => {
	const w = await createWorld({ noPrefs: true, rules: [] });
	let failed = true;
	try {
		await launch(w);
		await expect(addButton(w).first()).toBeVisible({ timeout: T });
		const chat = await holdAnswers(w, "namzu:openConversation");
		await addFolder(w);
		await expect(box(w)).toBeEnabled({ timeout: T });
		await box(w).click();
		await w.page.keyboard.type("one ");
		await chat.asked();
		// The box on screen stays the same one, with the caret in it.
		await w.page.keyboard.type("two ");
		await expect(box(w)).toHaveValue("one two ");
		await chat.release();
		await expect(w.page.locator("[data-project-welcome]")).toBeVisible({ timeout: T });
		await expect(box(w)).toHaveValue("one two ", { timeout: T });
		await expect(box(w)).toBeFocused();
		await w.page.keyboard.type("three");
		await expect(box(w)).toHaveValue("one two three");
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("first run: the words that follow the box into the project's chat are not split on two lines", { timeout: 240000 }, async () => {
	const w = await createWorld({ noPrefs: true, rules: [] });
	let failed = true;
	try {
		await launch(w);
		await expect(addButton(w).first()).toBeVisible({ timeout: T });
		const chat = await holdAnswers(w, "namzu:openConversation");
		const move = await holdAnswers(w, "namzu:moveAttachments");
		await addFolder(w);
		await expect(box(w)).toBeEnabled({ timeout: T });
		await box(w).click();
		await w.page.keyboard.type("one ");
		await chat.asked();
		await chat.release();
		await expect(w.page.locator("[data-project-welcome]")).toBeVisible({ timeout: T });
		// The chat's box is on screen and the host has not answered the move yet.
		await move.asked();
		await w.page.keyboard.type("two");
		await move.release();
		await expect.poll(async () => stored(w, await owner(w)), { timeout: T }).toBe("one two");
		await expect(box(w)).toHaveValue("one two");
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("first run: another place chosen while the project's chat is read keeps the box and its words", { timeout: 240000 }, async () => {
	const w = await createWorld({ noPrefs: true, rules: [] });
	let failed = true;
	try {
		await launch(w);
		await expect(addButton(w).first()).toBeVisible({ timeout: T });
		const chat = await holdAnswers(w, "namzu:openConversation");
		await addFolder(w);
		await expect(box(w)).toBeEnabled({ timeout: T });
		await box(w).fill("for somewhere else");
		await chat.asked();
		await w.page.locator(".composer-project-text").first().click();
		await w.page.getByRole("button", { name: /Don’t work in a project/ }).click();
		await chat.release();
		await expect(box(w)).toHaveValue("for somewhere else", { timeout: T });
		await expect(box(w)).toBeEnabled({ timeout: T });
		await box(w).fill("still here");
		await expect(box(w)).toHaveValue("still here");
		// The project's name opens its chat all the same.
		await projectRow(w).click();
		await expect(w.page.locator("[data-project-welcome]")).toBeVisible({ timeout: T });
		await expect(box(w)).toBeEnabled({ timeout: T });
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("words typed while a conversation is read again after its engine came back stay in the box", { timeout: 240000 }, async () => {
	const w = await createWorld({ rules: [] });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await box(w).click();
		await w.page.keyboard.type("one ");
		const read = await holdAnswers(w, "namzu:openConversation");
		await w.app.evaluate(async ({ BrowserWindow, ipcMain }) => {
			const [page] = BrowserWindow.getAllWindows();
			const event = { sender: page.webContents, senderFrame: page.webContents.mainFrame };
			const [project] = await ipcMain._invokeHandlers.get("namzu:projects")(event);
			page.webContents.send("namzu:event", { kind: "connection", project });
		});
		await read.asked();
		await expect(box(w)).toBeFocused();
		await w.page.keyboard.type("two ");
		await expect(box(w)).toHaveValue("one two ");
		await read.release();
		await expect(w.page.locator('[data-history-state="authoritative"]')).toBeVisible({ timeout: T });
		await w.page.keyboard.type("three");
		await expect(box(w)).toHaveValue("one two three");
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

const owner = (w) => box(w).getAttribute("data-draft-owner");
const stored = (w, id) => w.page.evaluate((key) => window.namzu.draft(key), id);

/**
 * A project with its chat, and a new conversation in front of it with words of its own. The chat's
 * answer to a press of the project's name is then held, and settles only when the flow says.
 */
async function pressedProjectName(run, allow) {
	const w = await createWorld({ noPrefs: true, tabs: "hidden", rules: [{ match: /send me/, steps: [{ text: "sent answer" }] }] });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const chat = await owner(w);
		await w.page.getByRole("button", { name: "New conversation" }).first().click();
		await expect(box(w)).not.toHaveAttribute("data-draft-owner", chat, { timeout: T });
		await box(w).fill("kept here");
		const before = await owner(w);
		await expect.poll(() => stored(w, before), { timeout: T }).toBe("kept here");
		const made = await holdAnswers(w, "namzu:openOverview");
		await projectRow(w).click();
		await made.asked();
		await run({ w, chat, before, made });
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed, allow });
	}
}

test("a project's name pressed: what is typed before its chat is there all goes to the chat", { timeout: 240000 }, () =>
	pressedProjectName(async ({ w, chat, before, made }) => {
		// Typed without touching the box, then in it.
		await w.page.keyboard.type("one ");
		await box(w).click();
		await w.page.keyboard.type("two ");
		await expect(box(w)).toHaveValue("one two ");
		await made.release();
		await expect(box(w)).toHaveAttribute("data-draft-owner", chat, { timeout: T });
		await expect(box(w)).toHaveValue("one two ");
		await expect(box(w)).toBeFocused();
		await w.page.keyboard.type("three");
		await expect(box(w)).toHaveValue("one two three");
		await expect.poll(() => stored(w, chat), { timeout: T }).toBe("one two three");
		assert.equal(await stored(w, before), "kept here", "the conversation left behind keeps only its own words");
		// Pressed while its chat is in front, the name takes nothing from the box.
		await projectRow(w).click();
		await expect(box(w)).toHaveValue("one two three");
		await w.page.keyboard.type("!");
		await expect(box(w)).toHaveValue("one two three!");
	}),
);

test("a project's name pressed: Enter before its chat is there sends the words to the chat", { timeout: 240000 }, () =>
	pressedProjectName(async ({ w, chat, before, made }) => {
		await w.page.keyboard.type("send me");
		await w.page.keyboard.press("Enter");
		await expect(box(w)).toHaveValue("send me");
		await made.release();
		await expect(w.page.getByText("sent answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(box(w)).toHaveAttribute("data-draft-owner", chat);
		await expect(box(w)).toHaveValue("");
		assert.equal(await stored(w, before), "kept here");
	}),
);

const NOT_SENT = /Not sent: this changed while Namzu was getting ready/;

test("a project's name pressed: words typed on after Enter are not sent unfinished", { timeout: 240000 }, () =>
	pressedProjectName(async ({ w, chat, made }) => {
		await w.page.keyboard.type("send me");
		await w.page.keyboard.press("Enter");
		await w.page.keyboard.type(" but ask first");
		await made.release();
		await expect(box(w)).toHaveAttribute("data-draft-owner", chat, { timeout: T });
		await expect(w.page.getByText(NOT_SENT)).toBeVisible({ timeout: T });
		await expect(box(w)).toHaveValue("send me but ask first");
		await expect(w.page.getByText("sent answer", { exact: true })).toHaveCount(0);
		await expect.poll(() => stored(w, chat), { timeout: T }).toBe("send me but ask first");
	}),
);

test("a project's name pressed: Escape takes back an Enter that waits for the chat", { timeout: 240000 }, () =>
	pressedProjectName(async ({ w, chat, made }) => {
		await w.page.keyboard.type("send me");
		await w.page.keyboard.press("Enter");
		await w.page.keyboard.press("Escape");
		await made.release();
		await expect(box(w)).toHaveAttribute("data-draft-owner", chat, { timeout: T });
		// The chat has been read when its button can send: an Enter still kept would have gone by now.
		await expect(w.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
		await expect(box(w)).toHaveValue("send me");
		await expect.poll(() => stored(w, chat), { timeout: T }).toBe("send me");
		// The words still send by a press of Enter, and only then.
		await expect(w.page.getByText("sent answer", { exact: true })).toHaveCount(0);
		await expect(w.page.getByText(NOT_SENT)).toHaveCount(0);
		await w.page.keyboard.press("Enter");
		await expect(w.page.getByText("sent answer", { exact: true })).toHaveCount(1, { timeout: T });
		await expect(box(w)).toHaveValue("");
	}),
);

test("a project's name pressed and then the number of the conversation in front: it stays", { timeout: 240000 }, () =>
	pressedProjectName(async ({ w, chat, made }) => {
		await made.release();
		await expect(box(w)).toHaveAttribute("data-draft-owner", chat, { timeout: T });
		// A conversation with a row of its own in front of the project's chat.
		await w.page.getByRole("button", { name: "New conversation" }).first().click();
		await expect(box(w)).not.toHaveAttribute("data-draft-owner", chat, { timeout: T });
		await box(w).fill("send me");
		await box(w).press("Enter");
		await expect(w.page.getByText("sent answer", { exact: true })).toBeVisible({ timeout: T });
		const front = await owner(w);
		const rows = () =>
			w.page.evaluate(() => [...new Set([...document.querySelectorAll("[data-app-sidebar] [data-thread-item][data-session-id]")].filter((row) => !row.closest('[hidden], [data-archive-view="archived"]')).map((row) => row.dataset.sessionId))]);
		await expect.poll(async () => (await rows()).includes(front), { timeout: T }).toBe(true);
		const number = (await rows()).indexOf(front) + 1;
		const again = await holdAnswers(w, "namzu:openOverview");
		await projectRow(w).click();
		await again.asked();
		await w.page.keyboard.type("typed ");
		await w.page.keyboard.press(`ControlOrMeta+${number}`);
		await again.release();
		await expect.poll(() => stored(w, front), { timeout: T }).toBe("typed ");
		await w.page.keyboard.type("here");
		await expect.poll(() => stored(w, front), { timeout: T }).toBe("typed here");
		await expect(box(w)).toHaveAttribute("data-draft-owner", front);
		await expect(box(w)).toHaveValue("typed here");
	}),
);

test("a project's name pressed and then New again: the words stay in the box they were typed in", { timeout: 240000 }, () =>
	pressedProjectName(async ({ w, chat, before, made }) => {
		await w.page.keyboard.type(" and later");
		// New goes back to the conversation whose box this is.
		await w.page.getByRole("button", { name: "New conversation" }).first().click();
		await expect(box(w)).toHaveAttribute("data-draft-owner", before, { timeout: T });
		await expect(box(w)).toHaveValue("kept here and later");
		await box(w).click();
		await w.page.keyboard.type("!");
		await made.release();
		await expect.poll(() => stored(w, before), { timeout: T }).toBe("kept here and later!");
		await expect(box(w)).toHaveAttribute("data-draft-owner", before);
		await projectRow(w).click();
		await expect(box(w)).toHaveAttribute("data-draft-owner", chat, { timeout: T });
		await expect(box(w)).toHaveValue("");
	}),
);

test("a project's name pressed and its chat cannot be made: the words stay in the box in front", { timeout: 240000 }, () =>
	pressedProjectName(async ({ w, before, made }) => {
		await w.page.keyboard.type(" and more");
		await made.fail();
		await expect(box(w)).toHaveValue("kept here and more", { timeout: T });
		await expect(box(w)).toHaveAttribute("data-draft-owner", before);
		await expect.poll(() => stored(w, before), { timeout: T }).toBe("kept here and more");
	}, [...ALLOWED, REFUSED]),
);

for (const tabs of ["hidden", "shown"]) {
	for (const [name, body] of Object.entries(FLOWS)) {
		test(`first run, conversation tabs ${tabs}: ${name}`, { timeout: 240000 }, async () => {
			// With no key, a model server running on this computer must not count as a model.
			const w = await createWorld({ noKey: true, noPrefs: true, rules: [], tabs, env: { NAMZU_E2E_NO_LOCAL_MODELS: "1" } });
			let failed = true;
			try {
				await launch(w);
				await expect(addButton(w).first()).toBeVisible({ timeout: T });
				await body(w);
				assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
				failed = false;
			} finally {
				await dispose(w, { failed });
			}
		});
	}
}
