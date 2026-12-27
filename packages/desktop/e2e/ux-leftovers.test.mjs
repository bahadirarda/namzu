// Leftovers of the interface review, in real Electron with the scripted model: a missing project in the
// composer's chooser, Stop and Send's one place, the File menu and the tab steps, and the wording
// of message times. Pictures go to e2e-pictures/ux-20261009/leftovers/.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/ux-leftovers.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { addFolderFromSearch, createWorld, dispose, expect, launch, openProject, picture, repoRoot, send } from "./harness.mjs";

const T = 60000;
const SHOTS = resolve(repoRoot, "e2e-pictures/ux-20261009/leftovers");

function flow(name, options, body) {
	test(name, { timeout: 240000 }, async () => {
		const world = await createWorld(options);
		let failed = true;
		try {
			await launch(world);
			await body(world);
			assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

/** Everything that animates has settled, so a picture shows the resting state. */
async function settled(w) {
	await w.page.evaluate(async () => {
		const ending = document
			.getAnimations()
			.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
		await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	});
}
const shot = async (w, name) => {
	await settled(w);
	mkdirSync(SHOTS, { recursive: true });
	await picture(w.page, { path: join(SHOTS, `${name}.png`) });
};

const CHATS = [
	{ match: /alpha/, steps: [{ text: "Reply alpha." }] },
	{ match: /beta/, steps: [{ text: "Reply beta." }] },
	{ match: /slow/, steps: [{ hold: "slow", text: "Slow reply done." }] },
];
const tabs = (w) => w.page.locator(".conversation-tab");
const activeTab = (w) => w.page.locator('.conversation-tab[data-active="true"]');

async function chat(w, text, reply) {
	await send(w, text);
	await expect(w.page.getByText(reply, { exact: true }).first()).toBeVisible({ timeout: T });
}

/** Clicks one entry of the native File menu, as a person would. */
const fileMenu = (w, label) =>
	w.app.evaluate(({ Menu }, wanted) => {
		const file = Menu.getApplicationMenu()?.items.find((item) => item.label === "File");
		const entry = file?.submenu?.items.find((item) => item.label === wanted);
		if (!entry) throw new Error(`no File menu entry ${wanted}`);
		entry.click();
	}, label);

flow("a project whose folder is gone is listed in the chooser, marked and not selectable", {}, async (w) => {
	await openProject(w);
	await w.page.getByRole("textbox", { name: "Message Namzu" }).fill("hello");
	await expect(w.page.locator("[data-project-group]")).toHaveCount(1);
	await w.app.close();
	renameSync(w.project, join(w.root, "moved-project"));
	const other = join(w.root, "other-folder");
	mkdirSync(join(other, ".git"), { recursive: true });
	await launch(w);
	await expect(w.page.locator("[data-project-missing]")).toBeVisible({ timeout: T });
	await addFolderFromSearch(w, other);
	// The folder opens on its project's own conversation; the chooser stands under the box of a new, empty one.
	await expect(w.page.locator("[data-project-welcome]")).toBeVisible({ timeout: T });
	await w.page.getByRole("button", { name: "New conversation" }).first().click();
	await expect(w.page.locator("[data-project-welcome]")).toHaveCount(0, { timeout: T });
	const trigger = w.page.getByRole("button", { name: "Choose project", exact: true });
	await expect(trigger).toContainText("other-folder");
	await trigger.click();
	const list = w.page.getByRole("dialog", { name: "Project chooser" });
	const missing = list.locator("[data-project-missing]");
	await expect(missing).toHaveCount(1, { timeout: T });
	await expect(missing).toContainText("Folder not found");
	await expect(missing).toBeDisabled();
	await shot(w, "chooser-missing-project");
	// It cannot be chosen: a click leaves the composer on the folder it was on.
	await missing.click({ force: true });
	await expect(trigger).toContainText("other-folder");
	await expect(list).toBeVisible();
});

flow("the Stop tooltip says Stop, and Stop gives its place to Send once words are typed", { rules: CHATS }, async (w) => {
	await openProject(w);
	await send(w, "slow please");
	await expect(w.page.locator(".working .transcript-phase-text")).toHaveText("Working", { timeout: T });
	const stop = w.page.getByRole("button", { name: "Stop reply" });
	await stop.hover();
	await expect(w.page.getByText("Stop · Esc", { exact: true })).toBeVisible({ timeout: T });
	await shot(w, "stop-tooltip");
	// There is no Queue button: the message is held by a key, which Send's own tooltip names.
	await expect(w.page.getByRole("button", { name: /^Queue message/ })).toHaveCount(0);
	await w.page.getByRole("textbox", { name: "Message Namzu" }).fill("and then this");
	const sendNow = w.page.getByRole("button", { name: "Send to current reply" });
	await expect(sendNow).toBeEnabled();
	// Send and Stop have one place at the end of the box: with words that can be sent it is Send's.
	await expect(stop).toHaveCount(0);
	// Send came back under the pointer the first Send left there; a tooltip opens only for a pointer
	// that moved onto its button, so it comes from the box.
	await w.page.getByRole("textbox", { name: "Message Namzu" }).hover();
	await sendNow.hover();
	await expect(w.page.locator(".composer-send-also")).toHaveText(/^Send after this reply · \S+/, { timeout: T });
	await w.page.getByRole("textbox", { name: "Message Namzu" }).fill("");
	await expect(stop).toBeVisible();
	await expect(sendNow).toHaveCount(0);
	await stop.hover();
	await expect(w.page.getByText("Stop · Esc", { exact: true })).toBeVisible({ timeout: T });
	w.model.release("slow");
	await expect(w.page.getByText("Slow reply done.", { exact: true })).toBeVisible({ timeout: T });
});

flow("the File menu lists what can be made and closed, and the tab steps run from it or their keys", { rules: CHATS }, async (w) => {
	await openProject(w);
	await chat(w, "alpha chat", "Reply alpha.");
	await w.page.getByRole("button", { name: "New conversation tab" }).click();
	await chat(w, "beta chat", "Reply beta.");
	// The first conversation is the project's own, whose tab carries the project's name.
	await expect(tabs(w)).toHaveCount(2);
	// Only a Mac shows the native File menu, and keeps its tab rows in step with the window. Windows and
	// Linux have the header's menu, and the tab steps are keys.
	const mac = process.platform === "darwin";
	if (mac) {
		const entries = () =>
			w.app.evaluate(({ Menu }) => {
				const file = Menu.getApplicationMenu()?.items.find((item) => item.label === "File");
				return file?.submenu?.items
					.filter((item) => item.type !== "separator")
					.map((item) => [item.label, String(item.accelerator)]);
			});
		// File starts with what can be made or added, then what closes and the tab steps. Every platform names
		// an entry without its key and sets the key on the item: each of these has a modifier a Mac menu can show.
		await expect.poll(async () => (await entries()).slice(4, 8), { timeout: T }).toEqual([
			["Close tab", "CmdOrCtrl+W"],
			["Close window", "CmdOrCtrl+Shift+W"],
			["Next tab", "Ctrl+Tab"],
			["Previous tab", "Ctrl+Shift+Tab"],
		]);
		assert.deepEqual(
			(await entries()).slice(0, 4).map(([label]) => label),
			["New conversation", "New window", "New project", "Add folder"],
		);
	} else {
		await w.page.getByRole("button", { name: "Menu", exact: true }).click();
		// The File row opens its commands to the side, with the arrow key as with the pointer.
		await w.page.getByRole("menu", { name: "Menu", exact: true }).getByRole("menuitem", { name: "File", exact: true }).focus();
		await w.page.keyboard.press("ArrowRight");
		const file = w.page.getByRole("menu", { name: "File", exact: true });
		await expect(file.getByRole("menuitem").locator("span")).toHaveText([
			"New conversation",
			"New window",
			"New project",
			"Use an existing folder",
			"Close window",
			"Settings…",
		]);
		await expect(file.getByRole("menuitem", { name: /^Close window/ }).locator("kbd")).toHaveText("Ctrl+Shift+W");
		await expect(file.getByRole("menuitem", { name: /^Settings/ }).locator("kbd")).toHaveText("Ctrl+,");
		await shot(w, "file-menu");
		await expect(async () => {
			await w.page.keyboard.press("Escape");
			await expect(w.page.getByRole("menu")).toHaveCount(0, { timeout: 1000 });
		}).toPass({ timeout: T });
	}
	const step = (label, key) => (mac ? fileMenu(w, label) : w.page.keyboard.press(key));
	await expect(activeTab(w)).toContainText("beta chat");
	await step("Previous tab", "Control+Shift+Tab");
	await expect(activeTab(w)).toContainText("project");
	await step("Next tab", "Control+Tab");
	await expect(activeTab(w)).toContainText("beta chat");
	await shot(w, "file-menu-tabs");
	await step("Close tab", "Control+w");
	await expect(tabs(w)).toHaveCount(1);
	await expect(activeTab(w)).toContainText("project");
	// Ctrl+W with a terminal holding the keyboard closes the terminal, not a word of the shell's line.
	await w.page.getByRole("button", { name: "New terminal tab" }).click();
	const terminal = w.page.locator("[data-terminal-tab-id]");
	await expect(terminal).toHaveCount(1, { timeout: T });
	await w.page.locator("section.terminal-pane .xterm-helper-textarea").focus();
	await w.page.keyboard.press("ControlOrMeta+w");
	await expect(terminal).toHaveCount(0, { timeout: T });
});

flow("message times read Sent at for the person and Received at for replies", { rules: CHATS }, async (w) => {
	await openProject(w);
	await chat(w, "alpha chat", "Reply alpha.");
	const mine = w.page.locator('[data-message-role="user"] .message-time').first();
	const reply = w.page.locator('[data-message-role="assistant"] .message-time').first();
	await expect(mine).toHaveAttribute("aria-label", /^Sent at /);
	await expect(reply).toHaveAttribute("aria-label", /^Received at /);
	const wording = await w.page.evaluate(() => document.body.innerHTML);
	assert.doesNotMatch(wording, /Seen by Namzu|Saved in the conversation|Saved in this conversation/);
	await w.page.getByText("Reply alpha.", { exact: true }).hover();
	await shot(w, "reply-time-wording");
});
