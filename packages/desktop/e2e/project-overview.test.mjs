// The project Overview and its threads, in the real Electron app, the real CLI host and the scripted model.
// "Project overview and threads" is on unless the config says otherwise, so a project has a pinned Overview
// row; opening it makes the project's one Overview conversation, which starts two threads through the
// scripted model. Both are teammates of the Overview and carry the project's id. A project made in the app
// opens on its Overview, which writes its own first message (looking at the folder with a short tool list and
// starting nothing); when that turn fails or is off the written greeting and the starters stay.
// With the setting off the row is not there.
// Pictures (opt in): OVERVIEW_SHOTS=<folder>.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-overview.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, picture, pictureDir, relaunch, repoRoot, send } from "./harness.mjs";

const T = 90_000;
const SHOTS = pictureDir(process.env.OVERVIEW_SHOTS, resolve(repoRoot, "research/project-overview"));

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
const records = (w) => JSON.parse(readFileSync(join(w.userData, "project-records.json"), "utf8"));

async function createFolderless(w, name) {
	await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
	await expect(w.page.locator(".new-project-page")).toBeVisible({ timeout: T });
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

/** What the Overview's own first turn is answered with, and the tools it may be offered (never one that starts, edits or runs). */
const FIRST_TURN = /opening of the project chat of the project/;
const FIRST_REPLY =
	"Welcome to Garden. It is an empty folder, so there is nothing to read yet. I can take one piece of work or a whole list and run them as threads side by side, and report back. You can also give me instructions for the project or set up scheduled tasks. What do you want to build?";

const rules = [
	{ match: FIRST_TURN, steps: [{ text: FIRST_REPLY }] },
	{
		match: /two threads for the garden/i,
		steps: [
			{ tool: "start_thread", args: { title: "Weed the beds", prompt: "Weeding thread brief: pull the weeds from the front beds." } },
			{ tool: "start_thread", args: { title: "Water the herbs", prompt: "Watering thread brief: water the herbs on the sill." } },
			{ tool: "list_threads", args: {} },
			{ text: "Started two threads: weeding and watering." },
		],
	},
	{ match: /Weeding thread brief/, steps: [{ text: "The beds are weeded." }] },
	{ match: /Watering thread brief/, steps: [{ text: "The herbs are watered." }] },
];

const seed = (yaml) => (w) => {
	mkdirSync(w.home, { recursive: true });
	writeFileSync(join(w.home, "config.yaml"), yaml);
};
const seedOff = seed("coordinator:\n  enabled: false\n");
const seedNoFirstTurn = seed("coordinator:\n  firstTurn: false\n");

/** The requests the scripted model got for the Overview's first turn: the ones that carry its prompt before the conversation has any reply of its own. */
const textOf = (content) => (typeof content === "string" ? content : JSON.stringify(content));
const firstTurnRequests = (w) =>
	w.model.requests.filter((request) => {
		const messages = request.messages ?? [];
		return (
			messages.some((message) => message.role === "user" && FIRST_TURN.test(textOf(message.content))) &&
			!messages.some((message) => message.role === "assistant")
		);
	});

/** A layout audit of what is on screen now: nothing scrolls sideways, nothing sticks out of the window, no two boxes of the screen overlap, no label is cut. */
async function audit(w, label, { sidebar = true } = {}) {
	const problems = await w.page.evaluate((withSidebar) => {
		const out = [];
		const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
		if (wide > 0) out.push(`page scrolls sideways by ${wide}px`);
		const named = ["[data-project-threads-panel]", "[data-composer-dock]", "[data-overview-greeting]", ...(withSidebar ? [".sidebar-project-heading"] : [])];
		const boxes = [];
		for (const selector of named) {
			for (const el of document.querySelectorAll(selector)) {
				const r = el.getBoundingClientRect();
				if (r.width === 0 || r.height === 0) continue;
				if (r.left < -1 || r.right > window.innerWidth + 1) out.push(`${selector} leaves the window (${Math.round(r.left)}..${Math.round(r.right)} of ${window.innerWidth})`);
				boxes.push({ selector, r });
			}
		}
		for (let i = 0; i < boxes.length; i++)
			for (let j = i + 1; j < boxes.length; j++) {
				const a = boxes[i].r;
				const b = boxes[j].r;
				const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
				const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
				const nested = (x, y) => x.left >= y.left - 1 && x.right <= y.right + 1 && x.top >= y.top - 1 && x.bottom <= y.bottom + 1;
				if (across > 2 && down > 2 && !nested(a, b) && !nested(b, a)) out.push(`${boxes[i].selector} overlaps ${boxes[j].selector}`);
			}
		for (const el of document.querySelectorAll(".starter-actions button, [data-thread-id], .sidebar-project-heading button, [role=tab]")) {
			const r = el.getBoundingClientRect();
			if (r.width === 0 || r.height === 0) continue;
			if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === "hidden" && !el.querySelector("span, p")) out.push(`${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30)} is cut off`);
		}
		return out;
	}, sidebar);
	assert.deepEqual(problems, [], `layout audit ${label}`);
}

