// Delete a conversation: the row menu entry under Archive, the question that names it, Cancel that keeps
// it, Delete that removes its journal (and only its journal), a fork of it that stays, a reply in progress
// that is refused until it is stopped, a restart that does not bring it back, and the same from the archived list.
// Scripted model, no paid call, no owner data. Pictures go to NAMZU_DELETE_SHOTS (outside the repository).
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/delete-conversation.test.mjs
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CONVERSATION_ITEM, createWorld, dispose, expect, launch, openProjectHome, picture, pictureDir, relaunch, send } from "./harness.mjs";

const T = 60000;
const shots = pictureDir(process.env.NAMZU_DELETE_SHOTS, "e2e-pictures/delete-conversation");
const RULES = [
	{ match: /slow reply/, steps: [{ text: "Slow answer.", hold: "slow" }] },
	{ match: /chat/, steps: [{ text: "Noted." }] },
];

async function size(w, width, height = 820) {
	await w.app.evaluate(({ BrowserWindow }, [x, y]) => {
		for (const win of BrowserWindow.getAllWindows()) win.setSize(x, y);
	}, [width, height]);
	await expect.poll(() => w.page.evaluate((x) => Math.abs(window.innerWidth - x), width), { timeout: T }).toBeLessThanOrEqual(2);
	await w.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/**
 * Waits for every finite animation (the menu fading, the dialog opening) to end, so a picture shows the settled
 * state. Endless ones (a spinner, a pulsing dot) never finish and are left out; waiting on their `finished`
 * promise is what once hung this file.
 */
async function settle(page) {
	await expect
		.poll(
			() =>
				page.evaluate(
					() =>
						document.getAnimations().filter((animation) => animation.playState === "running" && Number.isFinite(animation.effect?.getComputedTiming().endTime ?? 0)).length,
				),
			{ timeout: T, message: "animations did not settle within 60 s" },
		)
		.toBe(0);
	await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** The dialog fits the window, nothing in it leaves it sideways, and no line is cut off. */
async function audit(w, tag) {
	const found = await w.page.evaluate(() => {
		const out = [];
		const dialog = document.querySelector(".dialog-popup");
		if (!dialog) return ["no dialog"];
		const d = dialog.getBoundingClientRect();
		if (d.left < 0 || d.right > window.innerWidth || d.top < 0 || d.bottom > window.innerHeight) out.push("dialog outside the window");
		for (const el of dialog.querySelectorAll("*")) {
			const r = el.getBoundingClientRect();
			if (r.width && (r.left < d.left - 1 || r.right > d.right + 1)) out.push(`${el.tagName}.${String(el.className).slice(0, 30)} leaves the dialog`);
		}
		for (const el of dialog.querySelectorAll("button, h2")) if (el.scrollWidth > el.clientWidth + 1) out.push(`clipped ${el.textContent}`);
		return out;
	});
	assert.deepEqual(found, [], tag);
}

/** A conversation's row under its project; Recents lists the same conversation again, on its own. */
const IN_PROJECT = `[data-project-group] ${CONVERSATION_ITEM}`;
const IN_RECENTS = ".sidebar-recents li[data-thread-item]";

/** The sidebar may be folded away in a narrow window; open it when the row is not there to be seen. */
async function showRow(page, id) {
	const row = page.locator(`${IN_PROJECT}[data-session-id="${id}"] .sidebar-conversation-button`);
	if (!(await row.isVisible())) await page.getByRole("button", { name: "Toggle sidebar" }).click();
	await expect(row).toBeVisible({ timeout: T });
}
async function openSidebar(page) {
	if (!(await page.locator("nav.conversations").first().isVisible())) await page.getByRole("button", { name: "Toggle sidebar" }).click();
	await expect(page.locator("nav.conversations").first()).toBeVisible({ timeout: T });
}
const rowIn = (scope, title) => scope.locator(IN_PROJECT).filter({ hasText: title });
const rowOf = (scope, id) => scope.locator(`${IN_PROJECT}[data-session-id="${id}"] .sidebar-conversation-button`);
const rowButton = (scope, title) => rowIn(scope, title).locator(".sidebar-conversation-button");
const ids = (page) => page.locator(IN_PROJECT).evaluateAll((rows) => rows.map((row) => row.getAttribute("data-session-id")));
/** Every journal file under the Namzu home, by name. */
const journals = (w) => readdirSync(w.home, { recursive: true }).filter((name) => String(name).endsWith(".jsonl")).map((name) => String(name));
const hasJournal = (w, id) => journals(w).some((name) => name.endsWith(`${id}.jsonl`));
const hasFolder = (w, id) => readdirSync(w.home, { recursive: true }).some((name) => String(name).split("/").at(-1) === id);

test("Delete from the row menu: asks first, Cancel keeps it, Delete removes only it, a fork stays, a restart keeps it gone", { timeout: 300000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "hidden", env: { SHELL: "/bin/sh" } });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		const { page } = w;
		await size(w, 1280);
		for (const [i, name] of ["alpha chat", "beta chat"].entries()) {
			if (i > 0) await page.getByRole("button", { name: "New conversation" }).first().click();
			await send(w, name);
			await expect(page.locator(IN_PROJECT)).toHaveCount(i + 1, { timeout: T });
			await expect(page.locator(IN_RECENTS)).toHaveCount(i + 1, { timeout: T });
		}
		await expect(page.getByText("Noted.", { exact: true }).first()).toBeVisible({ timeout: T });
		const before = await ids(page);
		assert.equal(before.length, 2);
		const alphaId = await page.locator(IN_PROJECT).evaluateAll((rows) => rows.find((row) => /alpha chat/.test(row.textContent ?? ""))?.getAttribute("data-session-id"));
		assert.ok(alphaId);

		// A fork of alpha: a conversation of its own that must outlive alpha.
		await rowOf(page, alphaId).click();
		await expect(page.locator(".normal-transcript").getByText("alpha chat").first()).toBeVisible({ timeout: T });
		await rowOf(page, alphaId).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Fork" }).click();
		await page.getByRole("menuitem", { name: "Into a new conversation" }).click();
		await expect(page.locator(IN_PROJECT)).toHaveCount(3, { timeout: T });
		await expect(page.locator(IN_RECENTS)).toHaveCount(3, { timeout: T });
		const forkId = (await ids(page)).find((id) => !before.includes(id));
		assert.ok(forkId, "the fork has an id of its own");
		assert.notEqual(alphaId, forkId);
		assert.ok(hasJournal(w, alphaId), "alpha has a journal");
		assert.ok(hasJournal(w, forkId), "the fork has a journal");
		const betaId = before.find((id) => id !== alphaId);
		assert.ok(betaId);

		// The menu: Delete sits right under Archive, red, with no key chord.
		await rowOf(page, alphaId).click({ button: "right" });
		const labels = await page.getByRole("menuitem").allTextContents();
		const names = labels.map((text) => text.trim());
		assert.equal(names.at(-1), "Delete", names.join(" | "));
		assert.equal(names.at(-2)?.startsWith("Archive"), true, names.join(" | "));
		const deleteItem = page.getByRole("menuitem", { name: "Delete", exact: true });
		await expect(deleteItem).toBeEnabled();
		assert.equal(await deleteItem.getAttribute("aria-keyshortcuts"), null);
		// Delete stands alone: a rule sits right above it, below Archive.
		const ruled = await page.evaluate(() => {
			const items = [...document.querySelectorAll('[role="menu"] > *')];
			const at = items.findIndex((el) => el.textContent?.trim() === "Delete");
			return items[at - 1]?.getAttribute("role") === "separator" && items[at - 2]?.textContent?.trim().startsWith("Archive");
		});
		assert.equal(ruled, true, "a separator between Archive and Delete");
		await settle(page);
		await picture(page, { path: join(shots, "1-menu-with-delete-1280.png") });

		// The question names the conversation. Cancel keeps everything.
		await deleteItem.click();
		const dialog = page.getByRole("alertdialog", { name: "Delete this conversation?" });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByText(/“alpha chat” will be deleted from this computer for good\. This cannot be undone\./)).toBeVisible();
		// The menu is gone before the question shows, and Cancel holds the focus, drawn without a ring or outline.
		await expect(page.getByRole("menu")).toHaveCount(0);
		await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
		{
			const [shadow, outline] = await dialog.getByRole("button", { name: "Cancel" }).evaluate((el) => [getComputedStyle(el).boxShadow, getComputedStyle(el).outlineStyle]);
			// A ring is a shadow with a spread; the button's ordinary soft drop shadow has none.
			assert.equal(/\b-?\d+(\.\d+)?px -?\d+(\.\d+)?px -?\d+(\.\d+)?px [1-9]\d*(\.\d+)?px/.test(shadow), false, shadow);
			assert.equal(outline, "none");
		}
		await settle(page);
		await audit(w, "question at 1280");
		await picture(page, { path: join(shots, "2-question-1280.png") });
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(dialog).toHaveCount(0);
		await expect(rowOf(page, alphaId)).toHaveCount(1);
		assert.ok(hasJournal(w, alphaId), "Cancel keeps the journal");

		// Delete removes alpha and nothing else.
		await rowOf(page, alphaId).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
		await expect(dialog).toBeVisible();
		const otherJournals = journals(w).filter((name) => !name.endsWith(`${alphaId}.jsonl`)).sort();
		await dialog.getByRole("button", { name: "Delete", exact: true }).click();
		await expect(dialog).toHaveCount(0, { timeout: T });
		await expect(page.getByText("Conversation deleted")).toBeVisible({ timeout: T });
		await expect(page.getByRole("button", { name: /^Undo/ })).toHaveCount(0);
		await settle(page);
		await picture(page, { path: join(shots, "3-toast-after-delete-1280.png") });
		await expect(page.locator(IN_PROJECT)).toHaveCount(2, { timeout: T });
		await expect(page.locator(IN_RECENTS)).toHaveCount(2, { timeout: T });
		assert.equal((await ids(page)).includes(alphaId), false);
		assert.equal(hasJournal(w, alphaId), false, "alpha's journal is gone");
		assert.equal(hasFolder(w, alphaId), false, "alpha's own folder is gone");
		assert.deepEqual(journals(w).sort(), otherJournals, "no other journal was touched");
		assert.ok(hasJournal(w, forkId) && hasJournal(w, betaId), "the fork and beta stay");
		await picture(page, { path: join(shots, "3-sidebar-after-1280.png") });

		// A narrow window: the menu and the question still fit.
		await size(w, 760);
		await showRow(page, betaId);
		await rowOf(page, betaId).click({ button: "right" });
		await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toBeVisible();
		await settle(page);
		await picture(page, { path: join(shots, "4-menu-with-delete-760.png") });
		await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
		await expect(dialog).toBeVisible();
		await settle(page);
		await audit(w, "question at 760");
		await picture(page, { path: join(shots, "5-question-760.png") });
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(dialog).toHaveCount(0);

		// A reply in progress is never deleted mid-turn: one question says Namzu stops the reply first.
		await size(w, 1280);
		await page.getByRole("button", { name: "New conversation" }).first().click();
		await send(w, "slow reply chat");
		await openSidebar(page);
		await expect(page.locator(IN_PROJECT)).toHaveCount(3, { timeout: T });
		await expect(page.locator(IN_RECENTS)).toHaveCount(3, { timeout: T });
		await expect(page.getByRole("button", { name: "Stop" }).first()).toBeVisible({ timeout: T });
		const slowId = (await ids(page)).find((id) => ![alphaId, forkId, betaId].includes(id));
		assert.ok(slowId);
		await rowButton(page, "slow reply chat").click({ button: "right" });
		const running = page.getByRole("menuitem", { name: "Delete", exact: true });
		await expect(running).toBeEnabled();
		await running.click();
		const working = page.getByRole("alertdialog", { name: "Stop and delete?" });
		await expect(working.getByText("“slow reply chat” is still working. Namzu stops the reply first.")).toBeVisible();
		await expect(working.getByText(/will be deleted from this computer for good/)).toBeVisible();
		await expect(working.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
		await settle(page);
		await audit(w, "running question at 1280");
		await picture(page, { path: join(shots, "6-question-running-1280.png") });
		await size(w, 760);
		await settle(page);
		await audit(w, "running question at 760");
		await picture(page, { path: join(shots, "6-question-running-760.png") });
		await size(w, 1280);
		await settle(page);
		// Cancel stops nothing and deletes nothing.
		await working.getByRole("button", { name: "Cancel" }).click();
		await expect(working).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Stop" }).first()).toBeVisible();
		assert.ok(hasJournal(w, slowId), "Cancel keeps the journal");
		await rowButton(page, "slow reply chat").click({ button: "right" });
		await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
		await working.getByRole("button", { name: "Stop and delete", exact: true }).click();
		await expect(working).toHaveCount(0, { timeout: T });
		await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0, { timeout: T });
		await expect(rowIn(page, "slow reply chat")).toHaveCount(0, { timeout: T });
		assert.equal(hasJournal(w, slowId), false, "the stopped conversation's journal is gone");
		w.model.release("slow");

		// A restart does not bring any of them back.
		await relaunch(w);
		await openSidebar(w.page);
		await expect(w.page.locator(IN_PROJECT)).toHaveCount(2, { timeout: T });
		await expect(w.page.locator(IN_RECENTS)).toHaveCount(2, { timeout: T });
		const after = await ids(w.page);
		assert.deepEqual([...after].sort(), [forkId, betaId].sort());
		assert.equal(hasJournal(w, alphaId), false);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("Delete from the archived list: asks first, removes the journal, and a restart keeps it gone", { timeout: 300000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "hidden", env: { SHELL: "/bin/sh" } });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		const { page } = w;
		await size(w, 1280);
		await send(w, "alpha chat");
		await expect(page.locator(IN_PROJECT)).toHaveCount(1, { timeout: T });
		await expect(page.locator(IN_RECENTS)).toHaveCount(1, { timeout: T });
		await expect(page.getByText("Noted.", { exact: true }).first()).toBeVisible({ timeout: T });
		const id = (await ids(page))[0];
		assert.ok(id && hasJournal(w, id));
		// A reply still running would be asked about first.
		await expect(page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		await rowButton(page, "alpha chat").click({ button: "right" });
		await page.getByRole("menuitem", { name: /^Archive/ }).click();
		await expect(page.getByText("Conversation archived.")).toBeVisible({ timeout: T });
		await page.locator(".sidebar-recents").getByRole("button", { name: "Show archived conversations" }).click();
		const list = page.locator("[data-archive-list]");
		await expect(list.getByText("alpha chat")).toBeVisible({ timeout: T });
		await list.getByText("alpha chat").hover();
		await list.getByRole("button", { name: "Delete alpha chat" }).hover();
		await expect(page.locator(`[data-slot="tooltip-popup"]`)).toHaveText("Delete");
		await settle(page);
		await picture(page, { path: join(shots, "7-archived-row-1280.png") });
		await list.getByRole("button", { name: "Delete alpha chat" }).click();
		const dialog = page.getByRole("alertdialog", { name: "Delete this conversation?" });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByText(/“alpha chat” will be deleted from this computer for good\. This cannot be undone\. (Files in the project are not touched|Its own working files, which Namzu made, are deleted too)\./)).toBeVisible();
		await settle(page);
		await audit(w, "archived question at 1280");
		await picture(page, { path: join(shots, "8-archived-question-1280.png") });
		await size(w, 760);
		await settle(page);
		await audit(w, "archived question at 760");
		await picture(page, { path: join(shots, "8-archived-question-760.png") });
		await size(w, 1280);
		await dialog.getByRole("button", { name: "Cancel" }).click();
		assert.ok(hasJournal(w, id), "Cancel keeps the journal");
		await list.getByText("alpha chat").hover();
		await list.getByRole("button", { name: "Delete alpha chat" }).click();
		await dialog.getByRole("button", { name: "Delete", exact: true }).click();
		await expect(page.getByText("Conversation deleted")).toBeVisible({ timeout: T });
		await expect(dialog).toHaveCount(0, { timeout: T });
		await expect(list.getByText("alpha chat")).toHaveCount(0, { timeout: T });
		assert.equal(hasJournal(w, id), false, "the journal is gone");
		assert.equal(hasFolder(w, id), false, "its folder is gone");
		await relaunch(w);
		assert.equal(hasJournal(w, id), false);
		await expect(rowIn(w.page, "alpha chat")).toHaveCount(0);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
