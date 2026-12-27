// Renaming a conversation from its sidebar row's right-click menu: the name field takes typed text, Enter saves it,
// and the row shows the new name, whether the row is the open conversation, another one, or one only the sidebar
// lists after a restart.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/sidebar-rename.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProject, relaunch, send } from "./harness.mjs";

const T = 60000;
const CHATS = [
	{ match: /alpha/, steps: [{ text: "Reply alpha." }] },
	{ match: /beta/, steps: [{ text: "Reply beta." }] },
];

function flow(name, body, rules = CHATS) {
	test(name, { timeout: 180000 }, async () => {
		const world = await createWorld({ rules });
		let failed = true;
		try {
			await launch(world);
			await body(world);
			assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(world, { failed, allow: ALLOWED });
		}
	});
}

const sidebar = (w) => w.page.locator("nav.conversations");
const row = (w, title) => sidebar(w).getByRole("button", { name: title, exact: true }).first();

// A project opens on its own chat, which the project's row stands for and which has no row of its own;
// a conversation that is listed is a new one.
const newChat = (w) => w.page.getByRole("button", { name: "New conversation tab" }).click();

async function twoChats(w) {
	await openProject(w);
	await newChat(w);
	await send(w, "alpha chat");
	await expect(w.page.getByText("Reply alpha.", { exact: true })).toBeVisible({ timeout: T });
	await newChat(w);
	await send(w, "beta chat");
	await expect(w.page.getByText("Reply beta.", { exact: true })).toBeVisible({ timeout: T });
}

/** Right-click the row, choose Rename, type the name with the keyboard, and press Enter. */
async function renameWithEnter(w, from, to) {
	await row(w, from).click({ button: "right" });
	await w.page.getByRole("menuitem", { name: /^Rename/ }).click();
	const field = w.page.getByRole("textbox", { name: "Conversation name" });
	await expect(field).toBeFocused({ timeout: T });
	await w.page.keyboard.press("ControlOrMeta+a");
	await w.page.keyboard.type(to);
	await w.page.keyboard.press("Enter");
	await expect(w.page.getByRole("dialog", { name: "Rename conversation" })).toHaveCount(0, { timeout: T });
	await expect(row(w, to)).toBeVisible({ timeout: T });
}

flow("the open conversation is renamed from the sidebar menu with Enter", async (w) => {
	await twoChats(w);
	await renameWithEnter(w, "beta chat", "Beta renamed");
});

flow("another conversation is renamed from the sidebar menu with Enter", async (w) => {
	await twoChats(w);
	await renameWithEnter(w, "alpha chat", "Alpha renamed");
	await expect(row(w, "beta chat")).toBeVisible({ timeout: T });
});

flow("a conversation only the sidebar lists after a restart is renamed, and keeps the name", async (w) => {
	await twoChats(w);
	await relaunch(w);
	await expect(row(w, "alpha chat")).toBeVisible({ timeout: T });
	await renameWithEnter(w, "alpha chat", "Alpha renamed");
	await relaunch(w);
	await expect(row(w, "Alpha renamed")).toBeVisible({ timeout: T });
});

flow("a name left in the field when the keyboard leaves it is kept", async (w) => {
	await twoChats(w);
	await row(w, "alpha chat").click({ button: "right" });
	await w.page.getByRole("menuitem", { name: /^Rename/ }).click();
	const field = w.page.getByRole("textbox", { name: "Conversation name" });
	await field.fill("Alpha by leaving");
	await w.page.keyboard.press("Tab");
	await expect(field).toHaveCount(0, { timeout: T });
	await expect(row(w, "Alpha by leaving")).toBeVisible({ timeout: T });
});

// The reply's turn owns the conversation's log until it ends, so the host keeps the name and writes it then.
flow(
	"a conversation whose reply is still running is renamed, and the name is there once the reply ends and after a restart",
	async (w) => {
		await openProject(w);
		await newChat(w);
		await send(w, "slow chat");
		await expect(w.page.getByRole("button", { name: "Stop" }).first()).toBeVisible({ timeout: T });
		await renameWithEnter(w, "slow chat", "Slow renamed");
		w.model.release("go");
		await expect(w.page.getByText("Finally.", { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop" })).toHaveCount(0, { timeout: T });
		await expect(row(w, "Slow renamed")).toBeVisible({ timeout: T });
		await relaunch(w);
		await expect(row(w, "Slow renamed")).toBeVisible({ timeout: T });
	},
	[{ match: /slow/, steps: [{ hold: "go", text: "Finally." }] }],
);
