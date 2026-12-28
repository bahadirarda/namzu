// The mini window, in real Electron: opened from the View menu, it shows a request waiting in a
// conversation the person has left, takes the approval, shows the new reply, sends a follow-up and
// takes the person to the conversation. No window is seen and the model is scripted.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/mini-window.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome, send } from "./harness.mjs";

const T = 60000;

const toggle = (w) =>
	w.app.evaluate(({ Menu }) => {
		const find = (items) => {
			for (const item of items) {
				if (item.label === "Toggle mini window") return item;
				const inner = item.submenu && find(item.submenu.items);
				if (inner) return inner;
			}
		};
		find(Menu.getApplicationMenu().items).click();
	});
const seen = (w) =>
	w.app.evaluate(({ BrowserWindow }) =>
		BrowserWindow.getAllWindows()
			.filter((window) => window.webContents.getURL().endsWith("mini.html"))
			.map((window) => window.isVisible()),
	);

test("the mini window answers for a conversation the person left", { timeout: 240000 }, async () => {
	const w = await createWorld({
		rules: [
			{
				match: /write the note/i,
				steps: [{ tool: "write", args: { path: "note.txt", content: "first\n" } }, { text: "Wrote it." }],
			},
			{ match: /say it again/i, steps: [{ text: "Saying it once more." }] },
		],
	});
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await send(w, "Please write the note");
		await expect(w.page.getByRole("region", { name: "Permission to act" })).toBeVisible({ timeout: T });
		// The person goes on to something else.
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });

		await toggle(w);
		let mini;
		await expect
			.poll(() => !!(mini = w.app.windows().find((page) => page.url().endsWith("mini.html"))), {
				timeout: T,
			})
			.toBe(true);
		const rows = mini.locator("article.mini-card");
		await expect(rows).toHaveCount(1, { timeout: T });
		const allow = mini.getByRole("button", { name: "Allow once", exact: true });
		assert.equal(existsSync(join(w.project, "note.txt")), false, "nothing is written before the answer");
		await allow.click();
		await expect.poll(() => existsSync(join(w.project, "note.txt")), { timeout: T }).toBe(true);

		await expect(rows).toHaveAttribute("data-status", "ready", { timeout: T });
		await mini.getByRole("button", { name: /^Reply to / }).click();
		await mini.locator("form.mini-reply textarea").fill("Now say it again");
		await mini.locator("form.mini-reply textarea").press("Enter");
		await expect(rows).toContainText("Saying it once more.", { timeout: T });

		await mini.locator("button.mini-open").click();
		await expect(w.page.getByText("Now say it again", { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.getByText("Saying it once more.", { exact: true })).toBeVisible({ timeout: T });
		// Read in the app, it is no longer listed here.
		await expect(rows).toHaveCount(0, { timeout: T });

		await toggle(w);
		await expect.poll(() => seen(w), { timeout: T }).toEqual([false]);
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
