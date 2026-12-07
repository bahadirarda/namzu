// Scheduled-run notices on a real Electron window: the scheduler's run records (the fixture home of
// scheduled-seed.ts) become one in-app notice per run with an Open action, a kind set to Off in
// Settings says nothing, and the notice is quiet while Namzu has focus on that run's conversation.
// The notice memory is seeded so its mark sits before the fixture runs (as if the app had been closed
// while they happened); without it the first look would only set a starting point.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test --test-concurrency=1 e2e/scheduled-run-notices.test.mjs
// Pictures go to $NAMZU_E2E_SHOTS when set (1440 and 900 wide).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, desktopRoot, dispose, expect, launch, openProject } from "./harness.mjs";

const T = 60000;
const CLOCK_AT = "2026-12-02T09:00:00Z";
const CLOCK = join(desktopRoot, "e2e/engine-clock.cjs");
const SHOTS = process.env.NAMZU_E2E_SHOTS;
// Before the failed run (01:00) and after nothing else: the finished (07:00), failed (01:00) and
// waiting runs of the fixture are all news.
const MARK = Date.parse("2026-12-02T00:30:00Z");

function seed(world, memory, off) {
	execFileSync(
		process.execPath,
		["--require", CLOCK, "--import", "tsx", join(desktopRoot, "e2e/scheduled-seed.ts"), world.home, world.project],
		{
			cwd: join(desktopRoot, "../cli"),
			env: { PATH: process.env.PATH, HOME: world.osHome, NAMZU_NETWORK: "off", NAMZU_E2E_CLOCK_AT: CLOCK_AT },
			stdio: "pipe",
		},
	);
	mkdirSync(world.userData, { recursive: true });
	if (memory) writeFileSync(join(world.userData, "scheduled-run-notices.json"), JSON.stringify(memory));
	if (off)
		writeFileSync(
			join(world.userData, "desktop-settings.json"),
			JSON.stringify({ version: 1, showConversationTabs: true, notifyTaskComplete: "off", notifyError: "off", notifyPermission: "off" }),
		);
}
const memoryOf = (world) => {
	try {
		return JSON.parse(readFileSync(join(world.userData, "scheduled-run-notices.json"), "utf8"));
	} catch {
		return undefined;
	}
};
const options = (memory, off = false) => ({
	seed: (w) => seed(w, memory, off),
	env: { NAMZU_E2E_CLOCK_PRELOAD: CLOCK, NAMZU_E2E_CLOCK_AT: CLOCK_AT, NAMZU_E2E_NOTICES: "1" },
});

async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [x, y]) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(x, y);
		},
		[width, height],
	);
	await w.page.waitForFunction(([x]) => window.innerWidth === x, [width, height]);
	await w.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}
async function shoot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	for (const [x, y] of [[1440, 960], [900, 900]]) {
		await size(w, x, y);
		await w.page.screenshot({ path: join(SHOTS, `${name}-${x}.png`) });
	}
}
const toasts = (w) => w.page.locator(".toast-root");

test("several runs at once are one line with Open, which shows the Scheduled page", { timeout: 300000 }, async () => {
	const world = await createWorld(options({ mark: MARK, seen: [] }));
	let failed = true;
	try {
		await launch(world);
		await size(world, 1440, 960);
		await openProject(world);
		const page = world.page;
		await expect(page.getByText(/\d+ scheduled tasks have news\./).first()).toBeVisible({ timeout: T });
		// A task a gate chose not to start says nothing.
		await expect(page.getByText(/disk-watch/)).toHaveCount(0);
		assert.equal(await toasts(world).count(), 1);
		await shoot(world, "scheduled-run-notices-group");
		await page.locator("button", { hasText: /^Open$/ }).click();
		await expect(page.getByRole("heading", { name: "Scheduled tasks" })).toBeVisible({ timeout: T });
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("the fixture's own runs (the engine runs due tasks) are news too, once", { timeout: 300000 }, async () => {
	// Runs that end while the app is open join the ones in the records, so which line shows depends on
	// how many ended; either way there is one notice, it holds until closed, and Open is on it.
	const seen = ["run:0001-run1", "run:disk-run1", "wait:01920000-0000-7000-8000-000000000002:sess-release-1"];
	const world = await createWorld(options({ mark: MARK, seen }));
	let failed = true;
	try {
		await launch(world);
		await size(world, 1440, 960);
		await openProject(world);
		const page = world.page;
		await expect(
			page.getByText(/nightly-export-check: Stopped with an error\.|\d+ scheduled tasks have news\./).first(),
		).toBeVisible({ timeout: T });
		assert.equal(await toasts(world).count(), 1);
		assert.equal(await page.locator("button", { hasText: /^Open$/ }).count(), 1);
		await shoot(world, "scheduled-run-notices-second");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a kind set to Off says nothing, but the run is still counted as told", { timeout: 300000 }, async () => {
	const world = await createWorld(options({ mark: MARK, seen: [] }, true));
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		// The first look has happened once the memory names the runs it went through.
		await expect.poll(() => memoryOf(world)?.seen.length ?? 0, { timeout: T }).toBeGreaterThan(0);
		await expect(world.page.getByText(/morning-pr-digest|nightly-export-check|release-notes-draft/)).toHaveCount(0);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("the first look ever tells no old run and only sets the starting point", { timeout: 300000 }, async () => {
	const world = await createWorld(options(undefined));
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await expect.poll(() => memoryOf(world)?.seen.length ?? 0, { timeout: T }).toBeGreaterThan(0);
		await expect(world.page.getByText(/morning-pr-digest|nightly-export-check|release-notes-draft/)).toHaveCount(0);
		assert.ok(memoryOf(world).mark > MARK);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
