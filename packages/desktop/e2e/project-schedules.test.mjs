// Schedules per project: Project settings has a Schedules section listing the tasks that work in that
// project's folder (pause, resume, run now, open), an empty project says so and offers "New scheduled task"
// with the folder fixed, and the Scheduled page has a project choice (All projects, each project, No project).
// Two tasks work in the first project's folder, one in a folder that is not a project.
// Pictures go to NAMZU_PROJECT_SCHEDULES_SHOTS (outside the repository) at 1280 and 900 wide.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-schedules.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addFolderFromSearch, createWorld, desktopRoot, dispose, expect, launch, openProject, picture, pictureDir } from "./harness.mjs";

const T = 60000;
const shots = pictureDir(process.env.NAMZU_PROJECT_SCHEDULES_SHOTS, "e2e-pictures/project-schedules");
const CLOCK = join(desktopRoot, "e2e/engine-clock.cjs");
const CLOCK_AT = "2026-12-02T09:00:00Z";

function seed(world) {
	const other = join(world.root, "not-a-project");
	mkdirSync(other, { recursive: true });
	execFileSync(
		process.execPath,
		["--require", CLOCK, "--import", "tsx", join(desktopRoot, "e2e/project-schedules-seed.ts"), world.home, world.project, other],
		{
			cwd: join(desktopRoot, "../cli"),
			env: { PATH: process.env.PATH, HOME: world.osHome, NAMZU_NETWORK: "off", NAMZU_E2E_CLOCK_AT: CLOCK_AT },
			stdio: "pipe",
		},
	);
}

