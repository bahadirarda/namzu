// Desktop shell fixes in the real app: Appearance "System" is handed to the native theme and not pinned
// to the colour it resolved to, a conversation waiting for an approval shows on its project's row (also
// with the project folded), and attached documents wear their format (PDF, DOCX, XLSX) with the
// extension kept when the name is long. Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/shell-issues.test.mjs
// Pictures: NAMZU_E2E_SHOTS=<folder> (turns pictures on).
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, send } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.NAMZU_E2E_SHOTS, join(process.cwd(), "e2e-pictures", "shell-issues"));

const shot = (w, name) => picture(w.page, { path: join(SHOTS, `${name}.png`) });

function flow(name, options, body) {
	test(name, { timeout: 240000 }, async () => {
		const world = await createWorld(options);
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			await body(world);
			assert.deepEqual(world.faults ?? [], [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

const themeSource = (w) => w.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource);

async function setAppearance(w, value) {
	await w.page.evaluate((next) => {
		localStorage.setItem("namzu.appearance", next);
		window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: next }));
	}, value);
}

flow("Appearance System is handed to the native theme, and a colour is not written back as its source", {}, async (w) => {
	await setAppearance(w, "dark");
	await expect.poll(() => themeSource(w), { timeout: T }).toBe("dark");
	await setAppearance(w, "light");
	await expect.poll(() => themeSource(w), { timeout: T }).toBe("light");
	// System: the source is the device itself, so a later light or dark change on the computer is seen.
	await setAppearance(w, "system");
	await expect.poll(() => themeSource(w), { timeout: T }).toBe("system");
	// The page follows what the device reports, and stays following it after the colour was resolved.
	// What it is told is set here: the driver otherwise reports light whatever the computer is set to.
	for (const device of ["dark", "light", "dark"]) {
		await w.page.emulateMedia({ colorScheme: device });
		await expect(w.page.locator("html")).toHaveClass(device === "dark" ? /dark/ : /^(?!.*dark)/);
	}
	assert.equal(await themeSource(w), "system", "resolving the colour did not pin the source");
	await shot(w, "appearance-system");
});

const card = (w) => w.page.getByRole("region", { name: "Permission to act" });

flow(
	"a conversation waiting for an approval is marked on its project row, also with the project folded",
	{
		rules: [
			{
				match: /write the file/i,
				steps: [{ tool: "write", args: { path: "a.txt", content: "first\n" } }, { text: "Wrote it." }],
			},
		],
	},
	async (w) => {
		await send(w, "Please write the file");
		await expect(card(w)).toBeVisible({ timeout: T });
		const group = w.page.locator("[data-project-group]").first();
		// The project's own chat has no row of its own, so the project's row carries the mark: a shield
		// without a word, with the sentence as its tooltip.
		const badge = group.locator('.sidebar-project-mark[data-kind="waiting"]');
		await expect(badge).toBeVisible({ timeout: T });
		await expect(badge).toHaveAttribute("title", "A conversation is waiting for you");
		// Said in words for a screen reader, on the row itself.
		await expect(group.getByRole("button", { name: /^Open / })).toHaveAccessibleDescription(
			"A conversation is waiting for you",
		);
		await shot(w, "project-waiting-open");
		// Folded, the project still says it: the rows that held the shield icon are hidden.
		await group.getByRole("button", { name: /^Collapse .* conversations$/ }).click();
		await expect(badge).toBeVisible();
		await shot(w, "project-waiting-folded");
		// The hover card says the same in a sentence.
		await group.getByRole("button", { name: /^Open / }).hover();
		await expect(w.page.locator(".project-hover-card-attention")).toHaveText("A conversation is waiting for you", {
			timeout: T,
		});
		await shot(w, "project-waiting-card");
		// Answered, the badge goes.
		await card(w).getByRole("button", { name: "Allow once", exact: true }).click();
		await expect(w.page.getByText("Wrote it.").first()).toBeVisible({ timeout: T });
		await expect(badge).toHaveCount(0, { timeout: T });
	},
);

const LONG = "quarterly-report-final-version-for-the-board-2026.docx";

flow(
	"attached documents wear their format, in colour and in words, and a long name keeps its extension",
	{
		rules: [{ match: /^Here are my files/, steps: [{ text: "Got them." }] }],
	},
	async (w) => {
		// Files from outside the project: they are attached as copies, and a copy's chip says its format.
		// (A file already in the project is named by its path instead, and its chip says so.)
		const elsewhere = join(w.root, "elsewhere");
		mkdirSync(elsewhere, { recursive: true });
		const files = { "Report.pdf": "%PDF-1.4\n", [LONG]: "docx", "Budget.xlsx": "xlsx", "Deck.pptx": "pptx" };
		for (const [name, body] of Object.entries(files)) writeFileSync(join(elsewhere, name), body);
		await w.app.evaluate(
			(_e, paths) => {
				globalThis.__e2eDialog.open = paths;
			},
			Object.keys(files).map((name) => join(elsewhere, name)),
		);
		await w.page.getByRole("button", { name: "Add", exact: true }).click();
		await w.page.getByRole("menuitem", { name: /Add files or photos/ }).click();
		const tray = w.page.locator(".attachment-list").first();
		await expect(tray.getByText("Report.pdf")).toBeVisible({ timeout: T });
		for (const [text, format] of [
			["PDF ·", "pdf"],
			["DOCX ·", "word"],
			["XLSX ·", "excel"],
			["PPTX ·", "powerpoint"],
		]) {
			await expect(tray.getByText(text).first()).toBeVisible();
			await expect(tray.locator(`svg[data-format="${format}"]`).first()).toBeVisible();
		}
		// Each format has its own colour: the four marks are not all one grey.
		const colours = await tray.locator("svg[data-format]").evaluateAll((nodes) =>
			nodes.map((node) => getComputedStyle(node).color),
		);
		assert.equal(new Set(colours).size, 4, `four formats, four colours (${colours.join(" | ")})`);
		// The long name gave up its middle, not its ending.
		const ending = tray.locator(".attachment-name-ending", { hasText: ".docx" });
		await expect(ending).toBeVisible();
		const box = await ending.boundingBox();
		const item = await ending.locator("xpath=ancestor::li").boundingBox();
		assert.ok(box && item && box.x + box.width <= item.x + item.width + 1, "the extension sits inside its chip");
		await shot(w, "attachments-formats");
		await send(w, "Here are my files");
		await expect(w.page.getByText("Got them.").first()).toBeVisible({ timeout: T });
		await shot(w, "attachments-sent");
	},
);
