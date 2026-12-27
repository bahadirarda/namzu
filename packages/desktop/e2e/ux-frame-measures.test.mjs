// The frame obeys one rhythm, measured in the real app at 1280 by 820: the header band is 36 high, the word's
// row under it in the sidebar is 36 too (with the strip of tabs and with the conversation bar, and after Settings), a tab is 28 high and 4 from the top, every sidebar row is 32 high with 2 between rows (a
// conversation row in the lists is 28 high with 2 between rows) and its box from x 8 to x 277, every label starts at x 44 (navigation, project, conversation and Settings
// section rows), an idle conversation row keeps no place for a state mark, a section title's text starts at x 18 in a
// 28 band with 22 above and 4 below, the end controls of a row are 24 by 24 and 4 from its end, the foot
// is 45 high with 28 buttons (the Computer Use button 32), and the selected row is 16 percent of the text colour in both themes. The
// main header draws its line on every screen but the home screen, Settings included. The header's buttons
// start the title bar at the window's left; the word Namzu has its own row under them, on the rows' left
// edge. A closed sidebar takes no room, and over the page it keeps the same numbers.
// Scripted model, no paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/ux-frame-measures.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome, peekSidebar, send } from "./harness.mjs";

const T = 60000;
const RULES = [{ match: /hello/, steps: [{ text: "Hello there." }] }];
// The header's buttons: 28 wide and 2 apart (back and forward touch), 12 in from the window's left edge, with
// 12 after them. A Mac has three, after its traffic lights' 88; elsewhere the application menu's button is a
// fourth.
const MAC = process.platform === "darwin";
const BUTTONS = MAC ? 3 : 4;
const CLUSTER_END = (MAC ? 88 : 12) + BUTTONS * 28 + (BUTTONS - 2) * 2 + 12;

async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [wide, high]) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(wide, high);
		},
		[width, height],
	);
	await expect.poll(() => w.page.evaluate((x) => Math.abs(window.innerWidth - x), width), { timeout: T }).toBeLessThanOrEqual(2);
}

/** What the page has settled on: the animations of the grid have finished. */
const settled = (w) =>
	w.page.evaluate(() =>
		Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))),
	);

