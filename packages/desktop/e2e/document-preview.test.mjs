// Documents a turn made open beside the conversation drawn as documents: a Word file as pages, a
// spreadsheet as a grid with its sheets, a presentation as slides, a PDF as pages, and a table of
// delimited text. Files the viewer must not draw (too large, password-protected, hostile markup) get
// a plain sentence or plain words. Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/document-preview.test.mjs
// Pictures: DOCPREV_SHOTS=<dir> (default research/document-preview).
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, repoRoot, send } from "./harness.mjs";

const T = 90000;
const SHOTS = pictureDir(process.env.DOCPREV_SHOTS, resolve(repoRoot, "research/document-preview"));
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

const NAMES = ["sample.docx", "sample.xlsx", "sample.pptx", "sample.pdf", "sample.csv", "hostile.docx", "locked.docx", "huge.pdf"];

test("documents open beside the conversation drawn as documents", { timeout: 280000 }, async () => {
	let world;
	world = await createWorld({
		answerHistory: true,
		tabs: "hidden",
		seed: async (w) => {
			const put = (name, bytes) => writeFileSync(join(w.project, name), bytes);
			put("sample.docx", await make.makeDocx());
			put("sample.xlsx", await make.makeXlsx());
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
		await openProject(world);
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
		await expect(w.page.getByText("The documents are in your folder.")).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		await w.page.getByRole("button", { name: /^Show \d+ more$/ }).click();
		const cards = w.page.locator("[data-output-card]");
		await expect(cards).toHaveCount(NAMES.length, { timeout: T });
		const openCard = async (name) => {
			await w.page.locator(`[data-output-card$="${name}"] .output-card-main`).click();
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

		await shown("sample.xlsx");
		await expect(viewer().getByRole("tab", { name: "Sales" })).toBeVisible();
		await expect(viewer().getByRole("tab", { name: "Notes" })).toBeVisible();
		await expect(viewer().getByRole("cell", { name: "North" })).toBeVisible();
		await expect(viewer().getByRole("cell", { name: "2024-01-01" })).toBeVisible();
		await shot(w, "xlsx");
		await viewer().getByRole("tab", { name: "Notes" }).click();
		await expect(viewer().getByRole("cell", { name: "Second sheet content" })).toBeVisible();
		await shot(w, "xlsx-second-sheet");

		await shown("sample.pptx");
		await expect(viewer().getByText("Launch plan")).toBeVisible();
		await expect(viewer().getByText("Better previews")).toBeVisible();
		await expect(viewer().locator(".stage img")).toHaveCount(1);
		await expect(viewer().locator("figure")).toHaveCount(3);
		await shot(w, "pptx");

		await shown("sample.pdf");
		await expect(viewer().locator(".counter")).toHaveText("1 / 2");
		await expect.poll(async () => viewer().evaluate(() => document.querySelector(".page canvas")?.width ?? 0), { timeout: T }).toBeGreaterThan(0);
		await shot(w, "pdf");
		await viewer().getByRole("button", { name: "Next page" }).click();
		await expect(viewer().locator(".counter")).toHaveText("2 / 2");

		await shown("sample.csv");
		await expect(viewer().getByRole("cell", { name: "New York, NY" })).toBeVisible();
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
		assert.deepEqual(requests.filter((url) => /^https?:/.test(url)), []);
		assert.deepEqual(world.faults ?? [], [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED, BLOCKED_PICTURE] });
	}
});
