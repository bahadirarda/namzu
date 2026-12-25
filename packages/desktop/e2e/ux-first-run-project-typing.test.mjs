// First run on a new machine: a project is added by each path a new person takes, and the message
// box takes keys in it, also after going to another conversation and back to the project by its
// name in the sidebar. Set TYPING_SHOTS=<dir> to write a picture of each step.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-first-run-project-typing.test.mjs
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const T = 60000;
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
		await w.page.getByRole("button", { name: /^Project: / }).click();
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
