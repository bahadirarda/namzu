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
	{ match: /Weeding thread brief/, steps: [{ text: "The beds are weeded." }] },
	{ match: /Watering thread brief/, steps: [{ text: "The herbs are watered." }] },
];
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
		await w.page.getByRole("button", { name: "Allow for this conversation" }).click({ timeout: T });
		await expect(panel().locator('[data-thread-status="done"]')).toHaveCount(2, { timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });

		await relaunch(w);
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(panel()).toBeVisible({ timeout: T });
		await expect(panel().locator('[data-thread-status="done"]')).toHaveCount(2, { timeout: T });
		await expect(panel().locator("[data-threads-empty]")).toHaveCount(0);
		await panel().locator("[data-thread-id]").filter({ hasText: "Weed the beds" }).getByRole("button", { name: "Open thread Weed the beds" }).click();
		await expect(w.page.locator("[data-project-thread-main]").getByText("The beds are weeded.", { exact: false }).first()).toBeVisible({ timeout: T });
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
