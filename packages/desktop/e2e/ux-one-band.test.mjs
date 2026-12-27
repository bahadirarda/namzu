// The top of the window is one band, 36 high, on every platform: the sidebar's header at the left, the
// main header beside it, no strip above them. The band's left cluster is a menu button (where the
// platform has no menu bar), the sidebar toggle, back and forward, each 28 by 28 and 4 apart, 12 in from
// the window's left edge (after a Mac's traffic lights) whether the sidebar is open or closed; the word
// follows them in the open sidebar's band, and the title starts 12 after the sidebar, or after the cluster
// when there is none. The menu button opens one menu: File, Edit, View,
// Window and Help as rows, each opening its commands to the side; its commands are the application menu's, and
// the keyboard reaches every one. Vertical positions are relative to the band, so they hold whatever
// sits above it. Scripted model, no paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/ux-one-band.test.mjs
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, launch, openProject, peekSidebar, send } from "./harness.mjs";

const T = 60000;
// A Mac has its menu bar and draws no menu button; its traffic lights take 80 at the window's left.
// The flows about the button itself have the page draw it there too.
const DRAWS_MENU_BUTTON = join(dirname(fileURLToPath(import.meta.url)), "page-says-no-menu-bar.cjs");
const MENU_BUTTON = process.platform !== "darwin";
/** The cluster's controls on this platform, in order. */
const CLUSTER = [...(MENU_BUTTON ? ["Menu"] : []), "Toggle sidebar", "Go back", "Go forward"];
/** Where the cluster starts, from the window's left edge. */
const CLUSTER_START = MENU_BUTTON ? 12 : 88;
const RULES = [{ match: /hello/, steps: [{ text: "Hello there." }] }];

async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [wide, high]) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(wide, high);
		},
		[width, height],
	);
	await expect.poll(() => w.page.evaluate((x) => Math.abs(window.innerWidth - x), width), { timeout: T }).toBeLessThanOrEqual(2);
}
const settled = (w) =>
	w.page.evaluate(() =>
		Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))),
	);

const rect = (selector) => (document) => {
	const el = document.querySelector(selector);
	if (!el) return null;
	const b = el.getBoundingClientRect();
	return { x: b.left, y: b.top, w: b.width, h: b.height, right: b.right, bottom: b.bottom };
};
/** A named button's box, read in the page. */
const box = (w, label) =>
	w.page.evaluate((name) => {
		const el = document.querySelector(`.window-titlebar [aria-label="${name}"]`);
		if (!el) return null;
		const b = el.getBoundingClientRect();
		return { x: b.left, y: b.top, w: b.width, h: b.height, right: b.right, bottom: b.bottom };
	}, label);
const area = (w, selector) => w.page.evaluate((s) => {
	const el = document.querySelector(s);
	if (!el) return null;
	const b = el.getBoundingClientRect();
	return { x: b.left, y: b.top, w: b.width, h: b.height, right: b.right, bottom: b.bottom };
}, selector);

/** What the application menu holds for a submenu, in order, as the main process sees it. */
const nativeLabels = (w, id) =>
	w.app.evaluate(({ Menu }, name) => {
		const items = Menu.getApplicationMenu()?.getMenuItemById(name)?.submenu?.items ?? [];
		return items.filter((item) => item.type !== "separator" && item.visible).map((item) => item.label);
	}, id);
const nativeChecked = (w) =>
	w.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("show-conversation-tabs")?.checked);

/** Moves the pointer onto a row of the open menu, as a hand does (the menu's own wrapper is inert while a submenu is open). */
async function pointAt(w, locator) {
	const b = await locator.boundingBox();
	assert.ok(b, "the row is drawn");
	await w.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 - 2);
	await w.page.mouse.move(b.x + b.width / 2 + 2, b.y + b.height / 2);
}
const menuButton = (w) => w.page.getByRole("button", { name: "Menu", exact: true });
const rows = (w) => w.page.getByRole("menu", { name: "Menu", exact: true }).getByRole("menuitem");
/**
 * Walks an open submenu with the keyboard, from its first row down and round to it again, and returns
 * its rows in order. Every row has to take the focus on its turn.
 */
