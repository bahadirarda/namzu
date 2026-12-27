// A conversation chosen in the Dock menu (the tray menu holds the same rows) opens that conversation and no
// other: with a window open, and with none, when the new window has to wait for its lists first. The menu is
// read from the app and its row clicked in the main process; nothing is opened on the desktop.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/tray-conversations.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;

test(
	"a row of the Dock menu opens its own conversation, with a window and without one",
	{ timeout: 300000, skip: process.platform !== "darwin" && "the Dock menu is the Mac's" },
	async () => {
		const world = await createWorld({
			env: { NAMZU_NETWORK: "off" },
			rules: ["alpha", "beta"].map((name) => ({
				match: new RegExp(name),
				steps: [{ text: `Reply ${name}.` }],
			})),
		});
		let failed = true;
		try {
			const { app, page } = await launch(world);
			await openProject(world);
			for (const name of ["alpha", "beta"]) {
				await page.getByRole("button", { name: "New conversation tab" }).click();
				await send(world, `${name} chat`);
				await expect(page.getByText(`Reply ${name}.`, { exact: true })).toBeVisible({ timeout: T });
			}
			const offered = () =>
				app.evaluate(({ app }) => (app.dock.getMenu()?.items ?? []).map((item) => item.label));
			await expect.poll(offered, { timeout: T }).toEqual(expect.arrayContaining(["alpha chat", "beta chat"]));
			const choose = (title) =>
				app.evaluate(({ app }, label) => {
					app.dock.getMenu().items.find((item) => item.label === label).click();
				}, title);

			await choose("alpha chat");
			await expect(page.getByText("Reply alpha.", { exact: true })).toBeVisible({ timeout: T });
			await expect(page.getByText("Reply beta.", { exact: true })).toBeHidden();

			// Back on the other one, so the window that closes did not leave the chosen one in front.
			await choose("beta chat");
			await expect(page.getByText("Reply beta.", { exact: true })).toBeVisible({ timeout: T });
			await Promise.all([
				page.waitForEvent("close"),
				app.evaluate(({ BrowserWindow }) => {
					const window = BrowserWindow.getAllWindows()[0];
					const closed = new Promise((resolve) => window.once("closed", resolve));
					window.close();
					return closed;
				}),
			]);
			const reopened = app.waitForEvent("window");
			await choose("alpha chat");
			world.page = await reopened;
			await expect(world.page.getByText("Reply alpha.", { exact: true })).toBeVisible({ timeout: T });
			await expect(world.page.getByText("Reply beta.", { exact: true })).toBeHidden();
			assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
			failed = false;
		} finally {
			await dispose(world, { failed, allow: ALLOWED });
		}
	},
);
