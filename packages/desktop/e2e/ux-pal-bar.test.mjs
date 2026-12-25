// The Pal view with the strip of conversation tabs off (what a new person has): the same 40 px bar
// every conversation gets, carrying the Pal's face, name and state, its actions, its profile and its
// computer. No tab appears anywhere, and every Pal function is still reachable. No paid model.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/ux-pal-bar.test.mjs
// Set PAL_BAR_SHOTS to a directory to keep the screenshots (narrow and wide).
import assert from "node:assert/strict";
import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const SHOTS = process.env.PAL_BAR_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const WIDTHS = [760, 1440];

async function size(world, width, height) {
	await world.app.evaluate(
		({ BrowserWindow }, [w, h]) => {
			for (const window of BrowserWindow.getAllWindows()) window.setSize(w, h);
		},
		[width, height],
	);
	await world.page.waitForFunction((w) => window.innerWidth === w, width);
	// Two frames: the layout has reflowed to the new width, whatever transition follows.
	await world.page.evaluate(
		() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
	);
}

/** The layout audit: the bar fits, its controls do not overlap, nothing overflows sideways. */
async function audit(world, label) {
	const report = await world.page.evaluate(() => {
		const rect = (el) => {
			const r = el.getBoundingClientRect();
			return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
		};
		const bar = document.querySelector(".workspace-conversation-header .conversation-bar");
		const controls = bar
			? [...bar.querySelectorAll("button")].filter((b) => b.offsetParent).map(rect)
			: [];
		const sidebar = document.querySelector("aside, [data-sidebar], .sidebar");
		return {
			bar: bar ? rect(bar) : null,
			controls,
			strip: document.querySelectorAll('[role="tablist"], [role="tab"]').length,
			scrollOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
			viewport: innerWidth,
			sidebar: sidebar ? rect(sidebar) : null,
		};
	});
	assert.ok(report.bar, `${label}: the bar is there`);
	assert.equal(report.strip, 0, `${label}: no tab list or tab anywhere`);
	assert.ok(report.scrollOverflow <= 0, `${label}: nothing overflows sideways`);
	assert.ok(report.bar.right <= report.viewport + 1, `${label}: the bar stays inside the window`);
	const sorted = [...report.controls].sort((a, b) => a.left - b.left);
	for (let index = 1; index < sorted.length; index++)
		assert.ok(sorted[index].left >= sorted[index - 1].right - 1, `${label}: controls do not overlap`);
	for (const control of sorted)
		assert.ok(control.right <= report.viewport + 1 && control.left >= 0, `${label}: control in view`);
	return report;
}

