// A chat without a project owns a temporary folder: its files open in the Files pane, a path the
// reply or a step names is a link, and a file the agent handed over keeps its card, also when the
// reply names it. Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/scratch-chat-files.test.mjs
// Pictures: SCRATCH_FILES_SHOTS=<dir>.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome, picture, pictureDir, repoRoot, send } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const T = 90000;
const SHOTS = pictureDir(process.env.SCRATCH_FILES_SHOTS, resolve(repoRoot, "e2e-pictures/scratch-chat-files"));
mkdirSync(SHOTS, { recursive: true });

test("a chat's own folder opens in the Files pane and keeps its cards", { timeout: 280000 }, async () => {
	const world = await createWorld({
		answerHistory: true,
		rules: [
			{
				match: /make the report/i,
				steps: [
					{ tool: "write", args: { path: "report.md", content: "# Report\n\nRevenue grew.\n" } },
					{ tool: "search_tools", args: { query: "select:present_file" } },
					{ tool: "present_file", args: { paths: ["report.md"], caption: "The report" } },
					{ text: "The report is ready: `report.md`." },
				],
			},
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		const w = world;
		await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.setSize(1280, 820)));
		await w.page.locator(".composer-project-text").first().click();
		await w.page.getByRole("button", { name: /Don’t work in a project/ }).click();
		await send(w, "Make the report");
		const once = w.page.getByRole("button", { name: "Allow once", exact: true });
		await expect(once).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Allow for this conversation" })).toHaveCount(0);
		await once.click();
		await expect(w.page.getByText("The report is ready").first()).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		const cards = w.page.locator("[data-output-chip]");
		await expect(cards).toHaveCount(1, { timeout: T });
		await w.page.waitForTimeout(1500);
		await expect(cards).toHaveCount(1);
		await picture(w.page, { path: join(SHOTS, "card.png") });
		// The path in the reply is a link: it opens the file in the Files pane as a preview.
		await w.page.locator("p code").getByRole("button", { name: "report.md" }).click();
		await expect(w.page.getByText("Revenue grew.").first()).toBeVisible({ timeout: T });
		await expect(w.page.getByText("Files are shown for a project folder.")).toHaveCount(0);
		await w.page.waitForTimeout(800);
		await picture(w.page, { path: join(SHOTS, "files-pane.png") });
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED] });
	}
});
