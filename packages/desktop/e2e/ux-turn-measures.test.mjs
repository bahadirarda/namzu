// The transcript obeys the turn's layout numbers, measured in the real app. The text column is 736 wide
// (28 in from the pane's edges with nothing beside the conversation; with a pane beside it, 54 from a
// conversation of 600 or more, 38 from one of 560 or less, in between a share of the two) on the
// input box's axis; the transcript starts 32 down; the person's message has 12 corners, 12 and 16 of
// padding, takes at most 85 percent of the column and is 34 above whatever follows; a reply's prose starts
// 4 in from the column and stops 56 before its end, its paragraphs are 12 apart (after a list 22.5), a list is a small square
// 13 in from the prose's edge with its text 37 in and 4 between items, inline code is a chip 18 high; the
// folded row is 28 high in the reading size, starts on the prose's edge, has its chevron 7 after the last
// letter and is 12 above the answer; two opened steps are one card of the column's width with 12 corners, a
// hairline ring and a line between them, rows 36 high, 8 under the folded row and 26 above the answer; the working row is 28 high with a mark of four
// dots; the plan is one box in the flow under the message; a reply that changed files draws no result line; the jump
// button is a 36 px circle 20 above the dock. Every vertical position is relative to a neighbour (the
// message's bottom, the row above), never to the window's top. Scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/ux-turn-measures.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 90000;
const REPLY =
	"I read the notes and the source file and found that the limit is set in one place only, which is why the change you asked for stays small and does not touch the callers that already pass a value of their own.\n\nThe second paragraph mentions `limit` inline, so the chip shows.\n\n- First item of the list\n- Second item with `code` inside it and enough words to run onto a second line when the column is narrow enough\n- Third item";
const LONG_MESSAGE = `hello ${"words ".repeat(120)}`;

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
}
const settled = (w) =>
	w.page
		.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))))
		.then(() => w.page.waitForTimeout(250));
const newConversation = (w) => w.page.getByRole("button", { name: "New conversation" }).first().click();

