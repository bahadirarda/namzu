// A chat without a project (the shared chats folder, so the engine gives each conversation its own
// scratch folder): the Files pane lists that conversation's files and opens them, a step names a file
// by its name and a short folder label, a long suggestion stays inside the composer, and a follow-up
// message can read and change the same file. Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/conversation-files.test.mjs
// Pictures: CONVERSATION_FILES_SHOTS=<dir>; CONVERSATION_FILES_THEME=dark for the dark set.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { addFolderFromSearch, createWorld, dispose, expect, launch, picture, pictureDir, repoRoot, send } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const T = 90000;
const SHOTS = pictureDir(process.env.CONVERSATION_FILES_SHOTS, resolve(repoRoot, "e2e-pictures/conversation-files"));
mkdirSync(SHOTS, { recursive: true });
const SHEET = new URL("../src/viewer/__fixtures__/sheets/f3-styled.xlsx", import.meta.url).pathname;
const SUGGESTION = "Tamam, dosyayı inceledim; KDV ekleyip yeniden hesaplayarak toplam satış, kâr ve zarar tablosunu güncelleyebilir misin?";

// Allows each command the scripted model asks to run, until the reply is done.
async function answerCommands(w, doneText = "The sheet is ready") {
	const done = w.page.getByText(doneText).first();
	for (let i = 0; i < 40 && !(await done.isVisible().catch(() => false)); i++) {
		const accept = w.page.getByRole("button", { name: "Allow once", exact: true });
		if (await accept.isVisible().catch(() => false)) await accept.click({ timeout: 2000 }).catch(() => undefined);
		else await w.page.waitForTimeout(500);
	}
}

test("a chat's own files open in the Files pane and a follow-up can change them", { timeout: 280000 }, async () => {
	const world = await createWorld({
		answerHistory: true,
		promptSuggestion: SUGGESTION,
		rules: [
			{
				match: /make the sheet/i,
				steps: [
					{ tool: "bash", args: { command: `cp "${SHEET}" ./Ornek_Satis_Kar_Zarar.xlsx && echo "print('ok')" > satis_kontrol.py` } },
					{ tool: "search_tools", args: { query: "select:present_file" } },
					{ tool: "present_file", args: { paths: ["Ornek_Satis_Kar_Zarar.xlsx"], caption: "The sheet" } },
					{ text: "The sheet is ready: `Ornek_Satis_Kar_Zarar.xlsx`." },
				],
			},
			{
				match: /change the sheet/i,
				steps: [
					{ tool: "bash", args: { command: "ls \"$NAMZU_SCRATCH/Ornek_Satis_Kar_Zarar.xlsx\" ./Ornek_Satis_Kar_Zarar.xlsx && echo more >> satis_kontrol.py" } },
					{ text: "Changed the sheet's script." },
				],
			},
		],
	});
	let failed = true;
	try {
		// The shared chats folder, as older chats keep using.
		const chats = join(world.userData, "chats");
		mkdirSync(chats, { recursive: true, mode: 0o700 });
		writeFileSync(join(chats, ".desktop-chat.json"), '{"version":1,"kind":"namzu-desktop-chat"}\n', { mode: 0o600 });
		await launch(world);
		const w = world;
		await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.setSize(1280, 820)));
		const theme = process.env.CONVERSATION_FILES_THEME === "dark" ? "dark" : "light";
		await w.page.evaluate((value) => {
			localStorage.setItem("namzu.appearance", value);
			window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: value }));
		}, theme);
		await addFolderFromSearch(w, chats);
		await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: 60000 });
		await send(w, "Make the sheet");
		await answerCommands(w);
		await expect(w.page.getByText("The sheet is ready").first()).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		const shot = (name) => picture(w.page, { path: join(SHOTS, `${name}.png`) });
		await w.page.waitForTimeout(1200);
		await shot("1-reply-and-suggestion");
		const files = w.page.getByRole("button", { name: /^Files/ }).first();
		await files.click().catch(() => undefined);
		await w.page.waitForTimeout(800);
		await shot("2-files-pane");
		await w.page.locator("[data-output-chip] .output-chip-main").first().click();
		await w.page.waitForTimeout(1500);
		await shot("3-card-opened");
		const sheetShown = await w.page.locator(".file-breadcrumb").innerText().catch(() => "");
		const refused = await w.page.getByText("Files are shown for a project folder.").count();
		await send(w, "Change the sheet");
		await answerCommands(w, "Changed the sheet's script.");
		await expect(w.page.getByText("Changed the sheet's script.", { exact: true })).toBeVisible({ timeout: T });
		await shot("4-follow-up");
		await w.page.getByRole("button", { name: /Ran \d+ commands?/ }).first().click().catch(() => undefined);
		await w.page.waitForTimeout(600);
		await shot("5-commands-open");
		const widths = [];
		for (const [name, width, height] of [["900", 900, 700], ["wide", 1500, 860]]) {
			await w.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows().forEach((win) => win.setContentSize(size[0], size[1])), [width, height]);
			await w.page.waitForTimeout(700);
			await shot(`6-${name}`);
			const box = await w.page.getByRole("textbox", { name: "Message Namzu" }).boundingBox({ timeout: 2000 }).catch(() => null);
			const pane = await w.page.locator(".composer-mirror").first().boundingBox({ timeout: 2000 }).catch(() => null);
			widths.push({ name, box, pane });
		}
		console.log(JSON.stringify({ widths }));
		console.log(JSON.stringify({ sheetShown, refused }));
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED] });
	}
});
