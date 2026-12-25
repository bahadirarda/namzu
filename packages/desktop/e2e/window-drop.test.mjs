// Files dragged over the window: the conversation area (not the sidebar) is blurred and says
// "Drop to attach" in its middle, a drop is taken over a conversation and over the New conversation
// screen, and dropping two PDFs and a text file does not hold the main process.
// Pictures: set DROP_SHOTS=<dir>. Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/window-drop.test.mjs
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.DROP_SHOTS;
async function shot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}
const newConversation = (w) => w.page.getByRole("button", { name: "New conversation" }).first();

/** Dispatches a drag of three files (two 5 MB PDFs and a text file) the way the window sees one from the file manager. */
const dragEvent = (type, files) =>
	`(() => {
		const transfer = new DataTransfer();
		for (const [name, size, kind] of ${JSON.stringify(files)}) {
			const body = kind === 'pdf' ? '%PDF-1.4\\n' + ' '.repeat(size) : 'plain notes\\n'.repeat(40);
			transfer.items.add(new File([body], name, { type: kind === 'pdf' ? 'application/pdf' : 'text/plain' }));
		}
		document.body.dispatchEvent(new DragEvent('${type}', { dataTransfer: transfer, bubbles: true, cancelable: true, clientX: 700, clientY: 300 }));
	})()`;
const FILES = [
	["one.pdf", 5 * 1024 * 1024, "pdf"],
	["two.pdf", 5 * 1024 * 1024, "pdf"],
	["notes.txt", 0, "text"],
];

test("the drop overlay covers the conversation area and says what a drop does; three files are taken without a stall", { timeout: 240000 }, async () => {
	const world = await createWorld({
		title: "Drops",
		rules: [{ match: /^first question$/, steps: [{ text: "First answer." }] }],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await send(world, "first question");
		await expect(world.page.getByText("First answer.", { exact: true })).toBeVisible({ timeout: T });
		await world.app.evaluate(() => {
			globalThis.__gap = 0;
			let last = Date.now();
			setInterval(() => {
				const now = Date.now();
				globalThis.__gap = Math.max(globalThis.__gap, now - last - 10);
				last = now;
			}, 10).unref();
		});

		for (const screen of ["conversation", "new"]) {
			if (screen === "new") {
				await newConversation(world).click();
				await expect(world.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: T });
			}
			await world.page.evaluate(dragEvent("dragenter", FILES));
			const overlay = world.page.locator("[data-window-drop]");
			await expect(overlay).toBeVisible();
			await expect(overlay.locator(".window-drop-text")).toHaveText("Drop 3 files to attach");
			const box = await overlay.boundingBox();
			const sidebar = await world.page.getByRole("complementary", { name: "Projects and conversations" }).boundingBox();
			const win = await world.page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
			// The blur starts at the conversation area, to the right of the sidebar, and does not span the window.
			if (!box || !sidebar || !win) throw new Error("no layout");
			if (box.x < sidebar.x + sidebar.width - 1) throw new Error(`overlay covers the sidebar: ${JSON.stringify({ box, sidebar })}`);
			if (box.width >= win.width) throw new Error("overlay spans the whole window");
			await shot(world, `overlay-${screen}`);
			await world.page.evaluate(dragEvent("drop", FILES));
			await expect(world.page.getByText("notes.txt", { exact: true })).toBeVisible({ timeout: T });
			await expect(world.page.getByText("one.pdf", { exact: true })).toBeVisible({ timeout: T });
			await expect(world.page.getByText("two.pdf", { exact: true })).toBeVisible({ timeout: T });
			await expect(overlay).toHaveCount(0);
			await shot(world, `dropped-${screen}`);
		}
		const gap = await world.app.evaluate(() => globalThis.__gap);
		console.log(`longest main-process pause during the drops: ${gap} ms`);
		// What this guards held the main process for seconds (a callback per byte over the files). A shared runner pauses
		// the process for a few hundred ms on its own, so the bar sits well above that and well below a real hold.
		if (gap > 1500) throw new Error(`the main process was held for ${gap} ms`);
		const log = readFileSync(join(world.userData, "logs", "desktop.ndjson"), "utf8");
		if (/ui_stalled/.test(log)) throw new Error("the log records a stalled window");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
