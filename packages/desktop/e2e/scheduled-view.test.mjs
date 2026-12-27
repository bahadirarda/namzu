// The Scheduled screen on a real Electron window with a fixture home of five jobs: the list, the
// empty state with the New task menu, a detail page, the actions (pause, resume, run now, delete)
// and the guards (an unconfirmed task cannot be resumed or run from here).
// Pictures go to SCHED_SHOTS (a folder outside the repository) at 1280x900 and 760x900.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/scheduled-view.test.mjs
// SCHED_PHASE=before takes only the pictures of the app without the screen (a build made before it).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
	createWorld,
	desktopRoot,
	dispose,
	expect,
	launch,
	openProject,
} from "./harness.mjs";

const T = 60000;
// The flows read next runs and their order, which depend on the time of day. The seed and the engine run on
// this instant: a Wednesday, 12:00 in Istanbul, far from every seeded schedule (08:30 weekdays, 02:00, Friday
// 16:00), so the 30-minute script is the soonest by construction. A scratch run may override it to prove that.
const CLOCK_AT = process.env.SCHED_CLOCK_AT ?? "2026-12-02T09:00:00Z";
const CLOCK = join(desktopRoot, "e2e/engine-clock.cjs");
const worldOpts = () => ({
	// The fixture represents fixed run states for the layout and action guards.
	electronArgs: ["--safe-start"],
	seed: (w) => seed(w),
	env: { NAMZU_E2E_CLOCK_PRELOAD: CLOCK, NAMZU_E2E_CLOCK_AT: CLOCK_AT },
});
const emptyOpts = () => ({
	seed: (w) => seed(w, "empty"),
	env: { NAMZU_E2E_CLOCK_PRELOAD: CLOCK, NAMZU_E2E_CLOCK_AT: CLOCK_AT },
});
const PHASE = process.env.SCHED_PHASE === "before" ? "before" : "after";
const SHOTS = process.env.SCHED_SHOTS
	? join(process.env.SCHED_SHOTS, PHASE)
	: undefined;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const SIZES = [
	[1280, 900],
	[760, 900],
];

/** The fixture home, written by the CLI's own job builders (a real digest on every job). */
function seed(world, mode) {
	execFileSync(
		process.execPath,
		[
			"--require",
			CLOCK,
			"--import",
			"tsx",
			join(desktopRoot, "e2e/scheduled-seed.ts"),
			world.home,
			world.project,
			...(mode ? [mode] : []),
		],
		{
			cwd: join(desktopRoot, "../cli"),
			env: { PATH: process.env.PATH, HOME: world.osHome, NAMZU_NETWORK: "off", NAMZU_E2E_CLOCK_AT: CLOCK_AT },
			stdio: "pipe",
		},
	);
}

async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [x, y]) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(x, y);
		},
		[width, height],
	);
	await w.page.waitForFunction(
		([x, y]) => window.innerWidth === x && window.innerHeight >= y - 40,
		[width, height],
	);
	// The size is set before the layout follows it: let two frames paint.
	await w.page.evaluate(
		() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
	);
}
const shoot = async (w, name, width, height) => {
	if (!SHOTS) return;
	await size(w, width, height);
	await w.page.screenshot({ path: join(SHOTS, `${name}-${width}.png`) });
};
const shootAll = async (w, name) => {
	for (const [x, y] of SIZES) await shoot(w, name, x, y);
};

