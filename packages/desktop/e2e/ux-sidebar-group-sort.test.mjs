// "Group and sort" on the Recents heading: a button opens a menu with Group by (Date, Project, None),
// Sort by (Last updated, Date created, Name), a direction, Show (Empty projects) and a reset that is off at
// the defaults. The choices change the list at once, and survive a restart.
// Scripted model, no paid call, no owner data. Pictures go to NAMZU_GROUP_SORT_SHOTS (outside the repository).
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/ux-sidebar-group-sort.test.mjs
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addFolderFromSearch, createWorld, dispose, expect, launch, openProject, picture, pictureDir, relaunch, send } from "./harness.mjs";

const T = 60000;
const shots = pictureDir(process.env.NAMZU_GROUP_SORT_SHOTS, "e2e-pictures/sidebar-group-sort");
const RULES = [{ match: /chat/, steps: [{ text: "Noted." }] }];

async function size(w, width, height = 820) {
	await w.app.evaluate(({ BrowserWindow }, [x, y]) => {
		for (const win of BrowserWindow.getAllWindows()) win.setSize(x, y);
	}, [width, height]);
	await expect.poll(() => w.page.evaluate((x) => Math.abs(window.innerWidth - x), width), { timeout: T }).toBeLessThanOrEqual(2);
	await w.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** The Recents rows in the order they are drawn, and the headings between them. */
const readList = (w) =>
	w.page.evaluate(() =>
		[...document.querySelectorAll(".sidebar-recent-list > li:not([aria-hidden=\"true\"])")].map((li) =>
			li.classList.contains("sidebar-day-heading") ? `# ${li.textContent.trim()}` : li.querySelector(".conversation-row-title")?.textContent?.trim() ?? "?",
		),
	);

/** The list once rows that are moving out have gone: the same answer twice in a row. */
async function recentList(w) {
	let last = "";
	await expect
		.poll(async () => {
			const now = JSON.stringify(await readList(w));
			const same = now === last;
			last = now;
			return same;
		}, { timeout: T })
		.toBe(true);
	return JSON.parse(last);
}

/** Nothing leaves the sidebar sideways, and the menu stays inside the window. */
async function audit(w, tag) {
	const found = await w.page.evaluate(() => {
		const side = document.querySelector("aside.sidebar").getBoundingClientRect();
		const out = [];
		const head = document.querySelector(".sidebar-recents-head");
		for (const el of head.querySelectorAll("*")) {
			const r = el.getBoundingClientRect();
			if (r.width && (r.left < side.left - 1 || r.right > side.right + 1)) out.push(`${el.tagName}.${el.className}`.slice(0, 60));
		}
		const popup = document.querySelector("[data-slot=popover-popup]");
		if (popup) {
			const p = popup.getBoundingClientRect();
			if (p.left < 0 || p.right > window.innerWidth || p.top < 0 || p.bottom > window.innerHeight) out.push("menu outside the window");
			for (const el of popup.querySelectorAll(".menu-label")) if (el.scrollWidth > el.clientWidth + 1) out.push(`clipped ${el.textContent}`);
		}
		return out;
	});
	assert.deepEqual(found, [], tag);
}

test("Group and sort changes the Recents list, persists, and resets", { timeout: 600000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "hidden", env: { SHELL: "/bin/sh" } });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const { page } = w;
		await size(w, 1280);
		const names = ["zebra chat", "apple chat", "Mango chat"];
		for (const [i, name] of names.entries()) {
			// Every one is a conversation beside the project's own, which has no row of its own.
			await page.getByRole("button", { name: "New conversation" }).first().click();
			await expect(page.locator("[data-project-welcome]")).toHaveCount(0, { timeout: T });
			await send(w, name);
			await expect(page.locator("[data-project-group] li[data-thread-item]")).toHaveCount(i + 1, { timeout: T });
		}
		// A second folder with two conversations of its own.
		const other = join(w.root, "second-folder");
		mkdirSync(join(other, ".git"), { recursive: true });
		await addFolderFromSearch(w, other);
		const group = page.locator("[data-project-group]").filter({ hasText: "second-folder" });
		await expect(group).toHaveCount(1, { timeout: T });
		// The folder opens on its own chat once it has connected; New conversation is then made in it.
		await expect(page.locator("[data-project-welcome]")).toContainText("Welcome to second-folder.", { timeout: T });
		for (const [i, name] of ["banana chat", "cherry chat"].entries()) {
			// Every one is a conversation beside the project's own, which has no row of its own.
			await page.getByRole("button", { name: "New conversation" }).first().click();
			await expect(page.locator("[data-project-welcome]")).toHaveCount(0, { timeout: T });
			await send(w, name);
			await expect(group.locator("li[data-thread-item]")).toHaveCount(i + 1, { timeout: T });
		}
		// Fold both projects so every conversation is a Recents row.
		for (const toggle of await page.locator(".sidebar-project-toggle").all()) {
			if ((await toggle.getAttribute("aria-expanded")) === "true") await toggle.click();
		}
		const recents = page.locator(".sidebar-recents");
		await expect(recents.locator("li[data-thread-item]")).toHaveCount(5, { timeout: T });

		const trigger = page.getByRole("button", { name: "Group and sort" });
		await expect(trigger).toBeVisible();
		const menu = page.getByRole("menu", { name: "Group and sort" });
		await trigger.click();
		await expect(menu).toBeVisible();
		await expect(menu.getByRole("menuitem", { name: "Reset to defaults" })).toBeDisabled();
		await expect(menu.getByText("Grouping and sorting are already at their defaults.")).toBeVisible();
		await expect(menu.getByRole("menuitemradio", { name: "Date", exact: true })).toHaveAttribute("aria-checked", "true");
		await expect(menu.getByRole("menuitemradio", { name: "Last updated" })).toHaveAttribute("aria-checked", "true");
		await expect(menu.getByRole("menuitemradio", { name: "Descending" })).toHaveAttribute("aria-checked", "true");
		await expect(menu.getByRole("menuitemcheckbox", { name: "Empty projects" })).toHaveAttribute("aria-checked", "true");
		await audit(w, "menu at 1280");
		await picture(page, { path: join(shots, "1-menu-default-1280.png") });
		const fresh = await recentList(w);
		assert.equal(fresh[0], "# Today");
		assert.equal(fresh.filter((x) => x.startsWith("#")).length, 1);
		await page.keyboard.press("Escape");

		// Name, A to Z: one list of days, rows by name.
		await trigger.click();
		await menu.getByRole("menuitemradio", { name: "Name" }).click();
		await expect(menu.getByRole("menuitemradio", { name: "Ascending" })).toHaveAttribute("aria-checked", "true");
		await expect(menu.getByRole("menuitem", { name: "Reset to defaults" })).toBeEnabled();
		await page.keyboard.press("Escape");
		assert.deepEqual((await recentList(w)).filter((x) => !x.startsWith("#")), ["apple chat", "banana chat", "cherry chat", "Mango chat", "zebra chat"]);
		await picture(page, { path: join(shots, "2-by-name-ascending-1280.png") });
		await trigger.click();
		await menu.getByRole("menuitemradio", { name: "Descending" }).click();
		await page.keyboard.press("Escape");
		assert.deepEqual((await recentList(w)).filter((x) => !x.startsWith("#")), ["zebra chat", "Mango chat", "cherry chat", "banana chat", "apple chat"]);

		// Project: a heading per project, A to Z.
		await trigger.click();
		await menu.getByRole("menuitemradio", { name: "Project" }).click();
		await page.keyboard.press("Escape");
		const byFolder = await recentList(w);
		assert.equal(byFolder.filter((x) => x.startsWith("#")).length, 2, byFolder.join(" | "));
		await picture(page, { path: join(shots, "3-by-folder-1280.png") });

		// None: one flat list, no headings.
		await trigger.click();
		await menu.getByRole("menuitemradio", { name: "None" }).click();
		await page.keyboard.press("Escape");
		const flat = await recentList(w);
		assert.equal(flat.filter((x) => x.startsWith("#")).length, 0, flat.join(" | "));
		assert.equal(flat.length, 5);
		await picture(page, { path: join(shots, "4-none-1280.png") });

		// Date created, newest first: the last one made leads.
		await trigger.click();
		await menu.getByRole("menuitemradio", { name: "Date created" }).click();
		await page.keyboard.press("Escape");
		assert.equal((await recentList(w))[0], "cherry chat");

		// The choices survive a restart.
		await relaunch(w);
		const after = w.page;
		await expect(after.getByRole("button", { name: "Group and sort" })).toBeVisible({ timeout: T });
		await after.getByRole("button", { name: "Group and sort" }).click();
		await expect(after.getByRole("menuitemradio", { name: "Date created" })).toHaveAttribute("aria-checked", "true", { timeout: T });
		await expect(after.getByRole("menuitemradio", { name: "None" })).toHaveAttribute("aria-checked", "true");

		// Reset brings the defaults back, and the reset row turns itself off.
		await after.getByRole("menuitem", { name: "Reset to defaults" }).click();
		await expect(after.getByRole("menuitem", { name: "Reset to defaults" })).toBeDisabled();
		await expect(after.getByRole("menuitemradio", { name: "Date", exact: true })).toHaveAttribute("aria-checked", "true");
		await after.keyboard.press("Escape");

		// A narrow window: the menu and the heading still fit.
		await size(w, 900);
		await w.page.getByRole("button", { name: "Group and sort" }).click();
		await audit(w, "menu at 900");
		await picture(w.page, { path: join(shots, "5-menu-900.png") });
		await w.page.keyboard.press("Escape");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
