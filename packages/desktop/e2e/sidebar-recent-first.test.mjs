// A project's conversations lead with the one last worked in: sending a message in the oldest lifts
// it to the top, and it stays there while its reply streams.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/sidebar-recent-first.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.NAMZU_E2E_SHOTS;
const TITLES = ["first chat", "second chat", "third chat"];

test("the conversation worked in last leads its project's list and stays while it streams", { timeout: 240000 }, async () => {
	const world = await createWorld({
		rules: [
			{ match: /first chat again/, steps: [{ hold: "go", text: "First answered." }] },
			{ match: /chat/, steps: [{ text: "Plain reply." }] },
		],
	});
	let failed = true;
	try {
		await launch(world);
		const w = world;
		await openProject(w);
		for (const title of TITLES) {
			// A new conversation for each, the first too: the project's own chat has no row of its own.
			await w.page.getByRole("button", { name: "New conversation tab" }).click();
			await send(w, title);
			await expect(w.page.getByText("Plain reply.").last()).toBeVisible({ timeout: T });
			// Distinct saved times: the order is by the second.
			await new Promise((done) => setTimeout(done, 1100));
		}
		const order = async () =>
			(await w.page.locator("nav.conversations").getByRole("button").allInnerTexts())
				.map((text) => TITLES.find((title) => text.includes(title)))
				.filter(Boolean);
		await expect.poll(order, { timeout: T }).toEqual(["third chat", "second chat", "first chat"]);
		await w.page.locator("nav.conversations").getByRole("button", { name: "first chat", exact: true }).first().click();
		await send(w, "first chat again");
		await expect(w.page.getByRole("button", { name: "Stop" }).first()).toBeVisible({ timeout: T });
		await expect.poll(order, { timeout: T }).toEqual(["first chat", "third chat", "second chat"]);
		if (SHOTS) {
			mkdirSync(SHOTS, { recursive: true });
			await w.page.screenshot({ path: join(SHOTS, "recent-first-running.png") });
		}
		// Streaming does not move it.
		w.model.release("go");
		await expect(w.page.getByText("First answered.", { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop" })).toHaveCount(0, { timeout: T });
		assert.deepEqual(await order(), ["first chat", "third chat", "second chat"]);
		if (SHOTS) await w.page.screenshot({ path: join(SHOTS, "recent-first-done.png") });
		assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(world, { failed, allow: ALLOWED });
	}
});