/** What the turn draws, read from the page: every box is { x, y, w, h, bottom, right }, every style is as computed. */
const measure = (w) =>
	w.page.evaluate(() => {
		const rect = (el) => {
			if (!el) return null;
			const b = el.getBoundingClientRect();
			return { x: b.left, y: b.top, w: b.width, h: b.height, bottom: b.bottom, right: b.right };
		};
		const q = (s) => document.querySelector(s);
		const qa = (s) => [...document.querySelectorAll(s)].filter((e) => e.getBoundingClientRect().width > 0);
		const st = (el, p) => (el ? getComputedStyle(el).getPropertyValue(p) : null);
		const probe = (v) => {
			const e = document.createElement("i");
			e.style.color = `var(${v})`;
			document.body.append(e);
			const c = getComputedStyle(e).color;
			e.remove();
			return c;
		};
		const paint = (el) => el && { image: st(el, "background-image"), clip: st(el, "background-clip"), anim: st(el, "animation-name") };
		const textRight = (el) => {
			const range = document.createRange();
			range.selectNodeContents(el);
			return range.getBoundingClientRect().right;
		};
		const bubble = q(".message.user > .message-bubble");
		const user = q(".message.user");
		const trigger = q(".activity-trigger");
		const block = q(".activity-block");
		const reply = q(".message.assistant:not(.commentary) .chat-markdown");
		const list = reply?.querySelector("ul");
		const items = list ? [...list.children].filter((c) => c.tagName === "LI") : [];
		const before = items[0] ? getComputedStyle(items[0], "::before") : null;
		const paragraphs = reply ? [...reply.children].filter((c) => c.tagName === "P") : [];
		const chip = reply?.querySelector(":not(pre) > code");
		const working = qa(".working").find((e) => !e.classList.contains("transcript-status-only"));
		const planBox = q(".plan-box");
		const edge = block ? getComputedStyle(block).borderTopColor : null;
		return {
			win: { w: innerWidth, h: innerHeight },
			muted: probe("--muted-foreground"),
			text: probe("--foreground"),
			transcript: rect(q(".transcript")),
			transcriptPadTop: st(q(".transcript"), "padding-top"),
			column: rect(q(".transcript .conversation-body")),
			box: rect(q('[data-slot="composer-host"]')),
			dock: rect(q("[data-composer-dock]")),
			bubble: rect(bubble),
			bubbleStyle: bubble && { radius: st(bubble, "border-top-left-radius"), pt: st(bubble, "padding-top"), pb: st(bubble, "padding-bottom"), pl: st(bubble, "padding-left"), pr: st(bubble, "padding-right") },
			user: rect(user),
			userFooter: rect(q(".message.user > .message-footer")),
			userFooterOpacity: st(q(".message.user > .message-footer"), "opacity"),
			trigger: rect(trigger),
			triggerStyle: trigger && { fs: st(trigger, "font-size"), lh: st(trigger, "line-height"), color: st(trigger, "color") },
			triggerText: trigger && rect(trigger.querySelector(".activity-text")),
			triggerTextRight: trigger && textRight(trigger.querySelector(".activity-text")),
			chevron: rect(trigger?.querySelector(".fold-chevron")),
			chevronColor: st(trigger?.querySelector(".fold-chevron"), "color"),
			elapsedColor: st(trigger?.querySelector(".turn-activity-elapsed"), "color"),
			labelColor: st(trigger?.querySelector(".transcript-phase-text"), "color"),
			labelPaint: paint(trigger?.querySelector(".transcript-phase-text")),
			block: rect(block),
			blockStyle: block && { radius: st(block, "border-top-left-radius"), width: st(block, "border-top-width"), edge },
			// One row per step. A step that opens in place to what it read is drawn by its words, over one button
			// that covers the line, so that button is counted apart.
			rows: qa(".activity-block .tool-trigger:not(.tool-code-cover)").map(rect),
			covers: qa(".activity-block .tool-code-cover").map(rect),
			cards: qa(".activity-block .tool-group-entries[data-card]").map((e) => ({ ...rect(e), radius: st(e, "border-top-left-radius"), ring: st(e, "box-shadow"), lines: [...e.children].map((c) => st(c, "border-top-width")) })),
			rowText: qa(".activity-block .tool-main").map((e) => ({ x: rect(e).x, verb: st(e.querySelector(".tool-verb"), "color"), object: st(e, "color") })),
			reply: rect(reply),
			paragraphs: paragraphs.map(rect),
			paragraphStyle: paragraphs[0] && { fs: st(paragraphs[0], "font-size"), lh: st(paragraphs[0], "line-height") },
			paragraphStop: st(paragraphs[0], "padding-right"),
			items: items.map(rect),
			itemGap: items[1] ? st(items[1], "margin-top") : null,
			marker: before && { w: before.width, h: before.height, left: before.left, top: before.top, bg: before.backgroundColor, content: before.content },
			chip: rect(chip),
			chipStyle: chip && { bg: st(chip, "background-color"), fs: st(chip, "font-size"), ff: st(chip, "font-family"), radius: st(chip, "border-top-left-radius"), pl: st(chip, "padding-left"), pr: st(chip, "padding-right") },
			working: rect(working),
			workingStyle: working && { fs: st(working, "font-size"), lh: st(working, "line-height"), color: st(working, "color") },
			workingLabelColor: st(working?.querySelector(".working-label"), "color"),
			workingLabelPaint: paint(working?.querySelector(".working-label")),
			workingElapsedColor: st(working?.querySelector(".working-elapsed"), "color"),
			workingMark: rect(working?.querySelector(".working-mark")),
			dots: [...(working ?? trigger ?? document).querySelectorAll(".working-mark > i")].map((d) => ({ ...rect(d), bg: st(d, "background-color"), anim: st(d, "animation-name"), delay: st(d, "animation-delay") })),
			liveMark: rect(q(".live-mark")),
			planBox: rect(planBox),
			planStyle: planBox && { pad: st(planBox, "padding-top"), padx: st(planBox, "padding-left"), radius: st(planBox, "border-top-left-radius"), border: st(planBox, "border-top-width"), edge: st(planBox, "border-top-color"), bg: st(planBox, "background-color"), page: probe("--background"), insideFold: !!planBox.closest(".turn-activity") },
			planRows: qa(".plan-box-steps > li").map((e) => ({ ...rect(e), fs: st(e, "font-size"), lh: st(e, "line-height"), color: st(e, "color"), mark: rect(e.querySelector(".plan-box-mark")), text: rect(e.querySelector(".plan-subject")), kind: e.dataset.status })),
			planTrigger: rect(q(".plan-trigger")),
			latest: rect(q(".transcript-latest")),
			latestStyle: q(".transcript-latest") && { radius: st(q(".transcript-latest"), "border-top-left-radius") },
		};
	});

/** The words of running work: the muted tone with a band of light passing through, drawn through the letters. */
function shimmers(color, paint, muted, message) {
	assert.equal(color, "rgba(0, 0, 0, 0)", `${message}: the letters show the paint under them`);
	assert.ok(paint.image.startsWith("linear-gradient(") && paint.image.includes(muted), `${message}: muted, with a band of light: ${paint.image}`);
	assert.deepEqual([paint.clip, paint.anim], ["text", "working-shine"], `${message}: cut to the words and moving`);
}