/** Where the first letter of an element's own text is drawn, and the box of the element. */
const MEASURE = () => {
	const rect = (el) => {
		if (!el) return null;
		const b = el.getBoundingClientRect();
		return { x: b.left, y: b.top, w: b.width, h: b.height, right: b.right, bottom: b.bottom };
	};
	const labelX = (el) => {
		if (!el) return null;
		const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			if (!node.textContent.trim()) continue;
			const range = document.createRange();
			range.selectNodeContents(node);
			return range.getBoundingClientRect().left;
		}
		return null;
	};
	const row = (el, label) => (el ? { ...rect(el), label: labelX(label), radius: getComputedStyle(el).borderTopLeftRadius } : null);
	const q = (s) => document.querySelector(s);
	const visible = (el) => el.getBoundingClientRect().width > 0;
	const heading = q(".sidebar-project-heading");
	const foot = [...document.querySelectorAll(".sidebar-foot")].find(visible);
	const conv = q("li[data-thread-item]:not(.sidebar-overview-list *) .sidebar-conversation-button");
	const pal = q(".sidebar-pal-row");
	const title = (band) => {
		const previous = band.previousElementSibling ?? band.parentElement.previousElementSibling;
		const next = band.nextElementSibling;
		const b = band.getBoundingClientRect();
		const text = band.querySelector("h2, h3") ?? band;
		return {
			band: rect(band),
			x: labelX(text),
			fontSize: getComputedStyle(text).fontSize,
			lineHeight: getComputedStyle(text).lineHeight,
			weight: getComputedStyle(text).fontWeight,
			above: previous ? b.top - previous.getBoundingClientRect().bottom : null,
			below: next ? next.getBoundingClientRect().top - b.bottom : null,
			action: rect(band.querySelector(".sidebar-add-project")),
		};
	};
	const projects = q('[data-sidebar-section="Projects"] .sidebar-section-head');
	const workspace = q(".workspace");
	return {
		sidebar: rect(q("aside.sidebar")),
		chrome: rect(q(".sidebar-chrome")),
		chromeShadow: getComputedStyle(q(".sidebar-chrome")).boxShadow,
		topbar: rect(q(".topbar")),
		topbarShadow: getComputedStyle(q(".topbar")).boxShadow,
		topbarVisible: visible(q(".topbar")),
		workspace: rect(workspace),
		paneLine: { height: getComputedStyle(workspace, "::before").height, shadow: getComputedStyle(workspace, "::before").boxShadow },
		settingsHeader: rect(q(".plugins-sidebar-header")),
		settingsHeaderShadow: q(".plugins-sidebar-header") ? getComputedStyle(q(".plugins-sidebar-header")).boxShadow : null,
		brand: rect(q(".sidebar-wordmark")),
		brandInk: (() => { const el = q(".sidebar-wordmark"); const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect().left; })(),
		search: rect(q(".sidebar-search-row")),
		gone: document.querySelectorAll(".beta-badge, .brand-dither, .sidebar-workspace-menu, .sidebar .namzu-wordmark").length,
		newConversation: row(q(".sidebar-new-conversation"), q(".sidebar-new-conversation")),
		scheduled: q('.sidebar-scheduled-row[data-control="scheduled"]') ? row(q('.sidebar-scheduled-row[data-control="scheduled"]'), q(".sidebar-scheduled-name")) : null,
		plugins: q('.sidebar-scheduled-row[data-control="customize"]') ? row(q('.sidebar-scheduled-row[data-control="customize"]'), q('.sidebar-scheduled-row[data-control="customize"] .sidebar-scheduled-name')) : null,
		library: q('.sidebar-scheduled-row[data-control="library"]') ? row(q('.sidebar-scheduled-row[data-control="library"]'), q('.sidebar-scheduled-row[data-control="library"] .sidebar-scheduled-name')) : null,
		projects: q('.sidebar-scheduled-row[data-control="projects"]') ? row(q('.sidebar-scheduled-row[data-control="projects"]'), q('.sidebar-scheduled-row[data-control="projects"] .sidebar-scheduled-name')) : null,
		pal: pal ? row(pal, pal.querySelector("span:not(.pal-character):not(.pal-avatar)")) : null,
		project: heading ? { ...row(heading, heading.querySelector(".sidebar-project-name")), icon: rect(heading.querySelector(".sidebar-project-folder")) } : null,
		overview: q(".sidebar-overview-list li") ? rect(q(".sidebar-overview-list li")) : null,
		conversation: conv ? row(conv, conv.querySelector(".conversation-row-title")) : null,
		conversationBackground: conv ? getComputedStyle(conv).backgroundColor : null,
		mark: rect(q("li[data-thread-item]:not(.sidebar-overview-list *) .conversation-row-mark")),
		projectsTitle: projects ? title(projects) : null,
		settingsRows: [...document.querySelectorAll(".settings-sidebar-navigation button")].map((b) => row(b, b.querySelector("span"))),
		foot: rect(foot),
		footButtons: foot ? [...foot.querySelectorAll("button")].map((b) => ({ ...rect(b), icon: rect(b.querySelector("svg")), computerUse: b.classList.contains("computer-use-launcher") })) : [],
		windowHeight: window.innerHeight,
		tab: rect(q(".conversation-tab")),
		controls: [...document.querySelectorAll(".conversation-bar-buttons > button")].map(rect),
		titleX: labelX(q(".conversation-bar-title") ?? q(".breadcrumb")),
	};
};

/** The numbers every screen with the sidebar open holds. */
function checkSidebar(m, tag, { header = true } = {}) {
	if (header) {
		assert.equal(m.chrome.h, 36, `${tag}: the sidebar header is 36 high`);
		assert.equal(m.chromeShadow, "none", `${tag}: the sidebar header draws no line under it`);
	}
	assert.equal(m.foot.h, 45, `${tag}: the foot is 45 high`);
	assert.equal(m.foot.bottom, m.windowHeight, `${tag}: the foot ends the window`);
	for (const b of m.footButtons) {
		// The Computer Use button at the foot's end is the larger one.
		const size = b.computerUse ? 32 : 28;
		assert.equal(b.h, size, `${tag}: a foot button is ${size} high`);
		assert.equal(b.w, size, `${tag}: and ${size} wide`);
	}
	assert.equal(m.footButtons[0].icon.x + m.footButtons[0].icon.w / 2, 26, `${tag}: the first foot button's icon is on the icons' column (x 26)`);
	assert.equal(m.footButtons[0].y - m.foot.y, 9, `${tag}: a foot button is 8 under the foot's line (1px)`);
	assert.equal(m.foot.bottom - m.footButtons[0].bottom, 8, `${tag}: and 8 above the window's edge`);
}

