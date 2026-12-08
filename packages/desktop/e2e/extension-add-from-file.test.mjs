// Adding an extension and a brand pack from a file, against the real Electron app and the real CLI host:
// the file picker (answered by the harness), the add dialog (what the package is, who signed it, its
// licence, what a brand pack changes and "Restart now"), the plain words for a file that cannot be added,
// and a .nzx the system opens with Namzu (second launch arguments and the macOS open-file event).
// Pictures go to ADD_EXT_SHOTS when set. Run: pnpm --filter @namzu/desktop build &&
//   xvfb-run -a node --test e2e/extension-add-from-file.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, pictureDir, relaunch, repoRoot } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.ADD_EXT_SHOTS, join(repoRoot, "research", "add-extension-from-file"));

const fixtures = mkdtempSync(join(tmpdir(), "namzu-add-ext-fixture-"));
const built = JSON.parse(
	execFileSync(process.execPath, ["--import", "tsx", join(repoRoot, "packages/desktop/e2e/build-add-from-file-fixture.ts"), fixtures], {
		cwd: repoRoot,
		encoding: "utf8",
	}),
);
const ENV = { NAMZU_EXTENSION_DEV: "1", NAMZU_EXTENSION_TEST_PUBLIC_KEY: built.key, NAMZU_NETWORK: "off", NAMZU_BRAND_POLICY_DIR: join(fixtures, "no-policy") };
const file = (name) => join(fixtures, name);

const cli = (w, args) =>
	execFileSync(process.execPath, [join(repoRoot, "packages/cli/dist/bin.js"), ...args], {
		cwd: w.project,
		encoding: "utf8",
		env: { PATH: process.env.PATH, HOME: w.osHome, USERPROFILE: w.osHome, NAMZU_HOME: w.home, ...ENV },
	});

const resize = (w, width, height) =>
	w.app.evaluate(({ BrowserWindow }, s) => { for (const win of BrowserWindow.getAllWindows()) win.setSize(s.width, s.height); }, { width, height });

async function theme(w, mode) {
	await w.page.evaluate((value) => {
		localStorage.setItem("namzu.appearance", value);
		window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: value }));
	}, mode);
	if (mode === "dark") await expect(w.page.locator("html")).toHaveClass(/dark/);
	else await expect(w.page.locator("html")).not.toHaveClass(/dark/);
}

/** Nothing leaves the dialog sideways or past the window, and its buttons stay reachable. */
async function layoutAudit(w, label) {
	const bad = await w.page.evaluate(() => {
		const root = document.querySelector("[data-extension-dialog='install']");
		if (!root) return ["no install dialog"];
		const frame = root.getBoundingClientRect();
		const out = [];
		if (frame.left < -1 || frame.right > window.innerWidth + 1 || frame.bottom > window.innerHeight + 1)
			out.push(`the dialog leaves the window (${Math.round(frame.left)}..${Math.round(frame.right)} of ${window.innerWidth})`);
		if (root.scrollWidth > root.clientWidth + 1) out.push(`scrolls sideways (${root.scrollWidth} > ${root.clientWidth})`);
		for (const el of root.querySelectorAll("*")) {
			const b = el.getBoundingClientRect();
			if (b.width === 0 || b.height === 0) continue;
			if (el.closest(".extension-dialog-scroll") && el.closest(".extension-dialog-scroll") !== el) {
				const area = el.closest(".extension-dialog-scroll").getBoundingClientRect();
				if (b.right > area.right + 1 || b.left < area.left - 1) out.push(`${el.className || el.tagName} leaves the text area`);
			} else if (b.right > frame.right + 1 || b.left < frame.left - 1) out.push(`${el.className || el.tagName} leaves the frame`);
		}
		for (const button of root.querySelectorAll(".dialog-actions button")) {
			const b = button.getBoundingClientRect();
			if (b.bottom > window.innerHeight || b.right > window.innerWidth) out.push(`button ${button.textContent} is cut`);
		}
		return out.slice(0, 5);
	});
	assert.deepEqual(bad, [], `${label}: the dialog fits`);
}

