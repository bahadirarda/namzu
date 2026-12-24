// A project whose folder is deleted before launch, with three restored conversations that never got
// a name: the tabs show the project's own page, with no "could not be loaded" banner and no pile of
// identical "New conversation" tabs. Pictures go to e2e-pictures/hygiene-20261010/t4-desktop/.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-missing-project-tabs.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, picture, repoRoot, openProjectHome } from "./harness.mjs";

const T = 60000;
const SHOTS = resolve(repoRoot, "e2e-pictures/hygiene-20261010/t4-desktop");

async function shot(w, name) {
	mkdirSync(SHOTS, { recursive: true });
	await w.page.waitForTimeout(300);
	await picture(w.page, { path: join(SHOTS, `${name}.png`) });
}
async function setAppearance(w, value) {
	await w.page.evaluate((next) => {
		localStorage.setItem("namzu.appearance", next);
		window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: next }));
	}, value);
	await expect(w.page.locator("html")).toHaveClass(value === "dark" ? /dark/ : /^(?!.*dark)/);
}
async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [wide, high]) => {
			for (const window of BrowserWindow.getAllWindows()) window.setSize(wide, high);
		},
		[width, height],
	);
}

test("the untitled draft of a project whose folder is gone", { timeout: 280000 }, async () => {
	const world = await createWorld({ rules: [] });
	let failed = true;
	try {
		await launch(world);
		// The project opens on its own chat, which keeps a tab; the untitled conversation is made beside it.
		await openProjectHome(world);
		let page = world.page;
		const box = page.getByRole("textbox", { name: "Message Namzu" });
		// A project keeps one unsent draft: New conversation, the tab strip's plus and the chord all go back to a draft that
		// holds text instead of making another, so there is one untitled conversation to restore. It holds an unsent line, so it is saved without a title.
		await expect(box).toBeVisible({ timeout: T });
		await box.fill("unsent alpha");
		await page.getByRole("button", { name: "New conversation" }).first().click();
		await expect(box).toHaveValue("unsent alpha", { timeout: T });
		// The app has written what a restart needs: the last draft is on disk.
		await expect
			.poll(
				() => {
					try {
						return readFileSync(join(world.userData, "desktop-conversations.json"), "utf8").includes("unsent alpha");
					} catch {
						return false;
					}
				},
				{ timeout: T },
			)
			.toBe(true);
		const before = await page.getByRole("tab").count();
		await world.app.close();
		renameSync(world.project, join(world.root, "moved-project"));
		await launch(world);
		page = world.page;
		for (const scheme of ["dark", "light"]) {
			await setAppearance(world, scheme);
			for (const [width, height] of [
				[900, 700],
				[1280, 800],
			]) {
				await size(world, width, height);
				await expect(page.locator("[data-project-missing]")).toBeVisible({ timeout: T });
				await expect(page.locator(".sidebar-pals-loading")).toHaveCount(0, { timeout: T });
				await expect(page.locator("[data-project-folder-missing]")).toBeVisible({ timeout: T });
				await shot(world, `missing-project-${width}-${scheme}`);
			}
		}
		await expect(page.getByText(/could not be loaded|couldn’t be loaded/i)).toHaveCount(0);
		await expect(page.getByRole("alert")).toHaveCount(0);
		// The project's own chat and the one draft, and nothing hidden behind an overflow control.
		await expect(page.getByRole("tab")).toHaveCount(2, { timeout: T });
		await expect(page.getByRole("tab")).toContainText(["project", "New conversation"]);
		await expect(page.getByRole("button", { name: /Show all tabs/ })).toHaveCount(0);
		assert.equal(before, 2, `the project\u2019s chat and its one draft were open before the restart (${before})`);
		assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
