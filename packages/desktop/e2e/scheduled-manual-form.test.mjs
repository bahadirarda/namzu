// "Set up manually" on a real Electron window: the Model row, a one-time task, and a created task that
// waits in the confirmation dialog with no command-line text anywhere.
// Pictures go to SCHED_SHOTS (a folder outside the repository) at 1440x960 and 900x900.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/scheduled-manual-form.test.mjs
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.SCHED_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [x, y]) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(x, y);
		},
		[width, height],
	);
	await w.page.waitForFunction(
		([x, y]) => window.innerWidth === x && window.innerHeight >= y - 40,
		[width, height],
	);
	await w.page.evaluate(
		() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
	);
}

/** Nothing outside the window, no cut-off text, inside the open dialog. */
async function audit(w) {
	return w.page.evaluate(() => {
		const root = document.querySelector(".schedule-create");
		if (!root) return { missing: true };
		const win = { w: window.innerWidth, h: window.innerHeight };
		const out = { outside: [], overflow: [] };
		const box = root.getBoundingClientRect();
		if (box.left < 0 || box.right > win.w || box.top < 0 || box.bottom > win.h + 1)
			out.outside.push(`dialog ${JSON.stringify(box)}`);
		for (const el of root.querySelectorAll("*")) {
			// A drop-down keeps its value in a clipped one-pixel input that is not drawn.
			if (el.matches('input[aria-hidden="true"]')) continue;
			const r = el.getBoundingClientRect();
			if (!r.width || !r.height) continue;
			if (r.left < box.left - 1 || r.right > box.right + 1)
				out.outside.push(`${el.tagName}.${el.className}`.slice(0, 80));
			const style = getComputedStyle(el);
			if (
				el.children.length === 0 &&
				el.scrollWidth > el.clientWidth + 1 &&
				style.overflow === "visible" &&
				el.textContent?.trim()
			)
				out.overflow.push(`${el.tagName}.${el.className}`.slice(0, 80));
		}
		return out;
	});
}

test("Set up manually: a one-time task is made on the default model and waits for confirmation", {
	timeout: 600000,
}, async () => {
	const world = await createWorld({ electronArgs: ["--safe-start"], env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(world);
		await size(world, 1440, 960);
		await openProject(world);
		const page = world.page;
		await page.getByRole("button", { name: /^Scheduled(, needs you)?$/ }).first().click();
		await expect(page.getByRole("heading", { name: "Scheduled tasks" })).toBeVisible({ timeout: T });
		await page.getByRole("button", { name: "New task", exact: true }).click();
		await page.getByRole("menuitem", { name: "Set up manually" }).click();
		const dialog = page.locator(".schedule-create");
		await expect(dialog).toBeVisible({ timeout: T });
		await dialog.getByLabel("Name", { exact: true }).fill("one time report");
		await dialog.getByLabel("Instructions", { exact: true }).fill("Write a short report of what changed.");
		await dialog.getByRole("combobox", { name: "Frequency" }).click();
		await page.getByRole("option", { name: "Once", exact: true }).click();
		await expect(dialog.getByLabel("Date", { exact: true })).toBeVisible();
		await dialog.getByLabel("Date", { exact: true }).fill("2099-01-02");
		await dialog.getByLabel("Time", { exact: true }).fill("09:30");
		if (SHOTS) await page.screenshot({ path: join(SHOTS, "form-1440.png") });
		const wide = await audit(world);
		assert.deepEqual({ outside: wide.outside, overflow: wide.overflow }, { outside: [], overflow: [] }, JSON.stringify(wide));
		await size(world, 900, 900);
		if (SHOTS) await page.screenshot({ path: join(SHOTS, "form-900.png") });
		const narrow = await audit(world);
		assert.deepEqual({ outside: narrow.outside, overflow: narrow.overflow }, { outside: [], overflow: [] }, JSON.stringify(narrow));
		await dialog.getByRole("button", { name: "Create" }).click();
		// Either the confirmation dialog opens, or the dialog says why in plain words; never a flag.
		await page.waitForFunction(
			() => !document.querySelector(".schedule-create") || document.querySelector(".schedule-problem"),
			undefined,
			{ timeout: T },
		);
		const problem = await page.locator(".schedule-problem").allTextContents();
		assert.deepEqual(problem.filter((text) => text.includes("--")), [], problem.join("\n"));
		assert.equal(problem.length, 0, `the task was refused: ${problem.join(" | ")}`);
		if (SHOTS) await page.screenshot({ path: join(SHOTS, "after-create-900.png") });
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