for (const tabs of ["shown", "hidden"]) {
	test(`the frame holds its numbers with ${tabs === "shown" ? "the strip of tabs" : "the conversation bar"}`, { timeout: 280000 }, async () => {
		const w = await createWorld({ tabs, rules: RULES });
		let failed = true;
		try {
			await launch(w);
			await openProjectHome(w);
			await size(w, 1280, 820);
			await expect(w.page.locator(".sidebar-chrome")).toBeVisible({ timeout: T });
			await settled(w);

			// The home screen: nothing to separate, so no line under the main header.
			const home = await w.page.evaluate(MEASURE);
			assert.equal(home.topbarShadow, "none", `${tabs} home: the main header draws no line`);
			assert.equal(home.topbar.h, 36, `${tabs} home: the main header is 36 high`);

			await send(w, "hello there");
			await expect(w.page.getByText("Hello there.").first()).toBeVisible({ timeout: T });
			await settled(w);
			const m = await w.page.evaluate(MEASURE);
			const tag = `${tabs} conversation`;

			// A. The band is 36 and the word's row starts where it ends, as high; B. the main header draws its line,
			// the sidebar's does not.
			assert.equal(m.topbar.h, 36, `${tag}: the top bar is 36 high`);
			assert.equal(m.chrome.y, m.topbar.bottom, `${tag}: the word's row starts under the header band`);
			assert.equal(m.chrome.h, 36, `${tag}: and is as high`);
			assert.match(m.topbarShadow, /^rgba?\(.*\) 0px -1px 0px 0px inset$/, `${tag}: the main header draws its 1px line inside the band`);
			if (tabs === "shown") {
				assert.equal(m.tab.h, 28, `${tag}: a tab is 28 high`);
				assert.equal(m.tab.y - m.topbar.y, 4, `${tag}: a tab sits 4 below the top of the header`);
			}
			for (const control of m.controls) {
				assert.equal(control.h, 28, `${tag}: a control in the band is 28 high`);
				assert.equal(control.y - m.topbar.y, 4, `${tag}: and 4 from the top of the band`);
			}
			// The word Namzu is in its row uncut, the pill, dither band and menu are gone. It starts on the left edge
			// of the rows' icons.
			assert.ok(m.brand.y >= m.chrome.y && m.brand.bottom <= m.chrome.bottom, `${tag}: the word Namzu is inside its row`);
			assert.equal(m.brandInk, 18, `${tag}: where the word starts`);
			assert.equal(m.search.x, m.newConversation.x, `${tag}: Search lines up with New conversation`);
			assert.equal(m.search.y, m.newConversation.y + m.newConversation.h + 2, `${tag}: Search is one row space under New conversation`);
			assert.equal(m.gone, 0, `${tag}: no Beta pill, dither band, workspace menu or pixel wordmark in the sidebar`);
			// C. The header's buttons lie over the open sidebar, so the title (the bar's own; the strip has
			// its tabs) starts 12 after the sidebar's edge.
			if (tabs === "hidden") assert.equal(m.titleX - m.workspace.x, 12, `${tag}: the title starts 12 after the sidebar`);
			else assert.equal(m.tab.x - m.workspace.x, 12, `${tag}: the first tab starts 12 after the sidebar`);

			// D. Rows: 32 high (a conversation row 28), 2 apart (conversations 2), the box from x 8 to x 277, every label at x 44, the slot at x 18.
			const rowRight = m.sidebar.right - 1 - 10;
			assert.equal(rowRight, 277, `${tag}: the sidebar is 288 wide with its 1px line`);
			for (const [name, r] of [["New conversation", m.newConversation], ["a project", m.project], ["a conversation", m.conversation]]) {
				const high = name === "a conversation" ? 28 : 32;
				assert.equal(r.h, high, `${tag}: ${name} row is ${high} high`);
				// A conversation under a project has the project row's own box, and its title starts where the name does.
				assert.equal(r.x, 8, `${tag}: ${name} row starts at x 8`);
				assert.equal(r.right, 277, `${tag}: ${name} row ends at x 277`);
				assert.equal(r.label, 44, `${tag}: ${name} label starts at x 44`);
				assert.equal(r.radius, "10px", `${tag}: ${name} row's corners are 10`);
			}
			assert.equal(m.newConversation.y - m.chrome.bottom, 8, `${tag}: the first row starts 8 under the word's row`);
			// Search is the second row of the top group and Scheduled the third: each row is 32 high and the next starts 2 below it (34 apart), so two highlights never touch,
			// and the list under them starts 2 further down.
			assert.ok(m.scheduled, `${tag}: the Scheduled row is under New conversation`);
			assert.ok(m.projects, `${tag}: the Projects page row is under Search`);
			assert.equal(m.projects.y - m.search.y, 34, `${tag}: the navigation rows' tops are 34 apart`);
			assert.equal(m.scheduled.y - m.projects.y, 34, `${tag}: Scheduled is 34 under Projects`);
			assert.equal(m.search.y - m.newConversation.y, 34, `${tag}: Search is the second row, 34 under New conversation`);
			// Plugins is the fifth row of the group, in the same look, and Library the sixth and last.
			assert.ok(m.plugins, `${tag}: the Plugins row is under Scheduled`);
			assert.equal(m.plugins.y - m.scheduled.y, 34, `${tag}: Plugins is 34 under Scheduled`);
			assert.ok(m.library, `${tag}: the Library row is under Plugins`);
			assert.equal(m.library.y - m.plugins.y, 34, `${tag}: Library is 34 under Plugins`);
			assert.deepEqual([m.library.x, m.library.right, m.library.h, m.library.label, m.library.radius], [8, 277, 32, 44, "10px"], `${tag}: the Library row has the box of the other rows`);
			// The highlight boxes of two neighbouring rows leave a visible gap between them.
			for (const [above, below, name] of [[m.newConversation, m.search, "New conversation and Search"], [m.search, m.projects, "Search and Projects"], [m.projects, m.scheduled, "Projects and Scheduled"], [m.scheduled, m.plugins, "Scheduled and Plugins"], [m.plugins, m.library, "Plugins and Library"], [m.project, m.conversation, "a project and its first conversation"]]) {
				assert.ok(below.y - (above.y + above.h) >= 2, `${tag}: ${name} leave a gap of at least 2px between their highlights`);
			}
			assert.equal(m.pal.y - m.library.y, 34, `${tag}: the first Pal row is 34 under Library`);
			// A folder's Overview row sits between the project and its first conversation; with none, the first conversation is 34 under it.
			const first = m.overview ?? m.conversation;
			assert.equal(first.y - m.project.y, 34, `${tag}: the first row is 34 under its project's top (32 high and 2 apart): ${JSON.stringify([m.project.y, m.overview?.y, m.conversation.y])}`);
			assert.equal(m.pal.label, 44, `${tag}: a Pal row's label starts at x 44`);
			assert.equal(m.mark, null, `${tag}: an idle conversation keeps no place for a state mark`);
			assert.equal(m.project.icon.x, 18, `${tag}: a project's folder is in the same slot`);
			assert.equal(m.conversationBackground, "rgba(241, 243, 247, 0.16)", `${tag}: the selected row is 16 percent of the text colour (dark)`);

			// E. A section title: the text at x 18 in a 28 band, 22 above and 4 below; 13/18 at weight 500; its button 24 by 24.
			const t = m.projectsTitle;
			assert.equal(t.x, 18, `${tag}: the Projects title starts at x 18`);
			assert.equal(t.band.h, 28, `${tag}: its band is 28 high`);
			assert.equal(t.above, 22, `${tag}: 22 above the band`);
			assert.equal(t.below, 4, `${tag}: 4 below it`);
			assert.deepEqual([t.fontSize, t.lineHeight, t.weight], ["13px", "18px", "500"], `${tag}: the title is 13/18 at weight 500`);
			assert.equal(t.action.w, 24, `${tag}: the plus beside it is 24 wide`);
			assert.equal(t.action.h, 24, `${tag}: and 24 high`);
			assert.equal(t.action.y - t.band.y, 2, `${tag}: centred in the band`);
			assert.equal(277 - t.action.right, 4, `${tag}: and 4 from the end of the row box`);

			// The end controls of a row appear with the pointer: 24 by 24, 4 from the row's end.
			await w.page.locator("li[data-thread-item]:not(.sidebar-overview-list *)").first().hover();
			const hover = await w.page.evaluate(() => {
				const r = (el) => { const b = el.getBoundingClientRect(); return { w: b.width, h: b.height, right: b.right }; };
				const li = document.querySelector("li[data-thread-item]:not(.sidebar-overview-list *)");
				return { row: r(li.querySelector(".sidebar-conversation-button")), actions: [...li.querySelectorAll(".sidebar-thread-action")].map(r) };
			});
			assert.ok(hover.actions.length > 0, `${tag}: a conversation row has an end control`);
			for (const a of hover.actions) assert.deepEqual([a.w, a.h], [24, 24], `${tag}: a conversation's end control is 24 by 24`);
			assert.equal(hover.row.right - Math.max(...hover.actions.map((a) => a.right)), 4, `${tag}: and 4 from the end of the row`);
			await w.page.locator(".sidebar-project-heading").first().hover();
			const more = await w.page.evaluate(() => {
				const h = document.querySelector(".sidebar-project-heading");
				const b = h.querySelector(".sidebar-project-more").getBoundingClientRect();
				return { w: b.width, h: b.height, gap: h.getBoundingClientRect().right - b.right };
			});
			assert.deepEqual([more.w, more.h, more.gap], [24, 24, 4], `${tag}: a project's dots button is 24 by 24, 4 from its row's end`);
			await w.page.mouse.move(700, 400);

			// F. The foot: 45 high, 28 buttons.
			checkSidebar(m, tag);

			// B. Settings is a dialog over the frame, not a page with a sidebar of its own: it opens, lists its sections, and leaves the frame's numbers as they were.
			await w.page.locator(".sidebar-foot").getByRole("button", { name: "Settings", exact: true }).click();
			await expect(w.page.getByRole("navigation", { name: "Settings sections" })).toBeVisible({ timeout: T });
			await w.page.keyboard.press("Escape");
			await expect(w.page.getByRole("navigation", { name: "Settings sections" })).toHaveCount(0, { timeout: T });
			await settled(w);
			const after = await w.page.evaluate(MEASURE);
			assert.equal(after.chrome.bottom, m.chrome.bottom, "Settings closed: the header band ends where it did");
			assert.equal(after.topbar.bottom, m.topbar.bottom, "Settings closed: and so does the main header");
			failed = false;
		} finally {
			await dispose(w, { failed });
		}
	});
}

