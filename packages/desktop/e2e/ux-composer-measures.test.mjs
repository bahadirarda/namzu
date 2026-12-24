// The input box and the new conversation obey the layout numbers, measured in the real app. A new
// conversation's box is two parts, 104 high with 12 corners, in a 656 column, its middle on the middle of the
// pane: the words over a row of the plus and the send control, which is always there and disabled until there
// is something to send. The heading is 24 above it, the row of names 8 under it, the ideas are one row of
// 32-high pills 16 under that, and a longer draft grows the box downward. A conversation's box is one row of 44
// in a 768 column, its row 24 high, 8 under it and ending 8 above the window's edge, with the first and last
// content 10 inside the column's edges and no chevron drawn. The column keeps 32 on each side of the pane (16
// in a pane narrower than 560). Scripted model, no paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/ux-composer-measures.test.mjs
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome } from "./harness.mjs";

const T = 60000;
const RULES = [
	{ match: /hello/, steps: [{ text: "Hello there." }] },
	{ match: /slow/, steps: [{ hold: "slow", text: "Slow reply done." }] },
];

async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [wide, high]) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(wide, high);
		},
		[width, height],
	);
	await expect
		.poll(() => w.page.evaluate(([x, y]) => Math.abs(window.innerWidth - x) + Math.abs(window.innerHeight - y), [width, height]), { timeout: T })
		.toBeLessThanOrEqual(4);
	// `innerWidth` can report the new size a frame or two before the page is laid out at it (seen on a
	// loaded runner: the whole old layout drawn while `innerWidth` already said the new width). Measure
	// only once the page's own layout fits the new window.
	await expect
		.poll(() => w.page.evaluate(() => Math.round(document.documentElement.getBoundingClientRect().width - window.innerWidth)), { timeout: T })
		.toBeLessThanOrEqual(1);
}

/** What the page has settled on: the animations have finished. */
const settled = (w) =>
	w.page.evaluate(() =>
		Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))),
	);

/** Two frames on: what a change of size has set off (a resize observer) is drawn. */
const painted = (w) => w.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

const MEASURE = () => {
	const rect = (el) => {
		if (!el) return null;
		const b = el.getBoundingClientRect();
		return { x: b.left, y: b.top, w: b.width, h: b.height, bottom: b.bottom, right: b.right };
	};
	const q = (s) => document.querySelector(s);
	const host = q('[data-slot="composer-host"]');
	const heading = q("[data-composer-heading]");
	return {
		box: rect(host),
		radius: host ? getComputedStyle(host).borderTopLeftRadius : null,
		row: rect(q("[data-composer-row]")),
		dock: rect(q("[data-composer-dock]")),
		heading: heading && getComputedStyle(heading).visibility !== "hidden" ? { ...rect(heading), font: getComputedStyle(heading).fontSize } : null,
		starters: rect(q(".starter-actions")),
		strip: rect(q(".project-folder-strip")),
		startersVisible: !!q(".starter-actions") && getComputedStyle(q(".starter-actions")).display !== "none",
		home: rect(q(".composer-home")),
		plus: rect(q(".composer-add")),
		sends: [...document.querySelectorAll('[data-chat-composer-main-surface] button[aria-label="Send message"]')].map(rect),
		sendDisabled: [...document.querySelectorAll('[data-chat-composer-main-surface] button[aria-label="Send message"]')].map((b) => b.disabled || b.getAttribute("aria-disabled") === "true"),
		text: rect(q(".composer-input textarea")),
		stack: rect(q("[data-chat-composer-stack]")),
		lane: rect(q(".conversation-lane")),
		main: rect(q(".workspace")),
		rowControls: [...document.querySelectorAll("[data-composer-row] button")]
			.filter((b) => b.getBoundingClientRect().width > 0)
			.map((b) => {
				const kids = [...b.children].filter((c) => c.getBoundingClientRect().width > 0).map((c) => c.getBoundingClientRect());
				return { box: rect(b), left: Math.min(...kids.map((k) => k.left)), right: Math.max(...kids.map((k) => k.right)) };
			}),
		chevrons: [...document.querySelectorAll("[data-composer-row] [data-composer-control-chevron]")].filter((c) => c.getBoundingClientRect().width > 0).length,
		window: { w: window.innerWidth, h: window.innerHeight },
	};
};

