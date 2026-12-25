// A project's threads survive a restart: two finished threads are listed as Done after the app is closed
// and opened again, with no new message sent, and one opens to show its result. Scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-threads-relaunch.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, relaunch } from "./harness.mjs";

const T = 90_000;
const rules = [
	{
		match: /two threads for the garden/i,
		steps: [
			{ tool: "start_thread", args: { title: "Weed the beds", prompt: "Weeding thread brief: pull the weeds." } },
			{ tool: "start_thread", args: { title: "Water the herbs", prompt: "Watering thread brief: water the herbs." } },
			{ text: "Started two threads: weeding and watering." },
		],
	},
	{ match: /Weeding thread brief/, steps: [{ tool: "read", args: { path: "beds.txt" } }, { tool: "glob", args: { pattern: "*.txt" } }, { text: "The beds are weeded." }] },
	{ match: /Watering thread brief/, steps: [{ text: "The herbs are watered." }] },
	// The thread's own turn carries the lead's words too, so its rule comes first.
	{
		match: /Notes thread brief/,
		steps: [{ tool: "bash", args: { command: "echo $(printf mulch) > garden-notes.txt" } }, { text: "The notes are written." }],
	},
	{
		match: /one thread that writes notes/i,
		steps: [
			{ tool: "start_thread", args: { title: "Write the notes", prompt: "Notes thread brief: write the notes file." } },
			{ text: "Started one thread: the notes." },
		],
	},
];
// The opened thread as the person reads it, with the figures that depend on the clock left out.
const threadText = async (page) =>
	(await page.locator(".pane-session .subagent-pane").innerText())
		.replace(/\b\d+(?:h|m|s)\b/g, "#")
		.replace(/Just now|\b\d+ (?:minutes?|hours?|days?) ago/g, "#")
		.replace(/[ \t]+/g, " ")
		.replace(/\n+/g, "\n")
		.trim();

const seed = (w) => {
	mkdirSync(w.home, { recursive: true });
	writeFileSync(join(w.home, "config.yaml"), "coordinator:\n  firstTurn: false\n");
};

