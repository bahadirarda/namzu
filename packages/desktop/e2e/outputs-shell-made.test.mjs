// A conversation that is not in a project: a file a shell command makes in the conversation's own
// folder is listed in Outputs; a file made in the hidden scratch folder and handed over is listed
// with a temporary-folder hint and a Save a copy button; pressing its chip opens Namzu's own
// preview beside the conversation, not the system app. Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/outputs-shell-made.test.mjs
// Pictures: OUTPUTS_SHELL_SHOTS=<dir>.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProjectHome, picture, pictureDir, repoRoot, send } from "./harness.mjs";

const T = 90000;
const SHOTS = pictureDir(process.env.OUTPUTS_SHELL_SHOTS, resolve(repoRoot, "e2e-pictures/outputs-shell"));
mkdirSync(SHOTS, { recursive: true });
const make = await import(new URL("../dist/viewer/__fixtures__/make-documents.js", import.meta.url));

const lastText = (messages) =>
	messages
		.filter((m) => m.role === "tool")
		.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
		.join("\n");

test("a shell-made file and a scratch file reach Outputs, and a press opens the preview", { timeout: 280000 }, async () => {
	let source;
	const world = await createWorld({
		answerHistory: true,
		seed: async (w) => {
			source = join(w.project, "sample.xlsx");
			writeFileSync(source, await make.makeXlsx());
		},
		rules: [
			{
				match: /make me a report/i,
				steps: [
					{ tool: "bash", args: () => ({ command: `cp "${source}" ./made-here.xlsx` }) },
					{ text: "Made it in the folder." },
				],
			},
			{
				match: /make me a sample/i,
				steps: [
					{ tool: "bash", args: () => ({ command: `cp "${source}" "$NAMZU_SCRATCH/sample.xlsx" && echo "$NAMZU_SCRATCH/sample.xlsx"` }) },
					{ tool: "search_tools", args: { query: "select:present_file" } },
					{
						tool: "present_file",
						args: (messages) => ({ paths: [(lastText(messages).match(/\S+sample\.xlsx/) ?? [])[0]] }),
					},
					{ text: "Handed over the sample." },
				],
			},
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		const w = world;
		await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.setSize(1400, 860)));
		await w.page.locator(".composer-project-text").first().click();
		await w.page.getByRole("button", { name: /Don’t work in a project/ }).click();
		const allow = async () => {
			const button = w.page.getByRole("button", { name: "Allow once", exact: true });
			await button.click({ timeout: T }).catch(() => undefined);
		};
		await send(w, "Make me a report");
		await allow();
		await expect(w.page.getByText("Made it in the folder.").first()).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		await send(w, "Make me a sample");
		await allow();
		await expect(w.page.getByText("Handed over the sample.").first()).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		// The session panel lists both files.
		const toggle = w.page.getByTestId("session-panel-toggle");
		await expect(toggle).toBeVisible({ timeout: T });
		if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
		await expect(w.page.locator(".pane-session")).toBeVisible({ timeout: T });
		const rows = w.page.locator("[data-output-row]");
		await expect(rows.filter({ hasText: "made-here.xlsx" })).toHaveCount(1, { timeout: T });
		await expect(rows.filter({ hasText: "sample.xlsx" })).toHaveCount(1, { timeout: T });
		await expect(w.page.getByTestId("output-temporary")).toHaveCount(1);
		await expect(w.page.getByRole("button", { name: "Save a copy of sample.xlsx" })).toBeVisible();
		await w.page.waitForTimeout(800);
		await picture(w.page, { path: join(SHOTS, "outputs.png") });
		// Pressing the chip opens the preview beside the conversation.
		await w.page.locator('[data-output-chip$="sample.xlsx"] .output-chip-main').click();
		await expect(w.page.locator('.document-preview[data-state="shown"]')).toBeVisible({ timeout: T });
		const viewer = w.page.frames().find((frame) => frame.url().startsWith("namzu-viewer://"));
		// A spreadsheet is a grid drawn on a canvas, so the check is the grid and the sheet tab, not a cell role.
		await expect(viewer.locator("#univer-sheet-main-canvas_workbook")).toBeVisible({ timeout: T });
		await expect(viewer.getByText("Sales", { exact: true }).first()).toBeVisible({ timeout: T });
		await w.page.waitForTimeout(800);
		await picture(w.page, { path: join(SHOTS, "preview.png") });
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED] });
	}
});