const near = (actual, expected, message, tolerance = 0.6) =>
	assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} is not ${expected}`);

/** The project's own chat, without the details that open beside it: the column is measured in a whole pane. */
async function openChat(w) {
	await openProject(w);
	const details = w.page.getByTestId("session-panel-toggle");
	await expect(details).toHaveAttribute("aria-pressed", "true", { timeout: T });
	await details.click();
	await expect(details).toHaveAttribute("aria-pressed", "false");
}

function flow(name, options, body, timeout = 300000) {
	test(name, { timeout }, async () => {
		const w = await createWorld(options);
		let failed = true;
		try {
			await launch(w);
			await body(w);
			failed = false;
		} finally {
			await dispose(w, { failed });
		}
	});
}

const NESTED = "Lists of two kinds.\n\n- one\n- two with a second line that is long enough to wrap onto another line in a pane of this width, and then a bit more words to be sure of it\n  - nested a\n  - nested b\n\n1. first\n2. second\n\n- last bullet";
const RULES = [
	{ match: /nested lists/, steps: [{ text: NESTED }] },
	{ match: /hello/, steps: [{ text: REPLY }] },
	// Anchored: a project's own chat carries notes of its own to the model, and these words are in them.
	{ match: /^do the work/, steps: [{ tool: "read", args: { path: "notes.txt" } }, { tool: "read", args: { path: "src/a.ts" } }, { text: REPLY }] },
];

flow(
	"the text column is 736 wide on the box's axis, 28 in from the edges with nothing beside it and 38 to 54 with a pane beside it, and the transcript starts 32 down",
	{ tabs: "hidden", files: { "notes.txt": "some notes\n", "src/a.ts": "x\n" }, rules: RULES },
	async (w) => {
		await openChat(w);
		await send(w, "hello there");
		await expect(w.page.getByText("Third item")).toBeVisible({ timeout: T });
		await size(w, 1280, 820);
		await settled(w);
		let m = await measure(w);
		assert.equal(m.transcriptPadTop, "32px", "the transcript starts 32 down");
		near(m.column.w, 736, "the column at 1280 is 736 wide");
		near(m.column.x + m.column.w / 2, m.box.x + m.box.w / 2, "the column is on the box's axis");
		near(m.box.w, 768, "the box keeps its own width");
		near(m.column.x - m.box.x, 16, "the text sits 16 inside the box's left edge");
		near(m.box.right - m.column.right, 16, "and 16 inside its right edge");
		// Nothing beside the conversation: 28 from each edge, however narrow the window. 960, 900 and 860
		// wide with the sidebar open are panes of about 670, 610 and 570.
		for (const width of [960, 900, 860]) {
			await size(w, width, 820);
			await settled(w);
			m = await measure(w);
			const lane = m.transcript.w;
			assert.ok(lane < 736 + 2 * 28, `a ${lane}px pane`);
			near(m.column.w, lane - 2 * 28, `28 in from each side of a ${lane}px pane`);
			near(m.column.x + m.column.w / 2, m.box.x + m.box.w / 2, `on the box's axis in a ${lane}px pane`);
		}
		assert.ok(m.column.w < 736, "the column narrows with the pane");
		// A pane beside the conversation: the column stands further in, 38 up to a conversation of 560 and 54
		// from 600, and the side grows between the two, so the column never narrows as the room widens.
		await size(w, 1280, 820);
		await w.page.getByRole("toolbar", { name: "Panes" }).getByRole("button", { name: "Files", exact: true }).click();
		await expect(w.page.locator(".workspace[data-panes-drawn]")).toHaveCount(1, { timeout: T });
		await settled(w);
		m = await measure(w);
		const lane = m.transcript.w;
		assert.ok(lane < 736 + 2 * 54, `a ${lane}px conversation beside the pane`);
		const side = Math.min(54, Math.max(38, 38 + (lane - 560) * 0.4));
		near(m.column.w, lane - 2 * side, `${side} in from each side of a ${lane}px conversation`);
		near(m.column.x + m.column.w / 2, m.box.x + m.box.w / 2, "on the box's axis beside a pane");
	},
);