test("the Threads tab lists a project's finished threads after a restart, and one opens to its result", { timeout: 600_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, seed, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
		await w.page.getByLabel("Project name").fill("Garden");
		await w.page.getByRole("button", { name: "Create project" }).click();
		await expect(w.page.locator("[data-project-group]").first()).toContainText("Garden", { timeout: T });
		const panel = () => w.page.locator("[data-project-threads-panel]");
		await expect(panel()).toBeVisible({ timeout: T });
		const composer = w.page.getByRole("textbox", { name: "Message Namzu" });
		await expect(composer).toBeEnabled({ timeout: T });
		await expect
			.poll(
				async () => {
					await composer.fill("Please run two threads for the garden.");
					return await w.page.getByRole("button", { name: "Send message" }).count();
				},
				{ timeout: T },
			)
			.toBeGreaterThan(0);
		await w.page.getByRole("button", { name: "Send message" }).click();
		// Starting a thread asks no approval of its own.
		await expect(panel().locator('[data-thread-status="done"]')).toHaveCount(2, { timeout: T });
		await expect(w.page.getByRole("region", { name: "Permission to act" })).toHaveCount(0);
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });

		// Read the weeding thread while it is live, to compare with the same thread after a relaunch.
		await panel().locator("[data-thread-id]").filter({ hasText: "Weed the beds" }).getByRole("button", { name: "Open thread Weed the beds" }).click();
		const main = () => w.page.locator(".pane-session .subagent-pane");
		await expect(main().getByText("The beds are weeded.", { exact: false }).first()).toBeVisible({ timeout: T });
		await expect(main().getByRole("button", { name: "Instructions from the project chat", expanded: false })).toBeVisible({ timeout: T });
		await expect(main().locator(".subagent-pane-footer")).toContainText("2 tool calls", { timeout: T });
		const liveCalls = (await main().locator(".subagent-pane-footer").innerText()).match(/\d+ tool calls?/)?.[0];
		const live = await threadText(w.page);

		await relaunch(w);
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(panel()).toBeVisible({ timeout: T });
		await expect(panel().locator('[data-thread-status="done"]')).toHaveCount(2, { timeout: T });
		await expect(panel().locator("[data-threads-empty]")).toHaveCount(0);
		await panel().locator("[data-thread-id]").filter({ hasText: "Weed the beds" }).getByRole("button", { name: "Open thread Weed the beds" }).click();
		await expect(main().getByText("The beds are weeded.", { exact: false }).first()).toBeVisible({ timeout: T });
		// It replays its own transcript: the folded instructions, the step and the totals, as they were live.
		await expect(main().getByRole("button", { name: "Instructions from the project chat", expanded: false })).toBeVisible({ timeout: T });
		await expect(main().locator(".subagent-pane-footer")).toContainText("2 tool calls", { timeout: T });
		// The count read from the saved log is the one the live view showed.
		assert.equal((await main().locator(".subagent-pane-footer").innerText()).match(/\d+ tool calls?/)?.[0], liveCalls);
		assert.equal(await threadText(w.page), live);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("a thread waiting on an approval shows under Needs you and marks the project, and reads as stopped, not done, after a quit", { timeout: 600_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, seed, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
		await w.page.getByLabel("Project name").fill("Garden");
		await w.page.getByRole("button", { name: "Create project" }).click();
		await expect(w.page.locator("[data-project-group]").first()).toContainText("Garden", { timeout: T });
		const panel = () => w.page.locator("[data-project-threads-panel]");
		await expect(panel()).toBeVisible({ timeout: T });
		const composer = w.page.getByRole("textbox", { name: "Message Namzu" });
		await expect(composer).toBeEnabled({ timeout: T });
		await expect
			.poll(
				async () => {
					await composer.fill("Please run one thread that writes notes.");
					return await w.page.getByRole("button", { name: "Send message" }).count();
				},
				{ timeout: T },
			)
			.toBeGreaterThan(0);
		await w.page.getByRole("button", { name: "Send message" }).click();
		// Starting the thread asks nothing; the thread's own command must still ask.

		// The thread asks to write a file: it waits for the person, under "Needs you" at the top of the panel.
		const waiting = panel().locator('[data-thread-group="needs-you"] [data-thread-id]');
		await expect(waiting).toHaveCount(1, { timeout: T });
		await expect(waiting).toHaveAttribute("data-thread-status", "needs-you");
		await expect(waiting).toContainText("Write the notes");
		const groups = await panel().locator("[data-thread-group]").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-thread-group")));
		assert.equal(groups[0], "needs-you", "Needs you is the first group");
		// The project's row in the sidebar carries a small needs-you mark.
		await expect(w.page.locator("[data-project-group]").first().locator("[data-project-needs-you]")).toBeVisible({ timeout: T });
		// Clicking the row brings up the chat, where the approval card can be answered.
		await waiting.getByRole("button", { name: "Open thread Write the notes" }).click();
		await expect(w.page.locator(".pane-session .subagent-pane")).toHaveCount(0);
		await expect(w.page.locator('[data-chat-composer-body][data-approval="true"]')).toBeVisible({ timeout: T });

		// Quit while it waits, and open the project again: the thread was cut off, it is not done.
		await relaunch(w);
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(panel()).toBeVisible({ timeout: T });
		const cut = panel().locator("[data-thread-id]").filter({ hasText: "Write the notes" });
		await expect(cut).toHaveAttribute("data-thread-status", "stopped", { timeout: T });
		await expect(cut).toContainText("Stopped when Namzu closed");
		await expect(panel().locator('[data-thread-status="done"]')).toHaveCount(0);
		await expect(cut.getByRole("button", { name: "Resume Write the notes" })).toBeVisible();
		await expect(panel().locator('[data-thread-group="needs-you"]')).toHaveCount(0);
		// It opens to its brief and what it left, and the project chat says the same: stopped.
		await cut.getByRole("button", { name: "Open thread Write the notes" }).click();
		await expect(w.page.locator(".pane-session .subagent-pane").getByText("Stopped when Namzu closed", { exact: false }).first()).toBeVisible({ timeout: T });
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
