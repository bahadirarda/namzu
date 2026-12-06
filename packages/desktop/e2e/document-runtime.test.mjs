// Settings ▸ Desktop app shows a "Python for documents" row: Ready with the version, or Not working
// with a plain reason, and "Check again" runs the check again. A stand-in runtime folder (a script
// that answers `ok`, or fails like a missing library) is named by NAMZU_PYTHON_RUNTIME.
// Pictures go to $NAMZU_PICTURES_DIR (default research/document-runtime/).
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/document-runtime.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, repoRoot } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.NAMZU_PICTURES_DIR, resolve(repoRoot, "research/document-runtime"));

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

test("the row says Ready, then Not working when the check fails, and Check again recovers", { timeout: 240000 }, async () => {
	const control = mkdtempSync(join(tmpdir(), "namzu-e2e-docrt-"));
	const root = join(control, "runtime");
	const mode = join(control, "mode");
	writeFileSync(mode, "ok");
	standIn(
		root,
		`#!/bin/sh\nif [ "$(cat "${mode}")" = "ok" ]; then echo ok; else echo "ImportError: No module named lxml" >&2; exit 1; fi\n`,
	);
	const w = await createWorld({ env: { NAMZU_PYTHON_RUNTIME: root } });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await openDesktopApp(w);
		const row = w.page.locator("#setting-document-runtime");
		await expect(row).toContainText("Python for documents", { timeout: T });
		await expect(row).toContainText("Ready", { timeout: T });
		await expect(row).toContainText("Python 3.12.14 · 22 libraries");
		await row.evaluate((el) => el.scrollIntoView({ block: "end" }));
		mkdirSync(SHOTS, { recursive: true });
		await picture(w.page, { path: join(SHOTS, "ready.png") });
		writeFileSync(mode, "broken");
		await row.getByRole("button", { name: "Check Python for documents again" }).click();
		await expect(row).toContainText("Not working", { timeout: T });
		await expect(row).toContainText("One of the document libraries does not load.");
		await row.evaluate((el) => el.scrollIntoView({ block: "end" }));
		await picture(w.page, { path: join(SHOTS, "not-working.png") });
		writeFileSync(mode, "ok");
		await row.getByRole("button", { name: "Check Python for documents again" }).click();
		await expect(row).toContainText("Ready", { timeout: T });
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
		rmSync(control, { recursive: true, force: true });
	}
});
