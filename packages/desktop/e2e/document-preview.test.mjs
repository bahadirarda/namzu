// Documents a turn made open beside the conversation drawn as documents: a Word file as pages, a
// spreadsheet as a grid with its sheets, a presentation as slides, a PDF as pages, and a table of
// delimited text. Files the viewer must not draw (too large, password-protected, hostile markup) get
// a plain sentence or plain words. Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/document-preview.test.mjs
// Pictures: DOCPREV_SHOTS=<dir> (default e2e-pictures/document-preview).
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProjectHome, picture, pictureDir, repoRoot, send } from "./harness.mjs";

const T = 90000;
const SHOTS = pictureDir(process.env.DOCPREV_SHOTS, resolve(repoRoot, "e2e-pictures/document-preview"));
mkdirSync(SHOTS, { recursive: true });
const shot = (w, name) => picture(w.page, { path: join(SHOTS, `${name}.png`) });
const make = await import(new URL("../dist/viewer/__fixtures__/make-documents.js", import.meta.url));

// The hostile file links a picture outside itself; the viewer's policy blocks it and Chromium says so. That is the check working.
const BLOCKED_PICTURE = {
	source: "renderer",
	pattern: /Loading the image 'namzu-viewer:\/\/app\/null' violates the following Content Security Policy directive: "img-src data: blob:"/,
	files: ["document-preview.test.mjs"],
	reason: "a document that links an outside picture is refused by the viewer's own policy, which is what this flow proves",
};

const sheetFixture = (name) => readFileSync(new URL(`../src/viewer/__fixtures__/sheets/${name}`, import.meta.url));
const NAMES = ["sample.docx", "styled.xlsx", "prefixed.xlsx", "nocache.xlsx", "sample.pptx", "sample.pdf", "sample.csv", "hostile.docx", "locked.docx", "huge.pdf"];