async function shot(world, name) {
	if (!SHOTS) return;
	await world.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function createKiro(world) {
	const page = world.page;
	await expect(async () => {
		await page.getByRole("button", { name: "Create your first Pal" }).click({ timeout: 2000 });
		await expect(page.getByRole("region", { name: "Meet your Pal" })).toBeVisible({ timeout: 2000 });
	}).toPass({ timeout: 60000 });
	await expect(async () => {
		const dialog = page.getByRole("dialog", { name: "Customize your Pal" });
		if (
			!(await dialog.isVisible()) &&
			!(await page.getByRole("button", { name: "Customize your Pal" }).isVisible())
		)
			await page.getByRole("button", { name: "Create your first Pal" }).click({ timeout: 2000 });
		if (!(await dialog.isVisible()))
			await page.getByRole("button", { name: "Customize your Pal" }).click({ timeout: 2000 });
		await expect(page.getByRole("dialog", { name: "Customize your Pal" })).toBeVisible({
			timeout: 2000,
		});
	}).toPass({ timeout: 60000 });
	const customize = page.getByRole("dialog", { name: "Customize your Pal" });
	await customize.getByRole("textbox", { name: "Pal name" }).fill("Kiro");
	await customize.getByRole("textbox", { name: "Pal name" }).press("Enter");
	await expect(page.getByRole("button", { name: "Actions for Kiro" })).toBeVisible({ timeout: 60000 });
	// The Pal's bar shows before its opening has finished; go on once Kiro's messages are shown.
	await expect(page.getByRole("tab")).toHaveCount(0);
	await expect(page.getByRole("log", { name: "Kiro messages" })).toBeVisible({ timeout: 60000 });
	await expect(page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled();
	return readdirSync(join(world.home, "pals"))[0];
}


test(
	"Pal view with tabs off: a bar, no tabs, every Pal function reachable",
	{ timeout: 280000 },
	async () => {
		const world = await createWorld({
			tabs: "hidden",
			rules: [],
			env: { NAMZU_E2E_PAL_COMPUTER: "fake" },
		});
		try {
			await launch(world);
			await openProject(world);
			const page = world.page;
			await createKiro(world);

			// The title is the Pal's name with its state, not a project; no strip stands above it.
			const bar = page.locator(".workspace-conversation-header .conversation-bar");
			await expect(bar).toContainText("Kiro");
			await expect(bar).toContainText(/Ready to chat|Offline|Unavailable/);
			await audit(world, "wide, chat");
			const normalBar = await bar.boundingBox();
			assert.ok(normalBar && normalBar.height <= 44, "the Pal bar is the one slim bar");

			// Rename, Pause, Reboot and Delete sit in the bar's actions menu.
			await bar.getByRole("button", { name: "Actions for Kiro" }).click();
			const menu = page.getByRole("menu", { name: "Actions for Kiro" });
			await expect(menu.getByRole("menuitem", { name: /Rename/ })).toBeVisible();
			await expect(menu.getByRole("menuitem", { name: "Pause Kiro" })).toBeVisible();
			await expect(menu.getByRole("menuitem", { name: /Reboot computer/ })).toBeVisible();
			await expect(menu.getByRole("menuitem", { name: "Delete Kiro" })).toBeVisible();
			await shot(world, "menu-1440");
			await page.keyboard.press("Escape");

			// The profile shows and hides from the bar.
			const profile = bar.getByRole("button", { name: /profile$/ });
			const wasOpen = (await profile.getAttribute("aria-pressed")) === "true";
			await profile.click();
			await expect(profile).toHaveAttribute("aria-pressed", wasOpen ? "false" : "true");
			await profile.click();
			await expect(profile).toHaveAttribute("aria-pressed", wasOpen ? "true" : "false");

			// The computer opens as the page, with chat controls in the same bar, and closes back to chat.
			await bar.getByRole("button", { name: "Open Kiro’s computer" }).click();
			await expect(bar.getByRole("button", { name: "Close Kiro’s computer" })).toBeVisible();
			await expect(bar.getByRole("button", { name: /conversation panel$/ })).toBeVisible();
			await expect(bar.getByRole("button", { name: /floating conversation$|Dock conversation panel/ })).toBeVisible();
			await expect(page.getByRole("region", { name: "Kiro’s computer", exact: true })).toBeVisible();
			await audit(world, "wide, computer");
			await shot(world, "computer-1440");
			for (const width of WIDTHS.slice(0, 1)) {
				await size(world, width, 900);
				await audit(world, `${width}, computer`);
				await shot(world, `computer-${width}`);
			}
			await bar.getByRole("button", { name: "Close Kiro’s computer" }).click();
			await expect(bar.getByRole("button", { name: "Open Kiro’s computer" })).toBeVisible();
			await expect(page.getByRole("log", { name: "Kiro messages" })).toBeVisible();
			await audit(world, "narrow, chat");
			await shot(world, "chat-760");
			await size(world, 1440, 900);
			await shot(world, "chat-1440");

			// Pause stays on the sidebar row and in the menu.
			await expect(page.getByRole("button", { name: /^Kiro/ }).first()).toBeVisible();
		} finally {
			await dispose(world);
		}
	},
);
