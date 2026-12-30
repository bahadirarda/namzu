// "Open conversation" on a run of a task that works in a conversation's own folder (a task made from a
// conversation with no project). The folder is a chat's temporary folder, not a project the person
// added, and the window no longer lists it: the run still opens as a conversation, with no request to
// add a folder. A folder that is gone says so plainly. Scripted model, no paid call, no owner data.
// The scheduler has no test hook that runs a task, so the run is written the way the scheduler writes
// it (the CLI's own builders, scheduled-run-seed.ts) over a session the engine really made.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test --test-concurrency=1 e2e/scheduled-run-open.test.mjs
// Pictures go to $SCHED_OPEN_SHOTS when set (1440 and 900 wide).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, desktopRoot, dispose, expect, launch, openProjectHome, relaunch, send } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.SCHED_OPEN_SHOTS;
const SIZES = [
	[1440, 960],
	[900, 900],
];

async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [x, y]) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(x, y);
		},
		[width, height],
	);
	await w.page.waitForFunction(([x, y]) => window.innerWidth === x && window.innerHeight >= y - 40, [width, height]);
	await w.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}
async function shoot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	for (const [x, y] of SIZES) {
		await size(w, x, y);
		await w.page.waitForTimeout(500); // a picture waits for the transitions to settle
		await w.page.screenshot({ path: join(SHOTS, `${name}-${x}.png`) });
	}
	await size(w, 1440, 960);
}

/** The layout audit: nothing outside the window, no cut-off text, nothing collapsed. */
async function audit(w, selector, label) {
	const found = await w.page.evaluate((sel) => {
		const root = document.querySelector(sel);
		if (!root) return { missing: sel };
		const out = { outside: [], overflow: [], collapsed: [] };
		for (const el of root.querySelectorAll("*")) {
			const r = el.getBoundingClientRect();
			const style = getComputedStyle(el);
			if (style.visibility === "hidden" || style.display === "none") continue;
			if (!r.width || !r.height) {
				if ((el.tagName === "BUTTON" || el.tagName === "DT") && el.textContent?.trim()) out.collapsed.push(`${el.tagName}.${el.className}`.slice(0, 80));
				continue;
			}
			if (r.left < -1 || r.right > window.innerWidth + 1) out.outside.push(`${el.tagName}.${el.className}`.slice(0, 80));
			if (el.children.length === 0 && el.scrollWidth > el.clientWidth + 1 && style.overflow === "visible" && el.textContent?.trim())
				out.overflow.push(`${el.tagName}.${el.className}`.slice(0, 80));
		}
		return out;
	}, selector);
	assert.deepEqual(found, { outside: [], overflow: [], collapsed: [] }, `${label}: ${JSON.stringify(found)}`);
}

const scratchFolders = (w) => readdirSync(join(w.userData, "scratch")).map((name) => join(w.userData, "scratch", name));

/** The id of the one conversation the engine kept under the home's projects folder. */
function sessionIds(w) {
	const found = [];
	const root = join(w.home, "projects");
	for (const slug of readdirSync(root))
		for (const entry of readdirSync(join(root, slug), { withFileTypes: true }))
			if (entry.isDirectory() && /^[0-9a-f-]{8,}$/i.test(entry.name)) found.push(entry.name);
	return found;
}

/** Everything the app saved about its windows and projects steps aside; the chat's folder and the engine's store stay. */
function forgetWindowState(w) {
	const aside = join(w.root, "userdata-aside");
	mkdirSync(aside, { recursive: true });
	for (const name of readdirSync(w.userData)) if (name !== "scratch") renameSync(join(w.userData, name), join(aside, name));
}

function seedTask(w, folder, sessionId) {
	execFileSync(
		process.execPath,
		["--import", "tsx", join(desktopRoot, "e2e/scheduled-run-seed.ts"), w.home, folder, sessionId, w.osHome],
		{
			cwd: join(desktopRoot, "../cli"),
			env: { PATH: process.env.PATH, HOME: w.osHome, NAMZU_NETWORK: "off" },
			stdio: "pipe",
		},
	);
}

const BRIEF = { match: /morning brief for today/i, steps: [{ text: "Here is the morning brief." }] };