test("a new conversation's box is two parts in the middle of the pane; a conversation's is one row of 44 at its foot", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden", rules: RULES });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await size(w, 1280, 820);
		const input = w.page.getByRole("textbox", { name: "Message Namzu" });
		await expect(input).toBeVisible({ timeout: T });
		await expect(w.page.locator(".starter-actions button")).toHaveCount(3, { timeout: T });
		await settled(w);

		const home = await w.page.evaluate(MEASURE);
		assert.equal(home.box.h, 104, "the empty box is 104 high");
		assert.equal(home.radius, "12px", "its corners are 12");
		assert.equal(home.box.w, 656, "the column is 656");
		assert.equal(Math.round(home.box.x - home.lane.x), Math.round(home.lane.right - home.box.right), "the column is centred");
		assert.ok(Math.abs(home.box.y + home.box.h / 2 - (home.main.y + home.main.h / 2)) <= 1, "the box's middle is the middle of the pane");
		assert.equal(home.sends.length, 1, "the send control is there with nothing to send");
		assert.deepEqual(home.sendDisabled, [true], "and it is disabled");
		assert.equal(home.plus.w, 28, "the plus is 28 wide");
		assert.equal(home.plus.h, 28, "the plus is 28 high");
		assert.equal(home.plus.x - home.box.x, 8, "the plus sits 8 inside the box");
		assert.equal(home.box.bottom - home.plus.bottom, 8, "and 8 above its bottom");
		assert.equal(home.box.right - home.sends[0].right, 8, "the send control sits 8 inside the right edge");
		assert.equal(home.box.bottom - home.sends[0].bottom, 8, "and 8 above the bottom");
		assert.ok(home.text.bottom <= home.plus.y, "the words stand above the controls");
		assert.equal(home.box.y, home.dock.y, "the box is the top of the dock");
		assert.equal(home.row.y - home.box.bottom, 8, "the row's top is 8 under the box");
		assert.equal(home.row.h, 28, "the row is 28 high");
		assert.equal(home.chevrons, 0, "no chevron is drawn in the row, so none keeps room at rest");
		assert.ok(home.rowControls.length >= 2, "the row has its controls");
		for (const c of home.rowControls) assert.equal(c.box.h, 28, "a control of the row is 28 high");
		assert.ok(home.heading, "the heading is drawn");
		assert.equal(home.heading.font, "28px");
		assert.ok(Math.abs(home.box.y - home.heading.bottom - 24) <= 0.5, "the heading is 24 above the box");
		assert.ok(Math.abs(home.heading.x + home.heading.w / 2 - (home.lane.x + home.lane.w / 2)) <= 1, "the heading is centred across the pane");

		// The three ideas: pills 32 high in one row under the row of names, 12 corners, a 1px edge at 8 percent of
		// the text colour, no fill at rest, a 16 icon 10 inside the edge and the label 8 after it in 13/18.
		assert.ok(home.startersVisible, "the ideas are drawn");
		// The dock keeps its own 8 under the row, and the ideas stand 8 under the dock.
		assert.equal(home.starters.y - home.row.bottom, 16, "the ideas are 16 under the row");
		assert.ok(Math.abs(home.starters.x + home.starters.w / 2 - (home.lane.x + home.lane.w / 2)) <= 1, "the ideas are centred across the pane");
		const pills = await w.page.evaluate(() =>
			[...document.querySelectorAll(".starter-actions button")].map((b) => {
				const r = b.getBoundingClientRect();
				const cs = getComputedStyle(b);
				const icon = b.querySelector("svg").getBoundingClientRect();
				const label = b.querySelector("span");
				const range = document.createRange();
				range.selectNodeContents(label);
				const text = range.getBoundingClientRect();
				const probe = document.createElement("i");
				probe.style.color = "color-mix(in srgb, var(--foreground) 8%, transparent)";
				document.body.append(probe);
				const edge = getComputedStyle(probe).color;
				probe.remove();
				return {
					x: r.left, right: r.right, y: r.top, h: r.height,
					radius: cs.borderTopLeftRadius, border: cs.borderTopWidth, edge: cs.borderTopColor, wantEdge: edge,
					fill: cs.backgroundColor, iconX: icon.left - r.left - 1, iconW: icon.width, iconH: icon.height,
					labelX: text.left - icon.right, font: cs.fontSize, lh: cs.lineHeight,
				};
			}),
		);
		assert.equal(pills.length, 3);
		pills.forEach((r, i) => {
			assert.equal(r.h, 32, `idea ${i} is 32 high`);
			assert.equal(r.radius, "12px", `idea ${i} has 12 corners`);
			assert.equal(r.border, "1px", `idea ${i} has a 1px edge`);
			assert.equal(r.edge, r.wantEdge, `idea ${i}'s edge is 8 percent of the text colour`);
			assert.equal(r.fill, "rgba(0, 0, 0, 0)", `idea ${i} has no fill at rest`);
			assert.equal(r.iconX, 10, `idea ${i}'s icon is 10 inside the edge`);
			assert.equal([r.iconW, r.iconH].join("x"), "16x16");
			assert.equal(r.labelX, 8, `idea ${i}'s label is 8 after the icon`);
			assert.equal(`${r.font}/${r.lh}`, "13px/18px");
			assert.equal(r.y, pills[0].y, "the three are in one row");
			if (i > 0) assert.ok(Math.abs(r.x - pills[i - 1].right - 8) <= 0.5, "8 apart");
		});
		await w.page.locator(".starter-actions button").first().hover();
		await expect.poll(() => w.page.evaluate(() => getComputedStyle(document.querySelector(".starter-actions button")).backgroundColor), { timeout: T }).not.toBe("rgba(0, 0, 0, 0)"); // a faint fill under the pointer
		await w.page.mouse.move(0, 0);

		// One letter makes the send control live, and nothing moves.
		await input.pressSequentially("x");
		await expect(w.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
		await settled(w);
		const typed = await w.page.evaluate(MEASURE);
		assert.equal(typed.sends.length, 1, "one send control is in the box");
		assert.equal(typed.sends[0].w, 28);
		assert.equal(typed.sends[0].h, 28);
		assert.deepEqual(typed.sends[0], home.sends[0], "it stands where it stood");
		const sendLook = await w.page.evaluate(() => {
			const b = document.querySelector('[data-chat-composer-main-surface] button[aria-label="Send message"]');
			const cs = getComputedStyle(b);
			return { radius: cs.borderTopLeftRadius, fill: cs.backgroundColor };
		});
		assert.equal(sendLook.radius, "8px", "Send has 8 corners, it is not round");
		assert.notEqual(sendLook.fill, "rgba(0, 0, 0, 0)", "Send is filled");
		assert.deepEqual(typed.box, home.box, "typing a letter does not move the box");
		assert.deepEqual(typed.heading, home.heading, "nor the heading");
		await input.fill("");
		await expect(w.page.getByRole("button", { name: "Send message" })).toBeDisabled({ timeout: T });

		// The box holds two lines as it is; each line more adds one (22), downward, and the plus and the send
		// control stay in the bottom corners.
		const height = () => w.page.evaluate(() => document.querySelector('[data-slot="composer-host"]').getBoundingClientRect().height);
		await input.fill("a line\nand another");
		await settled(w);
		assert.equal(await height(), 104, "two lines fit the box");
		await input.fill("one\ntwo\nthree");
		await expect.poll(height, { timeout: T }).toBe(126);
		await settled(w);
		const three = await w.page.evaluate(MEASURE);
		assert.equal(three.box.y, home.box.y, "the box grows downward: its top stays");
		assert.equal(three.box.bottom - three.plus.bottom, 8, "the plus is pinned 8 above the box's bottom");
		assert.equal(three.plus.x - three.box.x, 8, "and 8 in from its left edge");
		assert.equal(three.box.bottom - three.sends[0].bottom, 8, "the send control is pinned 8 above the bottom");
		assert.equal(three.box.right - three.sends[0].right, 8, "and 8 in from the right edge");
		assert.ok(three.text.bottom <= three.plus.y, "the words stand above the controls");
		await input.fill("");
		await expect.poll(height, { timeout: T }).toBe(104);

		// The first message takes the box to the foot of the pane: one row of 44 in the conversation's column.
		await input.fill("hello there");
		await input.press("Enter");
		await expect(w.page.getByText("Hello there.", { exact: true })).toBeVisible({ timeout: T });
		await expect.poll(height, { timeout: T }).toBe(44);
		// The project's own chat opens its side panel, and this window still has it open: shut it, so the column is
		// measured over the whole pane.
		const details = w.page.getByTestId("session-panel-toggle");
		if ((await details.getAttribute("aria-pressed")) === "true") await details.click();
		await expect(details).toHaveAttribute("aria-pressed", "false", { timeout: T });
		await settled(w);
		const after = await w.page.evaluate(MEASURE);
		assert.equal(after.heading, null, "the heading is gone");
		assert.equal(after.radius, "12px", "its corners are 12");
		assert.equal(after.box.w, 768, "the column is 768");
		assert.equal(after.stack.w, 768, "the box, its row and what is docked with them share the column");
		assert.equal(Math.round(after.box.x - after.lane.x), Math.round(after.lane.right - after.box.right), "the column is centred");
		assert.equal(after.box.y, after.dock.y, "the box is the top of the dock");
		assert.equal(after.dock.bottom, after.window.h, "the dock rests on the bottom of the window");
		assert.equal(after.plus.x - after.box.x, 8, "the plus sits 8 inside the box");
		assert.equal(after.plus.y - after.box.y, 8, "and 8 below its top");
		assert.equal(after.row.y - after.box.bottom, 8, "the row's top is 8 under the box");
		assert.equal(after.row.h, 24, "the row is 24 high");
		assert.equal(after.window.h - after.row.bottom, 8, "the row ends 8 above the window's edge");
		assert.equal(after.chevrons, 0, "no chevron is drawn in the row, so none keeps room at rest");
		assert.ok(after.rowControls.length >= 2, "the row has its controls");
		const first = after.rowControls[0];
		const last = after.rowControls[after.rowControls.length - 1];
		assert.equal(first.left - after.box.x, 10, "the first control's content starts 10 inside the column's left edge");
		assert.equal(after.box.right - last.right, 10, "the last control's content ends 10 inside the column's right edge");
		for (const c of after.rowControls) assert.equal(c.box.h, 24, "a control of the row is 24 high");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("a short pane gives up the ideas and steps the heading down, then keeps it only for readers; the column keeps 32 on each side and closes to 16 under a 560 pane", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden", rules: RULES });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toBeVisible({ timeout: T });
		await expect(w.page.locator(".starter-actions button")).toHaveCount(3, { timeout: T });

		// Pane 612 wide: the box is 32 from each side of the main area. Pane 512 wide: 16.
		await size(w, 900, 820);
		await settled(w);
		let m = await w.page.evaluate(MEASURE);
		assert.ok(m.lane.w >= 560, `the pane is ${m.lane.w} wide`);
		assert.equal(m.box.x - m.main.x, 32, "the box is 32 from the main area's left edge");
		assert.equal(m.main.right - m.box.right, 32, "and 32 from its right edge");
		assert.equal(m.box.w, m.main.w - 64, "the column is the pane less 64");
		await size(w, 800, 820);
		await expect.poll(() => w.page.evaluate(() => document.querySelector(".conversation-lane").getBoundingClientRect().width), { timeout: T }).toBeLessThan(560);
		await settled(w);
		m = await w.page.evaluate(MEASURE);
		assert.ok(m.lane.w < 560, `the pane is ${m.lane.w} wide`);
		assert.equal(m.box.x - m.lane.x, 16, "under 560 the side space is 16");
		assert.equal(m.lane.right - m.box.right, 16, "on both sides");
		assert.ok(m.box.bottom <= m.window.h, "the box is inside the window");

		// A short pane (the window cannot be shorter than 460, a stacked pane can): the main area is made that
		// high. Under 420 the ideas are left out and the heading is the smaller one; where the heading and the
		// box no longer fit together, the heading is kept only as the input's description.
		await size(w, 1280, 820);
		for (const pane of [600, 420, 419, 300, 200, 180]) {
			await w.page.evaluate((h) => {
				const el = document.querySelector(".workspace");
				el.style.flex = "none";
				el.style.height = `${h}px`;
			}, pane);
			await painted(w);
			await settled(w);
			m = await w.page.evaluate(MEASURE);
			const tag = `a pane ${pane} high`;
			assert.equal(m.startersVisible, pane >= 420, `${tag}: the ideas go first`);
			assert.ok(m.heading, `${tag}: the heading is still on the page`);
			if (pane > 200) {
				assert.equal(m.heading.font, pane >= 420 ? "28px" : "20px", `${tag}: the heading steps down`);
				assert.ok(m.heading.h > 1, `${tag}: the heading is drawn`);
				assert.ok(m.heading.y >= m.main.y && m.heading.bottom <= m.box.y, `${tag}: the heading is whole above the box`);
			} else assert.equal(m.heading.h, 1, `${tag}: the heading is kept only for readers`);
			assert.equal(m.box.h, 104, `${tag}: the box is still 104`);
		}
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("the column follows a window that shrinks in the same frame the pane grid appears, with no frame mixing the old and new widths", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden", rules: RULES });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await expect(w.page.locator(".starter-actions button")).toHaveCount(3, { timeout: T });
		await size(w, 1280, 820);
		await settled(w);
		// The pane grid mounts after the first conversation is listed and tells the workspace its mode. Take
		// that state away, let the layout rest at 1280, then give it back while the window shrinks.
		await w.page.evaluate(() => {
			const main = document.querySelector(".workspace");
			delete main.dataset.paneMode;
			main.style.removeProperty("--pane-reserved");
		});
		await settled(w);
		await w.page.evaluate(() => {
			document.querySelector(".workspace").dataset.paneMode = "none";
		});
		await size(w, 900, 820);
		// Every frame from the first one after the resize until the layout has drawn ten frames at the new
		// width: the conversation is as wide as the main area. Sampling stops on the layout reaching the new
		// size, not after a fixed number of frames, so a slow host only means more frames are checked.
		const frames = await w.page.evaluate(
			() =>
				new Promise((resolve) => {
					const out = [];
					let atNewWidth = 0;
					const tick = () => {
						const main = document.querySelector(".workspace").getBoundingClientRect();
						const stage = document.querySelector(".chat-stage").getBoundingClientRect();
						const box = document.querySelector('[data-slot="composer-host"]').getBoundingClientRect();
						out.push({ main: main.width, stage: stage.width, boxX: box.left - main.left });
						if (main.width < 832) atNewWidth += 1;
						if (atNewWidth < 10) requestAnimationFrame(tick);
						else resolve(out);
					};
					tick();
				}),
		);
		// The page's layout takes the new window size a frame or two after `innerWidth` reports it, so the
		// first frames may still be the whole old layout (main area, conversation and box all at the old
		// width). What must never be drawn is a mixture: in every frame the conversation is as wide as the
		// main area of that frame, and the box sits where the column rule puts it for that width (centred
		// in a 656 column, 32 from the edge when the area is narrower than 720).
		for (const [i, f] of frames.entries()) {
			assert.equal(f.stage, f.main, `frame ${i}: the conversation is as wide as the main area`);
			assert.equal(f.boxX, Math.max(32, (f.main - 656) / 2), `frame ${i}: the box is where the column rule puts it for a main area ${f.main} wide`);
		}
		const last = frames[frames.length - 1];
		assert.ok(last.main < 832, "the layout reached the new window size");
		assert.equal(last.boxX, 32, "and the box is 32 from the main area's left edge there");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("the home heading does not move when the box grows", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden", rules: RULES, files: { "notes.txt": "some notes\n" } });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await size(w, 1280, 820);
		const input = w.page.getByRole("textbox", { name: "Message Namzu" });
		await expect(input).toBeVisible({ timeout: T });
		await expect(w.page.locator(".starter-actions button")).toHaveCount(3, { timeout: T });
		await settled(w);
		const rest = await w.page.evaluate(MEASURE);
		assert.ok(rest.heading, "the heading is drawn");

		// A wrapped, multi-line draft grows the box downward; the heading stays where it was, in every painted
		// frame: the browser reports a layout shift of the heading if any frame drew it elsewhere.
		await w.page.evaluate(() => {
			window.__headingShifts = 0;
			const count = (entries) => {
				const heading = document.querySelector("[data-composer-heading]");
				for (const entry of entries) {
					if (entry.sources?.some((source) => source.node && heading?.contains(source.node))) window.__headingShifts += 1;
				}
			};
			window.__headingObserver = new PerformanceObserver((list) => count(list.getEntries()));
			window.__headingObserver.observe({ type: "layout-shift", buffered: false });
			window.__flushHeadingShifts = () => count(window.__headingObserver.takeRecords());
		});
		await input.fill("one\ntwo\nthree\nfour");
		await expect.poll(() => w.page.evaluate(() => document.querySelector('[data-slot="composer-host"]').getBoundingClientRect().height), { timeout: T }).toBeGreaterThan(104);
		await settled(w);
		const lines = await w.page.evaluate(MEASURE);
		assert.ok(lines.box.h > rest.box.h, "the box grew");
		assert.equal(lines.heading.y, rest.heading.y, "the heading did not move with a longer draft");
		// The browser queues a shift a little after the frame that drew it: read what it has queued, after two frames.
		await w.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		await w.page.evaluate(() => window.__flushHeadingShifts());
		assert.equal(await w.page.evaluate(() => window.__headingShifts), 0, "and no painted frame drew it anywhere else while the box grew");
		await input.fill("");
		await expect.poll(() => w.page.evaluate(() => document.querySelector('[data-slot="composer-host"]').getBoundingClientRect().height), { timeout: T }).toBe(104);

		// An attachment grows it too.
		await w.app.evaluate((_electron, path) => {
			globalThis.__e2eDialog.open = [path];
		}, join(w.project, "notes.txt"));
		await w.page.getByRole("button", { name: "Add", exact: true }).click();
		await w.page.getByRole("menuitem", { name: /Add files or photos/ }).click();
		await expect(w.page.getByText("notes.txt")).toBeVisible({ timeout: T });
		await settled(w);
		const attached = await w.page.evaluate(MEASURE);
		assert.ok(attached.box.h > rest.box.h, "the box grew with the attachment");
		assert.equal(attached.heading.y, rest.heading.y, "the heading did not move when an attachment was added");

		// In a short pane the ideas go first and the heading steps down, still above the box.
		await size(w, 1280, 460);
		await w.page.evaluate(() => {
			const el = document.querySelector(".workspace");
			el.style.flex = "none";
			el.style.height = "400px";
		});
		await painted(w);
		await settled(w);
		const short = await w.page.evaluate(MEASURE);
		assert.ok(short.heading && short.heading.h > 1, "the heading is still drawn");
		assert.equal(short.heading.font, "20px", "stepped down");
		assert.ok(short.heading.bottom <= short.box.y, "the heading never reaches the box");
		assert.equal(short.startersVisible, false, "the ideas went first");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("Stop is 28 by 28 with no fill and a 12 square of 2 corners in the text colour, 8 inside the box's corner", { timeout: 280000 }, async () => {
	const w = await createWorld({ tabs: "hidden", rules: RULES });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await size(w, 1280, 820);
		const input = w.page.getByRole("textbox", { name: "Message Namzu" });
		await input.fill("slow request");
		await input.press("Enter");
		const stop = w.page.getByRole("button", { name: "Stop reply" });
		await expect(stop).toBeVisible({ timeout: T });
		await settled(w);
		const m = await w.page.evaluate(() => {
			const b = document.querySelector(".composer-stop");
			const sq = b.querySelector(".composer-stop-square");
			const host = document.querySelector('[data-slot="composer-host"]').getBoundingClientRect();
			const r = b.getBoundingClientRect();
			const s = sq.getBoundingClientRect();
			const cs = getComputedStyle(b);
			const sc = getComputedStyle(sq);
			return {
				w: r.width, h: r.height, right: host.right - r.right, bottom: host.bottom - r.bottom, fill: cs.backgroundColor,
				sw: s.width, sh: s.height, radius: sc.borderTopLeftRadius, sqFill: sc.backgroundColor, text: getComputedStyle(document.body).color,
				cx: s.left + s.width / 2 - (r.left + r.width / 2), cy: s.top + s.height / 2 - (r.top + r.height / 2),
			};
		});
		assert.equal(`${m.w}x${m.h}`, "28x28", "Stop is 28 by 28");
		assert.equal(m.fill, "rgba(0, 0, 0, 0)", "Stop has no fill at rest");
		assert.equal(`${m.sw}x${m.sh}`, "12x12", "its mark is a 12 square");
		assert.equal(m.radius, "2px", "with 2 corners");
		assert.notEqual(m.sqFill, "rgba(0, 0, 0, 0)", "filled in the text colour");
		assert.equal(`${m.cx},${m.cy}`, "0,0", "centred in the button");
		assert.equal(m.right, 8, "8 inside the box's right edge");
		await stop.hover();
		const hover = await w.page.evaluate(() => getComputedStyle(document.querySelector(".composer-stop")).backgroundColor);
		assert.notEqual(hover, "rgba(0, 0, 0, 0)", "an 8 percent fill under the pointer");
		await stop.click();
		w.model.release("slow");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
