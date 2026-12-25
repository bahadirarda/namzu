// The project row: its hover card (name, pin, conversation count, folder, Edit project) and its "…" menu
// (Pin, Edit, Open in the file manager, Archive conversations with a confirmation, Remove project with a
// confirmation). Scripted model, scratch home, no network.
// Pictures: PROJECT_ROW_SHOTS=<folder> writes the card, the menu, the pinned row and the dialogs there.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/project-row-menu.test.mjs
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProjectHome, relaunch, send } from "./harness.mjs";

const T = 60000;
const CHATS = [
	{ match: /alpha/, steps: [{ text: "Reply alpha." }] },
	{ match: /beta/, steps: [{ text: "Reply beta." }] },
];
const SHOTS = process.env.PROJECT_ROW_SHOTS;

async function snap(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

function flow(name, body) {
	test(name, { timeout: 240000 }, async () => {
		const world = await createWorld({ rules: CHATS });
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

const projectRow = (w) => w.page.locator("button.project-row").first();
const card = (w) => w.page.locator('[data-slot="project-hover-card"]');
const menu = (w) => w.page.getByRole("menu", { name: /^Actions for / });

// Two conversations of the person's, beside the project's own chat that adding the project opened.
// Nothing is written in that one, so neither the card nor the archive counts it.
async function twoChats(w) {
	await openProjectHome(w);
	await send(w, "alpha chat");
	await expect(w.page.getByText("Reply alpha.", { exact: true })).toBeVisible({ timeout: T });
	await w.page.getByRole("button", { name: "New conversation tab" }).click();
	await send(w, "beta chat");
	await expect(w.page.getByText("Reply beta.", { exact: true })).toBeVisible({ timeout: T });
}

async function openMenu(w) {
	await projectRow(w).hover();
	await w.page.getByRole("button", { name: /^Actions for / }).first().click();
	await expect(menu(w)).toBeVisible({ timeout: T });
	// A key goes to the menu only once the focus is inside it.
	await expect(w.page.locator('[role="menu"]:focus-within')).toBeVisible({ timeout: T });
}

flow("hovering the project row shows its card, with the conversation count, folder and Edit project", async (w) => {
	await twoChats(w);
	await w.page.mouse.move(600, 300);
	await projectRow(w).hover();
	await expect(card(w)).toBeVisible({ timeout: T });
	await expect(card(w).getByText("2 conversations", { exact: true })).toBeVisible();
	await expect(card(w).getByRole("button", { name: "Pin" })).toBeVisible();
	await expect(card(w).getByRole("button", { name: "Edit project" })).toBeVisible();
	await expect(card(w).locator(".project-hover-card-path")).not.toBeEmpty();
	await snap(w, "202-hover-card");
	// The card can be reached with the pointer: moving onto it keeps it open.
	await card(w).getByRole("button", { name: "Pin" }).hover();
	await expect(card(w)).toBeVisible();
});

flow("the menu lists Pin, Edit, Project settings, Open, Archive conversations and Remove, each key picks its item", async (w) => {
	await twoChats(w);
	await openMenu(w);
	const items = await menu(w).getByRole("menuitem").allInnerTexts();
	assert.deepEqual(
		items.map((text) => text.replace(/\s+[PEOA]$/, "").trim()),
		[
			"Pin",
			"Edit",
			"Project settings",
			// Named after the computer's own file manager.
			{ darwin: "Reveal in Finder", win32: "Open in File Explorer" }[process.platform] ?? "Open in File Manager",
			"Archive conversations",
			"Archived conversations",
			"Restart engine",
			"Remove project…",
		],
	);
	await snap(w, "203-menu");
	// P pins: the menu closes, the row shows the pin, and the menu now reads Unpin.
	await w.page.keyboard.press("p");
	await expect(menu(w)).toHaveCount(0, { timeout: T });
	await expect(w.page.locator(".sidebar-project-pin")).toHaveCount(1, { timeout: T });
	await snap(w, "203-pinned-row");
	await openMenu(w);
	await expect(menu(w).getByRole("menuitem", { name: /^Unpin/ })).toBeVisible();
	await w.page.keyboard.press("Escape");
});

flow("a pin is kept after a restart and taken off with Unpin", async (w) => {
	await twoChats(w);
	await openMenu(w);
	await menu(w).getByRole("menuitem", { name: /^Pin/ }).click();
	await expect(w.page.locator(".sidebar-project-pin")).toHaveCount(1, { timeout: T });
	await relaunch(w);
	await expect(w.page.locator(".sidebar-project-pin")).toHaveCount(1, { timeout: T });
	await openMenu(w);
	await menu(w).getByRole("menuitem", { name: /^Unpin/ }).click();
	await expect(w.page.locator(".sidebar-project-pin")).toHaveCount(0, { timeout: T });
});

flow("Archive conversations asks first, then moves every conversation of the project to the archive", async (w) => {
	await twoChats(w);
	await openMenu(w);
	await menu(w).getByRole("menuitem", { name: /^Archive conversations/ }).click();
	const dialog = w.page.getByRole("alertdialog", { name: "Archive 2 conversations?" });
	await expect(dialog).toBeVisible({ timeout: T });
	await expect(dialog.getByText(/You can find them later in your archived conversations\./)).toBeVisible();
	await snap(w, "203-archive-confirm");
	// Cancel leaves everything as it was.
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toHaveCount(0, { timeout: T });
	await expect(w.page.locator("nav.conversations li[data-thread-item]:not(.sidebar-overview-list *)")).toHaveCount(2);
	await openMenu(w);
	await w.page.keyboard.press("a");
	await expect(dialog).toBeVisible({ timeout: T });
	await dialog.getByRole("button", { name: "Archive all" }).click();
	await expect(w.page.locator("nav.conversations li[data-thread-item]:not(.sidebar-overview-list *)")).toHaveCount(0, { timeout: T });
	await expect(w.page.getByText(/Archived 2 conversations in project\./)).toBeVisible({ timeout: T });
	// The pane that showed one of them on the way says nothing of it.
	await expect(w.page.getByText(/removal to finish/)).toHaveCount(0);
	await snap(w, "203-archived");
	// With nothing left, the menu item is unavailable.
	await openMenu(w);
	await expect(menu(w).getByRole("menuitem", { name: /^Archive conversations/ })).toHaveAttribute(
		"aria-disabled",
		"true",
	);
	await w.page.keyboard.press("Escape");
});

flow("Edit and Edit project open the dialog; Remove project asks and keeps the files", async (w) => {
	await twoChats(w);
	await openMenu(w);
	await w.page.keyboard.press("e");
	await expect(w.page.getByRole("dialog").first()).toBeVisible({ timeout: T });
	await snap(w, "204-edit");
	await w.page.keyboard.press("Escape");
	await expect(w.page.getByRole("dialog")).toHaveCount(0, { timeout: T });
	// The pointer left the row while the menu and dialog were up: move onto it afresh.
	await w.page.mouse.move(600, 300);
	await projectRow(w).hover();
	await expect(card(w)).toBeVisible({ timeout: T });
	await card(w).getByRole("button", { name: "Edit project" }).click();
	await expect(w.page.getByRole("dialog").first()).toBeVisible({ timeout: T });
	await w.page.keyboard.press("Escape");
	await openMenu(w);
	await menu(w).getByRole("menuitem", { name: /^Remove project/ }).click();
	const remove = w.page.getByRole("alertdialog");
	await expect(remove.getByText(/Files on your computer and existing conversations won.t be deleted\./)).toBeVisible({
		timeout: T,
	});
	await snap(w, "203-remove-confirm");
	await remove.getByRole("button", { name: "Cancel" }).click();
	await expect(projectRow(w)).toBeVisible();
});