test("documents open beside the conversation drawn as documents", { timeout: 280000 }, async () => {
	let world;
	world = await createWorld({
		answerHistory: true,
		tabs: "hidden",
		seed: async (w) => {
			const put = (name, bytes) => writeFileSync(join(w.project, name), bytes);
			put("sample.docx", await make.makeDocx());
			put("styled.xlsx", sheetFixture("f3-styled.xlsx"));
			put("prefixed.xlsx", sheetFixture("f1-prefixed.xlsx"));
			put("nocache.xlsx", sheetFixture("f4b-formulas-nocache.xlsx"));
			put("sample.pptx", await make.makePptx());
			put("sample.pdf", make.makePdf(2));
			put("sample.csv", "name,city,total\nAda,London,120\nGrace,\"New York, NY\",98\nLinus,Helsinki,75\n");
			put("hostile.docx", await make.makeDocx({ hostile: true }));
			put("locked.docx", make.OLE_HEADER);
			put("huge.pdf", Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(26 * 1024 * 1024)]));
		},
		rules: [
			{
				match: /hand me the documents/i,
				steps: [
					{ tool: "search_tools", args: { query: "select:present_file" } },
					{ tool: "present_file", args: { paths: NAMES } },
					{ text: "The documents are in your folder." },
				],
			},
		],
	});
	let failed = true;
	try {
		await launch(world);
		// On a new conversation: the project's own conversation keeps its Threads panel beside the document.
		await openProjectHome(world);
		const w = world;
		await w.app.evaluate(({ BrowserWindow, session }) => {
			BrowserWindow.getAllWindows().forEach((win) => win.setSize(1400, 860));
			globalThis.__requests = [];
			session.defaultSession.webRequest.onBeforeRequest((details, done) => {
				globalThis.__requests.push(details.url);
				done({});
			});
		});
		await send(w, "hand me the documents");
		await expect(w.page.getByText("The documents are in your folder.", { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		const cards = w.page.locator("[data-output-chip]");
		await expect(cards).toHaveCount(NAMES.length, { timeout: T });
		const openCard = async (name) => {
			await w.page.locator(`[data-output-chip$="${name}"] .output-chip-main`).click();
			await expect(w.page.locator(".file-breadcrumb .file-crumb-current")).toHaveText(name, { timeout: T });
		};
		const viewer = () => w.page.frames().find((frame) => frame.url().startsWith("namzu-viewer://"));
		const shown = async (name) => {
			await openCard(name);
			await expect(w.page.locator('.document-preview[data-state="shown"]')).toBeVisible({ timeout: T });
			await expect(w.page.locator(".document-preview-frame")).toHaveAttribute("sandbox", "allow-scripts");
			// The picture waits for layout to settle after the pane slides in.
			await w.page.waitForTimeout(800);
		};

		await shown("sample.docx");
		await expect.poll(async () => (await viewer()?.locator("section.docx").count()) ?? 0, { timeout: T }).toBeGreaterThan(0);
		await expect(viewer().getByText("Quarterly report")).toBeVisible();
		await expect(viewer().getByText("Revenue grew in every region.")).toBeVisible();
		await expect(viewer().locator("section.docx table")).toHaveCount(1);
		await expect(viewer().locator("section.docx img")).toHaveCount(1);
		await shot(w, "docx");

		// A spreadsheet is a grid drawn on a canvas: sheet tabs along the bottom, a name box and a formula bar above it.
		const gridUp = async (firstTab) => {
			await expect(viewer().locator("#univer-sheet-main-canvas_workbook")).toBeVisible({ timeout: T });
			await expect(viewer().getByText(firstTab, { exact: true }).first()).toBeVisible({ timeout: T });
			await w.page.waitForTimeout(1000);
		};
		// Clicks the cell at (column, row), counted from the first cell under the headers; `widths` are the column widths in pixels.
		const clickCell = async (column, row, widths) => {
			const box = await viewer().locator("#univer-sheet-main-canvas_workbook").boundingBox();
			const left = widths.slice(0, column).reduce((sum, w) => sum + w, 0);
			await w.page.mouse.click(box.x + 46 + left + widths[column] / 2, box.y + 24 + 24 * row + 12);
		};
		await shown("styled.xlsx");
		await gridUp("Genel Bütçe Özeti 2024 Çeyrek");
		await shot(w, "xlsx-styled");
		await viewer().getByText("İstanbul Şube Satış Raporu", { exact: true }).click();
		await w.page.waitForTimeout(600);
		await shot(w, "xlsx-styled-second-tab");

		await shown("prefixed.xlsx");
		await gridUp("Satışlar");
		await clickCell(3, 1, [120, 60, 72, 84]);
		await w.page.waitForTimeout(500);
		await shot(w, "xlsx-prefixed-formula");
		// A close-up of the pane: name box and formula bar on top, sheet tabs along the bottom.
		const pane = await w.page.locator(".document-preview-frame").boundingBox();
		await w.page.screenshot({ path: join(SHOTS, "xlsx-prefixed-closeup.png"), clip: { x: pane.x, y: pane.y, width: Math.min(pane.width, 700), height: pane.height } });

		await shown("nocache.xlsx");
		await gridUp("Veri");
		await viewer().getByText("Hesap", { exact: true }).click();
		await w.page.waitForTimeout(800);
		await shot(w, "xlsx-no-cached-values");

		await shown("sample.pptx");
		await expect(viewer().getByText("Launch plan")).toBeVisible();
		await expect(viewer().getByText("Better previews")).toBeVisible();
		await expect(viewer().locator(".stage img")).toHaveCount(1);
		await expect(viewer().locator("figure")).toHaveCount(3);
		await shot(w, "pptx");

		// The window is made shorter than a page, so the last page too can be brought to the top of the view.
		await w.app.evaluate(({ BrowserWindow }) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(1400, 640);
		});
		await shown("sample.pdf");
		const pageField = viewer().getByRole("textbox", { name: "Page number" });
		await expect(pageField).toHaveValue("1");
		await expect(viewer().locator(".counter")).toContainText("of 2");
		await expect.poll(async () => viewer().evaluate(() => document.querySelector(".page canvas")?.width ?? 0), { timeout: T }).toBeGreaterThan(0);
		await shot(w, "pdf");
		await viewer().getByRole("button", { name: "Next page" }).click();
		await expect(pageField).toHaveValue("2");
		await viewer().getByRole("button", { name: "Previous page" }).click();
		await expect(pageField).toHaveValue("1");
		// A page number typed into the field and confirmed with Enter moves there.
		await pageField.fill("2");
		await pageField.press("Enter");
		await expect.poll(() => viewer().evaluate(() => document.querySelector(".page:nth-child(2)").getBoundingClientRect().top - document.querySelector(".pages").getBoundingClientRect().top), { timeout: T }).toBeLessThan(40);
		await shot(w, "pdf-page-2");
		// PageUp and PageDown move by one page and keep the zoom.
		await viewer().getByRole("button", { name: "Zoom in" }).click();
		await viewer().locator(".pages").click({ position: { x: 5, y: 5 } });
		await w.page.keyboard.press("PageUp");
		await expect(pageField).toHaveValue("1");
		await w.page.keyboard.press("PageDown");
		await expect(pageField).toHaveValue("2");
		await expect(viewer().locator(".zoom")).toHaveText("125%");
		await shot(w, "pdf-zoomed");
		// Print hands one picture per page to the system dialog; the dialog itself is stood in for here.
		await w.app.evaluate(({ BrowserWindow }) => {
			const proto = Object.getPrototypeOf(BrowserWindow.getAllWindows()[0].webContents);
			globalThis.__printed = undefined;
			proto.print = function (_options, done) {
				this.executeJavaScript("document.images.length").then((count) => {
					globalThis.__printed = count;
					done(true, "");
				});
			};
		});
		await viewer().getByRole("button", { name: "Print this PDF" }).click();
		await expect.poll(() => w.app.evaluate(() => globalThis.__printed), { timeout: T }).toBe(2);
		await expect(viewer().getByRole("button", { name: "Print this PDF" })).toBeEnabled();
		await shot(w, "pdf-after-print");

		await shown("sample.csv");
		await gridUp("Sheet 1");
		await shot(w, "csv");
		await w.page.getByRole("button", { name: "Source" }).click();
		await expect(w.page.getByText("Grace,", { exact: false }).first()).toBeVisible({ timeout: T });
		await shot(w, "csv-source");

		await shown("hostile.docx");
		const hostile = await viewer().evaluate(() => ({
			scripts: document.querySelectorAll(".docx-stage script, .docx-stage iframe, .docx-stage object").length,
			handlers: [...document.querySelectorAll(".docx-stage *")].filter((el) => [...el.attributes].some((a) => a.name.startsWith("on"))).length,
			links: [...document.querySelectorAll(".docx-stage a[href]")].filter((a) => !a.getAttribute("href").startsWith("#")).length,
			remote: [...document.querySelectorAll(".docx-stage img")].filter((img) => img.hasAttribute("src") && !/^(data|blob):/.test(img.getAttribute("src"))).length,
			title: document.title,
		}));
		assert.deepEqual(hostile, { scripts: 0, handlers: 0, links: 0, remote: 0, title: "Document" });
		await expect(viewer().getByText("<script>", { exact: false })).toBeVisible();
		await shot(w, "hostile-docx");

		await openCard("locked.docx");
		await expect(w.page.getByText("protected with a password")).toBeVisible({ timeout: T });
		await shot(w, "ole-refused");
		await openCard("huge.pdf");
		await expect(w.page.getByText("too large")).toBeVisible({ timeout: T });
		await shot(w, "too-large");

		// Nothing the viewer drew went to the network, and the main window's policy only gained the viewer's frame.
		const requests = await w.app.evaluate(() => globalThis.__requests);
		// The app's own question to the package registry, which version of an engine on this computer is the
		// newest, is not the viewer's; the harness points it at a closed local port.
		const versionChecks = ["@openai/codex", "@anthropic-ai/claude-code", "@namzu/cli", "@namzu/sdk"].map((name) => `http://127.0.0.1:9/${name}/latest`);
		assert.deepEqual(requests.filter((url) => /^https?:/.test(url) && !versionChecks.includes(url)), []);
		assert.deepEqual(world.faults ?? [], [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED, BLOCKED_PICTURE] });
	}
});
