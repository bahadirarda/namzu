// The window is two flat regions, the list of conversations and the conversation, divided by one line.
// The rail is the collapsed sidebar: open, its controls are the foot of the sidebar; collapsed, the rail is drawn.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-flat-frame.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const T = 60000;

async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [wide, high]) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(wide, high);
		},
		[width, height],
	);
	await expect.poll(() => w.page.evaluate((x) => Math.abs(window.innerWidth - x), width), { timeout: T }).toBeLessThanOrEqual(2);
}
const sendUpdate = (w, state) =>
	w.app.evaluate(({ BrowserWindow }, next) => {
		for (const win of BrowserWindow.getAllWindows()) win.webContents.send("namzu:update-state", next);
	}, state);
const toggle = (w) => w.page.getByRole("button", { name: "Toggle sidebar" });
const open = (w) => expect(w.page.locator(".app")).toHaveAttribute("data-sidebar-collapsed", "false", { timeout: T });
const collapsed = (w) => expect(w.page.locator(".app")).toHaveAttribute("data-sidebar-collapsed", "true", { timeout: T });
/** What the page has settled on: the animations of the grid have finished. */
const settled = (w) =>
	w.page.evaluate(() =>
		Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))),
	);
const left = (w, selector) => w.page.evaluate((s) => document.querySelector(s)?.getBoundingClientRect().left, selector);
const focusedControl = (w) => w.page.evaluate(() => document.activeElement?.closest("[data-frame-control]")?.getAttribute("data-frame-control") ?? null);
const inRail = (w) => w.page.evaluate(() => !!document.activeElement?.closest(".navigation-rail"));
const inFoot = (w) => w.page.evaluate(() => !!document.activeElement?.closest(".sidebar-foot"));

