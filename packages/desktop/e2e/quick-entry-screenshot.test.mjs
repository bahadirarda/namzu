// A screenshot taken from Quick Entry, in real Electron on a Mac: of the window in front, or of what
// is pointed at on the sheet. The screen is a stand-in (its windows are written down and its picture is
// blank), no key is registered with the system, no window is seen and the model is scripted.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/quick-entry-screenshot.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome } from "./harness.mjs";

const T = 60000;
const KEYS = "Ctrl+Alt+Shift+Q";

/** Quick Entry's own page, once its key was pressed. */
async function quickEntry(w) {
	await w.app.evaluate((_e, keys) => globalThis.__keys.get(keys)(), KEYS);
	let page;
	await expect
		.poll(
			async () => {
				for (const candidate of w.app.windows())
					if ((await candidate.locator("#line").count()) === 1) page = candidate;
				return !!page;
			},
			{ timeout: T },
		)
		.toBe(true);
	return page;
}

/** The sheet over the screen, while there is one. */
async function sheet(w) {
	for (const page of w.app.windows())
		if ((await page.locator("#dim").count().catch(() => 0)) === 1) return page;
}

async function openSheet(w, box) {
	await box.getByRole("button", { name: "Screenshot…" }).click();
	await expect.poll(async () => !!(await sheet(w)), { timeout: T }).toBe(true);
	return sheet(w);
}

test(
	"a screenshot goes into Quick Entry and on to the conversation it starts",
	{ timeout: 240000, skip: process.platform !== "darwin" },
	async () => {
		const w = await createWorld({
			// One window over most of the screen, in the pixels the Mac helper counts in.
			env: {
				NAMZU_CAPTURE_WINDOWS: JSON.stringify([
					{ app: "Notes", bounds: { x: 0, y: 0, width: 1200, height: 900 } },
				]),
			},
		});
		let failed = true;
		try {
			await launch(w);
			await w.app.evaluate(({ desktopCapturer, globalShortcut, nativeImage, screen, systemPreferences }) => {
				globalThis.__keys = new Map();
				// The harness's stand-in keeps the keys from the system; this keeps what they would run.
				const register = globalShortcut.register;
				globalShortcut.register = (keys, run) => {
					globalThis.__keys.set(keys, run);
					return register(keys, run);
				};
				globalThis.__access = "denied";
				systemPreferences.getMediaAccessStatus = () => globalThis.__access;
				desktopCapturer.getSources = async ({ thumbnailSize: { width, height } }) => [
					{
						display_id: String(screen.getPrimaryDisplay().id),
						thumbnail: nativeImage.createFromBitmap(Buffer.alloc(width * height * 4, 255), {
							width,
							height,
						}),
					},
				];
			});
			await openProjectHome(w);
			await w.page.evaluate((keys) => window.namzu.setSettings({ quickEntryShortcut: keys }), KEYS);
			await expect
				.poll(() => w.app.evaluate((_e, keys) => globalThis.__keys.has(keys), KEYS), { timeout: T })
				.toBe(true);

			const box = await quickEntry(w);
			const front = box.getByRole("button", { name: "Screenshot of Notes" });
			const files = box.getByRole("list", { name: "Files to send" }).getByRole("listitem");
			const access = box.getByRole("group", { name: "Screen Recording" });

			// Without access it says what is needed, and takes nothing.
			await front.click();
			await expect(access).toBeVisible({ timeout: T });
			await access.getByRole("button", { name: "Cancel" }).click();
			await expect(access).toBeHidden();
			await expect(files).toHaveCount(0);

			await w.app.evaluate(() => {
				globalThis.__access = "granted";
			});
			await front.click();
			await expect(files).toHaveCount(1, { timeout: T });
			await expect(files.first()).toContainText("Screenshot of Notes");

			// Escape on the sheet adds nothing; a drag over an area adds that area.
			let over = await openSheet(w, box);
			// The sheet is gone as soon as the key is down.
			await over.keyboard.press("Escape").catch(() => undefined);
			await expect.poll(async () => !!(await sheet(w)), { timeout: T }).toBe(false);
			await expect(files).toHaveCount(1);
			over = await openSheet(w, box);
			await over.mouse.move(100, 100);
			await over.mouse.down();
			await over.mouse.move(400, 300, { steps: 4 });
			await over.mouse.up().catch(() => undefined);
			await expect(files).toHaveCount(2, { timeout: T });

			await box.locator("#line").fill("What is in these pictures?");
			// The box closes once the words are taken.
			await box.locator("#line").press("Enter").catch(() => undefined);
			await expect(w.page.getByText("What is in these pictures?").first()).toBeVisible({ timeout: T });
			const sent = w.page.getByRole("list", { name: "Message attachments" }).getByRole("img");
			await expect(sent).toHaveCount(2, { timeout: T });
			await expect(sent.first()).toHaveAccessibleName(/^Screenshot of Notes .*\.png$/);
			assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(w, { failed });
		}
	},
);