flow(
	"the person's message: 12 corners, 12 and 16 of padding, 85 percent at most, its edge on the column's, and 34 above the next row with its hover row inside the 34",
	{ tabs: "hidden", files: { "notes.txt": "some notes\n", "src/a.ts": "x\n" }, rules: RULES },
	async (w) => {
		await openChat(w);
		await size(w, 1280, 820);
		await send(w, LONG_MESSAGE);
		await expect(w.page.getByText("Third item")).toBeVisible({ timeout: T });
		await settled(w);
		let m = await measure(w);
		assert.deepEqual(m.bubbleStyle, { radius: "12px", pt: "12px", pb: "12px", pl: "16px", pr: "16px" });
		near(m.bubble.right, m.column.right, "the bubble's right edge is the column's");
		near(m.bubble.w, 0.85 * m.column.w, "a long message takes 85 percent of the column");
		// From the bubble's bottom edge to the top of the first row under it: 34, with no row reserved for the clock.
		near(m.reply.y - m.bubble.bottom, 34, "the reply starts 34 under the bubble");
		near(m.user.bottom - m.bubble.bottom, 34, "the message's own height ends 34 under the bubble: the hover row takes none");
		// Hover shows the clock inside those 34 and moves nothing.
		const before = m.reply.y;
		await w.page.locator(".message.user > .message-bubble").hover();
		await expect.poll(async () => Number((await measure(w)).userFooterOpacity), { timeout: T }).toBe(1);
		m = await measure(w);
		assert.ok(m.userFooter.y >= m.bubble.bottom - 0.5 && m.userFooter.bottom <= m.bubble.bottom + 34.5, "the clock sits inside the 34");
		near(m.reply.y, before, "showing it moves nothing");
		// A short message sits on the same edge, and the same 34 holds when work follows it.
		await newConversation(w);
		await send(w, "do the work");
		await expect(w.page.getByText("Third item").last()).toBeVisible({ timeout: T });
		await settled(w);
		m = await measure(w);
		near(m.bubble.right, m.column.right, "a short bubble is on the column's right edge");
		near(m.trigger.y - m.bubble.bottom, 34, "the folded row starts 34 under the bubble");
	},
);

flow(
	"a reply: prose 4 in from the column, paragraphs 12 apart, a list of squares 13 in from the prose with its text 37 in and 4 between items, inline code a chip 18 high on a ground",
	{ tabs: "hidden", files: { "notes.txt": "some notes\n" }, rules: RULES },
	async (w) => {
		await openChat(w);
		await size(w, 1280, 820);
		await send(w, "hello there");
		await expect(w.page.getByText("Third item")).toBeVisible({ timeout: T });
		await settled(w);
		const m = await measure(w);
		assert.deepEqual(m.paragraphStyle, { fs: "15px", lh: "22px" });
		// The prose has a measure of its own: 4 in from the column's edge, and 56 short of the end of a 736 column.
		near(m.paragraphs[0].x - m.column.x, 4, "a paragraph starts 4 in from the column's edge");
		near(m.column.right - m.paragraphs[0].right, 0, "its box reaches the column's end");
		assert.equal(m.paragraphStop, "56px", "and its words stop 56 before it");
		near(m.paragraphs[1].y - m.paragraphs[0].bottom, 12, "paragraphs are 12 apart");
		near(m.items[0].y - m.paragraphs[1].bottom, 12, "a list is 12 under the paragraph above");
		assert.equal(m.marker.w, "5px");
		assert.equal(m.marker.h, "5px");
		near(m.items[0].x + Number.parseFloat(m.marker.left) - m.paragraphs[0].x, 13, "the marker is 13 in from the prose's edge");
		near(m.items[0].x - m.paragraphs[0].x, 37, "the item's text starts 37 in");
		assert.equal(m.marker.bg, m.muted, "the marker is the muted colour");
		near(m.items[1].y - m.items[0].bottom, 4, "items are 4 apart");
		near(m.items[2].y - m.items[1].bottom, 4, "all of them");
		near(m.chip.h, 18, "an inline code chip is 18 high");
		assert.equal(m.chipStyle.fs, "13.5px", "set at nine tenths of the words around it");
		assert.notEqual(m.chipStyle.bg, "rgba(0, 0, 0, 0)", "on a ground that can be seen");
		assert.match(m.chipStyle.ff, /mono|Mono|Code|Courier/);
		assert.deepEqual([m.chipStyle.radius, m.chipStyle.pl, m.chipStyle.pr], ["4px", "4px", "4px"]);
	},
);