async function size(w, width, height = 860) {
	await w.app.evaluate(({ BrowserWindow }, [x, y]) => {
		for (const win of BrowserWindow.getAllWindows()) win.setSize(x, y);
	}, [width, height]);
	await expect.poll(() => w.page.evaluate((x) => Math.abs(window.innerWidth - x), width), { timeout: T }).toBeLessThanOrEqual(2);
	await w.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** Nothing leaves its dialog or page, and no text is cut off. */
async function audit(w, selector, tag) {
	const found = await w.page.evaluate((sel) => {
		const root = document.querySelector(sel);
		if (!root) return [`missing ${sel}`];
		const box = root.getBoundingClientRect();
		const out = [];
		if (box.left < 0 || box.right > window.innerWidth || box.bottom > window.innerHeight + 1) out.push(`root outside ${JSON.stringify(box)}`);
		for (const el of root.querySelectorAll("*")) {
			const r = el.getBoundingClientRect();
			// A select keeps a 1 px input of its own off screen, for the form: nothing a person sees.
			if (r.width <= 1 || r.height <= 1) continue;
			if (r.left < box.left - 1 || r.right > box.right + 1) out.push(`out ${el.tagName}.${el.className}`.slice(0, 80));
			if (el.children.length === 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow === "visible" && el.textContent?.trim())
				out.push(`overflow ${el.tagName}.${el.className}`.slice(0, 80));
		}
		return out;
	}, selector);
	assert.deepEqual(found, [], tag);
}

test("a project lists its own scheduled tasks, the Scheduled page filters by project, a new task starts in the project's folder", { timeout: 600000 }, async () => {
	const w = await createWorld({
		electronArgs: ["--safe-start"],
		seed,
		env: { NAMZU_NETWORK: "off", NAMZU_E2E_CLOCK_PRELOAD: CLOCK, NAMZU_E2E_CLOCK_AT: CLOCK_AT },
	});
	let failed = true;
	try {
		await launch(w);
		await size(w, 1280);
		await openProject(w);
		const { page } = w;
		// A second project with nothing scheduled in it.
		const empty = join(w.root, "quiet-project");
		mkdirSync(join(empty, ".git"), { recursive: true });
		await addFolderFromSearch(w, empty);
		await expect(page.locator("[data-project-group]").filter({ hasText: "quiet-project" })).toHaveCount(1, { timeout: T });
		const ids = await page.evaluate(async () => Object.fromEntries((await window.namzu.projects()).map((p) => [p.name, p.id])));
		const firstName = Object.keys(ids).find((n) => n !== "quiet-project");

		const dialog = page.getByRole("dialog", { name: "Project settings" });
		const nav = dialog.getByRole("navigation", { name: "Project settings sections" });
		const openSchedules = async (project) => {
			// Open the project, then its settings from its menu in the sidebar.
			const row = page.getByRole("button", { name: `Open ${project}`, exact: true });
			// The card of the project pointed at or focused before would lie over the rows below it: move off
			// and dismiss it.
			await page.mouse.move(800, 400);
			await page.keyboard.press("Escape");
			await expect(page.locator('[data-slot="project-hover-card"]')).toHaveCount(0);
			await row.click();
			await row.click({ button: "right" });
			await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
			await expect(dialog).toBeVisible({ timeout: T });
			await nav.getByRole("button", { name: "Schedules" }).click();
		};

		// The first project: its two tasks, not the one in a folder that is no project.
		await openSchedules(firstName);
		const list = dialog.getByRole("list", { name: "Scheduled tasks in this project" });
		await expect(list.locator("li")).toHaveCount(2, { timeout: T });
		await expect(list.getByText("morning-pr-digest")).toBeVisible();
		await expect(list.getByText("weekly-release-notes")).toBeVisible();
		await expect(list.getByText("elsewhere-disk-watch")).toHaveCount(0);
		await expect(dialog.getByRole("button", { name: "New scheduled task" })).toBeVisible();
		await audit(w, "[data-project-settings]", "schedules at 1280");
		await picture(page, { path: join(shots, "1-project-schedules-1280.png") });
		// Pause and resume from here.
		const pause = list.getByRole("switch", { name: "Pause morning-pr-digest" });
		await pause.click();
		await expect(list.getByRole("switch", { name: "Turn on morning-pr-digest" })).toBeVisible({ timeout: T });
		await picture(page, { path: join(shots, "2-paused-1280.png") });
		await list.getByRole("switch", { name: "Turn on morning-pr-digest" }).click();
		await expect(list.getByRole("switch", { name: "Pause morning-pr-digest" })).toBeVisible({ timeout: T });
		await size(w, 900);
		await audit(w, "[data-project-settings]", "schedules at 900");
		await picture(page, { path: join(shots, "3-project-schedules-900.png") });
		await size(w, 1280);
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();

		// The quiet project: the empty state, and a new task starts in its folder with no folder choice.
		await openSchedules("quiet-project");
		await expect(dialog.getByText("No scheduled tasks in this project")).toBeVisible({ timeout: T });
		await picture(page, { path: join(shots, "4-empty-project-1280.png") });
		await dialog.getByRole("button", { name: "New scheduled task" }).click();
		const form = page.locator(".schedule-create");
		await expect(form).toBeVisible({ timeout: T });
		await expect(form.locator("[data-schedule-locked-folder]")).toContainText("quiet-project");
		// The folder is shown, not chosen; the other choices are drop-downs.
		await expect(form.getByRole("combobox", { name: "Frequency" })).toBeVisible();
		await expect(form.getByRole("combobox", { name: "Folder" })).toHaveCount(0);
		await audit(w, ".schedule-create", "create form at 1280");
		await picture(page, { path: join(shots, "5-new-task-locked-folder-1280.png") });
		await size(w, 900);
		await audit(w, ".schedule-create", "create form at 900");
		await picture(page, { path: join(shots, "6-new-task-locked-folder-900.png") });
		await size(w, 1280);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden({ timeout: T });

		// The Scheduled page: a project choice in the list's one filter button.
		await page.getByRole("button", { name: /^Scheduled(, needs you)?$/ }).first().click();
		await expect(page.getByRole("heading", { name: "Scheduled tasks" })).toBeVisible({ timeout: T });
		await expect(page.locator("li.schedule-card")).toHaveCount(3, { timeout: T });
		const choose = async (label) => {
			await page.getByRole("button", { name: "Filter and sort scheduled tasks" }).click();
			await page.getByRole("menuitemradio", { name: label, exact: true }).click();
			await expect(page.getByRole("menu")).toHaveCount(0);
		};
		await picture(page, { path: join(shots, "7-scheduled-all-1280.png") });
		await choose(firstName);
		await expect(page.locator("li.schedule-card")).toHaveCount(2, { timeout: T });
		await expect(page.locator(".schedule-card-where")).toHaveText([firstName, firstName]);
		await picture(page, { path: join(shots, "8-scheduled-project-1280.png") });
		await choose("No project");
		await expect(page.locator("li.schedule-card")).toHaveCount(1, { timeout: T });
		await expect(page.locator(".schedule-card-name")).toHaveText(["elsewhere-disk-watch"]);
		// A folder that is nobody's project goes by its own name, the whole path on hover.
		const where = page.locator(".schedule-card-where");
		await expect(where).toHaveText("not-a-project");
		await expect(where).toHaveAttribute("title", /not-a-project/);
		await choose("quiet-project");
		await expect(page.locator("[data-schedule-scope-empty]")).toContainText("No scheduled tasks in this project");
		await picture(page, { path: join(shots, "9-scheduled-quiet-1280.png") });
		await size(w, 900);
		await audit(w, "[data-schedule-page]", "scheduled at 900");
		await picture(page, { path: join(shots, "10-scheduled-quiet-900.png") });
		await choose("All projects");
		await expect(page.locator("li.schedule-card")).toHaveCount(3, { timeout: T });
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
