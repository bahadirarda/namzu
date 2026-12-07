// Settings, Desktop app, Storage: "Export" saves the conversations as a zip. The save dialog comes first and nothing is
// written before a place is chosen; a cancel leaves nothing; a place that cannot be written says so; tool server
// variables are never read. Real Electron, real CLI host, scripted model. Pictures go to EXPORT_SHOTS when it is set.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/export-data.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import JSZip from "jszip";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, send } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.EXPORT_SHOTS, undefined);
const SECRET = "sk-fixture-secret-0002";
const shot = (w, name) => (SHOTS ? picture(w.page, { path: join(SHOTS, `${name}.png`) }) : undefined);

async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [wide, high]) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(wide, high);
		},
		[width, height],
	);
	await expect
		.poll(() => w.page.evaluate(([x, y]) => Math.abs(window.innerWidth - x) + Math.abs(window.innerHeight - y), [width, height]), { timeout: T })
		.toBeLessThanOrEqual(4);
}

/** The save dialog is stubbed: the flow says what it answers, and reads what it was asked. */
const stubDialog = (w) =>
	w.app.evaluate(({ dialog, shell }) => {
		globalThis.__save = { answer: { canceled: true }, asked: [] };
		globalThis.__shown = [];
		dialog.showSaveDialog = async (_window, options) => {
			globalThis.__save.asked.push({ title: options.title, defaultPath: options.defaultPath });
			return globalThis.__save.answer;
		};
		shell.showItemInFolder = (path) => globalThis.__shown.push(path);
	});
const answerWith = (w, answer) => w.app.evaluate((_e, value) => { globalThis.__save.answer = value; }, answer);
const asked = (w) => w.app.evaluate(() => globalThis.__save.asked);

/** Nothing in the dialog may run past its own edge. */
const spill = (w) =>
	w.page.evaluate(() => {
		const dialog = document.querySelector(".export-dialog");
		const box = dialog.getBoundingClientRect();
		const out = [];
		for (const el of dialog.querySelectorAll("*")) {
			const r = el.getBoundingClientRect();
			if (r.width > 0 && (r.right > box.right + 1 || r.left < box.left - 1)) out.push(`${el.tagName}.${el.className} ${Math.round(r.right - box.right)}`);
		}
		return { out, inWindow: box.left >= 0 && box.right <= window.innerWidth && box.top >= 0 && box.bottom <= window.innerHeight };
	});

async function openStorage(w) {
	const nav = w.page.getByRole("navigation", { name: "Settings sections" });
	if ((await nav.count()) === 0) await w.page.getByRole("button", { name: "Settings", exact: true }).click();
	await expect(nav).toBeVisible({ timeout: T });
	await nav.getByRole("button", { name: "Desktop app", exact: true }).click();
	await expect(w.page.getByRole("heading", { level: 1, name: "Desktop app", exact: true })).toBeVisible({ timeout: T });
	await expect(w.page.getByRole("button", { name: "Export…", exact: true })).toBeVisible({ timeout: T });
}