flow(
	"the folded row is 28 high with its chevron 7 after the text and the answer 12 under it; opened, the two steps are one card 8 under it, rows 36 high with a line between them and the answer 26 under it",
	{ tabs: "hidden", files: { "notes.txt": "some notes\n", "src/a.ts": "x\n" }, rules: RULES },
	async (w) => {
		await openChat(w);
		await size(w, 1280, 820);
		await send(w, "do the work");
		await expect(w.page.getByText("Third item")).toBeVisible({ timeout: T });
		await settled(w);
		let m = await measure(w);
		near(m.trigger.h, 28, "the folded row is 28 high");
		// A finished turn's line reads at the reply's reading size and starts on the edge of its prose.
		assert.equal(m.triggerStyle.fs, "15px");
		assert.equal(m.triggerStyle.lh, "22px");
		near(m.triggerText.x - m.column.x, 4, "the sentence starts where the reply's words do");
		near(m.paragraphs[0].x - m.column.x, 4, "4 in from the column's edge");
		assert.equal(m.triggerStyle.color, m.muted, "the sentence is muted");
		assert.ok(m.chevron.x > m.triggerText.x, "the chevron comes after the text");
		near(m.chevron.x - m.triggerTextRight, 7, "the chevron starts 7 after the last letter");
		near(m.chevron.w, 6, "the chevron is 6 wide");
		near(m.chevron.h, 8, "and 8 high");
		near(m.paragraphs[0].y - m.trigger.bottom, 12, "the answer is 12 under the folded row");
		assert.equal(m.block.h, 0, "nothing is drawn under it while it is closed");
		// A row with something above it that is not the person's message or the plan is 14 under it.
		const above = await w.page.evaluate(() => {
			const row = document.querySelector(".turn-activity");
			const note = document.createElement("p");
			note.textContent = "x";
			row.before(note);
			const margin = getComputedStyle(row).marginTop;
			note.remove();
			return margin;
		});
		assert.equal(above, "14px", "a folded row is 14 under a paragraph");

		await w.page.locator(".activity-trigger").first().click();
		await expect(w.page.locator(".activity-block")).toBeVisible({ timeout: T });
		await settled(w);
		m = await measure(w);
		assert.ok(m.chevron.w > m.chevron.h, "the chevron points down once open (turned a quarter)");
		assert.deepEqual([m.blockStyle.radius, m.blockStyle.width], ["0px", "0px"], "the block itself has no box");
		// The two steps are one group, and the group is the card: the only ring, with a line between its steps.
		assert.equal(m.cards.length, 1, "one card");
		const card = m.cards[0];
		near(card.y - m.trigger.bottom, 8, "the card is 8 under the row");
		near(card.x, m.column.x, "it starts on the column's edge");
		near(card.w, m.column.w, "and is as wide as the column");
		assert.equal(card.radius, "12px", "its corners");
		assert.match(card.ring, / 0px 0px 0px 1px inset$/, "a hairline ring inside its edge");
		assert.equal(m.rows.length, 2);
		for (const row of m.rows) near(row.h, 36, "a row is 36 high");
		assert.deepEqual(m.covers, m.rows, "each read's button lies exactly over its row: one row is drawn, and all of it opens");
		assert.deepEqual(card.lines, ["0px", "1px"], "a line between the two steps and none above the first");
		near(m.rows[1].y - m.rows[0].bottom, 1, "the line is all that is between the rows");
		near(m.rowText[0].x - card.x, 12, "the text starts 12 in");
		assert.equal(m.rowText[0].verb, m.muted, "the verb is muted");
		assert.equal(m.rowText[0].object, m.text, "what it acted on is the text colour");
		near(m.paragraphs[0].y - card.bottom, 26, "the answer is 26 under the card");
	},
);