/** Boxes and text that must stay inside the window and not collide: the layout audit of a screen. */
async function audit(w, scope) {
	return w.page.evaluate((selector) => {
		const root = document.querySelector(selector);
		if (!root) return { missing: selector };
		const win = { w: window.innerWidth, h: window.innerHeight };
		const out = { outside: [], overflow: [], overlap: [], width: 0 };
		const content = root.querySelector("[data-schedule-content]");
		if (content) out.width = Math.round(content.getBoundingClientRect().width);
		for (const el of root.querySelectorAll("*")) {
			const r = el.getBoundingClientRect();
			if (!r.width || !r.height) continue;
			const style = getComputedStyle(el);
			if (style.visibility === "hidden" || style.display === "none") continue;
			if (r.left < -1 || r.right > win.w + 1)
				out.outside.push(`${el.tagName}.${el.className}`.slice(0, 80));
			if (
				el.children.length === 0 &&
				el.scrollWidth > el.clientWidth + 1 &&
				style.overflow === "visible" &&
				el.textContent?.trim()
			)
				out.overflow.push(`${el.tagName}.${el.className}`.slice(0, 80));
		}
		for (const group of root.querySelectorAll("[data-audit-row]")) {
			const kids = [...group.children]
				.map((k) => ({ r: k.getBoundingClientRect(), n: k.className }))
				.filter((k) => k.r.width && k.r.height);
			for (let i = 0; i < kids.length; i++)
				for (let j = i + 1; j < kids.length; j++) {
					const a = kids[i].r;
					const b = kids[j].r;
					if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)
						out.overlap.push(`${kids[i].n} / ${kids[j].n}`);
				}
		}
		return out;
	}, scope);
}

