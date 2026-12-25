// The sidebar marks the row whose screen is in the main area, and only one row at a time: the project's
// row while its own chat is open (first thing after the project opens), New conversation while the new
// conversation screen is open, the conversation while it is open, Scheduled while its page is open. Search opens an overlay and
// is never marked. Walked at 1280 and, with the drawer, at 760.
// Scripted model, no paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/sidebar-new-selected.test.mjs
// Pictures: SIDEBAR_NEW_SHOTS=<folder> writes the sidebar crops and the window per step.
import { join } from "node:path";
import { test } from "node:test";
import { CONVERSATION_ITEM, createWorld, dispose, expect, launch, openProject, picture, pictureDir, send } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.SIDEBAR_NEW_SHOTS ? pictureDir(process.env.SIDEBAR_NEW_SHOTS) : undefined;
const RULES = [{ match: /hello/, steps: [{ text: "Hello there." }] }];

async function resize(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, size) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(size.width, size.height);
		},
		{ width, height },
	);
	await expect.poll(() => w.page.evaluate(() => window.innerWidth), { timeout: T }).toBe(width);
}

/** Opens the sidebar when it is a drawer, so its rows can be read and pressed. */
async function reachSidebar(w) {
	// Below 768 px the sidebar is a drawer, reachable only while it carries "open".
	const drawer = await w.page.evaluate(() => window.innerWidth < 768);
	if (drawer ? await w.page.locator("#namzu-sidebar.open").count() : true) return;
	await w.page.getByRole("button", { name: "Toggle sidebar" }).click();
	await expect(w.page.locator("#namzu-sidebar.open")).toBeVisible({ timeout: T });
}

/** The words of every sidebar row that is marked as the current page. */
const marked = (w) =>
	w.page.evaluate(() =>
		[...document.querySelectorAll("#namzu-sidebar [aria-current]")]
			.filter((el) => el.getBoundingClientRect().width > 0)
			.map((el) => (el.getAttribute("aria-label") ?? el.textContent).trim()),
	);

async function expectMarked(w, label, step, tag) {
	await reachSidebar(w);
	// The old row stays marked for a moment after a click, so wait for the right row, not just one row.
	await expect
		.poll(async () => {
			const rows = await marked(w);
			return rows.length === 1 && label.test(rows[0]) ? "ok" : `marked rows: ${JSON.stringify(rows)}`;
		}, { timeout: T, message: `${step}: exactly one marked row matching ${label}` })
		.toBe("ok");
	if (SHOTS) {
		// A drawer has finished sliding in before it is photographed.
		await w.page.evaluate(() =>
			Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))),
		);
		const name = `${tag}-${step.replace(/\W+/g, "-")}`;
		await picture(w.page, { path: join(SHOTS, `${name}-window.png`) });
		const box = await w.page.locator("#namzu-sidebar").boundingBox();
		await picture(w.page, { path: join(SHOTS, `${name}-top.png`), clip: { x: box.x, y: box.y, width: box.width, height: 260 } });
	}
}

for (const width of [1280, 760]) {
	test(`only the row of the open screen is marked at ${width}`, { timeout: 600000 }, async () => {
		const w = await createWorld({ rules: RULES, env: { SHELL: "/bin/sh" } });
		let failed = true;
		try {
			await launch(w);
			await resize(w, width, 800);
			await openProject(w);
			const tag = String(width);
			// The project opens on its own chat, which its row stands for: that row is the marked one.
			await expectMarked(w, /^Open project$/, "project chat on first screen", tag);
			// Search opens an overlay: it is never the marked row.
			await reachSidebar(w);
			await w.page.locator("#namzu-sidebar").getByRole("button", { name: "Search" }).click();
			await expect(w.page.getByRole("dialog")).toBeVisible({ timeout: T });
			await w.page.keyboard.press("Escape");
			await expectMarked(w, /^Open project$/, "project chat after search", tag);

			await reachSidebar(w);
			await w.page.locator("#namzu-sidebar .sidebar-new-conversation").click();
			await expectMarked(w, /^New conversation$/, "new conversation screen", tag);

			// A drawer covers the composer until it is closed.
			if (await w.page.locator("#namzu-sidebar.open").count()) {
				await w.page.locator("#namzu-sidebar").getByRole("button", { name: "Close sidebar" }).click();
				await expect(w.page.locator("#namzu-sidebar.open")).toHaveCount(0, { timeout: T });
			}
			await send(w, "hello");
			await expect(w.page.getByText("Hello there.", { exact: true }).first()).toBeVisible({ timeout: T });
			await expectMarked(w, /^(?!New conversation$|Open project$).+/, "a conversation is open", tag);

			await reachSidebar(w);
			await w.page.locator("#namzu-sidebar .sidebar-new-conversation").click();
			await expectMarked(w, /^New conversation$/, "new again", tag);

			await reachSidebar(w);
			await w.page.locator(`#namzu-sidebar ${CONVERSATION_ITEM} .sidebar-conversation-button`).first().click();
			await expectMarked(w, /^(?!New conversation$|Open project$).+/, "back to the conversation", tag);

			await reachSidebar(w);
			await w.page.locator("#namzu-sidebar .sidebar-new-conversation").click();
			await expectMarked(w, /^New conversation$/, "new third time", tag);

			await reachSidebar(w);
			await w.page.locator("#namzu-sidebar [data-control=scheduled]").click();
			await expectMarked(w, /^Scheduled/, "scheduled", tag);

			await reachSidebar(w);
			await w.page.locator("#namzu-sidebar .sidebar-new-conversation").click();
			await expectMarked(w, /^New conversation$/, "new after scheduled", tag);
			failed = false;
		} finally {
			await dispose(w, { failed });
		}
	});
}