test("exports the conversations to a zip the person chose, and nothing before", { timeout: 300000 }, async () => {
	if (SHOTS) mkdirSync(SHOTS, { recursive: true });
	const world = await createWorld({
		answerHistory: true,
		seed: (w) =>
			writeFileSync(
				join(w.home, "config.yaml"),
				`network: { enabled: false }\n# API_KEY: ${SECRET}  (a value the export must never carry)\n`,
			),
		rules: [
			{ match: /alpha question/i, steps: [{ text: "Alpha answer." }] },
			{ match: /beta question/i, steps: [{ text: "Beta answer." }] },
		],
	});
	let failed = true;
	try {
		await launch(world);
		await stubDialog(world);
		await openProject(world);
		await send(world, "alpha question");
		await expect(world.page.getByText("Alpha answer.", { exact: true })).toBeVisible({ timeout: T });
		await world.page.locator("aside.sidebar").getByRole("button", { name: "New conversation", exact: true }).first().click();
		await send(world, "beta question");
		await expect(world.page.getByText("Beta answer.", { exact: true })).toBeVisible({ timeout: T });

		await openStorage(world);
		await shot(world, "1-row");
		await world.page.getByRole("button", { name: "Export…", exact: true }).click();
		const dialog = world.page.getByRole("dialog", { name: "Export your data" });
		await expect(dialog).toBeVisible({ timeout: T });
		await expect(dialog.getByText(/^2 conversations · /)).toBeVisible({ timeout: T });
		await expect(dialog.getByText("Everything").first()).toBeVisible();
		await shot(world, "2-ready");
		// Last 30 days keeps both (they are new); the preview follows the range.
		await dialog.getByText("Last 30 days", { exact: true }).click();
		await expect(dialog.getByText(/^2 conversations · /)).toBeVisible({ timeout: T });
		await dialog.getByText("Everything", { exact: true }).click();

		// 1. The person cancels the save dialog: back to ready, no error, nothing written.
		const out = join(world.root, "chosen");
		mkdirSync(out, { recursive: true });
		await dialog.getByRole("button", { name: "Export", exact: true }).click();
		await expect.poll(async () => (await asked(world)).length, { timeout: T }).toBe(1);
		const [first] = await asked(world);
		assert.equal(first.title, "Export your data");
		assert.match(first.defaultPath, /namzu-export-\d{8}\.zip$/);
		await expect(dialog.getByRole("button", { name: "Export", exact: true })).toBeEnabled({ timeout: T });
		assert.equal(await dialog.getByRole("alert").count(), 0);
		assert.deepEqual(readdirSync(out), []);

		// 2. A place that cannot be written: said plainly, nothing left behind.
		await answerWith(world, { canceled: false, filePath: join(out, "missing-folder", "export.zip") });
		await dialog.getByRole("button", { name: "Export", exact: true }).click();
		await expect(dialog.getByRole("alert")).toContainText("Couldn’t save the export (ENOENT)", { timeout: T });
		await shot(world, "3-failed");
		assert.deepEqual(readdirSync(out), []);
		await dialog.getByRole("button", { name: "Try again", exact: true }).click();
		await expect(dialog.getByText(/^2 conversations · /)).toBeVisible({ timeout: T });

		// 3. A good place: the zip is written, named, counted and shown.
		const target = join(out, "namzu-export-test.zip");
		await answerWith(world, { canceled: false, filePath: target });
		await dialog.getByRole("button", { name: "Export", exact: true }).click();
		await expect(dialog.getByText(/^namzu-export-test\.zip · .* · 2 conversations$/)).toBeVisible({ timeout: T });
		await expect(dialog.getByText(target, { exact: true })).toBeVisible();
		await expect(dialog.getByText(/Anyone who opens this file can read what is in it/)).toBeVisible();
		await shot(world, "4-done");
		assert.deepEqual(readdirSync(out), ["namzu-export-test.zip"]);
		const zip = await JSZip.loadAsync(readFileSync(target));
		const names = Object.keys(zip.files).filter((name) => !name.endsWith("/"));
		const markdown = names.filter((name) => name.endsWith("conversation.md"));
		assert.equal(markdown.length, 2);
		const everything = (await Promise.all(names.map((name) => zip.file(name).async("string")))).join("\n");
		assert.match(everything, /Alpha answer\./);
		assert.match(everything, /Beta answer\./);
		assert.ok(names.includes("manifest.json") && names.includes("projects.json"));
		assert.ok(!everything.includes(SECRET), "a tool server variable never goes into the export");
		assert.ok(!everything.includes("never carry"), "the settings file is never read");
		await dialog.getByRole("button", { name: "Show in folder", exact: true }).click();
		await expect.poll(() => world.app.evaluate(() => globalThis.__shown), { timeout: T }).toEqual([target]);
		await dialog.getByRole("button", { name: "Done", exact: true }).click();
		await expect(dialog).toHaveCount(0);

		// The narrowest supported window: the dialog fits.
		await size(world, 900, 700);
		await world.page.getByRole("button", { name: "Export…", exact: true }).click();
		await expect(dialog.getByText(/^2 conversations · /)).toBeVisible({ timeout: T });
		await shot(world, "5-narrow-900");
		const fit = await spill(world);
		assert.deepEqual(fit.out, []);
		assert.ok(fit.inWindow, "the dialog stays inside the window");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		assert.ok(existsSync(target));
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("Show in folder reveals nothing but a file the app wrote", { timeout: 120000 }, async () => {
	const world = await createWorld({ rules: [] });
	let failed = true;
	try {
		await launch(world);
		await stubDialog(world);
		await openProject(world);
		const refused = await world.page.evaluate(async () => {
			const out = [];
			for (const path of ["/etc/hosts", "C:\\Windows\\win.ini", "../x", ""]) {
				try {
					await window.namzu.exportShow(path);
					out.push("shown");
				} catch (error) {
					out.push(String(error.message));
				}
			}
			return out;
		});
		for (const message of refused) assert.match(message, /no longer there/);
		assert.deepEqual(await world.app.evaluate(() => globalThis.__shown), []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
