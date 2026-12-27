// The project Overview and its threads, in the real Electron app, the real CLI host and the scripted model.
// "Project overview and threads" is on unless the config says otherwise, so a project has a pinned Overview
// row; opening it makes the project's one Overview conversation, which starts two threads through the
// scripted model. Both are teammates of the Overview and carry the project's id. A project made in the app
// opens on its chat, which starts with a written welcome card the app shows itself (no model turn, no step
// rows, nothing saved as a message) and keeps the starters under it.
// With the setting off the row is not there.
// Pictures (opt in): OVERVIEW_SHOTS=<folder>.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-overview.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, picture, pictureDir, relaunch, repoRoot, send } from "./harness.mjs";

const T = 90_000;
const SHOTS = pictureDir(process.env.OVERVIEW_SHOTS, resolve(repoRoot, "e2e-pictures/project-overview"));

// Waits for the animations that are running and for those that start as a result: a new window size
// begins the width transition of the panel a frame or more after the size itself has changed.
const settled = (w) =>
	w.page.evaluate(async () => {
		for (;;) {
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			const ending = document
				.getAnimations()
				.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity && a.playState !== "finished");
			if (ending.length === 0) return;
			await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
		}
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

/** What the Overview's own first turn is answered with, and the tools it may be offered (never one that starts, edits or runs). */
const FIRST_TURN = /opening of the project chat of the project/;
const WELCOME = "[data-project-welcome]";

const rules = [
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
		const named = ["[data-project-threads-panel]", "[data-composer-dock]", "[data-project-welcome]", ...(withSidebar ? [".sidebar-project-heading"] : [])];
		const boxes = [];
		// With no room to dock, the project panel is a card over the chat that the person closes: by design it
		// covers what is under it, so it is not held against the chat's own text.
		const floating = document.querySelector('.pane-session[data-mode="card"]');
		for (const selector of named) {
			if (floating && selector === "[data-project-threads-panel]") continue;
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
				const at = (r) => `${Math.round(r.left)}..${Math.round(r.right)} x ${Math.round(r.top)}..${Math.round(r.bottom)}`;
				if (across > 2 && down > 2 && !nested(a, b) && !nested(b, a)) out.push(`${boxes[i].selector} (${at(a)}) overlaps ${boxes[j].selector} (${at(b)})`);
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
		// The header of a project is its icon tile, its name and the project actions: no folder chip, no second
		// name, no conversation menu, and no settings gear (Project settings is in the project's own menus).
		const bar = w.page.locator(".conversation-bar");
		await expect(bar.locator("[data-project-header-tile]")).toBeVisible();
		await expect(bar.locator("[data-conversation-title]")).toHaveText("Garden");
		assert.equal(await bar.locator("[data-project-label]").count(), 0, "the project name is not said twice");
		assert.equal(await bar.locator("[data-overview-folder-chip]").count(), 0, "no folder chip in a project's header");
		assert.equal(await bar.getByRole("button", { name: "More options for Garden" }).count(), 0);
		assert.equal(await bar.getByRole("button", { name: "Project settings" }).count(), 0, "no gear in the header");
		await expect(group.getByRole("button", { name: "Overview", exact: true })).toHaveCount(0);
		assert.equal(await w.page.locator(".sidebar-overview-list").count(), 0);
		await expect(w.page.locator(WELCOME)).toContainText("Welcome to Garden", { timeout: T });
		assert.equal(await w.page.locator(WELCOME).count(), 1, "one welcome card");
		const panel = w.page.locator("[data-project-threads-panel]");
		await expect(panel.locator("[data-threads-empty]")).toContainText("No threads yet", { timeout: T });
		await shot(w, "project-chat-1280");
		await audit(w, "first reply 1280");
		// The welcome is written by the app: the model was not asked for anything, and no step row is shown.
		assert.equal(w.model.requests.length, 0, "no model turn at creation");
		assert.equal(await w.page.locator(".tool-list, [data-tool-row], .turn-activity").count(), 0, "no step rows");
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
		// Starting a thread asks no approval of its own.
		await expect(w.page.getByText("Started two threads: weeding and watering.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("region", { name: "Permission to act" })).toHaveCount(0);
		// Both threads are teammates of the Overview, and the team carries the project's id.
		await expect
			.poll(() => teams(w).flatMap((team) => team.members.map((member) => member.name)).sort(), { timeout: T })
			.toEqual(["water-the-herbs", "weed-the-beds"]);
		const [team] = teams(w);
		assert.equal(team.project, project.id);
		// The chat is one conversation of the project and has no row of its own, and no second one appears.
		assert.equal(await group.getByRole("button", { name: "Overview", exact: true }).count(), 0);
		assert.equal(firstTurnRequests(w).length, 0, "the model was never asked for a first message");
		await expect(w.page.locator(WELCOME)).toBeVisible();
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

test("a project made in the app opens on a written welcome card and keeps the starters under it", { timeout: 300_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await createFolderless(w, "Garden");
		await expect(w.page.locator(WELCOME)).toContainText("Welcome to Garden", { timeout: T });
		await expect(w.page.locator(WELCOME)).toContainText("Context tab");
		assert.equal(await w.page.locator("[data-project-welcome-goal]").count(), 0, "no goal, no goal line");
		await expect(w.page.locator("[data-project-threads-panel] [data-threads-empty]")).toContainText("No threads yet", { timeout: T });
		// The starters stay as a strip above the box and only fill it.
		const starter = w.page.getByRole("button", { name: "Research a topic" });
		await expect(starter).toBeVisible({ timeout: T });
		await starter.click();
		await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toHaveValue("Research a topic. ");
		assert.equal(w.model.requests.length, 0, "a starter sends nothing, and nothing was sent before it");
		await shot(w, "welcome-starters");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("the welcome card shows the goal on one line, stays at the top after a message and a relaunch, and is not the transcript", { timeout: 400_000 }, async () => {
	const GOAL = "Cut the p95 latency of the public API in half before the end of the quarter, without raising the bill.";
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await resize(w, 1280, 800);
		await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
		await expect(w.page.locator(".new-project-dialog")).toBeVisible({ timeout: T });
		await w.page.getByLabel("Project name").fill("API Performance");
		await w.page.locator("#new-project-brief").fill(GOAL);
		await w.page.getByRole("button", { name: "Create project" }).click();
		await expect(w.page.locator(WELCOME)).toContainText("Welcome to API Performance", { timeout: T });
		await expect(w.page.locator("[data-project-welcome-goal]")).toContainText(GOAL, { timeout: T });
		assert.equal(w.model.requests.length, 0, "no model turn at creation");
		await settled(w);
		await shot(w, "welcome-1280");
		await audit(w, "welcome 1280");
		await resize(w, 760, 800);
		await settled(w);
		await shot(w, "welcome-760");
		await audit(w, "welcome 760", { sidebar: false });
		await resize(w, 1280, 800);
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
		// The card is not a message the model was given.
		for (const request of w.model.requests) assert.ok(!/Welcome to API Performance/.test(JSON.stringify(request.messages ?? [])), "the card is not sent to the model");
		const transcript = () => w.page.locator(".conversation-body").innerText();
		const cardFirst = () =>
			w.page.evaluate(() => {
				const card = document.querySelector("[data-project-welcome]");
				const reply = [...document.querySelectorAll("[data-message-role]")].find((el) => !el.matches("[data-project-welcome]"));
				return Boolean(card && reply && card.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING);
			});
		assert.equal(await cardFirst(), true, "the card is above the messages");
		await settled(w);
		await shot(w, "welcome-after-message-1280");
		await audit(w, "welcome after a message 1280");
		await resize(w, 760, 800);
		await settled(w);
		await shot(w, "welcome-after-message-760");
		await audit(w, "welcome after a message 760", { sidebar: false });
		// With the panel closed the whole chat is in view.
		await w.page.getByRole("button", { name: "Close the project panel" }).click();
		await expect(w.page.locator("[data-project-threads-panel]")).toHaveCount(0);
		await settled(w);
		await shot(w, "welcome-after-message-760-panel-closed");
		await audit(w, "welcome after a message 760, panel closed", { sidebar: false });
		await resize(w, 1280, 800);
		// What a screen reader is told when a reply ends is spoken once, not kept: it is not part of the transcript.
		const said = async () => (await transcript()).replace(/\s+/g, " ").replace(/ Namzu finished replying\./g, "");
		const before = await said();
		await relaunch(w);
		await w.page.getByRole("button", { name: /^Open API Performance/ }).first().click();
		await expect(w.page.locator(WELCOME)).toContainText("Welcome to API Performance", { timeout: T });
		await expect(w.page.getByText("Scripted default reply.", { exact: true }).first()).toBeVisible({ timeout: T });
		assert.equal(await w.page.locator(WELCOME).count(), 1, "one card after the relaunch");
		assert.equal(await cardFirst(), true, "the card is still above the messages");
		assert.equal(await said(), before, "the transcript is the same after the relaunch");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("with the first turn off the chat still opens on the welcome card and the model is not asked", { timeout: 300_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, seed: seedNoFirstTurn, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await createFolderless(w, "Garden");
		await expect(w.page.locator(WELCOME)).toContainText("Welcome to Garden", { timeout: T });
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
		await expect(w.page.locator("[data-composer-heading]")).toHaveText("What’s next in Garden?", { timeout: T });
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
