// A reply's file links open the same in-app viewer as the file chip (project files, files by absolute
// path or file:// URL, a path with spaces and Turkish letters, a file in the temporary folder), and
// Save a copy offers the file's own type first. Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/file-links.test.mjs
// Pictures: FILE_LINKS_SHOTS=<dir>.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, repoRoot, send } from "./harness.mjs";

const T = 90000;
const SHOTS = pictureDir(process.env.FILE_LINKS_SHOTS, resolve(repoRoot, "research/file-links"));
mkdirSync(SHOTS, { recursive: true });
const make = await import(new URL("../dist/viewer/__fixtures__/make-documents.js", import.meta.url));

const toolText = (messages) =>
	messages
		.filter((m) => m.role === "tool")
		.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
		.join("\n");

test("a link in a reply opens the viewer, and Save a copy offers the file's own type", { timeout: 280000 }, async () => {
	let world;
	const turkish = "Satış alıştırması.xlsx";
	world = await createWorld({
		answerHistory: true,
		seed: async (w) => {
			const book = await make.makeXlsx();
			for (const name of ["rel.xlsx", "abs.xlsx", "furl.xlsx", turkish]) writeFileSync(join(w.project, name), book);
			writeFileSync(join(w.project, "source.xlsx"), book);
		},
		rules: [
			{
				match: /link me the files/i,
				steps: [
					{ tool: "bash", args: () => ({ command: `cp "${join(world.project, "source.xlsx")}" "$NAMZU_SCRATCH/tmp.xlsx" && echo "$NAMZU_SCRATCH/tmp.xlsx"` }) },
					{ tool: "search_tools", args: { query: "select:present_file" } },
					{ tool: "present_file", args: (messages) => ({ paths: [(toolText(messages).match(/\S+tmp\.xlsx/) ?? [])[0]] }) },
					{
						text: (messages) =>
							[
								"Files:",
								"",
								"- [Relative](rel.xlsx)",
								`- [Absolute](${join(world.project, "abs.xlsx")})`,
								`- [Url](${pathToFileURL(join(world.project, "furl.xlsx")).href})`,
								`- [Turkish](<${turkish}>)`,
								`- [Temp](${(toolText(messages).match(/\S+tmp\.xlsx/) ?? [])[0]})`,
							].join("\n"),
					},
				],
			},
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await world.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.setSize(1400, 860)));
		await send(world, "Link me the files");
		await world.page.getByRole("button", { name: "Allow for this conversation" }).click({ timeout: T }).catch(() => undefined);
		await expect(world.page.getByText("Files:").first()).toBeVisible({ timeout: T });
		await expect(world.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		await world.page.waitForTimeout(1000);
		await picture(world.page, { path: join(SHOTS, "links.png") });
		const links = world.page.locator(".message-file-link");
		await expect(links).toHaveCount(5, { timeout: T });
		for (const label of ["Relative", "Absolute", "Url", "Turkish", "Temp"]) {
			await world.page.locator(".message-file-link", { hasText: label }).first().click();
			await expect(world.page.locator('.document-preview[data-state="shown"]')).toBeVisible({ timeout: T });
			const viewer = world.page.frames().find((frame) => frame.url().startsWith("namzu-viewer://"));
			await expect(viewer.locator("#univer-sheet-main-canvas_workbook")).toBeVisible({ timeout: T });
			await picture(world.page, { path: join(SHOTS, `opened-${label.toLowerCase()}.png`) });
			// Keyboard: Enter on the focused link opens it again.
			await world.page.locator(".message-file-link", { hasText: label }).first().focus();
			await world.page.keyboard.press("Enter");
		}
		// Save a copy offers the file's own type first, then All files.
		await world.app.evaluate(({ dialog }) => {
			globalThis.__saveOptions = undefined;
			dialog.showSaveDialog = async (_window, options) => {
				globalThis.__saveOptions = options;
				return { canceled: true, filePath: undefined };
			};
		});
		await world.page.getByRole("button", { name: /Save a copy/ }).first().click();
		await expect
			.poll(() => world.app.evaluate(() => globalThis.__saveOptions?.filters?.map((f) => f.name).join("|")), { timeout: T })
			.toBe("Excel workbook|All files");
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED] });
	}
});
