// The window is two flat regions, the list of conversations and the conversation, divided by one line.
// A closed sidebar takes no room and leaves no strip of icons: its controls are the foot of the sidebar, which
// comes over the page from its button, and in a narrow window opens as a drawer.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-flat-frame.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, peekSidebar } from "./harness.mjs";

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

test("closed: no rail is drawn, and the conversation moves by exactly the sidebar's width", { timeout: 280000 }, async () => {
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
		await expect(w.page.locator(".navigation-rail")).toHaveCount(0);
		await expect(w.page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
		const narrow = await left(w, "main.workspace");
		assert.equal(Math.round(narrow), 0, "the closed sidebar takes no room");
		assert.equal(Math.round(wide - narrow), 288, `the conversation moves ${wide - narrow}, the sidebar is 288`);
		// What the strip held is in the sidebar, which comes over the page without moving the conversation.
		const sidebar = await peekSidebar(w);
		assert.equal(Math.round(await left(w, "main.workspace")), 0, "over the page, the sidebar moves nothing");
		await expect(sidebar.getByRole("button", { name: "New conversation", exact: true })).toBeVisible({ timeout: T });
		await expect(sidebar.locator(".sidebar-foot").getByRole("button", { name: "Settings", exact: true })).toBeVisible();
		// Only the gear sits at the bottom: Plugins is in the top stack, under Search.
		const top = async (name) => (await sidebar.getByRole("button", { name, exact: true }).boundingBox()).y;
		const ys = { Search: await top("Search"), Plugins: await top("Plugins"), Settings: await top("Settings") };
		assert.ok(ys.Search < ys.Plugins, `Plugins under Search: ${JSON.stringify(ys)}`);
		assert.ok(ys.Plugins < ys.Settings - 200, `Plugins is not at the bottom: ${JSON.stringify(ys)}`);
		if (process.env.RAIL_SHOT) await w.page.screenshot({ path: process.env.RAIL_SHOT });
		const line = await sidebar.evaluate((el) => {
			const s = getComputedStyle(el);
			return { right: `${s.borderRightWidth} ${s.borderRightStyle}`, radius: s.borderRadius };
		});
		assert.deepEqual(line, { right: "1px solid", radius: "0px" }, "over the page the sidebar ends in the same line");
		await toggle(w).click();
		await open(w);
		await settled(w);
		assert.equal(Math.round(await left(w, "main.workspace")), Math.round(wide));
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("the keyboard is not lost when a narrow window puts the sidebar away", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 1280, 820);
		await open(w);
		await settled(w);
		const settings = w.page.locator(".sidebar-foot").getByRole("button", { name: "Settings", exact: true });
		await settings.focus();
		await expect(settings).toBeFocused();
		// A narrow window draws no strip: the sidebar goes away whole, and its button takes the keyboard.
		await size(w, 700, 700);
		await expect(toggle(w)).toBeFocused({ timeout: T });
		await expect(w.page.locator(".navigation-rail")).toHaveCount(0);
		await expect(settings).toHaveCount(0);
		// The same button opens it as a drawer, with the same foot, and closing it gives the keyboard back.
		await w.page.keyboard.press("Enter");
		await expect(settings).toBeVisible({ timeout: T });
		await w.page.locator(".sidebar-close").click();
		await expect(settings).toHaveCount(0, { timeout: T });
		await expect(toggle(w)).toBeFocused({ timeout: T });
		await size(w, 1280, 820);
		await expect(settings).toBeVisible({ timeout: T });
		await expect(toggle(w)).toBeFocused();
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

// A browser takes the keyboard off a control that stopped being visible in its own time, which can be before
// the page hears that the window is narrow. The narrow layout's rule is put on first here, so that order is
// the one that happens.
test("the keyboard is not lost when the sidebar is already hidden as the window is found narrow", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 1280, 820);
		await open(w);
		await settled(w);
		const settings = w.page.locator(".sidebar-foot").getByRole("button", { name: "Settings", exact: true });
		const onPage = () => w.page.evaluate(() => document.activeElement === document.body);
		const hide = () => w.page.addStyleTag({ content: ".sidebar { visibility: hidden }" });
		await settings.focus();
		await expect(settings).toBeFocused();
		let hidden = await hide();
		await expect.poll(onPage, { timeout: T }).toBe(true);
		await size(w, 700, 700);
		await expect(toggle(w)).toBeFocused({ timeout: T });
		// A keyboard that had already left the sidebar stays where it was put.
		await hidden.evaluate((style) => style.remove());
		await size(w, 1280, 820);
		// The app has heard of the width once the button says the sidebar is open again.
		await expect(toggle(w)).toHaveAttribute("aria-expanded", "true", { timeout: T });
		await settings.focus();
		await expect(settings).toBeFocused({ timeout: T });
		await settings.evaluate((button) => button.blur());
		hidden = await hide();
		await size(w, 700, 700);
		await expect(toggle(w)).toHaveAttribute("aria-expanded", "false", { timeout: T });
		assert.equal(await onPage(), true, "nothing took the keyboard");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("an update is a row above the foot and, closed, a mark on the sidebar button, announced once", { timeout: 280000 }, async () => {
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
		await settled(w);
		// Closed, the button that brings the sidebar back says there is an update, and no second update button is drawn.
		await expect(w.page.getByRole("button", { name: label, exact: true })).toHaveCount(0);
		await expect(w.page.getByRole("button", { name: "Toggle sidebar, Restart to update", exact: true })).toBeVisible({ timeout: T });
		await expect(toggle(w).locator(".window-titlebar-waiting")).toHaveCount(1);
		const sidebar = await peekSidebar(w);
		await expect(sidebar.getByRole("button", { name: label, exact: true })).toBeVisible({ timeout: T });
		assert.equal(await w.page.getByRole("button", { name: label, exact: true }).count(), 1, "one update button in the tree, never two");
		await expect(spoken).toHaveCount(1);
		const gear = sidebar.getByRole("button", { name: "Settings", exact: true });
		await expect(gear).toBeVisible();
		await sendUpdate(w, { status: "idle" });
		await expect(w.page.getByRole("button", { name: label, exact: true })).toHaveCount(0, { timeout: T });
		await expect(spoken).toHaveCount(0);
		await expect(gear).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Toggle sidebar", exact: true })).toBeVisible();
		await expect(toggle(w).locator(".window-titlebar-waiting")).toHaveCount(0);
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