test("the selected row is 16 percent of the text colour in the light theme too", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden", rules: RULES });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await size(w, 1280, 820);
		await send(w, "hello there");
		await expect(w.page.getByText("Hello there.").first()).toBeVisible({ timeout: T });
		await w.page.evaluate((v) => {
			localStorage.setItem("namzu.appearance", v);
			window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: v }));
		}, "light");
		await expect(w.page.locator("html")).not.toHaveClass(/dark/, { timeout: T });
		await settled(w);
		const m = await w.page.evaluate(MEASURE);
		assert.equal(m.conversationBackground, "rgba(39, 39, 42, 0.16)");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("a closed sidebar takes no room, and over the page it keeps the header band and the same foot line", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden", rules: RULES });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await size(w, 1280, 820);
		await send(w, "hello there");
		await expect(w.page.getByText("Hello there.").first()).toBeVisible({ timeout: T });
		await settled(w);
		const open = await w.page.evaluate(MEASURE);
		await w.page.getByRole("button", { name: "Toggle sidebar" }).click();
		await expect(w.page.locator(".app")).toHaveAttribute("data-sidebar-collapsed", "true", { timeout: T });
		await settled(w);
		await expect(w.page.locator(".navigation-rail, .rail-band, .rail-foot")).toHaveCount(0);
		const closed = await w.page.evaluate(MEASURE);
		assert.equal(closed.workspace.x, 0, "the closed sidebar takes no room");
		assert.equal(closed.topbar.h, 36, "the main header is 36 high");
		assert.equal(closed.titleX, CLUSTER_END, "the title starts 12 after the header's buttons");

		// Over the page it starts under the header, so nothing in it is drawn under the window's own buttons.
		await peekSidebar(w);
		await settled(w);
		const over = await w.page.evaluate(MEASURE);
		assert.equal(over.workspace.x, 0, "over the page, the sidebar moves nothing");
		assert.equal(over.sidebar.x, 0);
		assert.equal(over.sidebar.y, over.topbar.bottom, "it starts where the main header ends");
		assert.equal(over.newConversation.y - over.chrome.bottom, 8, "the first row starts 8 under its own band");
		assert.equal(over.newConversation.y, open.newConversation.y, "and every row is where the docked sidebar's is");
		assert.equal(over.foot.y, open.foot.y, "and its foot line is where the docked sidebar's is");
		checkSidebar(over, "closed, over the page");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
