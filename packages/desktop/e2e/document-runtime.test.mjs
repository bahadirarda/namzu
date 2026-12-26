// Settings ▸ Desktop app shows a "Python" row: Installed with the version and library count, read
// from the files without running Python; "Check" runs a real check and says the plain result. A stand-in runtime folder (a script
// that answers `ok`, or fails like a missing library) is named by NAMZU_PYTHON_RUNTIME. That Python did not come with
// the app, so the row does not say it did, and a failure does not advise reinstalling Namzu.
// Pictures go to $NAMZU_PICTURES_DIR (default e2e-pictures/document-runtime/).
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/document-runtime.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, repoRoot } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.NAMZU_PICTURES_DIR, resolve(repoRoot, "e2e-pictures/document-runtime"));

function standIn(root, script) {
	mkdirSync(join(root, "python", "bin"), { recursive: true });
	writeFileSync(join(root, "python", "bin", "python3"), script);
	chmodSync(join(root, "python", "bin", "python3"), 0o755);
	writeFileSync(
		join(root, "runtime.json"),
		JSON.stringify({
			schema: 1,
			runtimeVersion: "1.0.0",
			pythonVersion: "3.12.14",
			platform: `${process.platform}-${process.arch}`,
			interpreter: "python/bin/python3",
			packages: Array.from({ length: 22 }, (_, i) => ({ name: `lib${i}`, version: "1", license: "MIT" })),
		}),
	);
}

async function openDesktopApp(w) {
	const sections = w.page.getByRole("navigation", { name: "Settings sections" });
	if ((await sections.count()) === 0)
		await w.page.getByRole("button", { name: "Settings", exact: true }).click();
	await expect(sections).toBeVisible({ timeout: T });
	await sections.getByRole("button", { name: "Desktop app", exact: true }).click();
	await expect(w.page.getByRole("heading", { level: 1, name: "Desktop app", exact: true })).toBeVisible({ timeout: T });
}

test("the row says Installed at once, and Check reports a failure and then a pass", { timeout: 240000 }, async () => {
	const control = mkdtempSync(join(tmpdir(), "namzu-e2e-docrt-"));
	const root = join(control, "runtime");
	const mode = join(control, "mode");
	writeFileSync(mode, "ok");
	standIn(
		root,
		`#!/bin/sh\ncase "$4" in *openpyxl*) if [ "$(cat "${mode}")" = "ok" ]; then echo ok; else echo "ImportError: No module named lxml" >&2; exit 1; fi;; *) echo 3.12.14;; esac\n`,
	);
	const w = await createWorld({ env: { NAMZU_PYTHON_RUNTIME: root } });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await openDesktopApp(w);
		const row = w.page.locator("#setting-document-runtime");
		await expect(row).toContainText("Installed · 3.12.14 · 22 libraries", { timeout: T });
		await expect(row).toContainText("Used for documents, data work and scripts;", { timeout: T });
		await expect(row).not.toContainText("Comes with Namzu");
		await row.evaluate((el) => el.scrollIntoView({ block: "end" }));
		mkdirSync(SHOTS, { recursive: true });
		await picture(w.page, { path: join(SHOTS, "installed.png") });
		writeFileSync(mode, "broken");
		await row.getByRole("button", { name: "Check Python" }).click();
		await expect(row).toContainText("One of the Python libraries does not load.", { timeout: T });
		await expect(row).not.toContainText("Reinstall Namzu");
		await expect(row).not.toContainText("Not working");
		await row.evaluate((el) => el.scrollIntoView({ block: "end" }));
		await picture(w.page, { path: join(SHOTS, "check-failed.png") });
		writeFileSync(mode, "ok");
		await row.getByRole("button", { name: "Check Python" }).click();
		await expect(row).toContainText("Checked: Python starts and every library loads.", { timeout: T });
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
		rmSync(control, { recursive: true, force: true });
	}
});
