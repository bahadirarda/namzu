// A project whose folder never answers holds nothing else up: a conversation asked for beside its page
// waits for it, while a tab of the pane still closes and a scheduled run of another project still
// opens. Scripted model, no paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && node --test e2e/never-answering-folder.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addFolderFromSearch, createWorld, desktopRoot, dispose, expect, launch, openProject, relaunch, send } from "./harness.mjs";

const T = 60000;

test("a tab closes and another project's run opens while a folder never answers", { timeout: 300000 }, async () => {
	const w = await createWorld({
		tabs: "shown",
		rules: [
			{ match: /alpha question/, steps: [{ text: "alpha answer" }] },
			{ match: /morning brief for today/i, steps: [{ text: "Here is the morning brief." }] },
		],
	});
	const second = join(w.root, "second");
	const gates = join(w.root, "gates");
	mkdirSync(second, { recursive: true });
	mkdirSync(gates, { recursive: true });
	const box = () => w.page.getByRole("textbox", { name: "Message Namzu" });
	const tab = (name) => w.page.getByRole("tab", { name: new RegExp(name) });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await send(w, "Please write the morning brief for today");
		await expect(w.page.getByText("Here is the morning brief.", { exact: true })).toBeVisible({ timeout: T });
		const brief = await box().getAttribute("data-draft-owner");
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await send(w, "alpha question");
		await expect(w.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		await addFolderFromSearch(w, second);
		await w.app.close();
		execFileSync(
			process.execPath,
			["--import", "tsx", join(desktopRoot, "e2e/scheduled-run-seed.ts"), w.home, w.project, brief, w.osHome],
			{ cwd: join(desktopRoot, "../cli"), env: { PATH: process.env.PATH, HOME: w.osHome, NAMZU_NETWORK: "off" }, stdio: "pipe" },
		);
		writeFileSync(join(gates, "second.connect.hold"), "");
		w.env = { ...w.env, NAMZU_E2E_GATE_DIR: gates };
		await relaunch(w);
		const status = () =>
			w.page.evaluate(async () => (await window.namzu.projects()).find((item) => item.name === "second")?.status);
		await expect.poll(status, { timeout: T }).toBe("connecting");

		await w.page.locator('#namzu-sidebar .project-row[aria-label="Open second"]').click();
		await w.page.getByRole("button", { name: "New conversation tab" }).first().click({ button: "right" });
		await w.page.getByRole("menuitem", { name: "New conversation to the right" }).click();
		const row = w.page.locator("nav.conversations").getByRole("button", { name: "alpha question", exact: true });
		await row.click();
		await expect(w.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		await w.page.getByRole("button", { name: /^Close tab .*alpha question/ }).click();
		await expect(tab("alpha question")).toHaveCount(0, { timeout: T });
		// Closed while the folder is still unanswered, not once it was given up on.
		assert.equal(await status(), "connecting");

		await w.page.getByRole("button", { name: /^Scheduled(, needs you)?$/ }).first().click();
		await w.page.locator("li.schedule-card", { hasText: "morning-brief" }).click();
		const detail = w.page.getByRole("region", { name: "morning-brief details" });
		await detail.getByRole("button", { name: "Open conversation" }).click({ timeout: T });
		await expect(w.page.getByText("Here is the morning brief.", { exact: true })).toBeVisible({ timeout: T });
		assert.equal(await status(), "connecting");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