test("by default the Overview starts two threads that are teammates carrying the project id", { timeout: 400_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await resize(w, 1280, 800);
		await createFolderless(w, "Garden");
		const project = records(w).projects[0];
		const group = w.page.locator("[data-project-group]").first();
		// A project made in the app opens on its own chat, which greets before anyone types. The chat is not a
		// row of the sidebar: nothing in the project's group is called Overview, and the tab carries its name.
		await expect(w.page.getByRole("button", { name: "Actions for Garden" })).toBeVisible({ timeout: T });
		// The header of a project is its icon tile, its name, the project actions and the settings gear: no
		// folder chip, no second name, no conversation menu.
		const bar = w.page.locator(".conversation-bar");
		await expect(bar.locator("[data-project-header-tile]")).toBeVisible();
		await expect(bar.locator("[data-conversation-title]")).toHaveText("Garden");
		assert.equal(await bar.locator("[data-project-label]").count(), 0, "the project name is not said twice");
		assert.equal(await bar.locator("[data-overview-folder-chip]").count(), 0, "no folder chip in a project's header");
		assert.equal(await bar.getByRole("button", { name: "More options for Garden" }).count(), 0);
		await expect(bar.getByRole("button", { name: "Project settings" })).toBeVisible();
		await expect(group.getByRole("button", { name: "Overview", exact: true })).toHaveCount(0);
		assert.equal(await w.page.locator(".sidebar-overview-list").count(), 0);
		await expect(w.page.getByText(FIRST_REPLY, { exact: true })).toBeVisible({ timeout: T });
		const panel = w.page.locator("[data-project-threads-panel]");
		await expect(panel.locator("[data-threads-empty]")).toContainText("No threads yet", { timeout: T });
		await shot(w, "project-chat-1280");
		await audit(w, "first reply 1280");
		// The first turn looked at the folder with its short tool list and started nothing.
		const first = firstTurnRequests(w);
		assert.equal(first.length, 1, "the first turn asked the model once");
		const offered = (first[0].tools ?? []).map((tool) => tool.function?.name);
		// A project with no folder has nothing to look at: its first turn has no file tool, only the memory note.
		assert.ok(offered.every((name) => name === "save_memory"), `no file tool in a folderless first turn: ${offered}`);
		assert.equal(teams(w).length, 0, "no thread was started");
		await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: T });
		await settled(w);
		// The box may be redrawn once as the new conversation takes over: type again until the send button is there.
		await expect
			.poll(
				async () => {
					await w.page.getByRole("textbox", { name: "Message Namzu" }).fill("Please run two threads for the garden.");
					return await w.page.getByRole("button", { name: "Send message" }).count();
				},
				{ timeout: T },
			)
			.toBeGreaterThan(0);
		await w.page.getByRole("button", { name: "Send message" }).click();
		// Starting a thread asks like any action; one "Allow for this conversation" covers both threads.
		await w.page.getByRole("button", { name: "Allow for this conversation" }).click({ timeout: T });
		await expect(w.page.getByText("Started two threads: weeding and watering.", { exact: true }).first()).toBeVisible({ timeout: T });
		// Both threads are teammates of the Overview, and the team carries the project's id.
		await expect
			.poll(() => teams(w).flatMap((team) => team.members.map((member) => member.name)).sort(), { timeout: T })
			.toEqual(["water-the-herbs", "weed-the-beds"]);
		const [team] = teams(w);
		assert.equal(team.project, project.id);
		// The chat is one conversation of the project and has no row of its own, and no second one appears.
		assert.equal(await group.getByRole("button", { name: "Overview", exact: true }).count(), 0);
		assert.equal(firstTurnRequests(w).length, 1, "the first turn was not asked for again");
		await expect(panel.locator("[data-thread-id]")).toHaveCount(2, { timeout: T });
		for (const width of [1280, 760]) {
			await resize(w, width, 800);
			for (const scheme of ["dark", "light"]) {
				await setAppearance(w, scheme);
				await settled(w);
				// A narrow window keeps the sidebar behind its button; it is looked at open, below.
				await audit(w, `two threads ${width} ${scheme}`, { sidebar: width >= 900 });
				await shot(w, `overview-${width}-${scheme}`);
				if (await panel.isVisible()) {
					await panel.getByRole("tab", { name: "Threads" }).click();
					await expect(panel.locator("[data-thread-id]")).toHaveCount(2);
					await settled(w);
					await audit(w, `threads tab ${width} ${scheme}`, { sidebar: width >= 900 });
					await shot(w, `threads-${width}-${scheme}`);
					await panel.getByRole("tab", { name: "Context" }).click();
					await settled(w);
					await audit(w, `context tab ${width} ${scheme}`, { sidebar: width >= 900 });
					await shot(w, `context-${width}-${scheme}`);
					await panel.getByRole("tab", { name: "Threads" }).click();
				}
			}
		}
		// The sidebar with the project row, at the narrow width where it opens over the page.
		await resize(w, 760, 800);
		await w.page.getByRole("button", { name: "Toggle sidebar" }).click();
		await expect
			.poll(() => group.locator(".sidebar-project-name").evaluate((el) => el.getBoundingClientRect().left), { timeout: T })
			.toBeGreaterThanOrEqual(0);
		await settled(w);
		await audit(w, "sidebar open 760");
		await shot(w, "sidebar-760");
		await w.page.getByRole("button", { name: "Close sidebar" }).first().click();
		await resize(w, 1280, 800);
		await setAppearance(w, "dark");
		// After a restart the same chat is found, with its panel and its threads: a project never has two.
		await relaunch(w);
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(w.page.locator("[data-project-threads-panel]")).toBeVisible({ timeout: T });
		await expect(w.page.locator("[data-project-group]").first().getByRole("button", { name: "Overview", exact: true })).toHaveCount(0);
		assert.equal(records(w).projects.length, 1);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("a project made in the app opens on its Overview, which greets first and keeps the starters", { timeout: 300_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await createFolderless(w, "Garden");
		await expect(w.page.getByText(FIRST_REPLY, { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.locator("[data-project-threads-panel] [data-threads-empty]")).toContainText("No threads yet", { timeout: T });
		// The starters stay as a strip above the box and only fill it.
		const starter = w.page.getByRole("button", { name: "Research a topic" });
		await expect(starter).toBeVisible({ timeout: T });
		await starter.click();
		await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toHaveValue("Research a topic. ");
		assert.equal(w.model.requests.length, firstTurnRequests(w).length, "a starter sends nothing");
		await shot(w, "first-reply-starters");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("when the first turn fails the written greeting and the starters stay and nothing else is said", { timeout: 300_000 }, async () => {
	const failing = [{ match: FIRST_TURN, steps: [{ status: 400, body: '{"error":{"message":"Synthetic refusal","type":"invalid_request_error"}}' }] }];
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules: failing, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await createFolderless(w, "Garden");
		await expect.poll(() => firstTurnRequests(w).length, { timeout: T }).toBeGreaterThan(0);
		await expect(w.page.locator("[data-overview-greeting]")).toContainText("Give me one thing or a whole list", { timeout: T });
		await expect(w.page.getByRole("button", { name: "Research a topic" })).toBeVisible({ timeout: T });
		await settled(w);
		assert.equal(await w.page.getByText(/couldn.t finish|Synthetic refusal/i).count(), 0, "no error is shown");
		assert.equal(await w.page.getByRole("alert").count(), 0, "no alert is shown");
		await shot(w, "first-turn-failed");
		await audit(w, "failed first turn");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("with the first turn off the Overview opens on the written greeting and the model is not asked", { timeout: 300_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, seed: seedNoFirstTurn, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await createFolderless(w, "Garden");
		await expect(w.page.locator("[data-overview-greeting]")).toContainText("Give me one thing or a whole list", { timeout: T });
		const box = w.page.getByRole("textbox", { name: "Message Namzu" });
		await expect(box).toBeEnabled({ timeout: T });
		await expect
			.poll(
				async () => {
					await box.fill("Hello there");
					return await w.page.getByRole("button", { name: "Send message" }).count();
				},
				{ timeout: T },
			)
			.toBeGreaterThan(0);
		await w.page.getByRole("button", { name: "Send message" }).click();
		await expect(w.page.getByText("Scripted default reply.", { exact: true }).first()).toBeVisible({ timeout: T });
		assert.equal(firstTurnRequests(w).length, 0, "the first turn never asked the model");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("with the setting off there is no Overview row and the list is the ordinary one", { timeout: 300_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, seed: seedOff, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await createFolderless(w, "Garden");
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(w.page.getByRole("heading", { name: "What should we work on in Garden?" })).toBeVisible({ timeout: T });
		await settled(w);
		assert.equal(await w.page.locator("[data-project-group]").first().getByRole("button", { name: "Overview", exact: true }).count(), 0);
		assert.equal(await w.page.locator(".sidebar-overview-list").count(), 0);
		assert.equal(firstTurnRequests(w).length, 0);
		await shot(w, "setting-off");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
