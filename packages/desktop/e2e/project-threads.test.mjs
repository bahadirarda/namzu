// The Overview's Threads and Context tabs, in the real Electron app, the real CLI host and the scripted model.
// The Overview's own first turn is off here (its own test is project-overview.test.mjs), so an empty Overview
// shows the written greeting and offers starters, with an empty Threads tab. Asked for three pieces of work it
// starts three threads; the tab lists them by state with their step, time and actions; one opens in the
// side panel, one is stopped; the project's row says how many run; the Context tab shows the project with
// no folder, then with one given from the tab. Pictures at 1280 and 900, light and dark.
// Pictures (opt in): THREADS_SHOTS=<folder>.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-threads.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, picture, pictureDir, relaunch, repoRoot, send } from "./harness.mjs";

const T = 90_000;
const SHOTS = pictureDir(process.env.THREADS_SHOTS, resolve(repoRoot, "e2e-pictures/project-threads"));

const settled = (w) =>
	w.page.evaluate(async () => {
		const ending = document
			.getAnimations()
			.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
		await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	});
const shot = async (w, name) => {
	await settled(w);
	await picture(w.page, { path: join(SHOTS, `${name}.png`) });
};
async function resize(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, size) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(size.width, size.height);
		},
		{ width, height },
	);
	await expect.poll(() => w.page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(width);
}
async function setAppearance(w, value) {
	await w.page.evaluate((next) => {
		localStorage.setItem("namzu.appearance", next);
		window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: next }));
	}, value);
	await expect(w.page.locator("html")).toHaveClass(value === "dark" ? /dark/ : /^(?!.*dark)/);
}
const pick = (w, folder) =>
	w.app.evaluate((_e, path) => {
		globalThis.__e2eDialog.open = [path];
	}, folder);

async function createFolderless(w, name) {
	await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
	await expect(w.page.locator(".new-project-dialog")).toBeVisible({ timeout: T });
	await w.page.getByLabel("Project name").fill(name);
	await w.page.getByRole("button", { name: "Create project" }).click();
	await expect(w.page.locator("[data-project-group]").first()).toContainText(name, { timeout: T });
}

/** The teams the engine keeps while the Overview is open, as written to disk. */
function teams(w) {
	const root = join(w.home, "teams");
	if (!existsSync(root)) return [];
	return readdirSync(root)
		.map((name) => join(root, name, "config.json"))
		.filter((file) => existsSync(file))
		.map((file) => JSON.parse(readFileSync(file, "utf8")));
}

const rules = [
	{
		match: /three threads for the garden/i,
		steps: [
			{ tool: "start_thread", args: { title: "Weed the beds", prompt: "Weeding thread brief: pull the weeds from the front beds." } },
			{ tool: "start_thread", args: { title: "Water the herbs", prompt: "Watering thread brief: water the herbs on the sill." } },
			{ tool: "start_thread", args: { title: "Compost the clippings", prompt: "Compost thread brief: turn the compost heap." } },
			{ text: "Started three threads: weeding, watering and composting." },
		],
	},
	{ match: /Weeding thread brief/, steps: [{ text: "The beds are weeded." }] },
	{ match: /Watering thread brief/, steps: [{ text: "The herbs are watered." }] },
	{ match: /Compost thread brief/, steps: [{ hold: "compost", text: "The heap is turned." }] },
];

// The Overview is on by default; this flow looks at the written greeting, so the first turn is switched off.
const seedOn = (w) => {
	mkdirSync(w.home, { recursive: true });
	writeFileSync(join(w.home, "config.yaml"), "coordinator:\n  firstTurn: false\n");
};

