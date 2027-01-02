// The window is on the screen with the page's first frame, before the app's own code has run, and that
// frame already has the sidebar's place and the main region in the colours the app then keeps. The window's
// own fill, which is on the screen before any frame, has the main region's colour too.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/window-first-frame.test.mjs
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, launch } from "./harness.mjs";

const HOLD = resolve(dirname(fileURLToPath(import.meta.url)), "hold-bundle.cjs");

const FILL = { dark: "#181818", light: "#FFFFFF" };

/** The colours along one row of the page's first frame and of what it shows now, at these places. */
const colours = (w, places) =>
	w.app.evaluate(async ({ BrowserWindow }, places) => {
		const row = ({ size, bitmap }) => {
			const scale = bitmap.length / 4 / size.width / size.height;
			const width = size.width * Math.sqrt(scale);
			const step = width / size.width;
			const y = Math.round((size.height / 2) * step);
			return places.map((x) => bitmap.subarray((y * width + Math.round(x * step)) * 4, (y * width + Math.round(x * step)) * 4 + 3).toString("hex"));
		};
		const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage();
		return { fill: globalThis.__firstFrame.fill, asked: globalThis.__bundleAsked === true, root: globalThis.__firstFrame.root, first: row(globalThis.__firstFrame), now: row({ size: image.getSize(), bitmap: image.toBitmap() }) };
	}, places);

for (const appearance of ["dark", "light"])
	test(`the window is shown before the app's code has run, in its ${appearance} colours`, { timeout: 300000 }, async () => {
		const entry = (v) => ({ v, t: 0 });
		const w = await createWorld({
			tabs: "hidden",
			mainPreload: HOLD,
			seed: (world) =>
				writeFileSync(
					join(world.userData, "view-state.json"),
					JSON.stringify({ version: 1, cleanShutdown: true, savedAt: 0, legacyImported: true, entries: { "namzu.appearance": entry(appearance) } }),
				),
		});
		let failed = true;
		try {
			await launch(w);
			await expect(w.page.locator("[data-app-sidebar]")).toBeVisible({ timeout: 60000 });
			// Beside the sidebar's rows, on its line, and beside what the main region holds.
			const { fill, asked, root, first, now } = await colours(w, [4, 287, 300]);
			assert.equal(asked, true, "the page asked for its bundle and had to wait");
			assert.equal(root, 0, "nothing of the app was drawn yet");
			assert.deepEqual(first, now);
			assert.equal(fill, FILL[appearance]);
			assert.equal(new Set(first).size, 3, "the sidebar, its line and the main region are told apart");
			// The fill follows the setting.
			const other = appearance === "dark" ? "light" : "dark";
			await w.page.evaluate((other) => window.namzu.setWindowAppearance(other), other);
			assert.equal(await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBackgroundColor()), FILL[other]);
			failed = false;
		} finally {
			await dispose(w, { failed });
		}
	});