test("open: two flat regions, one hairline, no rail, a foot, and the header ends where the top bar does", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 1280, 820);
		await open(w);
		await settled(w);
		await expect(w.page.locator(".navigation-rail")).toHaveCount(0);
		const foot = w.page.locator(".sidebar-foot");
		await expect(foot.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
		await expect(foot.getByRole("button", { name: "Home" })).toHaveCount(0);

		const frame = await w.page.evaluate(() => {
			const style = (selector) => {
				const el = document.querySelector(selector);
				return el ? getComputedStyle(el) : null;
			};
			const pick = (selector) => {
				const s = style(selector);
				return s && { radius: s.borderRadius, shadow: s.boxShadow, bg: s.backgroundColor, right: `${s.borderRightWidth} ${s.borderRightStyle}` };
			};
			const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect();
			return {
				sidebar: pick("aside.sidebar"),
				workspace: pick("main.workspace"),
				titlebar: pick(".window-titlebar"),
				foot: pick(".sidebar-foot"),
				appShadow: style(".app").boxShadow,
				sidebarRect: rect("aside.sidebar"),
				workspaceRect: rect("main.workspace"),
				header: rect(".sidebar-chrome")?.bottom,
				topbar: rect(".topbar")?.bottom,
				wordmark: rect(".sidebar-wordmark"),
				wordmarkFont: style(".sidebar-wordmark")?.fontSize,
				headerHeight: rect(".sidebar-chrome")?.height,
			};
		});
		for (const part of ["sidebar", "workspace", "titlebar", "foot"]) {
			assert.equal(frame[part].radius, "0px", `${part} has no rounded corners`);
			assert.equal(frame[part].shadow, "none", `${part} casts no shadow`);
		}
		assert.equal(frame.appShadow, "none");
		assert.equal(frame.sidebar.right, "1px solid", "the sidebar ends in one 1px line");
		assert.equal(frame.workspace.right.startsWith("0px"), true);
		// The sidebar and the conversation sit side by side from the top of the frame to the bottom of the window.
		assert.equal(Math.round(frame.sidebarRect.left), 0);
		assert.equal(Math.round(frame.sidebarRect.right), Math.round(frame.workspaceRect.left));
		// One seam: the header of the sidebar and the hairline under the top bar are the same line, and the word Namzu sits inside it.
		assert.equal(Math.round(frame.header), Math.round(frame.topbar), "header and top bar end on one line");
		assert.equal(frame.headerHeight, 36);
		assert.equal(frame.wordmarkFont, "20px", "the word Namzu is set at the title size");
		assert.ok(frame.wordmark.height <= 36, `the word Namzu fits the header band: ${frame.wordmark.height}`);
		// The brand face really loaded: a broken /fonts path would fall back to the document serif and pass the size checks.
		const brandFace = await w.page.evaluate(async () => {
			await document.fonts.ready;
			return {
				check: document.fonts.check('20px "Geist Serif"'),
				medium: document.fonts.check('500 20px "Geist Serif"'),
				weights: [...document.fonts].filter((f) => f.family.replaceAll('"', "") === "Geist Serif").map((f) => f.weight),
				loaded: [...document.fonts].filter((f) => f.family.replaceAll('"', "") === "Geist Serif").map((f) => f.status),
			};
		});
		assert.equal(brandFace.check, true, "Geist Serif is available to the word Namzu");
		assert.equal(brandFace.medium, true, "Geist Serif has the medium weight the document headings use");
		assert.deepEqual(brandFace.weights, ["100 900"], "Geist Serif is one variable file");
		assert.equal(brandFace.loaded.includes("loaded"), true, `a Geist Serif FontFace is loaded (saw ${JSON.stringify(brandFace.loaded)})`);

		// The foot says what the rail said: the name, and the tooltip with the shortcut.
		await foot.getByRole("button", { name: "Settings", exact: true }).hover();
		await expect(w.page.getByText(/^Settings \((Ctrl\+,|⌘,)\)$/)).toBeVisible({ timeout: T });
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("collapsed: the rail is drawn, and the conversation moves by exactly the width that changes", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 1280, 820);
		await open(w);
		await settled(w);
		const wide = await left(w, "main.workspace");
		await toggle(w).click();
		await collapsed(w);
		await settled(w);
		const rail = w.page.getByRole("navigation", { name: "Main navigation" });
		await expect(rail.getByRole("button", { name: "New conversation", exact: true })).toBeVisible({ timeout: T });
		await expect(rail.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
		await expect(w.page.locator(".sidebar-foot")).toHaveCount(1);
		await expect(w.page.locator(".sidebar-foot").getByRole("button", { name: "Settings" })).toHaveCount(0);
		// Only the gear sits at the bottom: Plugins is in the top stack, under Search, as in the open sidebar.
		const ys = await rail.getByRole("button").evaluateAll((els) => els.map((e) => [e.getAttribute("aria-label"), Math.round(e.getBoundingClientRect().top)]));
		const y = (n) => ys.find(([l]) => l === n)?.[1];
		if (y("Plugins") !== undefined) {
			assert.ok(y("Search") < y("Plugins"), `Plugins under Search: ${JSON.stringify(ys)}`);
			assert.ok(y("Plugins") < y("Settings") - 200, `Plugins is not at the bottom: ${JSON.stringify(ys)}`);
		}
		if (process.env.RAIL_SHOT) await w.page.screenshot({ path: process.env.RAIL_SHOT });
		const narrow = await left(w, "main.workspace");
		assert.equal(Math.round(wide - narrow), 288 - 48, `the conversation moves ${wide - narrow}, the sidebar is 288 and the rail 48`);
		const railLine = await w.page.evaluate(() => {
			const s = getComputedStyle(document.querySelector(".navigation-rail"));
			return { right: `${s.borderRightWidth} ${s.borderRightStyle}`, shadow: s.boxShadow, radius: s.borderRadius };
		});
		assert.deepEqual(railLine, { right: "1px solid", shadow: "none", radius: "0px" }, "the rail is divided from the conversation by the same line");
		await toggle(w).click();
		await open(w);
		await settled(w);
		assert.equal(Math.round(await left(w, "main.workspace")), Math.round(wide));
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("the focus follows a control when the rail and the foot swap places", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 1280, 820);
		await open(w);
		await settled(w);
		await w.page.locator(".sidebar-foot").getByRole("button", { name: "Settings", exact: true }).focus();
		assert.equal(await inFoot(w), true);
		// A narrow window keeps the rail beside an overlay sidebar: the foot gives way to it.
		await size(w, 700, 700);
		await expect.poll(() => inRail(w), { timeout: T }).toBe(true);
		assert.equal(await focusedControl(w), "settings");
		await size(w, 1280, 820);
		await expect.poll(() => inFoot(w), { timeout: T }).toBe(true);
		assert.equal(await focusedControl(w), "settings");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("an update is a row above the foot and, collapsed, one button on the rail, announced once", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 1280, 820);
		await open(w);
		const label = "Restart to update. Namzu 9.9.9 is ready";
		const foot = w.page.locator(".sidebar-foot");
		const notice = w.page.getByRole("region", { name: "Update", exact: true });
		const spoken = w.page.locator("output").filter({ hasText: "9.9.9" });
		await expect(notice).toHaveCount(0);
		await sendUpdate(w, { status: "ready", version: "9.9.9" });
		const row = notice.getByRole("button", { name: label, exact: true });
		await expect(row).toBeVisible({ timeout: T });
		await expect(row).toHaveText("Restart to update");
		await expect(row).toHaveAttribute("title", "Namzu 9.9.9 is ready");
		await expect(spoken).toHaveCount(1);
		await expect(spoken).toHaveText("Namzu 9.9.9 is ready. Restart to update.");
		// The row sits above the foot, and the gear keeps its own name and takes on no mark.
		const [rowBox, footBox] = [await row.boundingBox(), await foot.boundingBox()];
		assert.ok(rowBox.y + rowBox.height <= footBox.y, "the update row is above the foot");
		await expect(foot.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
		await expect(foot.locator("[data-update]")).toHaveCount(0);
		await expect(foot.getByRole("button", { name: /update/i })).toHaveCount(0);
		await toggle(w).click();
		await collapsed(w);
		const rail = w.page.getByRole("navigation", { name: "Main navigation" });
		await expect(rail.getByRole("button", { name: label, exact: true })).toBeVisible({ timeout: T });
		assert.equal(await w.page.getByRole("button", { name: label, exact: true }).count(), 1, "one update button in the tree, never two");
		await expect(rail.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
		await sendUpdate(w, { status: "idle" });
		await expect(rail.getByRole("button", { name: label, exact: true })).toHaveCount(0, { timeout: T });
		await expect(spoken).toHaveCount(0);
		await expect(rail.getByRole("button", { name: "Settings", exact: true })).toBeVisible({ timeout: T });
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("Home is the sidebar's New conversation row, and Settings is a dialog over the frame", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 1280, 820);
		await open(w);
		await w.page.locator(".sidebar-foot").getByRole("button", { name: "Settings", exact: true }).click();
		const sections = w.page.getByRole("navigation", { name: "Settings sections" });
		await expect(sections).toBeVisible({ timeout: T });
		await expect(w.page.locator(".navigation-rail")).toHaveCount(0);
		await w.page.keyboard.press("Escape");
		await expect(sections).toHaveCount(0, { timeout: T });
		await w.page.locator(".sidebar-new-conversation").click();
		await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toBeVisible({ timeout: T });
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
