// A spreadsheet that carries charts shows them over the grid, read-only: each chart sits on its cells,
// follows the grid when it scrolls, and a chart kind that is not drawn gets a plain box with its title.
// Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/viewer-charts.test.mjs
// Pictures: VIEWER_CHARTS_SHOTS=<dir> (default e2e-pictures/viewer-charts).
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, repoRoot, send } from "./harness.mjs";

const T = 90000;
const SHOTS = pictureDir(process.env.VIEWER_CHARTS_SHOTS, resolve(repoRoot, "e2e-pictures/viewer-charts"));
mkdirSync(SHOTS, { recursive: true });
const shot = (w, name) => picture(w.page, { path: join(SHOTS, `${name}.png`) });
const fixture = (name) => readFileSync(new URL(`../src/viewer/__fixtures__/sheets/${name}`, import.meta.url));
const NAMES = ["kapanis.xlsx", "more.xlsx"];

test("charts in a workbook are drawn over the grid", { timeout: 240000 }, async () => {
	const world = await createWorld({
		answerHistory: true,
		tabs: "hidden",
		seed: async (w) => {
			writeFileSync(join(w.project, "kapanis.xlsx"), fixture("charts-kapanis.xlsx"));
			writeFileSync(join(w.project, "more.xlsx"), fixture("charts-more.xlsx"));
		},
		rules: [
			{
				match: /hand me the workbooks/i,
				steps: [
					{ tool: "search_tools", args: { query: "select:present_file" } },
					{ tool: "present_file", args: { paths: NAMES } },
					{ text: "The workbooks are in your folder." },
				],
			},
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const w = world;
		await w.app.evaluate(({ BrowserWindow }) => {
			BrowserWindow.getAllWindows().forEach((win) => win.setSize(1900, 900));
		});
		await send(w, "hand me the workbooks");
		await expect(w.page.getByText("The workbooks are in your folder.", { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		const viewer = () => w.page.frames().find((frame) => frame.url().startsWith("namzu-viewer://"));
		const open = async (name) => {
			await w.page.locator(`[data-output-chip$="${name}"] .output-chip-main`).click();
			await expect(w.page.locator(".file-breadcrumb .file-crumb-current")).toHaveText(name, { timeout: T });
			await expect(w.page.locator('.document-preview[data-state="shown"]')).toBeVisible({ timeout: T });
			await expect(viewer().locator("#univer-sheet-main-canvas_workbook")).toBeVisible({ timeout: T });
			await w.page.waitForTimeout(1200);
		};

		await open("kapanis.xlsx");
		await expect(viewer().locator(".chart-box")).toHaveCount(3, { timeout: T });
		await expect(viewer().locator(".chart-box").first().locator("svg")).toBeVisible();
		await expect(viewer().getByText("Aylık Satış ve Maliyet")).toBeVisible();
		await expect(viewer().getByText("Şubat Dağılımı")).toBeVisible();
		await shot(w, "charts-kapanis");
		// Scrolling the grid carries the charts with it.
		const before = await viewer().locator(".chart-box").first().evaluate((el) => el.style.transform);
		const canvas = await viewer().locator("#univer-sheet-main-canvas_workbook").boundingBox();
		await w.page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
		await w.page.mouse.wheel(0, 120);
		await expect
			.poll(async () => viewer().locator(".chart-box").first().evaluate((el) => el.style.transform), { timeout: T })
			.not.toBe(before);
		await shot(w, "charts-kapanis-scrolled");

		await open("more.xlsx");
		await expect(viewer().locator(".chart-box")).toHaveCount(5, { timeout: T });
		await expect(viewer().getByText("This chart type is not drawn here", { exact: false })).toBeVisible();
		await shot(w, "charts-more");

		assert.deepEqual(world.faults ?? [], [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED] });
	}
});