/** The dialog at a wide and a narrow window, light and dark: audited, and photographed when asked. */
async function shootDialog(w, name) {
	for (const [size, width, height] of [["wide", 1280, 820], ["narrow", 560, 700]]) {
		await resize(w, width, height);
		for (const mode of ["dark", "light"]) {
			await theme(w, mode);
			await w.page.evaluate(async () => {
				await Promise.allSettled(document.getAnimations().map((a) => a.finished));
				await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			});
			await layoutAudit(w, `${name} ${size} ${mode}`);
			if (process.env.ADD_EXT_SHOTS || process.env.NAMZU_E2E_PICTURES === "1") {
				mkdirSync(SHOTS, { recursive: true });
				await w.page.screenshot({ path: join(SHOTS, `${name}-${size}-${mode}.png`) });
			}
		}
	}
	await resize(w, 1280, 820);
	await theme(w, "dark");
}

const pick = (w, name) => w.app.evaluate((_, path) => { globalThis.__e2eDialog.open = [path]; }, file(name));
const dialog = (w) => w.page.locator("[data-extension-dialog='install']");
const settings = (w) => w.page.getByRole("dialog", { name: "Settings" });

async function openSettingsPlugins(w) {
	const sections = w.page.getByRole("navigation", { name: "Settings sections" });
	await expect(async () => {
		if ((await sections.count()) === 0) await w.page.getByRole("button", { name: "Settings", exact: true }).click();
		await expect(sections).toBeVisible({ timeout: 5000 });
	}).toPass({ timeout: T });
	await sections.getByRole("button", { name: "Plugins", exact: true }).click();
	await expect(w.page.getByRole("heading", { level: 1, name: "Plugins", exact: true })).toBeVisible({ timeout: T });
}

const addFromSettings = (w) => w.page.getByRole("button", { name: "Add a program from a file" }).click();