const wide = (w) => w.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("the Overview greets, starts three threads, lists them, opens one, stops one, and shows the project's context", { timeout: 600_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, seed: seedOn, env: { NAMZU_NETWORK: "off" } });
	const field = join(w.root, "field");
	mkdirSync(field, { recursive: true });
	let failed = true;
	try {
		await launch(w);
		await createFolderless(w, "Garden");
		const group = w.page.locator("[data-project-group]").first();
		// A project made in the app opens on its own chat, with its panel beside it: no Overview row, no click.
		await expect(group.getByRole("button", { name: "Overview", exact: true })).toHaveCount(0);
		await expect(w.page.locator("[data-project-welcome]")).toBeVisible({ timeout: T });
		await expect(w.page.locator("[data-project-threads-panel]")).toBeVisible({ timeout: T });
		const panel = w.page.locator("[data-project-threads-panel]");
		const composer = w.page.getByRole("textbox", { name: "Message Namzu" });
		await expect(composer).toBeEnabled({ timeout: T });

		// Mockup 1: a greeting, starters, a folder chip that says there is none, and an empty Threads tab.
		await expect(w.page.locator("[data-project-welcome]")).toContainText("Welcome to Garden");
		await expect(w.page.locator("[data-project-welcome]")).toContainText("run in parallel as threads");
		await expect(w.page.getByRole("button", { name: "Research a topic" })).toBeVisible();
		assert.equal(await w.page.locator("[data-overview-folder-chip]").count(), 0, "a project's header has no folder chip");
		// Folders are listed in Project settings, Environment alone: the Context tab holds the project's own files.
		await w.page.getByRole("tab", { name: "Context" }).click();
		await expect(w.page.locator("[data-project-context][data-project-files]")).toContainText("All files", { timeout: T });
		await expect(w.page.locator("[data-context-no-folder]")).toHaveCount(0);
		await w.page.getByRole("tab", { name: "Threads" }).click();
		await expect(panel.locator("[data-threads-empty]")).toContainText("No threads yet. Ask for some work and it will show up here.", { timeout: T });
		// The header's icon buttons are one group at the right edge, the standard 4 apart, level with the tabs.
		const head = await w.page.evaluate(() => {
			const box = (el) => {
				const r = el.getBoundingClientRect();
				return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
			};
			const root = document.querySelector("[data-project-threads-panel]");
			return {
				panel: box(root),
				tab: box(root.querySelector('[role="tab"]')),
				close: box(root.querySelector('[aria-label="Close the project panel"]')),
				expand: root.querySelector('[aria-label^="Make the project panel"]')
					? box(root.querySelector('[aria-label^="Make the project panel"]'))
					: undefined,
			};
		});
		assert.ok(head.panel.right - head.close.right <= 12, `the close button sits at the right edge: ${JSON.stringify(head)}`);
		const mid = (b) => (b.top + b.bottom) / 2;
		assert.ok(Math.abs(mid(head.close) - mid(head.tab)) <= 1, `the close button is level with the tabs: ${JSON.stringify(head)}`);
		if (head.expand) {
			assert.equal(Math.round(head.close.left - head.expand.right), 4, `the expand button touches the close button's 4px gap: ${JSON.stringify(head)}`);
			assert.ok(Math.abs(mid(head.expand) - mid(head.close)) <= 1, "the two buttons share a line");
		}
		await shot(w, "1-empty-overview");

		// Three pieces of work, three threads. Starting a thread asks no approval of its own.
		await expect
			.poll(
				async () => {
					await composer.fill("Please run three threads for the garden.");
					return await w.page.getByRole("button", { name: "Send message" }).count();
				},
				{ timeout: T },
			)
			.toBeGreaterThan(0);
		await w.page.getByRole("button", { name: "Send message" }).click();
		await expect(w.page.getByText("Started three threads: weeding, watering and composting.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("region", { name: "Permission to act" })).toHaveCount(0);

		// The Threads tab lists them: the held one is working, the other two are done.
		await expect(panel.locator("[data-thread-id]")).toHaveCount(3, { timeout: T });
		const card = (title) => panel.locator("[data-thread-id]").filter({ hasText: title });
		await expect(card("Compost the clippings")).toHaveAttribute("data-thread-status", "working", { timeout: T });
		await expect(card("Weed the beds")).toHaveAttribute("data-thread-status", "done", { timeout: T });
		await expect(card("Water the herbs")).toHaveAttribute("data-thread-status", "done", { timeout: T });
		await expect(panel.locator('[data-thread-group="working"]')).toContainText("Working · 1");
		await expect(panel.locator('[data-thread-group="done"]')).toContainText("Done · 2");
		await expect(panel.locator("[data-threads-foot]")).toHaveText("1 running");
		// The project's row carries the running mark.
		await expect(group.locator("[data-project-running]")).toHaveAttribute("title", "A thread is running", { timeout: T });
		await shot(w, "2-three-threads");

		// A thread opens beside the project chat, in the panel's place, with its own transcript and a way back.
		await card("Weed the beds").getByRole("button", { name: "Open thread Weed the beds" }).click();
		const thread = w.page.locator(".pane-session .subagent-pane");
		await thread.getByRole("button", { name: "Instructions from the project chat" }).click({ timeout: T });
		await expect(thread.getByText("Weeding thread brief", { exact: false }).first()).toBeVisible({ timeout: T });
		await expect(panel).toHaveCount(0);
		// The project chat stays on screen left of the thread, which does not run over it.
		await expect(composer).toBeVisible();
		const chat = await composer.boundingBox();
		const beside = await thread.boundingBox();
		assert.ok(chat.x + chat.width <= beside.x + 1, `the chat (right ${chat.x + chat.width}) stays left of the thread (left ${beside.x})`);
		// Threads never enter the sidebar.
		await expect(w.page.locator("aside.sidebar").getByText("Weed the beds")).toHaveCount(0);
		await shot(w, "3-thread-open");
		await thread.getByRole("button", { name: "Back", exact: true }).click();
		await expect(thread).toHaveCount(0);
		await expect(w.page.getByText("Started three threads: weeding, watering and composting.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(panel).toBeVisible({ timeout: T });

		// Stopping the working one ends it: it moves to Done as Stopped and the count drops.
		await card("Compost the clippings").getByRole("button", { name: "Stop Compost the clippings" }).click();
		await expect(card("Compost the clippings")).toHaveAttribute("data-thread-status", "stopped", { timeout: T });
		await expect(panel.locator("[data-threads-foot]")).toHaveText("0 running", { timeout: T });
		await expect(group.locator("[data-project-running]")).toHaveCount(0, { timeout: T });
		w.model.release("compost");

		// Context, with no folder: the instructions, the project's own files and the memory, and no folder list.
		await panel.getByRole("tab", { name: "Context" }).click();
		const context = panel.locator("[data-project-context]");
		await expect(context.locator("[data-context-card='instructions']")).toBeVisible({ timeout: T });
		await expect(context.locator("[data-context-card='memory']")).toContainText("notes", { timeout: T });
		await expect(context).toContainText("All files");
		await expect(context.getByRole("button", { name: "Give access to a folder" })).toHaveCount(0);
		await shot(w, "4-context-no-folder");

		// A folder is given in Project settings, Environment, with its consent, and listed there.
		await group.getByRole("button", { name: /^Open / }).first().click({ button: "right" });
		await w.page.getByRole("menuitem", { name: "Edit", exact: true }).click();
		const settings = w.page.locator("[data-project-settings]");
		await settings.getByRole("navigation", { name: "Project settings sections" }).getByRole("button", { name: "Environment" }).click();
		await expect(settings.locator("[data-project-folders-empty]")).toHaveText("No folder yet.", { timeout: T });
		await pick(w, field);
		await settings.getByRole("button", { name: "Give access to a folder" }).click();
		const consent = w.page.getByRole("dialog", { name: "Give this project access to a folder?" });
		await expect(consent).toBeVisible({ timeout: T });
		await consent.getByRole("button", { name: "Give access" }).click();
		await expect(settings.locator(".project-folders li").first()).toContainText("field", { timeout: T });
		await w.page.keyboard.press("Escape");
		await expect(settings).toHaveCount(0, { timeout: T });
		// The project chat shows the folder nowhere: no chip in its header, no list in its Context tab.
		assert.equal(await w.page.locator("[data-overview-folder-chip]").count(), 0);
		await expect(context.locator(".context-folders")).toHaveCount(0);
		await shot(w, "5-context-folder");

		for (const width of [1280, 900]) {
			await resize(w, width, 820);
			for (const scheme of ["dark", "light"]) {
				await setAppearance(w, scheme);
				await panel.getByRole("tab", { name: "Threads" }).click();
				await settled(w);
				assert.ok((await wide(w)) <= 0, `nothing scrolls sideways at ${width}px`);
				await shot(w, `threads-${width}-${scheme}`);
				await panel.getByRole("tab", { name: "Context" }).click();
				await settled(w);
				assert.ok((await wide(w)) <= 0, `nothing scrolls sideways at ${width}px`);
				await shot(w, `context-${width}-${scheme}`);
			}
		}
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("with the setting off there is no panel, no greeting and no folder chip in the header", { timeout: 300_000 }, async () => {
	const off = (world) => {
		mkdirSync(world.home, { recursive: true });
		writeFileSync(join(world.home, "config.yaml"), "coordinator:\n  enabled: false\n");
	};
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, seed: off, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await createFolderless(w, "Garden");
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(w.page.locator("[data-composer-heading]")).toHaveText("What’s next in Garden?", { timeout: T });
		await settled(w);
		assert.equal(await w.page.locator("[data-project-threads-panel]").count(), 0);
		assert.equal(await w.page.locator("[data-project-welcome]").count(), 0);
		assert.equal(await w.page.locator("[data-overview-folder-chip]").count(), 0);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
