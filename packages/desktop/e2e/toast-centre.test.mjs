// A notice toast sits at the right of the page's own area, 16 in from its edge and 360 wide (less when the
// area is narrow): over the conversation pane (its lane, not the whole window and not the side panel) above
// the box, and in the bottom corner of the page's content area where the page has no box (Scheduled). Its
// lines of text start at the same x, after the dot.
// Pictures go to TOAST_SHOTS when set. Run: pnpm --filter @namzu/desktop build &&
// xvfb-run -a node --test --test-concurrency=1 e2e/toast-centre.test.mjs
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.TOAST_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LONG =
	"Background runs could not be started. Tasks still run while Namzu is open, and this sentence goes on so it wraps.";

async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [wide, high]) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(wide, high);
		},
		[width, height],
	);
	await expect.poll(() => w.page.evaluate((x) => Math.abs(window.innerWidth - x), width), { timeout: T }).toBeLessThanOrEqual(2);
	await settled(w);
}
const settled = (w) =>
	w.page.evaluate(
		async () => {
			const ending = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
			await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 400))));
		},
	);

/** Makes the notice two lines long (the text is the only thing changed) and waits for its box to follow. */
async function twoLines(w) {
	const title = w.page.locator(".toast-root:not([data-ending-style]) .toast-title").first();
	// The notice is drawn again when the page around it is rebuilt (a panel that opens, a new width), with its own
	// words: the long ones are put back until they are still there once everything has settled.
	await expect(async () => {
		await expect(title).toBeVisible({ timeout: T });
		await title.evaluate((el, text) => {
			if (el.textContent !== text) el.textContent = text;
		}, LONG);
		await settled(w);
		assert.equal(await title.textContent(), LONG);
	}).toPass({ timeout: T });
}

/** Geometry of the visible toast, the host it sits in, the box, and where each text line starts. */
const read = (w, hostSelector) =>
	w.page.evaluate((selector) => {
		const r = (el) => el.getBoundingClientRect();
		const root = document.querySelector(".toast-root:not([data-ending-style])");
		const host = document.querySelector(selector);
		const title = root.querySelector(".toast-title");
		const range = document.createRange();
		range.selectNodeContents(title);
		const lines = [];
		for (const rect of range.getClientRects()) {
			if (rect.width < 2) continue;
			if (!lines.some((l) => Math.abs(l.top - rect.top) < 3)) lines.push({ top: rect.top, left: rect.left });
		}
		const close = r(root.querySelector(".toast-close"));
		const box = document.querySelector(".composer-column");
		const content = r(root.querySelector(".toast-content"));
		return {
			toast: r(root).toJSON(),
			host: r(host).toJSON(),
			composer: box ? r(box).toJSON() : null,
			lines,
			closeMid: close.top + close.height / 2,
			contentMid: content.top + content.height / 2,
			win: { w: window.innerWidth, h: window.innerHeight },
		};
	}, hostSelector);

function check(label, m, { composer }) {
	const inset = m.host.right - m.toast.right;
	assert.ok(Math.abs(inset - 16) <= 2, `${label}: the toast ends ${inset} from the pane's right edge, not 16`);
	const wide = Math.min(360, m.host.width - 32);
	assert.ok(Math.abs(m.toast.width - wide) <= 2, `${label}: the toast is ${m.toast.width} wide, not ${wide}`);
	assert.ok(m.toast.left >= m.host.left && m.toast.right <= m.host.right, `${label}: toast is inside its pane`);
	assert.ok(m.toast.left >= 0 && m.toast.right <= m.win.w && m.toast.bottom <= m.win.h, `${label}: toast is inside the window`);
	assert.ok(m.lines.length >= 2, `${label}: the notice has two lines (${m.lines.length})`);
	assert.ok(Math.abs(m.lines[0].left - m.lines[1].left) <= 0.5, `${label}: both lines start at x ${m.lines[0].left} / ${m.lines[1].left}`);
	assert.ok(Math.abs(m.closeMid - m.contentMid) <= 1.5, `${label}: the close button is centred (${m.closeMid} vs ${m.contentMid})`);
	if (composer) assert.ok(m.toast.bottom <= m.composer.top + 0.5, `${label}: toast ${m.toast.bottom} is above the box ${m.composer.top}`);
	else assert.ok(Math.abs(m.host.bottom - m.toast.bottom - 16) <= 2, `${label}: toast ends ${m.host.bottom - m.toast.bottom} above the page's bottom, not 16`);
}

const shot = (w, name) => (SHOTS ? w.page.screenshot({ path: join(SHOTS, `${name}.png`) }) : undefined);

test("a wrapped notice sits at the right of the conversation pane and of a page without a box", { timeout: 280000 }, async () => {
	const write = { match: /write the file/i, steps: [{ tool: "write", args: { path: "out.txt", content: "hello\n" } }, { text: "Wrote out.txt." }] };
	const w = await createWorld({ rules: [write], electronArgs: ["--safe-start"] });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await size(w, 1280, 820);
		await twoLines(w);
		const lane = ".conversation-lane";
		const sidebarToggle = () => w.page.getByRole("button", { name: "Toggle sidebar" }).click();

		for (const width of [1280, 900]) {
			await size(w, width, 820);
			await twoLines(w);
			check(`${width} sidebar open`, await read(w, lane), { composer: true });
			await shot(w, `${width}-sidebar-open`);
			await sidebarToggle();
			await size(w, width, 820);
			await twoLines(w);
			check(`${width} sidebar collapsed`, await read(w, lane), { composer: true });
			await shot(w, `${width}-sidebar-collapsed`);
			await sidebarToggle();
			await size(w, width, 820);
		}

		// The side panel: a change to review gives the Changes button something to open.
		await size(w, 1280, 820);
		await send(w, "Please write the file");
		const card = w.page.getByRole("region", { name: "Permission to act" });
		await expect(card).toBeVisible({ timeout: T });
		await card.getByRole("button", { name: "Allow once", exact: true }).click();
		await expect(w.page.getByText("Wrote out.txt.").first()).toBeVisible({ timeout: T });
		await w.page.getByRole("button", { name: /^Changes/ }).first().click();
		await expect(w.page.getByRole("region", { name: "Changes", exact: true })).toBeVisible({ timeout: T });
		for (const width of [1280, 900]) {
			await size(w, width, 820);
			await twoLines(w);
			check(`${width} side panel open`, await read(w, lane), { composer: true });
			await shot(w, `${width}-side-panel`);
		}
		await size(w, 1280, 820);
		await w.page.getByRole("button", { name: /^Changes/ }).first().click();

		// A page with no box: Scheduled. The notice sits in the page's own bottom corner.
		await w.page.getByRole("button", { name: /^Scheduled(, needs you)?$/ }).first().click();
		await expect(w.page.getByRole("heading", { name: "Scheduled tasks" })).toBeVisible({ timeout: T });
		for (const width of [1280, 900]) {
			await size(w, width, 820);
			await twoLines(w);
			const m = await read(w, ".workspace");
			assert.equal(await w.page.locator(".toast-viewport").getAttribute("data-placement"), "pane");
			check(`${width} scheduled`, m, { composer: false });
			await shot(w, `${width}-scheduled`);
		}
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
