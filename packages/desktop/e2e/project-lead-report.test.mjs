// A report from a thread to the project chat is never refused and never lost because of what the window
// shows. Two threads run; one is opened in the main area while the other sends its report to the lead;
// back in the project chat the report has been read and answered. Scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-lead-report.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch } from "./harness.mjs";

const T = 90_000;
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

const seed = (w) => {
	mkdirSync(w.home, { recursive: true });
	writeFileSync(join(w.home, "config.yaml"), "coordinator:\n  firstTurn: false\n");
};

test("a thread's report reaches the project chat while another thread is open in the main area", { timeout: 600_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, seed, env: { NAMZU_NETWORK: "off" } });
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
		await w.page.getByRole("button", { name: "Allow for this conversation" }).click({ timeout: T });
		await expect(w.page.getByText("Started two threads: a poem and a list.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(panel.locator("[data-thread-id]")).toHaveCount(2, { timeout: T });
		const card = (title) => panel.locator("[data-thread-id]").filter({ hasText: title });

		// The list thread is opened in the main area; while it is shown, the poem thread reports to the lead.
		await card("Vegetable list").getByRole("button", { name: "Open thread Vegetable list" }).click();
		const main = w.page.locator("[data-project-thread-main]");
		await expect(main.getByText("Vegetable brief", { exact: false }).first()).toBeVisible({ timeout: T });
		await expect(card("Herb poem")).toHaveAttribute("data-thread-status", "working", { timeout: T });
		w.model.release("poem");
		await expect(card("Herb poem")).toHaveAttribute("data-thread-status", "done", { timeout: T });
		await expect(card("Vegetable list")).toHaveAttribute("data-thread-status", "done", { timeout: T });
		// A finished thread does not claim that its saved details are missing.
		await expect(w.page.getByText("Some saved work details are unavailable.")).toHaveCount(0);

		// Back in the project chat the report was read: the lead answered it.
		await main.getByRole("button", { name: "Back to the project chat" }).click();
		await expect(main).toHaveCount(0);
		await expect(w.page.getByText("Herb report received.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(w.page.getByText("Nothing is showing", { exact: false })).toHaveCount(0);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
