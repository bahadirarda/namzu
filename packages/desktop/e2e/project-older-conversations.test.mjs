// A project made in the app before it became one chat keeps its ordinary conversations: with the
// Overview turned on later, the project opens on its chat and both older conversations stay in its
// row, reachable and openable, also after a restart. Scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-older-conversations.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CONVERSATION_ITEM, createWorld, dispose, expect, launch, relaunch, send } from "./harness.mjs";

const T = 60000;
const HOLD = resolve(dirname(fileURLToPath(import.meta.url)), "hold-ready.cjs");
const RULES = [{ match: /chat/, steps: [{ text: "Noted." }] }];
// A conversation is only saved once its reply is: the test waits for each reply to finish, so a restart
// never lands inside a first turn.
const replied = async (w) => {
	await expect(w.page.getByText("Noted.", { exact: true }).first()).toBeVisible({ timeout: T });
	await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
};
const config = (w, text) => {
	mkdirSync(w.home, { recursive: true });
	writeFileSync(join(w.home, "config.yaml"), text);
};

test("a project's older conversations stay reachable next to its chat, also after a restart", { timeout: 600_000 }, async () => {
	const w = await createWorld({
		answerHistory: true,
		mainPreload: HOLD,
		tabs: "hidden",
		rules: RULES,
		seed: (world) => config(world, "coordinator:\n  enabled: false\n"),
		env: { NAMZU_NETWORK: "off" },
	});
	let failed = true;
	try {
		await launch(w);
		const { page } = w;
		await page.getByRole("button", { name: "New project", exact: true }).first().click();
		await page.getByLabel("Project name").fill("Garden");
		await page.getByRole("button", { name: "Create project" }).click();
		const group = page.locator("[data-project-group]").first();
		await expect(group).toContainText("Garden", { timeout: T });
		await expect(page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: T });
		await send(w, "alpha chat");
		await replied(w);
		await expect(group.locator(CONVERSATION_ITEM)).toHaveCount(1, { timeout: T });
		await page.getByRole("button", { name: "New conversation" }).first().click();
		await send(w, "beta chat");
		await replied(w);
		await expect(group.locator(CONVERSATION_ITEM)).toHaveCount(2, { timeout: T });

		// The Overview is turned on: the project now opens on its chat, and both conversations remain.
		// Pressed before the window has read that, the project goes on to it once that is read.
		config(w, "coordinator:\n  firstTurn: false\n");
		w.env = { ...w.env, NAMZU_E2E_HOLD_SETTINGS: "1" };
		await relaunch(w);
		const next = w.page;
		await expect(next.locator("[data-project-group]").first().locator(CONVERSATION_ITEM)).toHaveCount(2, { timeout: T });
		await next.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(next.locator("[data-composer-home]")).toBeVisible({ timeout: T });
		await w.app.evaluate(() => globalThis.__release("configSettings"));
		await expect(next.locator("[data-project-threads-panel]")).toBeVisible({ timeout: T });
		const rows = next.locator("[data-project-group]").first().locator(CONVERSATION_ITEM);
		await expect(rows).toHaveCount(2, { timeout: T });
		await expect(next.locator("[data-project-group]").first().getByRole("button", { name: "Overview", exact: true })).toHaveCount(0);
		await rows.filter({ hasText: "alpha chat" }).first().click();
		await expect(next.getByText("Noted.", { exact: true }).first()).toBeVisible({ timeout: T });

		// What was read then is known from the first frame of the next start.
		await relaunch(w);
		await expect(w.page.locator("[data-project-group]").first().locator(CONVERSATION_ITEM)).toHaveCount(2, { timeout: T });
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(w.page.locator("[data-project-threads-panel]")).toBeVisible({ timeout: T });
		await expect(w.page.locator("[data-project-group]").first().locator(CONVERSATION_ITEM)).toHaveCount(2, { timeout: T });
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
