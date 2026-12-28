// The conversation by keyboard: walking its messages, stepping through what you sent, going to the
// conversation that needs you and opening the composer's menus. Real Electron app, real CLI host,
// scripted model, no paid call; the keys go to the app's own page only.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/message-keys.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;

const long = (tag) =>
	Array.from(
		{ length: 20 },
		(_, i) => `${tag} paragraph ${i + 1}. Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.`,
	).join("\n\n");

const rules = () => [
	{ match: /first question/, steps: [{ text: long("One") }] },
	{ match: /second question/, steps: [{ text: long("Two") }] },
	{ match: /third question/, steps: [{ text: long("Three") }] },
	{ match: /needs a command/, steps: [{ tool: "bash", args: { command: "touch asked.txt" } }, { text: "Ran it." }] },
	{ match: /answer later/, steps: [{ hold: "later", text: "Later reply." }] },
	{ match: /quiet chat/, steps: [{ text: "Quiet reply." }] },
];

function flow(name, body) {
	test(name, { timeout: 280000 }, async () => {
		const world = await createWorld({ rules: rules() });
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			// The project's own chat has no row in the sidebar, so the conversations are ones beside it.
			await newTab(world.page);
			await body(world);
			assert.deepEqual(world.faults, []);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

async function newTab(page) {
	await page.getByRole("button", { name: "New conversation tab" }).click();
	await expect(page.locator("[data-project-welcome]")).toHaveCount(0, { timeout: T });
}
const box = (page) => page.getByRole("textbox", { name: "Message Namzu" });
const turnOver = (page) => expect(page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
const row = (page, title) => page.locator("li[data-thread-item]", { hasText: title }).first();
const key = (page, keys) => page.keyboard.press(keys);
/** Where `locator` stands under the top edge of the conversation. */
async function under(page, locator) {
	const view = await page.locator(".transcript").boundingBox();
	const at = await locator.boundingBox();
	return at.y - view.y;
}
/** Waits for the message to have come to rest just under the top edge. */
const atTop = (page, locator) =>
	expect
		.poll(async () => {
			const y = await under(page, locator);
			return y >= 0 && y <= 48;
		}, { timeout: T })
		.toBe(true);

async function threeTurns(world) {
	for (const [words, tag] of [["first question", "One"], ["second question", "Two"], ["third question", "Three"]]) {
		await send(world, words);
		await expect(world.page.getByText(new RegExp(`^${tag} paragraph 20\\.`))).toBeAttached({ timeout: T });
		await turnOver(world.page);
	}
}

flow("with the keyboard on a message, the arrows, Home and End walk the conversation down to the box", async (world) => {
	const { page } = world;
	await threeTurns(world);
	const messages = page.locator(".normal-transcript").getByRole("article");
	await expect(messages).toHaveCount(6);
	// Tab stops at one message only, the newest.
	await expect(page.locator('.normal-transcript [role="article"][tabindex="0"]')).toHaveCount(1);
	await expect(messages.last()).toHaveAttribute("tabindex", "0");

	// A key first, so that the focus is one the keyboard brought.
	await box(page).press("ArrowUp");
	await messages.last().focus();
	await key(page, "ArrowUp");
	await expect(messages.nth(4)).toBeFocused();
	await key(page, "ArrowUp");
	await expect(messages.nth(3)).toBeFocused();
	await key(page, "ArrowDown");
	await expect(messages.nth(4)).toBeFocused();
	await key(page, "Home");
	await expect(messages.first()).toBeFocused();
	await expect(messages.first()).toBeInViewport();
	await key(page, "End");
	await expect(messages.last()).toBeFocused();
	await key(page, "ArrowDown");
	await expect(box(page)).toBeFocused();
});

flow("the step keys go through what you sent and leave what is typed", async (world) => {
	const { page } = world;
	await threeTurns(world);
	const sent = page.locator('.normal-transcript [data-message-role="user"]');
	await box(page).fill("half written");

	await key(page, "ControlOrMeta+Alt+ArrowUp");
	await atTop(page, sent.nth(2));
	await key(page, "ControlOrMeta+Alt+ArrowUp");
	await atTop(page, sent.nth(1));
	await key(page, "ControlOrMeta+Alt+ArrowUp");
	await atTop(page, sent.nth(0));
	await key(page, "ControlOrMeta+Alt+ArrowDown");
	await atTop(page, sent.nth(1));
	await expect(box(page)).toHaveValue("half written");
	await expect(box(page)).toBeFocused();
});

flow("the attention key opens what waits for an answer before what has an unread reply", async (world) => {
	const { page } = world;
	await send(world, "needs a command");
	const allow = page.getByRole("button", { name: "Allow once", exact: true });
	await expect(allow).toBeVisible({ timeout: T });
	await newTab(page);
	await send(world, "answer later");
	await expect(page.getByRole("button", { name: "Stop reply" })).toBeVisible({ timeout: T });
	await newTab(page);
	await send(world, "quiet chat");
	await expect(page.getByText("Quiet reply.", { exact: true })).toBeVisible({ timeout: T });
	await turnOver(page);
	world.model.release("later");
	await expect(row(page, "answer later")).toHaveAttribute("data-status", "unread", { timeout: T });

	await key(page, "ControlOrMeta+Alt+a");
	await expect(allow).toBeVisible({ timeout: T });
	await key(page, "ControlOrMeta+Alt+a");
	await expect(page.getByText("Later reply.", { exact: true })).toBeVisible({ timeout: T });
	await expect(row(page, "answer later")).not.toHaveAttribute("data-status", "unread", { timeout: T });
});

flow("the model and permissions menus open by key, and the draft stays", async (world) => {
	const { page } = world;
	await send(world, "quiet chat");
	await expect(page.getByText("Quiet reply.", { exact: true })).toBeVisible({ timeout: T });
	await turnOver(page);
	await box(page).fill("half written");
	const model = page.getByRole("button", { name: /^Model[:,]/ });
	const permissions = page.getByRole("button", { name: /^Permissions:/ });

	await key(page, "ControlOrMeta+Shift+i");
	await expect(model).toHaveAttribute("aria-expanded", "true", { timeout: T });
	await key(page, "Escape");
	await expect(model).not.toHaveAttribute("aria-expanded", "true");

	await key(page, "ControlOrMeta+Alt+m");
	await expect(permissions).toHaveAttribute("aria-expanded", "true", { timeout: T });
	await key(page, "Escape");
	await expect(permissions).not.toHaveAttribute("aria-expanded", "true");
	await expect(box(page)).toHaveValue("half written");
});
