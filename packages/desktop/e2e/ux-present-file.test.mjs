// A file the agent hands over with present_file is a card at the end of the reply: its mark, a title made
// from its name and what kind it is, with "Open" on hover and "Show in folder" and "Save a copy" in the
// menu beside it; two or more cards that can be saved get "Save all"; pressing a card opens the preview
// beside the conversation. The file lives in a scratch folder outside the project, which is the case the
// tool is for. Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/ux-present-file.test.mjs
// Pictures: PRESENT_SHOTS=<dir> (default e2e-pictures/present-file).
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, repoRoot, send } from "./harness.mjs";

const T = 90000;
const SHOTS = pictureDir(process.env.PRESENT_SHOTS, resolve(repoRoot, "e2e-pictures/present-file"));
mkdirSync(SHOTS, { recursive: true });
const shot = (w, name) => picture(w.page, { path: join(SHOTS, `${name}.png`) });

test("a file handed over from a scratch folder is a card at the end of the reply, with its actions", { timeout: 280000 }, async () => {
	let world;
	const scratch = (name) => join(world.root, "scratch", name);
	world = await createWorld({
		answerHistory: true,
		tabs: "hidden",
		seed: (w) => {
			mkdirSync(join(w.root, "scratch"), { recursive: true });
			writeFileSync(join(w.root, "scratch", "quarterly-report.md"), `# Quarterly report\n\n${"Revenue grew. ".repeat(200)}\n`);
			writeFileSync(join(w.root, "scratch", "numbers.csv"), "month,total\njan,10\nfeb,12\n");
			writeFileSync(join(w.project, "ornek-dokuman.docx"), "PK".repeat(5400));
			writeFileSync(join(w.project, "notes.md"), "# Notes\n\nRevenue grew in every region.\n");
		},
		rules: [
			{
				match: /hand me the files/i,
				steps: [
					{ tool: "search_tools", args: { query: "present_file" } },
					{
						tool: "present_file",
						args: () => ({
							paths: [scratch("quarterly-report.md"), scratch("numbers.csv")],
							caption: "The report and the numbers behind it",
						}),
					},
					{ text: "Both files are ready for you." },
				],
			},
			{
				match: /hand me the notes/i,
				steps: [
					{ tool: "search_tools", args: { query: "select:present_file" } },
					{ tool: "present_file", args: { paths: ["notes.md"] } },
					{ text: "The notes are in your folder." },
				],
			},
			{
				match: /hand me the word file/i,
				steps: [
					{ tool: "search_tools", args: { query: "present_file word document" } },
					{ tool: "present_file", args: { paths: ["ornek-dokuman.docx"] } },
					{
						text: "The sample document as a Word file, ornek-dokuman.docx.\n\nThe Word file is ready: `ornek-dokuman.docx`. It holds the scope and the plan.\n\nTell me if anything should change.",
					},
				],
			},
			{
				match: /hand me a folder/i,
				steps: [
					{ tool: "search_tools", args: { query: "present_file hand over" } },
					{ tool: "present_file", args: () => ({ paths: [join(world.root, "scratch")] }) },
					{ text: "That was a folder, so nothing was shared." },
				],
			},
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const w = world;
		await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.setSize(1280, 820)));
		await w.app.evaluate(({ shell }) => {
			globalThis.__opened = [];
			shell.openPath = async (path) => {
				globalThis.__opened.push(["open", path]);
				return "";
			};
			shell.showItemInFolder = (path) => globalThis.__opened.push(["folder", path]);
		});
		await send(w, "hand me the files");
		await expect(w.page.getByText("Both files are ready for you.", { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		const cards = w.page.locator("[data-output-chip]");
		await expect(cards).toHaveCount(2, { timeout: T });
		await expect(cards.nth(0).locator(".output-file-title")).toHaveText("Quarterly report");
		await expect(cards.nth(0).locator(".output-file-kind")).toHaveText("Document · MD");
		await expect(cards.nth(0).getByRole("button", { name: "quarterly-report.md, Document · MD. Open beside the conversation.", exact: true })).toBeVisible();
		await expect(cards.nth(1).locator(".output-file-title")).toHaveText("Numbers");
		await expect(cards.nth(1).locator(".output-file-kind")).toHaveText("Spreadsheet · CSV");
		// A card says what the file is, not how big it is.
		for (const i of [0, 1]) assert.doesNotMatch(await cards.nth(i).innerText(), /\d+(\.\d)? kB/);
		await expect(w.page.getByRole("button", { name: "Save all", exact: true })).toHaveCount(1);
		// No reply names them, so both cards stack after the reply's last paragraph, one a line.
		const stack = await w.page.evaluate(() => {
			const chips = [...document.querySelectorAll("[data-output-chip]")].map((el) => el.getBoundingClientRect());
			const text = [...document.querySelectorAll("p")].find((el) => el.textContent === "Both files are ready for you.")?.getBoundingClientRect();
			return { below: chips[0].top >= (text?.bottom ?? 0) - 1, lines: chips[1].top >= chips[0].bottom - 1 };
		});
		assert.equal(stack.below, true);
		assert.equal(stack.lines, true);
		assert.equal(await w.page.locator("[data-output-card]").count(), 0, "no big card");
		// Show in folder and Open go through the host, for the file outside the project. Open is on the card
		// under the pointer; the menu beside it holds the other two.
		await cards.nth(0).hover();
		await cards.nth(0).getByRole("button", { name: "More actions for quarterly-report.md" }).click();
		await expect(w.page.getByRole("menuitem")).toHaveText(["Show in folder", "Save a copy"]);
		await w.page.getByRole("menuitem", { name: "Show in folder" }).click();
		await cards.nth(0).hover();
		const openButton = cards.nth(0).getByRole("button", { name: "Open quarterly-report.md with the app for this kind of file", exact: true });
		await expect(openButton).toHaveText("Open");
		await openButton.click();
		await expect.poll(() => w.app.evaluate(() => globalThis.__opened.length), { timeout: T }).toBe(2);
		const opened = await w.app.evaluate(() => globalThis.__opened);
		assert.deepEqual(opened.map((entry) => entry[0]).sort(), ["folder", "open"]);
		for (const entry of opened) assert.match(entry[1], /scratch[\\/]quarterly-report\.md$/);
		await cards.nth(0).hover();
		await w.page.waitForTimeout(1500);
		await shot(w, "chips-wide-hover");
		// A file inside the project opens beside the conversation.
		await send(w, "hand me the notes");
		await expect(w.page.getByText("The notes are in your folder.", { exact: true })).toBeVisible({ timeout: T });
		await expect(cards).toHaveCount(3, { timeout: T });
		await cards.nth(2).locator(".output-chip-main").click();
		await expect(w.page.getByText("Revenue grew in every region.").first()).toBeVisible({ timeout: T });
		// The pane slides in and the column narrows; the picture waits for both to settle.
		await w.page.waitForTimeout(1500);
		const column = await w.page.evaluate(() => {
			const main = document.querySelector("main")?.getBoundingClientRect();
			const bubble = [...document.querySelectorAll("main *")].filter((el) => el.textContent === "hand me the notes").pop()?.getBoundingClientRect();
			const pane = document.querySelector('[aria-label="Files"]')?.getBoundingClientRect();
			return { mainRight: main?.right, bubbleRight: bubble?.right, paneLeft: pane?.left };
		});
		console.log("column", JSON.stringify(column));
		await shot(w, "chips-open");
		// The reply names the file: its card still stands at the end of the reply, and the name in the text
		// is a link besides.
		await send(w, "hand me the word file");
		await expect(w.page.getByText("Tell me if anything should change.", { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		await expect(cards).toHaveCount(4, { timeout: T });
		const word = w.page.locator('[data-output-chip$="ornek-dokuman.docx"]');
		await expect(word.locator(".output-file-title")).toHaveText("Ornek dokuman");
		await expect(word.locator(".output-file-kind")).toHaveText("Document · DOCX");
		const order = await w.page.evaluate(() => {
			const chip = document.querySelector('[data-output-chip$="ornek-dokuman.docx"]')?.getBoundingClientRect();
			const paragraphs = [...document.querySelectorAll("p")].filter((el) => /Word file|Tell me if/.test(el.textContent ?? "")).map((el) => el.getBoundingClientRect());
			return { afterLast: chip.top >= paragraphs.at(-1).bottom - 1, paragraphs: paragraphs.length };
		});
		assert.deepEqual(order, { afterLast: true, paragraphs: 3 });
		await expect(w.page.locator("p code").getByRole("button", { name: "ornek-dokuman.docx" })).toBeVisible();
		await w.page.waitForTimeout(1500);
		await shot(w, "chips-word-file");
		// A folder is refused: no card, and the row says so.
		await send(w, "hand me a folder");
		await expect(w.page.getByText("That was a folder, so nothing was shared.", { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		await expect(cards).toHaveCount(4);
		// Layout audit: no card is wider than the column, none overlaps the next, no page scroll.
		const audit = await w.page.evaluate(() => {
			const rows = [...document.querySelectorAll("[data-output-chip]")].map((el) => el.getBoundingClientRect());
			const group = document.querySelector("[data-output-chips]")?.getBoundingClientRect();
			const overlap = rows.some((a, i) => rows.some((b, j) => j > i && a.bottom > b.top + 1 && a.top < b.bottom - 1));
			const overflow = rows.some((r) => group && (r.left < group.left - 1 || r.right > group.right + 1));
			return { overlap, overflow, pageScroll: document.documentElement.scrollWidth > window.innerWidth, groupWidth: group?.width };
		});
		assert.equal(audit.overlap, false);
		assert.equal(audit.overflow, false);
		assert.equal(audit.pageScroll, false);
		// Narrow window, with the Files pane closed so the column is judged on its own.
		await w.page.getByRole("button", { name: "Close Files" }).click();
		await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.setSize(720, 820)));
		await expect(cards.first()).toBeVisible();
		// Judged where the page comes to rest: the window narrows a moment before the column does.
		await expect
			.poll(
				() =>
					w.page.evaluate(() => ({
						width: window.innerWidth <= 720,
						pageScroll: document.documentElement.scrollWidth > window.innerWidth,
						cardOver: [...document.querySelectorAll("[data-output-chip]")].some((el) => el.getBoundingClientRect().right > window.innerWidth + 1),
					})),
				{ timeout: T },
			)
			.toEqual({ width: true, pageScroll: false, cardOver: false });
		await cards.first().scrollIntoViewIfNeeded();
		await cards.first().hover();
		await w.page.waitForTimeout(600);
		await shot(w, "chips-narrow");
		assert.deepEqual(world.faults ?? [], [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
