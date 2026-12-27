// Move a conversation to another project: the row menu entry, the picker, the confirmation with
// "Don't ask again", moving several at once, a running reply that stays where it is, and a restart.
// Scripted model, no paid call, no owner data. Pictures go to NAMZU_MOVE_SHOTS (outside the repository).
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/ux-move-to-project.test.mjs
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CONVERSATION_ITEM, addFolderFromSearch, createWorld, dispose, expect, launch, openProject, picture, pictureDir, relaunch, send, watchText } from "./harness.mjs";

const T = 60000;
const shots = pictureDir(process.env.NAMZU_MOVE_SHOTS, "e2e-pictures/move-to-project");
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

/** Nothing in the dialog leaves it sideways or is cut off, and the dialog fits the window. */
async function audit(w, tag) {
	const found = await w.page.evaluate(() => {
		const out = [];
		const dialog = document.querySelector(".move-dialog");
		if (!dialog) return ["no dialog"];
		const d = dialog.getBoundingClientRect();
		if (d.left < 0 || d.right > window.innerWidth || d.top < 0 || d.bottom > window.innerHeight) out.push("dialog outside the window");
		for (const el of dialog.querySelectorAll("*")) {
			const r = el.getBoundingClientRect();
			if (r.width && (r.left < d.left - 1 || r.right > d.right + 1)) out.push(`${el.tagName}.${String(el.className).slice(0, 30)} leaves the dialog`);
		}
		for (const el of dialog.querySelectorAll(".move-title")) if (el.scrollWidth > el.clientWidth + 1) out.push(`clipped ${el.textContent}`);
		return out;
	});
	assert.deepEqual(found, [], tag);
}

const rowIn = (scope, title) => scope.locator(CONVERSATION_ITEM).filter({ hasText: title });
/** The rows under the projects. Recents lists the same conversations again, so the page is not counted. */
const listed = (page) => page.locator("[data-project-group]").locator(CONVERSATION_ITEM);