test("Open conversation on a run of a task in a chat's own folder opens the conversation, with no folder to add", { timeout: 600000 }, async () => {
	const w = await createWorld({ rules: [BRIEF] });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		const first = w.page;
		// A conversation with no project: its temporary folder is where a task made here would work.
		await first.locator(".composer-project-text").first().click();
		await first.getByRole("button", { name: /Don’t work in a project/ }).click();
		await send(w, "Please write the morning brief for today");
		await expect(first.getByText("Here is the morning brief.", { exact: true })).toBeVisible({ timeout: T });
		const [folder] = scratchFolders(w);
		const [sessionId] = sessionIds(w);
		assert.ok(folder && sessionId, "the chat has a folder and a session");

		// The window forgets the chat (as after it was archived or the app was started afresh).
		await w.app.close();
		forgetWindowState(w);
		seedTask(w, folder, sessionId);
		await relaunch(w);
		const page = w.page;
		await expect(page.getByRole("button", { name: /^Scheduled(, needs you)?$/ }).first()).toBeVisible({ timeout: T });
		await page.getByRole("button", { name: /^Scheduled(, needs you)?$/ }).first().click();
		await expect(page.getByRole("heading", { name: "Scheduled tasks" })).toBeVisible({ timeout: T });
		await page.locator("li.schedule-card", { hasText: "morning-brief" }).click();
		const detail = page.getByRole("region", { name: "morning-brief details" });
		await expect(detail).toBeVisible({ timeout: T });
		await expect(detail.getByText("The morning brief is written.").first()).toBeVisible({ timeout: T });
		await shoot(w, "1-task-with-run");
		await audit(w, "[data-schedule-page]", "task page");

		// Something pressed while the run is still being looked for is where the pane stays.
		await w.app.evaluate(({ ipcMain }) => {
			const open = ipcMain._invokeHandlers.get("namzu:openScheduledRun");
			const held = new Promise((done) => {
				globalThis.__letOpen = done;
			});
			globalThis.__opened = [];
			ipcMain._invokeHandlers.set("namzu:openScheduledRun", async (...args) => {
				globalThis.__opened.push("asked");
				await held;
				const opening = await open(...args);
				globalThis.__opened.push(opening.kind);
				return opening;
			});
		});
		const opened = () => w.app.evaluate(() => globalThis.__opened);
		await detail.getByRole("button", { name: "Open conversation" }).click();
		await expect.poll(opened, { timeout: T }).toEqual(["asked"]);
		await page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
		await w.app.evaluate(() => globalThis.__letOpen());
		await expect.poll(opened, { timeout: T }).toEqual(["asked", "opened"]);
		for (let turn = 0; turn < 3; turn++)
			await page.evaluate(async () => {
				await window.namzu.projects();
				await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
			});
		await expect(page.getByText("Here is the morning brief.", { exact: true })).toHaveCount(0);
		await page.getByRole("button", { name: /^Scheduled(, needs you)?$/ }).first().click();
		await page.locator("li.schedule-card", { hasText: "morning-brief" }).click();
		await expect(detail).toBeVisible({ timeout: T });

		await detail.getByRole("button", { name: "Open conversation" }).click();
		// The run's conversation, with its own history, not a notice asking to add a folder.
		await expect(page.getByText("Here is the morning brief.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(page.getByText(/Add that folder as a project/)).toHaveCount(0);
		await expect(page.getByRole("textbox", { name: "Message Namzu" })).toBeVisible({ timeout: T });
		await shoot(w, "2-run-opened");
		await audit(w, "main", "opened run");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed, allow: [...ALLOWED] });
	}
});

test("a task's folder that is gone says so plainly, with what the run answered still shown", { timeout: 600000 }, async () => {
	const w = await createWorld({ rules: [BRIEF] });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		const first = w.page;
		await first.locator(".composer-project-text").first().click();
		await first.getByRole("button", { name: /Don’t work in a project/ }).click();
		await send(w, "Please write the morning brief for today");
		await expect(first.getByText("Here is the morning brief.", { exact: true })).toBeVisible({ timeout: T });
		const [folder] = scratchFolders(w);
		const [sessionId] = sessionIds(w);
		await w.app.close();
		forgetWindowState(w);
		seedTask(w, folder, sessionId);
		// The chat's own folder is taken away (renamed aside: nothing is deleted).
		renameSync(folder, `${folder}-gone`);
		await relaunch(w);
		const page = w.page;
		await page.getByRole("button", { name: /^Scheduled(, needs you)?$/ }).first().click();
		await page.locator("li.schedule-card", { hasText: "morning-brief" }).click();
		const detail = page.getByRole("region", { name: "morning-brief details" });
		await detail.getByRole("button", { name: "Open conversation" }).click();
		await expect(page.getByText(/not on this computer any more/)).toBeVisible({ timeout: T });
		await expect(page.getByText(/Add that folder as a project/)).toHaveCount(0);
		await expect(detail.getByText("The morning brief is written.").first()).toBeVisible();
		await shoot(w, "3-folder-gone");
		failed = false;
	} finally {
		await dispose(w, { failed, allow: [...ALLOWED] });
	}
});
