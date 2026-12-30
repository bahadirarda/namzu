// A report from a thread to the project chat is never refused and never lost because of what the window
// shows. Two threads run; one is opened in the main area while the other sends its report to the lead;
// back in the project chat the report has been read and answered. Scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-lead-report.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, launch, relaunch } from "./harness.mjs";

const T = 90_000;
const HOLD = resolve(dirname(fileURLToPath(import.meta.url)), "hold-ready.cjs");
const rules = [
	{
		match: /two threads for the poems/i,
		steps: [
			{ tool: "start_thread", args: { title: "Herb poem", prompt: "Herb brief: write a poem about herbs." } },
			{ tool: "start_thread", args: { title: "Vegetable list", prompt: "Vegetable brief: list five vegetables." } },
			{ text: "Started two threads: a poem and a list." },
		],
	},
	{
		match: /Herb brief/,
		steps: [
			{ hold: "poem", tool: "send_message", args: { to: "lead", summary: "herb poem", message: "REPORT-HERB-READY: the herb poem is written." } },
			{ text: "Sent the poem." },
		],
	},
	{ match: /Vegetable brief/, steps: [{ text: "The list is written." }] },
	{ match: /REPORT-HERB-READY/, steps: [{ text: "Herb report received." }] },
];

// What the chat shows, turn by turn, with the figures that depend on the clock left out: a replay after a
// relaunch reads the recorded durations, so only those may differ.
// A thread's card says where the thread stands, not what was said in this chat: its line of work is left
// out of the comparison (the cards' names and states stay in it).
const chatText = async (page) =>
	(
		await page.locator("[data-transcript-turn]").evaluateAll((nodes) =>
			nodes.map((node) => {
				const lines = [...node.querySelectorAll("[data-thread-card] .thread-row-step")];
				for (const line of lines) line.style.display = "none";
				const text = node.innerText;
				for (const line of lines) line.style.display = "";
				return text;
			}),
		)
	)
		.join("\n")
		.replace(/\b\d+(?:h|m|s)\b/g, "#")
		.replace(/\b\d{1,2}:\d{2}(?:\s?[AP]M)?\b/gi, "#")
		.replace(/[ \t]+/g, " ")
		.replace(/\n+/g, "\n")
		.trim();

const seed = (w) => {
	mkdirSync(w.home, { recursive: true });
	writeFileSync(join(w.home, "config.yaml"), "coordinator:\n  firstTurn: false\n");
};

test("a thread's report reaches the project chat while another thread is open in the main area", { timeout: 600_000 }, async () => {
	const w = await createWorld({ answerHistory: true, mainPreload: HOLD, tabs: "hidden", rules, seed, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
		await w.page.getByLabel("Project name").fill("Garden");
		await w.page.getByRole("button", { name: "Create project" }).click();
		const panel = w.page.locator("[data-project-threads-panel]");
		await expect(panel).toBeVisible({ timeout: T });
		const composer = w.page.getByRole("textbox", { name: "Message Namzu" });
		await expect(composer).toBeEnabled({ timeout: T });
		await expect
			.poll(
				async () => {
					await composer.fill("Please run two threads for the poems.");
					return await w.page.getByRole("button", { name: "Send message" }).count();
				},
				{ timeout: T },
			)
			.toBeGreaterThan(0);
		await w.page.getByRole("button", { name: "Send message" }).click();
		// Starting a thread asks no approval of its own.
		await expect(w.page.getByText("Started two threads: a poem and a list.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("region", { name: "Permission to act" })).toHaveCount(0);
		await expect(panel.locator("[data-thread-id]")).toHaveCount(2, { timeout: T });
		const card = (title) => panel.locator("[data-thread-id]").filter({ hasText: title });

		// The list thread is opened beside the project chat; while it is shown, the poem thread reports to the lead.
		await card("Vegetable list").getByRole("button", { name: "Open thread Vegetable list" }).click();
		const thread = w.page.locator(".pane-session .subagent-pane");
		await thread.getByRole("button", { name: "Instructions from the project chat" }).click({ timeout: T });
		await expect(thread.getByText("Vegetable brief", { exact: false }).first()).toBeVisible({ timeout: T });
		const done = () => w.page.locator('li[data-thread-card][data-thread-status="done"]');
		const unread = () => w.page.locator("li[data-thread-card][data-unread]");
		const inChat = (title) => w.page.locator("li[data-thread-card]").filter({ hasText: title });
		await expect(inChat("Herb poem")).toHaveAttribute("data-thread-status", "working", { timeout: T });
		w.model.release("poem");
		await expect(inChat("Herb poem")).toHaveAttribute("data-thread-status", "done", { timeout: T });
		await expect(inChat("Vegetable list")).toHaveAttribute("data-thread-status", "done", { timeout: T });
		// The lead answers the report while the other thread is still open beside it.
		await expect(w.page.getByText("Herb report received.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(thread).toBeVisible();
		// A finished thread does not claim that its saved details are missing.
		await expect(w.page.getByText("Some saved work details are unavailable.")).toHaveCount(0);

		// Back in the project chat the report was read: the lead answered it.
		await thread.getByRole("button", { name: "Back", exact: true }).click();
		await expect(thread).toHaveCount(0);
		await expect(w.page.getByText("Herb report received.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(w.page.getByText("Nothing is showing", { exact: false })).toHaveCount(0);
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		await expect(done()).toHaveCount(2, { timeout: T });
		await expect(unread()).toHaveCount(1, { timeout: T });
		const live = await chatText(w.page);
		assert.match(live, /Herb report received\./);

		// After a relaunch the project chat replays the same messages and replies, with nothing missing and
		// no message of the person's that they did not send, also before the window has read the settings.
		w.env = { ...w.env, NAMZU_E2E_HOLD_SETTINGS: "1" };
		await relaunch(w);
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(w.page.getByText("Herb report received.", { exact: true }).first()).toBeVisible({ timeout: T });
		// A card is drawn before its thread, and the person's mark on it, have been read again.
		await expect(done()).toHaveCount(2, { timeout: T });
		await expect(unread()).toHaveCount(1, { timeout: T });
		const replayed = await chatText(w.page);
		assert.equal(replayed, live);
		assert.doesNotMatch(replayed, /REPORT-HERB-READY|thread reported/i);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