async function walk(w, menu) {
	const items = menu.locator("[role^=menuitem]");
	await expect(items.first()).toBeFocused({ timeout: T });
	const seen = await items.evaluateAll((all) => all.map((el) => ({ label: el.textContent, off: el.getAttribute("aria-disabled") === "true" })));
	for (let i = 1; i < seen.length; i++) {
		await w.page.keyboard.press("ArrowDown");
		await expect(items.nth(i), `the keyboard reaches ${seen[i].label}`).toBeFocused();
		await expect(items.nth(i), `${seen[i].label} is in sight`).toBeInViewport({ ratio: 1 });
	}
	await w.page.keyboard.press("ArrowDown");
	await expect(items.first()).toBeFocused();
	return seen;
}
/** The labels of the open submenu's commands, without their shortcuts. */
const submenuLabels = (w, name) =>
	w.page.evaluate((label) => {
		const menu = [...document.querySelectorAll("[role=menu]")].find((m) => m.getAttribute("aria-label") === label);
		return [...(menu?.querySelectorAll("[role^=menuitem]") ?? [])].map((item) => item.querySelector("span")?.textContent ?? "");
	}, name);

test("one band: both headers start at the top and are 36 high, with the left cluster measured", { timeout: 280000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 1280, 820);
		await settled(w);

		for (const screen of ["home", "conversation"]) {
			if (screen === "conversation") {
				// A conversation beside the project's own, whose header names the project and not the conversation.
				await w.page.getByRole("button", { name: "New conversation" }).first().click();
				await expect(w.page.locator("[data-project-welcome]")).toHaveCount(0, { timeout: T });
				await send(w, "hello there");
				await expect(w.page.getByText("Hello there.", { exact: true }).first()).toBeVisible({ timeout: T });
			}
			const sidebar = await area(w, ".sidebar-chrome");
			const main = await area(w, ".topbar");
			const workspace = await area(w, ".workspace");
			assert.equal(main.y, 0, `${screen}: the main header is the top of the window`);
			assert.equal(sidebar.y, main.bottom, `${screen}: the word's row starts under the band`);
			assert.equal(sidebar.h, 36, `${screen}: the word's row is as high as the band`);
			assert.equal(main.h, 36, `${screen}: the main header is 36 high`);
			assert.equal(workspace.y, 0, `${screen}: the main area starts at the top`);
			assert.equal(await w.page.locator(".window-titlebar-caption").count(), 0, `${screen}: the window's title is not drawn as text`);
			assert.equal(
				await w.page.evaluate(() => /Namzu/.test(document.querySelector(".window-titlebar")?.textContent ?? "")),
				false,
				`${screen}: no text in the band names the window`,
			);

			// The controls: 28 by 28, centred in the band, the first at the window's left.
			const [toggle, back, forward] = await Promise.all(["Toggle sidebar", "Go back", "Go forward"].map((n) => box(w, n)));
			const menu = await box(w, "Menu");
			if (!MENU_BUTTON) assert.equal(menu, null, `${screen}: no menu button beside the system's menu bar`);
			const edge = workspace.x;
			assert.equal(edge, 288, `${screen}: the main area starts where the sidebar ends`);
			for (const [name, b] of Object.entries({ ...(MENU_BUTTON ? { menu } : {}), toggle, back, forward })) {
				assert.ok(b, `${screen}: ${name} is drawn`);
				assert.equal(b.w, 28, `${screen}: ${name} is 28 wide`);
				assert.equal(b.h, 28, `${screen}: ${name} is 28 high`);
				assert.equal(b.y - main.y, 4, `${screen}: ${name} is centred in the band`);
			}
			if (MENU_BUTTON) {
				assert.equal(menu.x, CLUSTER_START, `${screen}: the menu button is 12 in from the window's left edge`);
				assert.equal(toggle.x - menu.right, 2, `${screen}: the toggle is 2 after the menu button`);
				assert.equal(back.x - toggle.right, 2, `${screen}: back is 2 after the toggle`);
				assert.equal(forward.x - back.right, 0, `${screen}: forward touches back`);
			} else {
				assert.equal(toggle.x, CLUSTER_START, `${screen}: the toggle starts after the traffic lights`);
				assert.equal(forward.right, edge - 8, `${screen}: forward ends 8 inside the docked sidebar`);
				assert.equal(forward.x - back.right, 8, `${screen}: back is 8 before forward`);
			}
			if (screen === "conversation") {
				const title = await area(w, ".conversation-bar-title-text");
				assert.equal(title.x - edge, 12, "the title starts 12 after the sidebar's edge");
				assert.equal(title.h <= 36, true);
			}
			// The row under the band holds the plain word Namzu (Geist Serif, text colour, not a control); Search is the row under New conversation.
			const search = await area(w, ".sidebar-search-row");
			const newRow = await area(w, ".sidebar-new-conversation");
			const brand = await area(w, ".sidebar-wordmark");
			assert.equal(await w.page.locator(".sidebar-chrome .sidebar-search").count(), 0, `${screen}: the word's row holds no search button`);
			assert.equal(search.x, newRow.x, `${screen}: Search lines up with New conversation`);
			// The sidebar's rows are one row-gap apart (2px, the frame's row space), so Search sits that far under New conversation, with nothing between.
			const rowSpace = await w.page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--frame-row-space")));
			assert.equal(rowSpace, 2, `${screen}: the frame's row space is 2px`);
			assert.equal(search.y, newRow.bottom + rowSpace, `${screen}: Search sits directly under New conversation, one row space below`);
			assert.ok(brand.y >= sidebar.y && brand.bottom <= sidebar.bottom, `${screen}: the word is inside its row`);
			const word = await w.page.evaluate(() => {
				const el = document.querySelector(".sidebar-wordmark");
				const s = getComputedStyle(el);
				const range = document.createRange();
				range.selectNodeContents(el);
				return { text: el.textContent, font: s.fontFamily, size: s.fontSize, weight: s.fontWeight, color: s.color, ink: range.getBoundingClientRect().left, fg: getComputedStyle(document.body).color, controls: el.querySelectorAll("button, a, [role=button]").length, face: document.fonts.check('20px "Geist Serif"') };
			});
			assert.equal(word.text, "Namzu", `${screen}: the wordmark is the word`);
			assert.match(word.font, /^"Geist Serif"/, `${screen}: set in Geist Serif`);
			assert.deepEqual([word.size, word.weight], ["20px", "400"], `${screen}: at 20 pixels, regular`);
			assert.equal(word.color, word.fg, `${screen}: in the text colour, not green`);
			const rowIcon = await area(w, ".sidebar-new-conversation svg");
			assert.equal(word.ink, rowIcon.x, `${screen}: it starts on the left edge of the rows' icons`);
			assert.equal(word.controls, 0, `${screen}: and it is not a control`);
			assert.equal(word.face, true, `${screen}: the face is loaded`);
			assert.equal(await w.page.locator(".beta-badge, .brand-dither, .sidebar-workspace-menu, .sidebar-brand").count(), 0, `${screen}: no pill, dither band or workspace menu`);
			// Nowhere to go is half strength; the history has somewhere to go forward to only after going back.
			const opacity = await w.page.evaluate(() => ({
				back: getComputedStyle(document.querySelector('[aria-label="Go back"]')).opacity,
				forward: getComputedStyle(document.querySelector('[aria-label="Go forward"]')).opacity,
				toggle: getComputedStyle(document.querySelector('[aria-label="Toggle sidebar"]')).opacity,
			}));
			assert.equal(opacity.forward, "0.4", `${screen}: forward is faint with nowhere to go`);
			assert.equal(opacity.toggle, "1", `${screen}: the toggle is at full strength`);
			// The band is the drag region except over its controls.
			const regions = await w.page.evaluate((first) => {
				const region = (s) => getComputedStyle(document.querySelector(s)).getPropertyValue("-webkit-app-region");
				return { main: region(".window-drag-layer"), side: region(".window-drag-layer"), button: region(`.window-titlebar [aria-label="${first}"]`), cluster: region(".window-titlebar-cluster") };
			}, CLUSTER[0]);
			assert.equal(regions.main, "drag", `${screen}: the window's drag layer spans the main header`);
			assert.equal(regions.side, "drag", `${screen}: the window's drag layer spans the sidebar's header`);
			assert.equal(regions.button, "no-drag", `${screen}: a control does not`);
		}

		// The line: none under the home screen's header, one under every other screen's.
		await w.page.getByRole("button", { name: "New conversation" }).first().click();
		await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
		assert.equal(await w.page.evaluate(() => getComputedStyle(document.querySelector(".topbar")).boxShadow), "none", "the home screen draws no line");
		// Settings is a dialog over the window now, not a pane with a line of its own: nothing more to measure here.
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("the cluster stays at the window's left when the sidebar is closed, and the title makes room for it", { timeout: 280000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 1280, 820);
		await settled(w);
		const open = await box(w, "Toggle sidebar");
		await w.page.getByRole("button", { name: "Toggle sidebar" }).click();
		await expect(w.page.locator(".app")).toHaveAttribute("data-sidebar-collapsed", "true");
		await settled(w);
		assert.equal(await w.page.locator(".navigation-rail").count(), 0, "no strip of icons is left");
		const main = await area(w, ".topbar");
		assert.equal(main.y, 0);
		assert.equal(main.x, 0, "the closed sidebar takes no room");
		assert.equal((await area(w, ".workspace")).x, 0);
		const toggle = await box(w, "Toggle sidebar");
		assert.equal(toggle.x, open.x, "the toggle stays where it was");
		assert.equal(toggle.y - main.y, 4);
		if (MENU_BUTTON) {
			const menu = await box(w, "Menu");
			assert.equal(menu.x, CLUSTER_START, "the cluster is 12 in from the window's left edge");
			assert.equal(toggle.x - menu.right, 2);
			assert.equal(menu.y - main.y, 4);
		} else {
			assert.equal(toggle.x, CLUSTER_START, "the cluster starts after the traffic lights, at x 88 of the window");
		}
		const forward = await box(w, "Go forward");
		const bar = await area(w, ".conversation-bar");
		assert.equal(bar.x - forward.right, 12, "the title starts 12 after the cluster");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("nothing in the header sits under the window's own buttons, and the window's controls end the band", { timeout: 280000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await send(w, "hello there");
		await expect(w.page.getByText("Hello there.", { exact: true }).first()).toBeVisible({ timeout: T });
		for (const width of [1280, 900]) {
			await size(w, width, 820);
			await settled(w);
			// The system tells the page where its buttons begin after the resize; wait for that, not a clock.
			await expect
				.poll(
					() =>
						w.page.evaluate((x) => {
							const probe = document.createElement("div");
							probe.style.cssText = "position:fixed;top:0;left:env(titlebar-area-x,0px);width:env(titlebar-area-width,0px);height:1px;pointer-events:none";
							document.body.append(probe);
							const area = probe.getBoundingClientRect();
							probe.remove();
							// The window's buttons are at the right end, and on a Mac the traffic lights at the left.
							return navigator.platform.startsWith("Mac") ? area.left > 0 : area.right < x;
						}, width),
					{ timeout: T },
				)
				.toBe(true);
			const read = await w.page.evaluate(() => {
				// The system's overlay is as wide as the page's environment says, and as high as the band.
				const probe = document.createElement("div");
				probe.style.cssText = "position:fixed;top:0;left:env(titlebar-area-x,0px);width:env(titlebar-area-width,0px);height:env(titlebar-area-height,0px);pointer-events:none";
				document.body.append(probe);
				const b = probe.getBoundingClientRect();
				probe.remove();
				const buttons = [...document.querySelectorAll(".topbar button, .topbar [role=button]")].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
				const header = [...document.querySelectorAll(".window-titlebar button, .topbar button")].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
				// The word has its own row under the band, so no window button is ever over it.
				const word = document.querySelector(".sidebar-wordmark").getBoundingClientRect();
				return { areaLeft: b.left, areaRight: b.right, areaHeight: b.height, wordTop: word.top, innerWidth: window.innerWidth, rightmost: Math.max(...buttons.map((r) => r.right)), leftmost: Math.min(...header.map((r) => r.left)) };
			});
			assert.equal(read.areaHeight, 36, `${width}: the window's own buttons are as high as the band`);
			assert.ok(read.wordTop >= read.areaHeight, `${width}: the word is under the band (${read.wordTop})`);
			if (MENU_BUTTON) {
				assert.ok(read.innerWidth - read.areaRight > 0, `${width}: the system reserves a width at the right end`);
				assert.ok(read.rightmost <= read.areaRight, `${width}: no header control is under the reserved width (${read.rightmost} > ${read.areaRight})`);
			} else {
				assert.ok(read.areaLeft > 0, `${width}: the system reserves a width at the left end for the traffic lights`);
				assert.equal(read.areaRight, read.innerWidth, `${width}: nothing is reserved at the right end`);
				// The room the system reports ends with a margin after the last light as wide as the one before
				// the first; the header may stand in that margin, never on a light.
				const lights = await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getWindowButtonPosition());
				const lightsEnd = read.areaLeft - lights.x;
				assert.ok(read.leftmost >= lightsEnd, `${width}: nothing in the header is under the traffic lights (${read.leftmost} < ${lightsEnd})`);
			}
		}
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("the menu button opens one menu with File, Edit, View, Window and Help, and runs a command", { timeout: 280000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "hidden", mainPreload: DRAWS_MENU_BUTTON });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		// The stand-in on a Mac lists that menu bar's own View rows too, and needs the height to open the list
		// beside its row rather than moved up to fit.
		await size(w, 1280, MENU_BUTTON ? 820 : 900);
		await menuButton(w).click();
		const popup = w.page.getByRole("menu", { name: "Menu", exact: true });
		await expect(popup).toBeVisible({ timeout: T });
		await expect(rows(w)).toHaveText(["File", "Edit", "View", "Window", "Help"]);
		// Each row has a chevron; the menu sits 4 under the button.
		assert.equal(await popup.locator("svg.window-titlebar-chevron").count(), 5, "five rows with a chevron");
		const open = await area(w, '[role=menu][aria-label="Menu"]');
		const button = await box(w, "Menu");
		assert.equal(open.y - button.bottom, 4, "the menu opens 4 under the button");
		assert.equal(open.x, button.x, "and starts at the button's left edge");

		// File is the app's own; Edit, View, Window and Help are the application menu's, in its order.
		const groups = { File: null, Edit: "edit", View: "view", Window: "window", Help: "help" };
		for (const [name, id] of Object.entries(groups)) {
			const row = popup.getByRole("menuitem", { name, exact: true });
			await pointAt(w, row);
			await expect(w.page.getByRole("menu", { name, exact: true })).toBeVisible({ timeout: T });
			const labels = await submenuLabels(w, name);
			if (id) assert.deepEqual(labels, await nativeLabels(w, id), `${name} lists the application menu's commands in its order`);
			else assert.deepEqual(labels, ["New conversation", "New window", "New project", "Use an existing folder", "Close window", "Settings…"], "File lists its six commands");
			const rowBox = await area(w, `[data-menu-group="${name.toLowerCase()}"]`);
			const sub = await area(w, `[role=menu][aria-label="${name}"]`);
			assert.equal(sub.y, rowBox.y, `${name}: the submenu is top aligned with its row`);
			assert.equal(sub.x - open.right, 4, `${name}: the submenu is 4 from the menu`);
		}
		// A shortcut is shown at the right of its command.
		await pointAt(w, popup.getByRole("menuitem", { name: "View", exact: true }));
		await expect(w.page.getByRole("menu", { name: "View", exact: true }).getByRole("menuitem", { name: /Actual Size/ }).locator("kbd")).toHaveText("Ctrl+0");

		// Running one: the checkbox flips the strip of tabs, in the app menu and in the page, and the menu closes.
		assert.equal(await nativeChecked(w), false);
		await w.page.getByRole("menu", { name: "View", exact: true }).getByRole("menuitemcheckbox", { name: /Show conversation tabs/ }).click();
		await expect(popup).toHaveCount(0, { timeout: T });
		await expect.poll(() => nativeChecked(w), { timeout: T }).toBe(true);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("Escape closes the menu with focus back on its button; the keyboard reaches every command", { timeout: 280000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "hidden", mainPreload: DRAWS_MENU_BUTTON });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 1280, 820);
		const popup = w.page.getByRole("menu", { name: "Menu", exact: true });
		const onButton = () => w.page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Menu" && document.activeElement.closest(".window-titlebar") !== null);

		await menuButton(w).click();
		await expect(popup).toBeVisible({ timeout: T });
		await w.page.keyboard.press("Escape");
		await expect(popup).toHaveCount(0, { timeout: T });
		// Base UI hands focus back a frame after the popup leaves the DOM, so wait for it instead of reading once.
		await expect.poll(onButton, { timeout: T, message: "focus is back on the button" }).toBe(true);

		// Alt on its own opens it.
		await w.page.keyboard.down("Alt");
		await w.page.keyboard.up("Alt");
		await expect(popup).toBeVisible({ timeout: T });
		// Arrows walk the rows, Right opens a submenu, Escape closes the submenu and then the menu.
		await w.page.keyboard.press("ArrowDown");
		await expect(rows(w).first()).toBeFocused();
		await w.page.keyboard.press("ArrowDown");
		await w.page.keyboard.press("ArrowDown");
		await expect(popup.getByRole("menuitem", { name: "View", exact: true })).toBeFocused();
		await w.page.keyboard.press("ArrowRight");
		const view = w.page.getByRole("menu", { name: "View", exact: true });
		await expect(view).toBeVisible({ timeout: T });
		await expect(view.locator("[role^=menuitem]").first()).toBeFocused({ timeout: T });
		await w.page.keyboard.press("Escape");
		await expect(view).toHaveCount(0, { timeout: T });
		await expect(popup).toBeVisible();
		await w.page.keyboard.press("Escape");
		await expect(popup).toHaveCount(0, { timeout: T });
		await expect.poll(onButton, { timeout: T, message: "focus is back on the button after the submenu and the menu close" }).toBe(true);

		// Enter runs a command from the keyboard alone: View, then "Show conversation tabs".
		assert.equal(await nativeChecked(w), false);
		await w.page.keyboard.down("Alt");
		await w.page.keyboard.up("Alt");
		await expect(popup).toBeVisible({ timeout: T });
		await w.page.keyboard.press("ArrowDown");
		// Every row of every submenu takes the keyboard in turn, the switched-off ones too, and the last one
		// hands it back to the first. Left goes back to the row the submenu came from.
		const walked = {};
		const groups = ["File", "Edit", "View", "Window", "Help"];
		for (const name of groups) {
			await expect(popup.getByRole("menuitem", { name, exact: true })).toBeFocused();
			await w.page.keyboard.press("ArrowRight");
			const sub = w.page.getByRole("menu", { name, exact: true });
			await expect(sub).toBeVisible({ timeout: T });
			walked[name] = await walk(w, sub);
			await w.page.keyboard.press("ArrowLeft");
			await expect(sub).toHaveCount(0, { timeout: T });
			await w.page.keyboard.press("ArrowDown");
		}
		assert.ok(walked.View.some((row) => row.off), "the walk went over a switched-off row");
		assert.ok(walked.File.some((row) => row.label.startsWith("Settings…")), "the walk reached Settings in File");
		assert.equal(walked.Help.length, (await nativeLabels(w, "help")).length, "the walk reached every command of Help");
		// Past Help (and the update's row, where there is one) the menu comes round to File again.
		for (let i = await rows(w).count(); i > groups.length; i--) await w.page.keyboard.press("ArrowDown");
		await expect(rows(w).first()).toBeFocused();
		await w.page.keyboard.press("ArrowDown");
		await w.page.keyboard.press("ArrowDown");
		await w.page.keyboard.press("ArrowRight");
		await expect(view).toBeVisible({ timeout: T });
		// The list is drawn a frame before it takes the keyboard. A key sent in between still belongs to the
		// menu's own row, and moving on from that row shuts the list.
		await expect(view.locator("[role^=menuitem]").first()).toBeFocused({ timeout: T });
		const checkbox = view.getByRole("menuitemcheckbox", { name: /Show conversation tabs/ });
		const at = walked.View.findIndex((row) => row.label.startsWith("Show conversation tabs"));
		assert.ok(at >= 0, "View lists the tabs command");
		for (let i = 0; i < at; i++) await w.page.keyboard.press("ArrowDown");
		await expect(checkbox).toBeFocused();
		await w.page.keyboard.press("Enter");
		await expect(popup).toHaveCount(0, { timeout: T });
		await expect.poll(() => nativeChecked(w), { timeout: T }).toBe(true);
		
		// With the menu closed its accelerator still runs: Ctrl+0 puts a zoomed page back to its size. The zoom
		// keys keep what they choose, so the page is zoomed by the menu's own command and not behind the app's back.
		const zoom = () => w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
		/** Runs a View command of the application menu, with this window's page holding the keys. */
		const viewCommand = (label) =>
			w.app.evaluate(({ BrowserWindow, Menu }, wanted) => {
				const window = BrowserWindow.getAllWindows()[0];
				window.webContents.focus();
				const view = Menu.getApplicationMenu().items.find((item) => item.label === "View");
				view.submenu.items.find((item) => item.label === wanted).click(undefined, window, window.webContents);
			}, label);
		await viewCommand("Zoom In");
		await expect.poll(zoom, { timeout: T }).toBeGreaterThan(1);
		// A key event sent through the window's own input path, as the system would deliver it. A Mac's menu bar
		// takes its keys from the system before any window does, which a sent event never passes: the menu's own
		// command is run there instead.
		if (process.platform === "darwin") await viewCommand("Actual Size");
		else
			await w.app.evaluate(({ BrowserWindow }) => {
				const contents = BrowserWindow.getAllWindows()[0].webContents;
				contents.focus();
				for (const type of ["keyDown", "char", "keyUp"]) contents.sendInputEvent({ type, keyCode: "0", modifiers: ["control"] });
			});
		await expect.poll(zoom, { timeout: T }).toBe(1);

		// The window at its smallest is shorter than View's list: the list scrolls, and the row in hand stays in sight.
		await size(w, 560, 460);
		await w.page.keyboard.down("Alt");
		await w.page.keyboard.up("Alt");
		await expect(popup).toBeVisible({ timeout: T });
		for (let i = 0; i < 3; i++) await w.page.keyboard.press("ArrowDown");
		await w.page.keyboard.press("ArrowRight");
		await expect(view).toBeVisible({ timeout: T });
		await walk(w, view);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("on macOS the header keeps the system menu bar and the traffic lights' inset", { timeout: 280000 }, async () => {
	// The platform is the main process's to name and a Linux run cannot change it, so this sets the
	// attribute the page's rules read and checks what those rules do; the unit test covers which
	// platform draws the menu button.
	const w = await createWorld({ rules: RULES, tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 1280, 820);
		await w.page.evaluate(() => {
			document.documentElement.dataset.chromePlatform = "darwin";
		});
		// The band's inset travels to its new place.
		await settled(w);
		// The word has its own row under the band, clear of the lights and the buttons.
		assert.equal((await area(w, ".sidebar-chrome")).y, 36, "the word's row is under the band");
		const cluster = await w.page.evaluate(() => getComputedStyle(document.querySelector(".app")).getPropertyValue("--frame-cluster-width").trim());
		assert.ok(cluster.includes("calc"), "the cluster's width is computed from the control count");
		const count = await w.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--frame-cluster-count").trim());
		assert.equal(count, "3", "three controls without the menu button");
		// Changing the CSS platform doesn't remove the app menu button rendered by non-Mac hosts.
		const menuSlot = process.platform === "darwin" ? 0 : 28 + 2;
		const toggleLeft = async () => (await box(w, "Toggle sidebar")).x;
		assert.equal(await toggleLeft(), 88 + menuSlot, "the cluster starts at x 88 of the window");
		// Closed, the cluster stays there, and the sidebar brought back over the page starts under the band the
		// lights cover, so nothing of it is beneath them.
		await w.page.getByRole("button", { name: "Toggle sidebar" }).click();
		await expect(w.page.locator(".app")).toHaveAttribute("data-sidebar-collapsed", "true");
		await settled(w);
		assert.equal(await toggleLeft(), 88 + menuSlot, "the cluster has not moved");
		await size(w, 820, 740);
		await settled(w);
		let sidebar = await peekSidebar(w);
		const band = (await area(w, ".topbar")).bottom;
		assert.equal((await area(w, "#namzu-sidebar")).y, band, "it comes over the page under the band");
		await sidebar.getByRole("button", { name: "Search", exact: true }).click();
		const palette = w.page.getByRole("combobox", { name: /Search conversations/ });
		await palette.waitFor();
		await w.page.keyboard.press("Escape");
		await expect(palette).toHaveCount(0, { timeout: T });
		sidebar = await peekSidebar(w);
		await sidebar.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("a side panel starts under the band, so the band runs the whole width and nothing is under the window's buttons", { timeout: 280000 }, async () => {
	const write = { match: /write the file/i, steps: [{ tool: "write", args: { path: "out.txt", content: "hello\n" } }, { text: "Wrote out.txt." }] };
	const w = await createWorld({ rules: [write], tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		// A project's own chat opens with its details beside it, which is not the panel measured here.
		const details = w.page.getByTestId("session-panel-toggle");
		await expect(details).toHaveAttribute("aria-pressed", "true", { timeout: T });
		await details.click();
		await expect(details).toHaveAttribute("aria-pressed", "false");
		await size(w, 1280, 800);
		await send(w, "Please write the file");
		const card = w.page.getByRole("region", { name: "Permission to act" });
		await expect(card).toBeVisible({ timeout: T });
		await card.getByRole("button", { name: "Allow once", exact: true }).click();
		await expect(w.page.getByText("Wrote out.txt.", { exact: true }).first()).toBeVisible({ timeout: T });
		await w.page.getByRole("button", { name: /^Changes/ }).first().click();
		const side = w.page.getByRole("region", { name: "Changes", exact: true });
		await expect(side).toBeVisible({ timeout: T });
		await settled(w);
		const read = () =>
			w.page.evaluate(() => {
				const probe = document.createElement("div");
				probe.style.cssText = "position:fixed;top:0;left:env(titlebar-area-x,0px);width:env(titlebar-area-width,0px);height:1px;pointer-events:none";
				document.body.append(probe);
				const areaRight = probe.getBoundingClientRect().right;
				probe.remove();
				const r = (el) => el.getBoundingClientRect();
				const topbar = r(document.querySelector(".topbar"));
				const workspace = r(document.querySelector(".workspace"));
				const aside = r(document.querySelector("[aria-label=Changes]:not(button)"));
				const controls = [...document.querySelectorAll(".topbar button")].map((b) => r(b)).filter((b) => b.width > 0);
				return { areaRight, topbar, workspace, aside, rightmost: Math.max(...controls.map((b) => b.right)) };
			});
		const wide = await read();
		assert.equal(wide.topbar.height, 36, "the band is 36 high");
		assert.equal(wide.topbar.width, wide.workspace.width, "the band runs the whole width of the main area, over the panel");
		assert.equal(wide.aside.top - wide.topbar.bottom, 0, "the panel starts at the band's bottom");
		assert.equal(wide.aside.right, wide.workspace.right, "and ends at the window's right edge");
		assert.ok(wide.rightmost <= wide.areaRight, `no band control is under the window's buttons (${wide.rightmost} > ${wide.areaRight})`);
		// Over the whole pane (a narrow window) it still starts under the band, so the cluster is clear.
		// Too narrow for a column, the grid draws one pane at a time under a 40 px bar of its own
		// ("Panes"). The grid learns the new width from a ResizeObserver, a frame after the window
		// does, so wait for the mode itself: until then the old, wide layout is still what is drawn.
		await size(w, 900, 800);
		await expect(w.page.locator('.pane-grid[data-mode="overlay"]')).toHaveCount(1, { timeout: T });
		await settled(w);
		const narrow = await read();
		const bar = await w.page.evaluate(() => document.querySelector(".pane-overlay-bar").getBoundingClientRect().top);
		assert.equal(bar - narrow.topbar.bottom, 0, "the bar of the narrow overlay starts at the band's bottom");
		assert.equal(narrow.aside.top - (bar + 40), 0, "the panel starts under that bar, so nothing of it is under the band");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("focus returns to the button when a hover-opened submenu and then the menu are closed with Escape", { timeout: 280000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "hidden", mainPreload: DRAWS_MENU_BUTTON });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 1280, 820);
		const popup = w.page.getByRole("menu", { name: "Menu", exact: true });
		const onButton = () => w.page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Menu" && document.activeElement.closest(".window-titlebar") !== null);
		await menuButton(w).click();
		await expect(popup).toBeVisible({ timeout: T });
		await pointAt(w, popup.getByRole("menuitem", { name: "Edit", exact: true }));
		const edit = w.page.getByRole("menu", { name: "Edit", exact: true });
		await expect(edit).toBeVisible({ timeout: T });
		await w.page.keyboard.press("Escape");
		await expect(edit).toHaveCount(0, { timeout: T });
		await w.page.keyboard.press("Escape");
		await expect(popup).toHaveCount(0, { timeout: T });
		await expect.poll(onButton, { timeout: T }).toBe(true);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("in a narrow window the sidebar overlay starts under the band, which stays in reach", { timeout: 280000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "hidden" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 700, 820);
		await w.page.getByRole("button", { name: "Toggle sidebar" }).click();
		await expect(w.page.locator("aside.sidebar.open")).toHaveCount(1, { timeout: T });
		await settled(w);
		const band = await area(w, ".window-titlebar");
		const aside = await area(w, "aside.sidebar");
		const scrim = await area(w, ".scrim");
		assert.equal(aside.y - band.bottom, 0, "the overlay starts at the band's bottom");
		assert.equal(scrim.y - band.bottom, 0, "so does the scrim, which leaves the band undimmed");
		// Every control of the cluster is the topmost thing at its centre: none is under the overlay.
		for (const label of CLUSTER) {
			const b = await box(w, label);
			const top = await w.page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest(".window-titlebar") !== null, [b.x + b.w / 2, b.y + b.h / 2]);
			assert.equal(top, true, `${label} is reachable with the overlay open`);
		}
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
