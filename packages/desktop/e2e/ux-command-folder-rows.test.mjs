// A command the model starts with "cd <folder> &&" is headed with what it runs and names the folder beside it;
// the line as written stays in the opened step. Real Electron app, real CLI host, scripted provider. No paid model.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/ux-command-folder-rows.test.mjs
// Pictures go to $NAMZU_E2E_SHOTS when set. $NAMZU_LAYOUT_AUDIT_JS may name a layout audit script to run as well.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.NAMZU_E2E_SHOTS;
const AUDIT_JS = process.env.NAMZU_LAYOUT_AUDIT_JS;
const settled = (w) =>
	w.page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((a) => a.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY)
				.map((a) => a.finished.catch(() => undefined)),
		),
	);
const shot = async (w, name) => {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await settled(w);
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
const row = (w, text) => w.page.locator(".tool[data-tool-call-id]", { hasText: text }).first();
const opened = async (step) => {
	const trigger = step.locator(".tool-trigger").first();
	if ((await trigger.getAttribute("aria-expanded")) === "false") await trigger.click();
	return step;
};
const size = async (w, width, height) => {
	await w.app.evaluate(({ BrowserWindow }, [x, y]) => BrowserWindow.getAllWindows()[0].setSize(x, y), [width, height]);
	await expect.poll(() => w.page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(width);
};
/** The layout audit: nothing in the transcript sticks out of the window or scrolls sideways, and no two step rows overlap. */
async function audit(w, label) {
	const found = await w.page.evaluate(() => {
		const bad = [];
		const scroller = document.querySelector(".normal-transcript");
		if (scroller && scroller.scrollWidth > scroller.clientWidth + 1) bad.push("the transcript scrolls sideways");
		const rows = [...document.querySelectorAll(".tool[data-tool-call-id]")].map((el) => el.getBoundingClientRect());
		for (const b of rows) if (b.left < -0.5 || b.right > window.innerWidth + 0.5) bad.push("a step leaves the window");
		for (let i = 1; i < rows.length; i++)
			if (rows[i].top < rows[i - 1].bottom - 0.5 && rows[i].top > rows[i - 1].top + 0.5) bad.push(`step ${i + 1} overlaps step ${i}`);
		for (const el of document.querySelectorAll(".tool[data-tool-call-id] .tool-trigger")) {
			const parent = el.closest(".tool").getBoundingClientRect();
			for (const child of el.querySelectorAll("*")) {
				const b = child.getBoundingClientRect();
				if (b.width > 0 && (b.right > parent.right + 1 || b.left < parent.left - 1)) bad.push(`${child.className} sticks out of its step`);
			}
		}
		return bad;
	});
	assert.deepEqual(found, [], `${label}: the steps pass the layout audit`);
	if (AUDIT_JS) {
		const errors = await w.page.evaluate(`${readFileSync(AUDIT_JS, "utf8")}\n;layoutAudit({root: ".normal-transcript", allow: [{ rule: "*", selector: ".working, .working *" }]})`);
		const list = (Array.isArray(errors) ? errors : (errors?.findings ?? [])).filter((f) => f.severity === "error");
		assert.deepEqual(list, [], `${label}: the layout audit script finds nothing wrong`);
	}
}

test("a command that starts by moving into a folder names the folder beside it and keeps the line whole when opened", { timeout: 280000 }, async () => {
	const world = await createWorld({
		answerHistory: true,
		env: { NAMZU_NETWORK: "off" },
		rules: [
			{
				match: /\bklasorler\b/,
				steps: [
					{ tool: "bash", args: { command: "cd packages/b && echo suite-passed 2>&1 | tail -40" } },
					{ tool: "bash", args: { command: "cd /usr/lib && echo outside-folder" } },
					{ tool: "bash", args: { command: "echo first && cd packages && echo later-cd" } },
					{ tool: "bash", args: { command: "cd -" } },
					{ text: "Bitti.", hold: "slow" },
				],
			},
		],
	});
	writeFileSync(join(world.home, "config.yaml"), "permissions:\n  allowBypassMode: true\n");
	mkdirSync(join(world.project, "packages", "b"), { recursive: true });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const w = world;
		await w.page.getByRole("button", { name: /^Permissions/ }).click();
		await w.page.getByRole("menuitemradio", { name: /Full access/ }).click();
		await w.page.getByRole("alertdialog", { name: "Allow Namzu full access?" }).getByRole("button", { name: "Enable full access" }).click();
		await expect(w.page.getByRole("button", { name: /Permissions: Full access/ })).toBeVisible({ timeout: T });
		await send(w, "klasorler");
		// The turn's steps are folded into its status line; the reader opens them there.
		await w.page.locator(".turn-activity .activity-trigger").first().click();
		await expect(row(w, "later-cd")).toBeVisible({ timeout: T });
		for (const [width, height] of [[1280, 833], [760, 720]]) {
			await size(w, width, height);
			// The folder is named beside what ran; the move itself is not read first.
			const inside = row(w, "suite-passed");
			await expect(inside.locator(".tool-trigger").first()).toContainText("Ran a command");
			await expect(inside.locator(".tool-trigger .tool-meta").first()).toContainText("echo suite-passed 2>&1 | tail -40");
			await expect(inside.locator(".tool-trigger").first()).toContainText("in packages/b");
			assert.ok(!(await inside.locator(".tool-trigger").first().innerText()).includes("cd packages/b"), "the step does not start with the move");
			const outside = row(w, "outside-folder");
			await expect(outside.locator(".tool-trigger").first()).toContainText("in /usr/lib");
			assert.ok(!(await outside.locator(".tool-trigger").first().innerText()).includes("cd /usr/lib"));
			// A move later in the line, and one that goes nowhere known, stay as written.
			await expect(row(w, "later-cd").locator(".tool-trigger").first()).toContainText("echo first && cd packages && echo later-cd");
			await audit(w, `${width} wide`);
			await shot(w, `command-folder-rows-${width}`);
		}
		await size(w, 1280, 833);
		// Opened, the step shows the line exactly as the model wrote it.
		await expect((await opened(row(w, "suite-passed"))).locator("[data-command-input]")).toContainText("cd packages/b && echo suite-passed 2>&1 | tail -40");
		await expect((await opened(row(w, "outside-folder"))).locator("[data-command-input]")).toContainText("cd /usr/lib && echo outside-folder");
		await audit(w, "opened");
		await shot(w, "command-folder-rows-opened");
		w.model.release("slow");
		await expect(w.page.getByText("Bitti.", { exact: true })).toBeVisible({ timeout: T });
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
