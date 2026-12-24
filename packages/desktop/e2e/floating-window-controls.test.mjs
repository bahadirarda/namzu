// Floating content (tooltips, menus) never opens under the window's own buttons. On Windows the minimize,
// maximize and close buttons are drawn by the system over the right end of the header band, above every
// page pixel, so no z-index helps: content placed there is cut off. The Linux e2e host has no such overlay,
// so this flow draws a stand-in at the same place (142 x 36 at the top right, the app's own fallback width)
// and asserts that the "Save a copy" tooltip and the top-right menus stay clear of it, at two widths,
// restored and maximised. Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/floating-window-controls.test.mjs
// Pictures: WCO_SHOTS=<dir> (default e2e-pictures/floating-window-controls).
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome, picture, pictureDir, repoRoot, send } from "./harness.mjs";

const T = 90000;
const SHOTS = pictureDir(process.env.WCO_SHOTS, resolve(repoRoot, "e2e-pictures/floating-window-controls"));
mkdirSync(SHOTS, { recursive: true });
const shot = (w, name) => picture(w.page, { path: join(SHOTS, `${name}.png`) });

const OVERLAY = { width: 142, height: 36 };

test("tooltips and menus keep out from under the window controls", { timeout: 280000 }, async () => {
	const world = await createWorld({
		answerHistory: true,
		tabs: "hidden",
		seed: (w) => {
			writeFileSync(join(w.project, "notes.md"), "# Notes\n\nRevenue grew in every region.\n");
		},
		rules: [
			{
				match: /hand me the notes/i,
				steps: [
					{ tool: "search_tools", args: { query: "select:present_file" } },
					{ tool: "present_file", args: { paths: ["notes.md"] } },
					{ text: "The notes are in your folder." },
				],
			},
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		const w = world;
		const size = (width, height, maximised) =>
			w.app.evaluate(
				({ BrowserWindow }, s) => {
					for (const win of BrowserWindow.getAllWindows()) {
						if (s.maximised) win.maximize();
						else {
							win.unmaximize();
							win.setSize(s.width, s.height);
						}
					}
				},
				{ width, height, maximised },
			);
		await size(1280, 820, false);
		await send(w, "hand me the notes");
		await expect(w.page.getByText("The notes are in your folder.", { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		await w.page.locator("[data-output-chip] .output-chip-main").first().click();
		await expect(w.page.getByText("Revenue grew in every region.").first()).toBeVisible({ timeout: T });
		// In a narrow window the details panel floats over the open file and its buttons; it is closed, as a
		// person reading the file would, so the file's own tooltip and menu can be reached.
		await w.page.getByRole("button", { name: "Close the details panel" }).click();
		await expect(w.page.locator(".pane-session")).toHaveCount(0);

		// The stand-in for the system's buttons, painted above everything as the system does.
		await w.page.evaluate((o) => {
			const el = document.createElement("div");
			el.id = "wco-standin";
			el.style.cssText = `position:fixed;top:0;right:0;width:${o.width}px;height:${o.height}px;background:#c4372f;opacity:.85;z-index:2147483647;pointer-events:none;`;
			document.body.append(el);
		}, OVERLAY);

		const rect = (selector) =>
			w.page.evaluate((s) => {
				const el = document.querySelector(s);
				if (!el) return null;
				const r = el.getBoundingClientRect();
				return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
			}, selector);
		const clear = async (selector, what) => {
			const [popup, overlay] = [await rect(selector), await rect("#wco-standin")];
			assert.ok(popup, `${what} is open`);
			assert.ok(overlay, "the stand-in is drawn");
			const crosses = popup.left < overlay.right && popup.right > overlay.left && popup.top < overlay.bottom && popup.bottom > overlay.top;
			assert.equal(crosses, false, `${what} ${JSON.stringify(popup)} stays clear of the window controls ${JSON.stringify(overlay)}`);
			assert.ok(popup.top >= 0 && popup.right <= (await w.page.evaluate(() => innerWidth)), `${what} is inside the window`);
		};

		const cases = [
			["1280x820", 1280, 820, false],
			["900x820", 900, 820, false],
			["1280x820-maximised", 1280, 820, true],
			["900x820-maximised", 900, 820, true],
		];
		for (const [label, width, height, maximised] of cases) {
			await size(width, height, maximised);
			await w.page.waitForTimeout(600);
			if (maximised) {
				// The maximised window is the display's size; the stand-in still sits at its top right.
				assert.ok(await w.page.evaluate(() => innerWidth) >= 900);
			}
			// The tooltip: the pointer rests on "Save a copy" and moves a little.
			const save = w.page.getByRole("button", { name: "Save a copy" }).first();
			await expect(save).toBeVisible({ timeout: T });
			const box = await save.boundingBox();
			await w.page.mouse.move(box.x + box.width / 2 - 6, box.y + box.height / 2);
			await w.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
			const tip = w.page.locator('[data-slot="tooltip-popup"]');
			await expect(tip).toContainText("Saves a copy of the file where you choose.", { timeout: T });
			await w.page.waitForTimeout(400);
			await clear('[data-slot="tooltip-popup"]', `the Save a copy tooltip (${label})`);
			await shot(w, `tooltip-${label}`);
			await w.page.mouse.move(5, 400);
			await expect(tip).toHaveCount(0, { timeout: T });

			// The menu at the top right: "More ways to open".
			await w.page.getByRole("button", { name: "More ways to open" }).click();
			await expect(w.page.getByRole("menu")).toBeVisible({ timeout: T });
			await w.page.waitForTimeout(300);
			await clear('[role="menu"]', `the More ways to open menu (${label})`);
			await shot(w, `menu-${label}`);
			await w.page.keyboard.press("Escape");
			await expect(w.page.getByRole("menu")).toHaveCount(0, { timeout: T });
		}
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