test("an extension and a brand pack are added from a file, a file that cannot be added says why, and a .nzx opened with Namzu shows the same dialog", { timeout: 900000 }, async () => {
	const world = await createWorld({ rules: [], env: ENV });
	let failed = true;
	try {
		await launch(world);
		const w = world;
		await openProject(w);
		await openSettingsPlugins(w);

		// 1. A signed extension from the file picker: what it is, who signed it, what it asks for and its licence.
		await pick(w, "added-recorder.nzx");
		await addFromSettings(w);
		await expect(dialog(w)).toBeVisible({ timeout: T });
		await expect(dialog(w).getByRole("heading", { name: "Added Recorder" })).toBeVisible();
		await expect(dialog(w).locator(".extension-kind-tag")).toHaveText("Extension");
		await expect(dialog(w)).toContainText("Version 1.0.0");
		await expect(dialog(w)).toContainText("signature checked with a developer key");
		await expect(dialog(w)).toContainText("only for testing");
		await expect(dialog(w)).toContainText("It asks for");
		await expect(dialog(w)).toContainText("Nothing is running yet");
		await expect(dialog(w)).toContainText(/Licence|licence/);
		await shootDialog(w, "extension-dialog");
		await dialog(w).getByRole("button", { name: "Continue" }).click();
		await expect(dialog(w)).toHaveCount(0);
		assert.match(cli(w, ["extension", "list"]), /com\.example\.added-recorder\s+Added Recorder\s+1\.0\.0/);

		// 2. Files that cannot be added say so in plain words and leave nothing behind.
		const refusals = [
			["stranger.nzx", /not signed by a publisher Namzu trusts/],
			["damaged.nzx", /damaged or is not an extension package/],
			["added-recorder-older.nzx", /Version 0\.9\.0 is older than the added 1\.0\.0\. Nothing was changed\./],
		];
		for (const [name, words] of refusals) {
			await pick(w, name);
			await addFromSettings(w);
			const refusal = w.page.getByRole("alertdialog", { name: "This file was not added" });
			await expect(refusal).toBeVisible({ timeout: T });
			await expect(refusal).toContainText(words);
			await expect(dialog(w)).toHaveCount(0);
			if (name === "stranger.nzx" && (process.env.ADD_EXT_SHOTS || process.env.NAMZU_E2E_PICTURES === "1")) {
				mkdirSync(SHOTS, { recursive: true });
				await w.page.screenshot({ path: join(SHOTS, "refusal-not-trusted.png") });
			}
			await refusal.getByRole("button", { name: "OK" }).click();
			await expect(refusal).toHaveCount(0);
		}
		assert.match(cli(w, ["extension", "list"]), /1\.0\.0/, "the version that was added is untouched");

		// 3. A brand pack from the Plugins page's Add menu: Settings opens with the dialog; it says it takes effect at the next start.
		await w.page.keyboard.press("Escape");
		await w.page.getByRole("button", { name: "Plugins", exact: true }).click();
		await expect(w.page.locator(".customize-page").getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible({ timeout: T });
		await pick(w, "file-co.nzx");
		await w.page.locator(".customize-page").getByRole("button", { name: "Add", exact: true }).click();
		await w.page.getByRole("menuitem", { name: "Add extension from file…" }).click();
		await expect(dialog(w)).toBeVisible({ timeout: T });
		await expect(dialog(w).getByRole("heading", { name: "File Co Assistant" })).toBeVisible();
		await expect(dialog(w).locator(".extension-kind-tag")).toHaveText("Brand pack");
		await expect(dialog(w)).toContainText("runs nothing");
		await shootDialog(w, "brand-dialog");
		await dialog(w).getByRole("button", { name: "Keep it" }).click();
		await expect(dialog(w)).toContainText("takes effect the next time Namzu starts");
		await expect(dialog(w).getByRole("button", { name: "Restart now" })).toBeVisible();
		await expect(dialog(w).getByRole("button", { name: "Later" })).toBeVisible();
		await shootDialog(w, "brand-restart");
		await dialog(w).getByRole("button", { name: "Later" }).click();
		await expect(dialog(w)).toHaveCount(0);
		assert.match(cli(w, ["extension", "list"]), /com\.cogitave\.brand\.fileco\s+File Co Assistant\s+1\.0\.0\s+Brand pack/);

		// 4. After a restart the brand is in force (About) and both are in the list.
		await relaunch(world);
		await expect(w.page.locator("html")).toHaveAttribute("data-brand", "com.cogitave.brand.fileco", { timeout: T });
		const sections = w.page.getByRole("navigation", { name: "Settings sections" });
		await expect(async () => {
			if ((await sections.count()) === 0) await w.page.getByRole("button", { name: "Settings", exact: true }).click();
			await expect(sections).toBeVisible({ timeout: 5000 });
		}).toPass({ timeout: T });
		await sections.getByRole("button", { name: "About", exact: true }).click();
		await expect(w.page.locator("#setting-about").getByTestId("brand-about")).toContainText("Branded by File Co · verified by Cogitave", { timeout: T });
		await w.page.keyboard.press("Escape");
		await w.page.getByRole("button", { name: "Plugins", exact: true }).click();
		const page = w.page.locator(".customize-page");
		await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "Extensions" }).click();
		await expect(page.getByRole("button", { name: "Open Added Recorder", exact: true })).toBeVisible({ timeout: T });
		await expect(page.getByRole("button", { name: "Open File Co Assistant", exact: true })).toBeVisible();
		if (process.env.ADD_EXT_SHOTS || process.env.NAMZU_E2E_PICTURES === "1") {
			mkdirSync(SHOTS, { recursive: true });
			await w.page.screenshot({ path: join(SHOTS, "list-after-restart.png") });
		}

		// 5. A file the system opens with Namzu: a second launch with the path (Windows, Linux) and the open-file event (macOS).
		cli(w, ["extension", "remove", "com.example.added-recorder"]);
		await w.page.keyboard.press("Escape");
		await w.app.evaluate(({ app }, path) => { app.emit("second-instance", {}, ["namzu", path], process.cwd()); }, file("added-recorder.nzx"));
		await expect(dialog(w)).toBeVisible({ timeout: T });
		await expect(dialog(w).getByRole("heading", { name: "Added Recorder" })).toBeVisible();
		await expect(dialog(w).locator(".extension-kind-tag")).toHaveText("Extension");
		await shootDialog(w, "opened-dialog");
		await dialog(w).getByRole("button", { name: "Cancel" }).click();
		await expect(dialog(w)).toHaveCount(0);
		assert.doesNotMatch(cli(w, ["extension", "list"]), /added-recorder/, "Cancel removes what was just added");
		await w.page.keyboard.press("Escape");
		await w.app.evaluate(({ app }, path) => { app.emit("open-file", { preventDefault() {} }, path); }, file("added-recorder.nzx"));
		await expect(dialog(w)).toBeVisible({ timeout: T });
		await dialog(w).getByRole("button", { name: "Cancel" }).click();
		await expect(dialog(w)).toHaveCount(0);
		// Something that is not a package file name is ignored.
		await w.app.evaluate(({ app }) => { app.emit("second-instance", {}, ["namzu", "/tmp/not-a-package.txt"], process.cwd()); });
		await expect(dialog(w)).toHaveCount(0);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		try {
			execFileSync("chmod", ["-R", "u+rwX", world.root]);
		} catch {
			// nothing to open
		}
		await dispose(world, { failed });
	}
});
