// First run on a new machine: a project is added by each path a new person takes, and the message
// box takes keys in it, also after going to another conversation and back to the project by its
// name in the sidebar. Set TYPING_SHOTS=<dir> to write a picture of each step.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-first-run-project-typing.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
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
			// An engine that came back is another connection than the one the conversation was read from.
			page.webContents.send("namzu:event", { kind: "connection", project: { ...project, connection: project.connection + 1000 } });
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
async function pressedProjectName(run, allow, { prepare, leaving } = {}) {
	const w = await createWorld({ noPrefs: true, tabs: "hidden", rules: [{ match: /send me/, steps: [{ text: "sent answer" }] }] });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const chat = await owner(w);
		await prepare?.(w);
		await w.page.getByRole("button", { name: "New conversation" }).first().click();
		await expect(box(w)).not.toHaveAttribute("data-draft-owner", chat, { timeout: T });
		await box(w).fill("kept here");
		const before = await owner(w);
		await expect.poll(() => stored(w, before), { timeout: T }).toBe("kept here");
		await leaving?.(w);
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

/** The conversation in front has a reply to quote from and to comment on. */
const withAReply = async (w) => {
	await box(w).fill("send me");
	await box(w).press("Enter");
	await expect(w.page.getByText("sent answer", { exact: true })).toBeVisible({ timeout: T });
	await expect(w.page.getByRole("button", { name: "Stop" })).toHaveCount(0, { timeout: T });
	await box(w).fill("kept here");
	const front = await owner(w);
	await expect.poll(() => stored(w, front), { timeout: T }).toBe("kept here");
};
const selectReply = (w) =>
	w.page.getByText("sent answer", { exact: true }).evaluate((element) => {
		const range = document.createRange();
		range.selectNodeContents(element);
		window.getSelection().removeAllRanges();
		window.getSelection().addRange(range);
	});

test("a project's name pressed: a passage quoted from the conversation in front goes along with the words", { timeout: 240000 }, () =>
	pressedProjectName(
		async ({ w, chat, before, made }) => {
			await w.page.keyboard.type("send me");
			await selectReply(w);
			await w.page.getByRole("button", { name: "Quote the selected text" }).click();
			const chip = w.page.getByRole("list", { name: "Referenced files and quotes" }).getByText("Quote", { exact: true });
			await expect(chip).toBeVisible({ timeout: T });
			await made.release();
			await expect(box(w)).toHaveAttribute("data-draft-owner", chat, { timeout: T });
			await expect(chip).toBeVisible();
			await expect(box(w)).toHaveValue("send me");
			await expect.poll(async () => (await stored(w, chat)).includes("sent answer"), { timeout: T }).toBe(true);
			assert.equal(await stored(w, before), "kept here");
		},
		undefined,
		{
			leaving: withAReply,
		},
	),
);

test("a project's name pressed: what is pasted before its chat is there is sent as pasted", { timeout: 240000 }, () =>
	pressedProjectName(async ({ w, chat, made }) => {
		const lines = "first line\nsecond line\nthird line\nfourth line";
		await w.app.evaluate(({ ipcMain }) => {
			globalThis.__pasted = [];
			for (const name of ["namzu:send", "namzu:sendCurrent"]) {
				const answer = ipcMain._invokeHandlers.get(name);
				ipcMain._invokeHandlers.set(name, (event, id, prompt, options) => {
					globalThis.__pasted.push((options?.pasted ?? []).map(({ start, end }) => prompt.slice(start, end)));
					return answer(event, id, prompt, options);
				});
			}
		});
		await w.page.keyboard.type("send me: ");
		await box(w).evaluate((node, text) => {
			const data = new DataTransfer();
			data.setData("text/plain", text);
			node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
		}, lines);
		await w.page.keyboard.insertText(lines);
		await made.release();
		await expect(box(w)).toHaveAttribute("data-draft-owner", chat, { timeout: T });
		await expect(box(w)).toHaveValue(`send me: ${lines}`);
		await w.page.getByRole("button", { name: "Send message" }).click();
		await expect(w.page.getByText("sent answer", { exact: true })).toBeVisible({ timeout: T });
		assert.deepEqual(await w.app.evaluate(() => globalThis.__pasted), [[lines]]);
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

/** Adds a file with the app's own file chooser, which answers at once. */
async function chooseFile(w) {
	const path = join(w.root, "notes.txt");
	writeFileSync(path, "plain notes");
	await w.app.evaluate(({ dialog }, chosen) => {
		dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [chosen] });
	}, path);
	await w.page.getByRole("button", { name: "Add", exact: true }).click();
	await w.page.getByRole("menuitem", { name: /Add files or photos/ }).click();
	await expect(w.page.getByText("notes.txt", { exact: true }).first()).toBeVisible({ timeout: T });
}
/** The words wait in the chat's box, said to be unsent, and one press of Enter there sends them. */
async function unsentInChat(w, chat, words) {
	await expect(box(w)).toHaveAttribute("data-draft-owner", chat, { timeout: T });
	await expect(w.page.getByText(NOT_SENT)).toBeVisible({ timeout: T });
	await expect(w.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
	await expect(box(w)).toHaveValue(words);
	assert.equal(w.model.requests.length, 0);
}

test("a project's name pressed: a file chosen meanwhile is not left out of a message that sends itself", { timeout: 240000 }, () =>
	pressedProjectName(async ({ w, chat, made }) => {
		await w.page.keyboard.type("send me");
		await chooseFile(w);
		await box(w).press("Enter");
		await made.release();
		await unsentInChat(w, chat, "send me");
	}),
);

test("a project's name pressed: Enter does not send along a file the chat already had", { timeout: 240000 }, () =>
	pressedProjectName(
		async ({ w, chat, made }) => {
			await w.page.keyboard.type("send me");
			await w.page.keyboard.press("Enter");
			await made.release();
			await unsentInChat(w, chat, "send me");
			await expect(w.page.getByText("notes.txt", { exact: true }).first()).toBeVisible();
		},
		undefined,
		{ prepare: chooseFile },
	),
);

test("a project's name pressed: a message kept offline sends nothing of what is typed next", { timeout: 240000 }, () =>
	pressedProjectName(
		async ({ w, chat, before, made }) => {
			await w.page.keyboard.type("send me");
			await w.page.context().setOffline(false);
			await expect(w.page.getByText(/^You are offline/)).toHaveCount(0, { timeout: T });
			await made.release();
			await expect(box(w)).toHaveAttribute("data-draft-owner", chat, { timeout: T });
			await expect(w.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
			await expect(box(w)).toHaveValue("send me");
			assert.equal(await stored(w, before), "kept here");
			assert.equal(w.model.requests.length, 0);
			await box(w).press("Enter");
			await expect(w.page.getByText("sent answer", { exact: true })).toHaveCount(1, { timeout: T });
		},
		undefined,
		{
			leaving: async (w) => {
				await w.page.context().setOffline(true);
				await expect(w.page.getByText(/^You are offline/)).toBeVisible({ timeout: T });
				await box(w).press("Enter");
			},
		},
	),
);

test("a project's name pressed: words typed before its chat is there count as unsaved", { timeout: 240000 }, () =>
	pressedProjectName(async ({ w, chat, made }) => {
		const unsaved = () => w.page.evaluate(() => window.namzuUnsavedWork.list().length);
		assert.equal(await unsaved(), 0);
		await w.page.keyboard.type("typed");
		await expect.poll(unsaved, { timeout: T }).toBe(1);
		await made.release();
		await expect.poll(() => stored(w, chat), { timeout: T }).toBe("typed");
		await expect.poll(unsaved, { timeout: T }).toBe(0);
	}),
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

test("a project's name pressed: a comment half written in the conversation in front stays with that one", { timeout: 240000 }, () =>
	pressedProjectName(
		async ({ w, chat, before, made }) => {
			const comment = w.page.getByRole("textbox", { name: "Note", exact: true });
			await expect(comment).toHaveCount(0);
			await box(w).click();
			await w.page.keyboard.type("send me");
			await made.release();
			await expect(box(w)).toHaveAttribute("data-draft-owner", chat, { timeout: T });
			await expect(box(w)).toHaveValue("send me");
			await expect.poll(() => stored(w, chat), { timeout: T }).toBe("send me");
			await w.page.locator("li[data-thread-item] .sidebar-conversation-button", { hasText: "send me" }).first().click();
			await expect(box(w)).toHaveAttribute("data-draft-owner", before, { timeout: T });
			await expect(comment).toHaveValue("half written", { timeout: T });
			await expect(box(w)).toHaveValue("kept here");
		},
		undefined,
		{
			leaving: async (w) => {
				await withAReply(w);
				await selectReply(w);
				await w.page.getByRole("button", { name: "Comment on the selected text" }).click();
				await w.page.getByRole("textbox", { name: "Note", exact: true }).fill("half written");
			},
		},
	),
);
