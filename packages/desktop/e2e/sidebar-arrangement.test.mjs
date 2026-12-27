// What a person arranges in the sidebar by hand: the order of pinned conversations and a section of their
// own, both kept across a restart, and a delete of the section that asks first and keeps what was in it.
// Then the Changes and Close pane keys with their View menu rows, beside dictation on the same keys.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/sidebar-arrangement.test.mjs
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProject, relaunch, send } from "./harness.mjs";

const T = 60000;
const RULES = ["alpha", "beta", "gamma"].map((name) => ({
	match: new RegExp(name),
	steps: [{ text: `Reply ${name}.` }],
}));

function flow(name, body, seed) {
	test(name, { timeout: 300000 }, async () => {
		const world = await createWorld({ rules: RULES, seed });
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

const newChat = async (w, name) => {
	await w.page.getByRole("button", { name: "New conversation tab" }).click();
	await send(w, `${name} chat`);
	await expect(w.page.getByText(`Reply ${name}.`, { exact: true })).toBeVisible({ timeout: T });
};

const sidebar = (w) => w.page.locator("#namzu-sidebar");
const row = (w, title) => sidebar(w).getByRole("button", { name: title, exact: true }).first();
/** The names of one list's rows, top to bottom. */
const names = (w, list) =>
	w.page
		.getByRole("list", { name: list, exact: true })
		.locator("button.sidebar-conversation-button")
		.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));

async function menuOf(w, title, item) {
	await row(w, title).click({ button: "right" });
	await w.page.getByRole("menuitem", { name: item }).click();
}

flow("pinned order and a section of one's own survive a restart, and deleting the section asks", async (w) => {
	await openProject(w);
	await newChat(w, "alpha");
	await newChat(w, "beta");
	await newChat(w, "gamma");
	await menuOf(w, "alpha chat", /^Pin/);
	await menuOf(w, "beta chat", /^Pin/);
	await expect.poll(() => names(w, "Pinned conversations"), { timeout: T }).toEqual(["beta chat", "alpha chat"]);
	await row(w, "alpha chat").press("Alt+Shift+ArrowUp");
	await expect.poll(() => names(w, "Pinned conversations"), { timeout: T }).toEqual(["alpha chat", "beta chat"]);

	await menuOf(w, "gamma chat", "Move to section");
	await w.page.getByRole("menuitem", { name: "New section" }).click();
	const naming = w.page.getByRole("dialog", { name: "New section" });
	await naming.getByRole("textbox", { name: "Section name" }).fill("Work");
	await naming.getByRole("button", { name: "Create section" }).click();
	await expect.poll(() => names(w, "Work conversations"), { timeout: T }).toEqual(["gamma chat"]);

	await relaunch(w);
	await expect.poll(() => names(w, "Pinned conversations"), { timeout: T }).toEqual(["alpha chat", "beta chat"]);
	await expect.poll(() => names(w, "Work conversations"), { timeout: T }).toEqual(["gamma chat"]);

	const section = w.page.locator('[data-sidebar-section="Work"]');
	const askToDelete = async () => {
		await section.locator(".sidebar-section-head").hover();
		await w.page.getByRole("button", { name: "More options for Work" }).click();
		await w.page.getByRole("menuitem", { name: "Delete section" }).click();
		const question = w.page.getByRole("dialog", { name: "Delete section?" }).or(
			w.page.getByRole("alertdialog", { name: "Delete section?" }),
		);
		await expect(question).toContainText("The 1 item in it is kept.");
		return question;
	};
	const first = await askToDelete();
	await first.getByRole("button", { name: "Cancel" }).click();
	await expect(first).toHaveCount(0);
	await expect.poll(() => names(w, "Work conversations"), { timeout: T }).toEqual(["gamma chat"]);
	const second = await askToDelete();
	await second.getByRole("button", { name: "Delete section" }).click();
	await expect(section).toHaveCount(0, { timeout: T });
	await expect(row(w, "gamma chat")).toBeVisible({ timeout: T });
});

/** The panel rows of the View menu, as they read now. */
const viewRows = (w) =>
	w.app.evaluate(({ Menu }) => {
		const view = Menu.getApplicationMenu().items.find((item) => item.label === "View");
		return view.submenu.items.map((item) => item.label).filter((label) => / changes$/.test(label));
	});

flow(
	"the Changes key and its View row open the panel, and leave the message box to dictation that has the key",
	async (w) => {
		await openProject(w);
		await newChat(w, "alpha");
		const changes = w.page.locator('.pane-tile[data-pane="changes"]');
		const box = w.page.getByRole("textbox", { name: "Message Namzu" });
		await expect.poll(() => viewRows(w), { timeout: T }).toEqual(["Show changes"]);

		// Dictation has these keys, so in the message box they are not the panel's.
		await box.focus();
		await w.page.keyboard.press("ControlOrMeta+Shift+D");
		// Two frames on, a panel the press had opened would be drawn.
		await w.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		await expect(changes).toHaveCount(0);
		// Anywhere else they are the panel's.
		await box.blur();
		await w.page.keyboard.press("ControlOrMeta+Shift+D");
		await expect(changes).toBeVisible({ timeout: T });
		await expect.poll(() => viewRows(w), { timeout: T }).toEqual(["Hide changes"]);

		await w.page.keyboard.press("ControlOrMeta+\\");
		await expect(changes).toHaveCount(0, { timeout: T });
		await expect.poll(() => viewRows(w), { timeout: T }).toEqual(["Show changes"]);

		await w.app.evaluate(({ Menu }) => {
			const view = Menu.getApplicationMenu().items.find((item) => item.label === "View");
			view.submenu.items.find((item) => item.label === "Show changes").click();
		});
		await expect(changes).toBeVisible({ timeout: T });
	},
	(world) =>
		writeFileSync(
			join(world.userData, "desktop-settings.json"),
			JSON.stringify({ version: 1, showConversationTabs: true, dictationShortcut: "ctrl-shift-d" }),
		),
);