flow(
	"the working row is 28 high with a mark of four dots, 34 under the message; the plan is one box in the flow, 20 above the row",
	{
		tabs: "hidden",
		files: { "notes.txt": "some notes\n", "more.txt": "more notes\n" },
		rules: [
			{ match: /slowstart/, steps: [{ hold: "slowstart", text: "Started late." }] },
			{ match: /noplan/, steps: [{ tool: "read", args: { path: "notes.txt" } }, { tool: "read", args: { path: "more.txt" } }, { hold: "noplan", text: "Done without a plan." }] },
			{
				match: /withplan/,
				steps: [
					// The task tools are loaded on demand: the model asks for them by name before it uses them.
					{ tool: "search_tools", args: { query: "select:task_create,task_update" } },
					{ tool: "task_create", args: { subject: "Write the parser", activeForm: "Writing the parser" } },
					{ tool: "task_create", args: { subject: "Add the tests", activeForm: "Adding the tests" } },
					{ hold: "withplan", text: "Plan done." },
				],
			},
		],
	},
	async (w) => {
		await openChat(w);
		await size(w, 1280, 820);
		// Before any action: the working row itself.
		await send(w, "slowstart please");
		await expect(w.page.locator(".working:not(.transcript-status-only)")).toBeVisible({ timeout: T });
		// The time joins the label once the wait is long enough to be worth saying.
		await expect(w.page.locator(".working:not(.transcript-status-only) .working-elapsed")).toBeVisible({ timeout: T });
		await settled(w);
		let m = await measure(w);
		near(m.working.h, 28, "the working row is 28 high");
		assert.equal(m.workingStyle.fs, "15px");
		assert.equal(m.workingStyle.lh, "22px");
		near(m.working.y - m.bubble.bottom, 34, "the working row is 34 under the message when there is no plan");
		near(m.workingMark.w, 14, "the mark is 14 wide");
		near(m.workingMark.h, 14, "and 14 high");
		assert.equal(m.dots.length, 4, "four dots");
		for (const dot of m.dots) {
			near(dot.w, 4, "a dot is 4 wide");
			near(dot.h, 4, "and 4 high");
			assert.equal(dot.bg, m.muted, "in the muted colour, never the accent");
			assert.equal(dot.anim, "working-mark-lit", "lit in turn");
		}
		assert.equal(new Set(m.dots.map((d) => d.delay)).size, 4, "each dot has its own turn");
		const xs = [...new Set(m.dots.map((d) => Math.round(d.x - m.workingMark.x)))].sort((a, b) => a - b);
		const ys = [...new Set(m.dots.map((d) => Math.round(d.y - m.workingMark.y)))].sort((a, b) => a - b);
		assert.deepEqual([xs, ys], [[0, 10], [0, 10]], "two by two, in the mark's corners");
		// The label shimmers in the muted tone; the time holds still in it.
		shimmers(m.workingLabelColor, m.workingLabelPaint, m.muted, "the label");
		assert.equal(m.workingElapsedColor, m.muted, "so is the time");
		// Reduced motion: the dots hold still.
		await w.page.emulateMedia({ reducedMotion: "reduce" });
		m = await measure(w);
		for (const dot of m.dots) assert.equal(dot.anim, "none", "the dots hold still for reduced motion");
		assert.equal(m.workingLabelPaint.image, "none", "and the label stops shimmering");
		assert.equal(m.workingLabelColor, m.text, "it is then drawn in the text colour");
		await w.page.emulateMedia({ reducedMotion: "no-preference" });
		w.model.release("slowstart");
		await expect(w.page.getByText("Started late.", { exact: true })).toBeVisible({ timeout: T });

		// Work of two steps with no plan: the folded row is the working row. (A single step is its own row.)
		await newConversation(w);
		await send(w, "noplan please");
		await expect(w.page.locator(".live-mark")).toBeVisible({ timeout: T });
		// The clock joins the line after two seconds (unit-tested); it never opens on a smaller number.
		await expect(w.page.locator(".activity-trigger .turn-activity-elapsed")).toHaveText(/^· (([2-9]|\d\d)s|\d+m.*)$/, { timeout: T });
		await settled(w);
		m = await measure(w);
		near(m.trigger.h, 28, "the live row is 28 high");
		assert.equal(m.triggerStyle.fs, "15px");
		assert.equal(m.triggerStyle.lh, "22px");
		near(m.trigger.y - m.bubble.bottom, 34, "34 under the message");
		near(m.liveMark.w, 14, "the live mark is 14 wide");
		// Opened while the work runs, the card starts past the mark; it closes back when the mark goes.
		await w.page.locator(".activity-trigger").click();
		await settled(w);
		let open = await measure(w);
		assert.equal(open.cards.length, 1, "the live steps are one card");
		near(open.cards[0].x - open.column.x, 36, "indented 36 while the line carries the mark");
		assert.equal(m.chevronColor, m.muted, "the chevron is muted");
		assert.equal(m.elapsedColor, m.muted, "the time is muted");
		shimmers(m.labelColor, m.labelPaint, m.muted, "the line's words");
		assert.equal(m.planBox, null, "no plan, no box");
		w.model.release("noplan");
		await expect(w.page.getByText("Done without a plan.", { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.locator(".live-mark")).toHaveCount(0);
		await settled(w);
		open = await measure(w);
		near(open.cards[0].x, open.column.x, "back on the column's edge once the mark has gone");

		// A plan: one box under the message, outside the fold; the row sits 20 under it.
		await newConversation(w);
		await send(w, "withplan please");
		await expect(w.page.locator(".plan-box")).toBeVisible({ timeout: T });
		// A turn whose only steps are the plan has no line of its own to fold: the one status row stands under the box.
		await expect(w.page.locator(".working:not(.transcript-status-only)")).toBeVisible({ timeout: T });
		await expect(w.page.locator(".live-mark")).toHaveCount(0);
		await expect(w.page.locator(".activity-trigger")).toHaveCount(0);
		await settled(w);
		m = await measure(w);
		assert.equal(m.planStyle.insideFold, false, "the box is not inside the fold");
		near(m.planBox.y - m.bubble.bottom, 34, "the box is 34 under the message");
		near(m.planBox.x, m.column.x, "on the text column's left edge");
		near(m.planBox.w, m.column.w, "as wide as the column");
		assert.deepEqual([m.planStyle.pad, m.planStyle.padx, m.planStyle.radius, m.planStyle.border], ["16px", "16px", "12px", "1px"]);
		assert.equal(m.planStyle.bg, m.planStyle.page, "the page's own fill");
		near(m.working.h, 28, "the working row is 28 high");
		near(m.working.y - m.planBox.bottom, 20, "the working row is 20 under the box");
		assert.equal(m.planRows.length, 2);
		near(m.planRows[1].y - m.planRows[0].y, 28, "rows are on a 28 pitch");
		for (const row of m.planRows) {
			assert.equal(row.fs, "14px");
			assert.equal(row.lh, "20px");
			near(row.mark.w, 16, "a mark is 16 wide");
			near(row.mark.h, 16, "and 16 high");
			near(row.text.x - row.mark.right, 8, "8 from the mark to the text");
		}
		for (const row of m.planRows) {
			assert.equal(row.kind, "pending");
			// A task that has not started is as quiet as a finished one; only the one in progress is full text.
			assert.equal(row.color, m.muted, "a task that has not started is muted text");
		}
		near(m.planBox.h, 2 + 32 + 56, "a box of two rows: edge, padding and 2 x 28 (the card has no title line)");
		// A task that has not started shows a dashed ring (the done disc and the spinning arc are in plan-row-view.test.ts).
		const kinds = await w.page.evaluate(() => [...document.querySelectorAll(".plan-box-steps > li")].map((e) => (e.querySelector(".plan-box-ring") ? "ring" : "other")));
		assert.deepEqual(kinds, ["ring", "ring"]);
		const dashed = await w.page.evaluate(() => getComputedStyle(document.querySelector(".plan-box-ring")).strokeDasharray);
		assert.notEqual(dashed, "none", "the ring is dashed");
		w.model.release("withplan");
		await expect(w.page.getByText("Plan done.", { exact: true })).toBeVisible({ timeout: T });
		await settled(w);
		// When the answer lands the card stays at the top of the turn; the work block holds no second copy.
		await expect(w.page.locator(".plan-box")).toHaveCount(1);
		await expect(w.page.locator(".plan-trigger")).toHaveCount(0);
	},
);

// The result line needs a repository with changes; its own repository.
const git = (cwd, ...a) =>
	execFileSync("git", a, {
		cwd,
		env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@x" },
	}).toString();
const seed = (w) => {
	rmSync(join(w.project, ".git"), { recursive: true, force: true });
	rmSync(join(w.project, "namzu.config.json"), { force: true });
	git(w.project, "init", "-q", "-b", "main");
	git(w.project, "add", "-A");
	git(w.project, "commit", "-q", "-m", "init");
};

flow(
	"a reply that changed files has no result line, and jump to latest is a 36 px circle on the column's axis 20 above the dock",
	{
		tabs: "hidden",
		files: { "src/limits.js": "export const LIMITS = {};\n" },
		seed,
		rules: [
			{ match: /make a change/i, steps: [{ tool: "write", args: { path: "notes.txt", content: "one\ntwo\n" } }, { text: "Changed it." }] },
			{ match: /longone/, steps: [{ text: Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1} of a long reply that fills the pane so that the page scrolls.`).join("\n\n") }] },
		],
	},
	async (w) => {
		// The folder asks "Trust this folder?" before the project opens; openProject answers it.
		await openChat(w);
		await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toBeVisible({ timeout: T });
		await size(w, 1280, 820);
		await send(w, "Make a change please");
		const card = w.page.getByRole("region", { name: "Permission to act" });
		const accept = card.getByRole("button", { name: "Allow once", exact: true });
		await expect(accept).toBeVisible({ timeout: T });
		await expect(accept).not.toHaveAttribute("aria-disabled", "true", { timeout: T });
		await accept.click();
		// Owner decision (2026-12-06): a reply that changed files draws no result line under it.
		await expect(w.page.getByText("Changed it.", { exact: true }).first()).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("region", { name: "Result of this reply" })).toHaveCount(0);
		await settled(w);
		let m = await measure(w);

		await newConversation(w);
		await send(w, "longone");
		await expect(w.page.getByText("Paragraph 30 of").last()).toBeVisible({ timeout: T });
		// The reader scrolls up with the wheel: a scroll the code did not make and no reader asked for is
		// taken for the browser's own shift and pinned back to the end, so it is not a way to leave it.
		const at = await w.page.locator(".transcript").boundingBox();
		await w.page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
		await w.page.mouse.wheel(0, -5000);
		await expect(w.page.locator(".transcript-latest")).toBeVisible({ timeout: T });
		await settled(w);
		m = await measure(w);
		near(m.latest.w, 36, "the button is 36 wide");
		near(m.latest.h, 36, "and 36 high");
		assert.equal(m.latestStyle.radius, "999px", "a circle");
		near(m.latest.x + m.latest.w / 2, m.column.x + m.column.w / 2, "centred on the column");
		near(m.dock.y - m.latest.bottom, 20, "20 above the top of the dock");
	},
);

flow(
	"lists share one marker axis, and a nested list is one item gap under its parent's text",
	{ tabs: "hidden", rules: RULES },
	async (w) => {
		await openChat(w);
		await size(w, 1280, 820);
		await send(w, "nested lists please");
		await expect(w.page.getByText("last bullet")).toBeVisible({ timeout: T });
		await settled(w);
		const m = await w.page.evaluate(() => {
			const reply = document.querySelector(".message.assistant:not(.commentary) .chat-markdown");
			const column = document.querySelector(".transcript .conversation-body").getBoundingClientRect();
			const top = [...reply.querySelectorAll(":scope > ul, :scope > ol")];
			const [bullets, numbers, last] = top;
			const markerX = (li, ordered) => {
				const cs = getComputedStyle(li, "::before");
				return li.getBoundingClientRect().left + Number.parseFloat(cs.left) - column.left;
			};
			const lineBottom = (li) => {
				const r = document.createRange();
				const own = [...li.childNodes].filter((n) => (n.nodeType === 3 && n.textContent.trim() !== "") || (n.nodeType === 1 && !/^(UL|OL)$/.test(n.tagName)));
				r.setStartBefore(own[0]);
				r.setEndAfter(own.at(-1));
				const last = [...r.getClientRects()].at(-1);
				// The text's own box is shorter than its 22 px line: the line ends half the difference lower.
				return last.bottom + (22 - last.height) / 2;
			};
			const parent = bullets.children[1];
			const nested = parent.querySelector(":scope > ul");
			const nestedItems = [...nested.children];
			return {
				bulletX: markerX(bullets.children[0]),
				numberX: markerX(numbers.children[0]),
				numberText: numbers.children[0].getBoundingClientRect().left - column.left,
				numberContent: getComputedStyle(numbers.children[0], "::before").content,
				numberColor: getComputedStyle(numbers.children[0], "::before").color,
				muted: getComputedStyle(bullets.children[0], "::before").backgroundColor,
				secondNumber: getComputedStyle(numbers.children[1], "::before").content,
				prose: reply.querySelector(":scope > p").getBoundingClientRect().left - column.left,
				nestedGap: nestedItems[0].getBoundingClientRect().top - lineBottom(parent),
				nestedPitch: nestedItems[1].getBoundingClientRect().top - nestedItems[0].getBoundingClientRect().bottom,
				nestedMarker: nestedItems[0].getBoundingClientRect().left + Number.parseFloat(getComputedStyle(nestedItems[0], "::before").left) - parent.getBoundingClientRect().left,
				nestedText: nestedItems[0].getBoundingClientRect().left - parent.getBoundingClientRect().left,
				afterNested: numbers.getBoundingClientRect().top - bullets.getBoundingClientRect().bottom,
				lastGap: last.getBoundingClientRect().top - numbers.getBoundingClientRect().bottom,
				// More follows a list than parts two paragraphs: one and a half of the reply's type size.
				breakGap: 1.5 * Number.parseFloat(getComputedStyle(numbers).fontSize),
			};
		});
		near(m.prose, 4, "the prose starts 4 in from the column's edge");
		near(m.bulletX - m.prose, 13, "a bullet sits 13 in from the prose");
		near(m.numberX - m.prose, 13, "a number starts on the same x as a bullet");
		near(m.numberText - m.prose, 37, "the numbered text starts 37 in, as the bullets' does");
		assert.equal(m.numberContent, 'counter(list-item) "."', "the number is the list's own counter");
		assert.equal(m.secondNumber, m.numberContent);
		near(m.nestedGap, 4, "a nested list is one item gap under its parent's last line");
		near(m.nestedPitch, 4, "its items are 4 apart");
		near(m.nestedMarker, 13, "its markers sit 13 in from the parent's text, as the first level's do from the prose");
		near(m.nestedText, 37, "and its text starts 37 in from the parent's, as far again as the first level");
		near(m.breakGap, 22.5, "the reply's type is 15, so a new part is 22.5 away");
		near(m.afterNested, m.breakGap, "the next list is a new part's space under the nested one");
		near(m.lastGap, m.breakGap, "lists are that far apart");
	},
);