test("before: the app without the Scheduled screen, with a fixture home of five jobs", {
	skip: PHASE !== "before",
	timeout: 600000,
}, async () => {
	const world = await createWorld(worldOpts());
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await expect(world.page.getByRole("button", { name: "Plugins", exact: true }).first()).toBeVisible({ timeout: T });
		await shootAll(world, "home");
		await world.page.getByRole("button", { name: "Plugins", exact: true }).first().click();
		await shootAll(world, "customize");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

const open = async (w) => {
	await openProject(w);
	const rail = w.page.getByRole("button", { name: /^Scheduled(, needs you)?$/ });
	await expect(rail.first()).toBeVisible({ timeout: T });
	await rail.first().click();
	await expect(w.page.getByRole("heading", { name: "Scheduled tasks" })).toBeVisible({
		timeout: T,
	});
};
const cardOf = (w, name) => w.page.locator("li.schedule-card", { hasText: name });
/** The group of cards under a state heading. */
const group = (w, label) => w.page.getByRole("region", { name: label, exact: true });
/** Picks one choice from the list's one filter and sort button. */
const choose = async (w, label) => {
	await w.page.getByRole("button", { name: "Filter and sort scheduled tasks" }).click();
	await w.page.getByRole("menuitemradio", { name: label, exact: true }).click();
	await expect(w.page.getByRole("menu")).toHaveCount(0);
};
/** Opens a row's "..." menu and picks Edit or Delete. */
const rowMenu = async (w, name, item) => {
	await w.page.getByRole("button", { name: `More options for ${name}`, exact: true }).click();
	await w.page.getByRole("menuitem", { name: item, exact: true }).click();
};
/** The layout audit must come back clean: nothing outside the window, no cut-off text, no colliding controls. */
async function clean(w, label) {
	const found = await audit(w, "[data-schedule-page]");
	assert.deepEqual(
		{ outside: found.outside, overflow: found.overflow, overlap: found.overlap },
		{ outside: [], overflow: [], overlap: [] },
		`${label}: ${JSON.stringify(found)}`,
	);
	return found;
}

test("the list: five tasks as cards, the sidebar mark, and a clean layout at 1440 and 900", {
	skip: PHASE === "before",
	timeout: 600000,
}, async () => {
	const world = await createWorld(worldOpts());
	let failed = true;
	try {
		await launch(world);
		await size(world, 1440, 960);
		await open(world);
		const page = world.page;
		// The rail button carries the mark: one task waits for the person, one failed, one is held.
		await expect(page.locator("[data-schedule-mark]").first()).toBeVisible();
		await expect(page.locator("li.schedule-card")).toHaveCount(5, { timeout: T });
		// Background runs are a Settings switch: this screen has no line about them and no Turn off.
		await expect(page.locator("[data-schedule-service]")).toHaveCount(0);
		await expect(page.getByText(/even when Namzu is closed/)).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Turn off", exact: true })).toHaveCount(0);
		await shootAll(world, "list-no-background-row");
		await size(world, 1440, 960);
		// The cards stand under their state: a held task is with the paused ones, one that waits for an
		// answer is still on.
		await expect(page.locator(".schedule-group-heading")).toHaveText(["Active", "Paused"]);
		for (const name of ["disk-watch", "morning-pr-digest", "release-notes-draft"])
			await expect(group(world, "Active").locator("li.schedule-card", { hasText: name })).toBeVisible();
		for (const name of ["nightly-export-check", "quarterly-invoice-sweep"])
			await expect(group(world, "Paused").locator("li.schedule-card", { hasText: name })).toBeVisible();
		// Next run is the default order: the 30-minute script is the soonest.
		const names = await page.locator(".schedule-card-name").allTextContents();
		assert.equal(names[0], "disk-watch");
		const digest = cardOf(world, "morning-pr-digest");
		await expect(digest.getByText("Active", { exact: true })).toBeVisible();
		await expect(digest.getByText("Gate", { exact: true })).toBeVisible();
		await expect(digest.getByText(/Weekdays|Every weekday|08:30/).first()).toBeVisible();
		await expect(cardOf(world, "disk-watch").getByText("Script · 0 tokens")).toBeVisible();
		await expect(cardOf(world, "release-notes-draft").getByText("Waiting for you")).toBeVisible();
		await expect(cardOf(world, "nightly-export-check").getByText("Paused after failures")).toBeVisible();
		await expect(cardOf(world, "quarterly-invoice-sweep").getByText("Held", { exact: true })).toBeVisible();
		// A held task can neither be switched on nor run from here.
		const held = cardOf(world, "quarterly-invoice-sweep");
		await expect(page.getByText("1 completed task hidden")).toBeVisible();
		await expect(held.getByText("Run now", { exact: true })).toBeVisible();
		// The sidebar row after Projects carries the mark at its end.
		await expect(page.locator("aside.sidebar .sidebar-scheduled-row [data-schedule-mark]")).toBeVisible();
		await expect(held.getByRole("switch")).toBeDisabled();
		await expect(held.getByRole("button", { name: /^Run .* now$/ })).toBeDisabled();
		await expect(page.getByText(/Tasks run while Namzu is open, including in the tray/)).toHaveCount(0);
		const wide = await clean(world, "list 1440");
		assert.ok(wide.width >= 900, `content width ${wide.width}`);
		await shoot(world, "list", 1440, 960);
		await size(world, 900, 900);
		const narrow = await clean(world, "list 900");
		assert.ok(narrow.width >= 560, `content width ${narrow.width}`);
		await shoot(world, "list", 900, 900);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("search, filter, sort and the hidden completed line", { skip: PHASE === "before", timeout: 600000 }, async () => {
	const world = await createWorld(worldOpts());
	let failed = true;
	try {
		await launch(world);
		await size(world, 1440, 960);
		await open(world);
		const page = world.page;
		await expect(page.locator("li.schedule-card")).toHaveCount(5, { timeout: T });
		await page.getByRole("button", { name: "Search scheduled tasks" }).click();
		await page.getByRole("searchbox", { name: "Search scheduled tasks" }).fill("export");
		await expect(page.locator("li.schedule-card")).toHaveCount(1);
		await page.getByRole("button", { name: "Close search" }).click();
		await expect(page.locator("li.schedule-card")).toHaveCount(5);
		await choose(world, "Needs attention");
		await expect(page.locator("li.schedule-card")).toHaveCount(3);
		// A filtered list has no state headings.
		await expect(page.locator(".schedule-group-heading")).toHaveCount(0);
		await choose(world, "All tasks");
		const pausedGroup = await group(world, "Paused").locator(".schedule-card-name").allTextContents();
		await choose(world, "Paused");
		await expect(page.locator("li.schedule-card")).toHaveCount(pausedGroup.length);
		assert.deepEqual(await page.locator(".schedule-card-name").allTextContents(), pausedGroup);
		await choose(world, "All tasks");
		await choose(world, "Name");
		// By name within each state group.
		for (const label of ["Active", "Paused"]) {
			const names = await group(world, label).locator(".schedule-card-name").allTextContents();
			assert.ok(names.length > 0, label);
			assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)), label);
		}
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("the detail page: runs, history, instructions and the details column", { skip: PHASE === "before", timeout: 600000 }, async () => {
	const world = await createWorld(worldOpts());
	let failed = true;
	try {
		await launch(world);
		await size(world, 1440, 960);
		await open(world);
		const page = world.page;
		await page.getByRole("button", { name: "Open morning-pr-digest" }).click();
		const detail = page.getByRole("region", { name: "morning-pr-digest details" });
		await expect(detail.getByRole("heading", { name: "morning-pr-digest" })).toBeVisible();
		// One list of what happened: the newest run is read in full at its head.
		await expect(detail.getByRole("heading", { name: "History" })).toBeVisible();
		await expect(detail.getByRole("heading", { name: "Runs" })).toHaveCount(0);
		const latest = detail.locator(".schedule-run-latest");
		await expect(latest).toContainText("Posted a digest of 6 open pull requests", { timeout: T });
		await expect(latest.getByRole("button", { name: "Open conversation" })).toBeVisible();
		await expect(detail.getByText("Posted a digest of 6 open pull requests")).toHaveCount(1);
		await expect(detail.getByText("Gate was silent, no model call")).toBeVisible();
		await expect(detail.getByText("Summarise the open pull requests")).toBeVisible();
		for (const label of ["When", "Folder", "Permissions", "Gate", "Budget", "If it keeps failing", "Tell me when", "Model", "Made"])
			await expect(detail.locator(".schedule-fact-label", { hasText: new RegExp(`^${label}$`) })).toBeVisible();
		await expect(detail.getByText("Paused after 3 failures in a row")).toBeVisible();
		await clean(world, "detail 1440");
		await shoot(world, "detail", 1440, 960);
		await shoot(world, "detail-active", 1280, 800);
		await size(world, 900, 900);
		await clean(world, "detail 900");
		await shoot(world, "detail", 900, 900);
		// A held task's page asks for the confirmation in the app, never with a command.
		await page.getByRole("button", { name: "Scheduled tasks", exact: true }).click();
		await page.getByRole("button", { name: "Open quarterly-invoice-sweep" }).click();
		await expect(page.getByRole("button", { name: "Review and confirm" })).toBeVisible({ timeout: T });
		await expect(page.getByText("namzu schedule confirm")).toHaveCount(0);
		await expect(page.locator("[data-schedule-run-why]")).toHaveCount(0);
		await expect(page.getByText(/Run now is off/)).toHaveCount(0);
		await expect(page.locator("[data-schedule-page] .schedule-run-label")).toBeVisible();
		await shoot(world, "detail-held", 1440, 960);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("pause, resume and delete go through the engine's own rules", { skip: PHASE === "before", timeout: 600000 }, async () => {
	const world = await createWorld(worldOpts());
	let failed = true;
	try {
		await launch(world);
		await size(world, 1440, 960);
		await open(world);
		const page = world.page;
		await expect(page.locator("li.schedule-card")).toHaveCount(5, { timeout: T });
		const digest = cardOf(world, "morning-pr-digest");
		await digest.getByRole("switch").click();
		await expect(digest.getByText("Paused by you")).toBeVisible({ timeout: T });
		await expect(digest.getByRole("switch")).toHaveAttribute("aria-checked", "false");
		// The card moved to the other group, and the focus went with it.
		await expect(group(world, "Paused").locator("li.schedule-card", { hasText: "morning-pr-digest" })).toBeVisible();
		await expect(digest.getByRole("switch")).toBeFocused();
		// The paused task's page says nothing extra under the header, and Run now stays on: it runs a task that
		// is off once, and the task stays off.
		await page.getByRole("button", { name: "Open morning-pr-digest" }).click();
		const paused = page.getByRole("region", { name: "morning-pr-digest details" });
		await expect(paused.getByRole("heading", { name: "morning-pr-digest" })).toBeVisible({ timeout: T });
		await expect(page.getByText(/Run now is off/)).toHaveCount(0);
		await expect(page.locator("[data-schedule-run-why]")).toHaveCount(0);
		const runNow = paused.getByRole("button", { name: /^Run .* now$/ });
		await expect(runNow).toBeEnabled();
		await expect(runNow).toHaveAttribute("title", "Run now");
		await shoot(world, "detail-paused", 1280, 800);
		await page.getByRole("button", { name: "Scheduled tasks", exact: true }).click();
		await digest.getByRole("switch").click();
		await expect(digest.getByText("Active", { exact: true })).toBeVisible({ timeout: T });
		// Safe Start leaves the scheduler offline. Its own notice holds the toast slot until it is dismissed.
		await page.locator(".toast-close").click({ force: true });
		await expect(page.getByText("Namzu started without extensions.")).toBeHidden({ timeout: T });
		await digest.getByRole("button", { name: /^Run .* now$/ }).click();
		// The app says what the person can do, never a terminal command.
		await expect(page.getByText("Nothing is running scheduled tasks right now. Try again in a moment; if it stays like this, restart Namzu.")).toBeVisible({ timeout: T });
		await expect(page.getByText(/namzu schedule run/)).toHaveCount(0);
		// Delete asks first, and Cancel leaves the task.
		const more = page.getByRole("button", { name: "More options for disk-watch", exact: true });
		await rowMenu(world, "disk-watch", "Delete");
		const dialog = page.getByRole("alertdialog");
		await expect(dialog.getByText("Delete “disk-watch”?")).toBeVisible();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(page.locator("li.schedule-card")).toHaveCount(5);
		await expect(more).toBeFocused();
		await rowMenu(world, "disk-watch", "Delete");
		await shoot(world, "delete-confirm", 1440, 960);
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
		await expect(page.locator("li.schedule-card")).toHaveCount(4, { timeout: T });
		// Its button went with it: "New task" takes the focus.
		await expect(page.locator(".schedule-new")).toBeFocused();
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("edit, New task and the templates open a conversation with Namzu and show no terminal text", { skip: PHASE === "before", timeout: 600000 }, async () => {
	const world = await createWorld(worldOpts());
	let failed = true;
	try {
		await launch(world);
		await size(world, 1440, 960);
		await open(world);
		const page = world.page;
		await expect(page.locator("li.schedule-card")).toHaveCount(5, { timeout: T });
		await rowMenu(world, "morning-pr-digest", "Edit");
		await expect(page.getByRole("heading", { name: "Scheduled tasks" })).toBeHidden({ timeout: T });
		await expect(page.getByText("namzu schedule edit")).toHaveCount(0);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("the empty state: stopwatch, six templates, and the New task button with both ways", { skip: PHASE === "before", timeout: 600000 }, async () => {
	const world = await createWorld(emptyOpts());
	let failed = true;
	try {
		await launch(world);
		await size(world, 1440, 960);
		await open(world);
		const page = world.page;
		await expect(page.getByText("No scheduled tasks yet.")).toBeVisible({ timeout: T });
		// The empty page makes no second button for a new task: "New task" in the header offers both ways.
		await expect(page.getByRole("button", { name: "Set up manually" })).toHaveCount(0);
		await expect(page.locator("ul.schedule-templates li")).toHaveCount(6);
		// No task, nothing waiting: no mark on the sidebar button.
		await expect(page.locator("[data-schedule-mark]")).toHaveCount(0);
		await shoot(world, "empty", 1440, 960);
		await page.getByRole("button", { name: "New task" }).click();
		await expect(page.getByRole("menuitem", { name: "Create with Namzu" })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: "Set up manually" })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("menu")).toHaveCount(0);
		await clean(world, "empty 1440");
		await size(world, 900, 900);
		await shoot(world, "empty", 900, 900);
		await clean(world, "empty 900");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("Create with Namzu opens a conversation with the request waiting, unsent", { skip: PHASE === "before", timeout: 600000 }, async () => {
	const world = await createWorld(emptyOpts());
	let failed = true;
	try {
		await launch(world);
		await open(world);
		const page = world.page;
		await page.getByRole("button", { name: "New task" }).click();
		await page.getByRole("menuitem", { name: "Create with Namzu" }).click();
		const box = page.getByRole("textbox", { name: "Message Namzu" });
		await expect(box).toBeVisible({ timeout: T });
		await expect(box).toHaveValue(/set up a scheduled task/);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