test("Move to project: one, several, a running reply, and a restart", { timeout: 900000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "hidden", env: { SHELL: "/bin/sh" } });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const { page } = w;
		await size(w, 1280);
		const first = page.locator("[data-project-group]").first();
		for (const [i, name] of ["alpha chat", "beta chat", "gamma chat"].entries()) {
			// Every one is a conversation beside the project's own, which has no row of its own.
			await page.getByRole("button", { name: "New conversation" }).first().click();
			await expect(page.locator("[data-project-welcome]")).toHaveCount(0, { timeout: T });
			await send(w, name);
			await expect(listed(page)).toHaveCount(i + 1, { timeout: T });
		}
		const other = join(w.root, "second-folder");
		mkdirSync(join(other, ".git"), { recursive: true });
		await addFolderFromSearch(w, other);
		const second = page.locator("[data-project-group]").filter({ hasText: "second-folder" });
		await expect(second).toHaveCount(1, { timeout: T });
		// The folder opens on its own chat once it has connected; New conversation is then made in it.
		await expect(page.locator("[data-project-welcome]")).toContainText("Welcome to second-folder.", { timeout: T });
		await page.getByRole("button", { name: "New conversation" }).first().click();
		await expect(page.locator("[data-project-welcome]")).toHaveCount(0, { timeout: T });
		await send(w, "delta chat");
		await expect(second.locator(CONVERSATION_ITEM)).toHaveCount(1, { timeout: T });
		const mine = page.locator("[data-project-group]").filter({ hasNotText: "second-folder" }).first();
		await expect(mine.locator(CONVERSATION_ITEM)).toHaveCount(3, { timeout: T });

		// One conversation, from its menu. The picker names where it is now and leaves that place out.
		await rowIn(mine, "alpha chat").locator(".sidebar-conversation-button").click({ button: "right" });
		const item = page.getByRole("menuitem", { name: "Move to project…" });
		await expect(item).toBeVisible();
		await expect(item).toBeEnabled();
		await picture(page, { path: join(shots, "1-menu-entry-1280.png") });
		await item.click();
		const dialog = page.getByRole("dialog", { name: /^Move (to project|\d+ conversations to a project)$/ });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByText(/This conversation is in .+\. Choose a different project\./)).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Don’t work in a project" })).toBeVisible();
		await expect(dialog.getByRole("button", { name: "second-folder" })).toBeVisible();
		await audit(w, "picker at 1280");
		await picture(page, { path: join(shots, "2-picker-1280.png") });
		await dialog.getByRole("button", { name: "second-folder" }).click();
		// The confirmation says what stays behind, and offers to stop asking.
		await expect(dialog.getByText("What stays behind:")).toBeVisible();
		await expect(dialog.getByText(/Scheduled tasks stay with the old project/)).toBeVisible();
		await audit(w, "confirmation at 1280");
		await picture(page, { path: join(shots, "3-confirmation-1280.png") });
		await dialog.getByRole("checkbox", { name: "Don’t ask again" }).check();
		const movedOne = await watchText(page, /Moved to second-folder\./);
		await dialog.getByRole("button", { name: "Move", exact: true }).click();
		await movedOne();
		await picture(page, { path: join(shots, "4-moved-notice-1280.png") });
		await expect(second.locator(CONVERSATION_ITEM)).toHaveCount(2, { timeout: T });
		await expect(rowIn(second, "alpha chat")).toHaveCount(1);
		await expect(mine.locator(CONVERSATION_ITEM)).toHaveCount(2, { timeout: T });

		// The moved conversation still reads: its history came along.
		await rowIn(second, "alpha chat").locator(".sidebar-conversation-button").click();
		await expect(page.locator(".normal-transcript").getByText("Noted.", { exact: true }).first()).toBeVisible({ timeout: T });

		// Several at once. The box was ticked, so there is no confirmation this time.
		const modifier = process.platform === "darwin" ? "Meta" : "Control";
		// Cmd or Ctrl on a first row opens it in a window; Shift starts a selection, which runs from the open
		// conversation to the row clicked. Beta is opened first, so the two rows of this project are taken.
		await rowIn(mine, "beta chat").locator(".sidebar-conversation-button").click();
		await expect(page.locator(".normal-transcript").getByText("beta chat", { exact: true }).first()).toBeVisible({ timeout: T });
		await rowIn(mine, "gamma chat").locator(".sidebar-conversation-button").click({ modifiers: ["Shift"] });
		const bar = page.getByRole("group", { name: "Selected conversations" });
		await expect(bar.getByText("2 selected")).toBeVisible();
		await picture(page, { path: join(shots, "5-selection-bar-1280.png") });
		await bar.getByRole("button", { name: "Move to project" }).click();
		await expect(dialog).toBeVisible();
		await expect(dialog.getByText("Choose one project for all of them.")).toBeVisible();
		await picture(page, { path: join(shots, "6-picker-several-1280.png") });
		const movedTwo = await watchText(page, /2 conversations moved to second-folder\./);
		await dialog.getByRole("button", { name: "second-folder" }).click();
		await movedTwo();
		await expect(dialog).toHaveCount(0);
		await expect(second.locator(CONVERSATION_ITEM)).toHaveCount(4, { timeout: T });
		await picture(page, { path: join(shots, "7-moved-several-1280.png") });

		// A reply that is still running stays where it is: the menu says to wait, and a batch names it.
		await page.getByRole("button", { name: "New conversation" }).first().click();
		await send(w, "slow reply chat");
		await expect(page.getByRole("button", { name: "Stop" }).first()).toBeVisible({ timeout: T });
		const running = listed(page).filter({ hasText: "slow reply chat" });
		await running.locator(".sidebar-conversation-button").click({ button: "right" });
		const blocked = page.getByRole("menuitem", { name: "Move to project…" });
		await expect(blocked).toHaveAttribute("aria-disabled", "true");
		assert.match((await blocked.getAttribute("title")) ?? "", /Wait for the reply to finish/);
		await picture(page, { path: join(shots, "8-menu-running-1280.png") });
		await page.keyboard.press("Escape");
		await running.locator(".sidebar-conversation-button").click({ modifiers: ["Shift"] });
		await rowIn(page.locator("[data-project-group]"), "delta chat").locator(".sidebar-conversation-button").click({ modifiers: [modifier] });
		await page.getByRole("group", { name: "Selected conversations" }).getByRole("button", { name: "Move to project" }).click();
		await expect(dialog).toBeVisible();
		const targets = dialog.getByRole("list", { name: "Available projects" });
		await picture(page, { path: join(shots, "9-picker-mixed-1280.png") });
		const partial = await watchText(page, /Moved to .+\. 1 conversation could not be moved\. You can try again\./);
		await targets.getByRole("button").filter({ hasNotText: "second-folder" }).first().click();
		await partial();
		await picture(page, { path: join(shots, "10-partial-notice-1280.png") });
		await expect(running).toHaveCount(1);
		w.model.release("slow");
		await expect(page.getByText("Slow answer.", { exact: true }).first()).toBeVisible({ timeout: T });

		// A narrow window: the picker and its confirmation still fit.
		await size(w, 900);
		await rowIn(page.locator("[data-project-group]"), "gamma chat").locator(".sidebar-conversation-button").click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move to project…" }).click();
		await expect(dialog).toBeVisible();
		await audit(w, "picker at 900");
		await picture(page, { path: join(shots, "11-picker-900.png") });
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(dialog).toHaveCount(0);

		// "Don’t work in a project" moves it to a chat of its own.
		await rowIn(page.locator("[data-project-group]"), "gamma chat").locator(".sidebar-conversation-button").click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move to project…" }).click();
		// The notice of the mixed move names the same place and may still be up, so only a whole line counts.
		// A refusal is watched for too, so that it is reported in its own words.
		const movedOut = await watchText(page, /^(?:Moved to No project\.|Couldn’t move .+)$/m);
		await dialog.getByRole("button", { name: "Don’t work in a project" }).click();
		assert.equal(await movedOut(), "Moved to No project.");
		await expect(dialog).toHaveCount(0);
		await expect(rowIn(page.locator("[data-project-group]").filter({ hasText: "second-folder" }), "gamma chat")).toHaveCount(0, { timeout: T });
		await picture(page, { path: join(shots, "12-moved-no-project-900.png") });

		// The move survives a restart.
		await relaunch(w);
		await expect(rowIn(w.page.locator("[data-project-group]").filter({ hasText: "second-folder" }), "alpha chat")).toHaveCount(1, { timeout: T });
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
