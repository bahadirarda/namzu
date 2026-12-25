// A suggested next message after a reply, against the real Electron app and the real CLI host with a
// scripted model: it shows dimmed in the empty box, the right arrow takes it, the setting turns it off,
// and only the last exchange is sent. Pictures go to $NAMZU_PICTURES_DIR.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/prompt-suggestion.test.mjs
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome, picture, pictureDir, repoRoot, send } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.NAMZU_PICTURES_DIR, resolve(repoRoot, "e2e-pictures/prompt-suggestion"));
const SUGGESTION = "Run the tests too";

async function shot(w, name) {
	mkdirSync(SHOTS, { recursive: true });
	await picture(w.page, { path: join(SHOTS, `${name}.png`) });
}

const suggestionAsks = (w) => w.model.sideRequests.filter((side) => side.kind === "suggestion");

test("a suggested next message shows dimmed, the right arrow takes it, and the setting turns it off", { timeout: 300000 }, async () => {
	const w = await createWorld({
		promptSuggestion: SUGGESTION,
		rules: [
			{ match: /Fix the build/, steps: [{ text: "Fixed the build." }] },
			{ match: /Fix it again/, steps: [{ text: "Fixed it again." }] },
			{ match: /Second question/, steps: [{ text: "Second answer." }] },
		],
	});
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		const { page } = w;
		const box = page.getByRole("textbox", { name: "Message Namzu" });
		const ghost = page.locator(".composer-mirror-ghost");

		await send(w, "Fix the build");
		await expect(page.getByText("Fixed the build.", { exact: true })).toBeVisible({ timeout: T });
		await expect(ghost).toHaveText(SUGGESTION, { timeout: T });
		await expect(box).toHaveValue("");
		await expect(page.getByText("Press the right arrow to use this suggestion")).toBeVisible();
		await shot(w, "1-ghost-after-reply");

		// Only the last exchange is sent to the small model.
		assert.equal(suggestionAsks(w).length, 1);
		const asked = JSON.stringify(suggestionAsks(w)[0].request);
		assert.match(asked, /Fix the build/);
		assert.match(asked, /Fixed the build\./);

		// A narrow window keeps the ghost inside the box.
		await w.app.evaluate(({ BrowserWindow }) => {
			const [window] = BrowserWindow.getAllWindows();
			window.setContentSize(900, 700);
		});
		await expect(ghost).toBeVisible();
		await shot(w, "1b-ghost-900px");
		await w.app.evaluate(({ BrowserWindow }) => {
			const [window] = BrowserWindow.getAllWindows();
			window.setContentSize(1280, 800);
		});

		await box.focus();
		await page.keyboard.press("ArrowRight");
		await expect(box).toHaveValue(SUGGESTION);
		await expect(ghost).toHaveCount(0);
		await expect(page.getByText("Press the right arrow to use this suggestion")).toHaveCount(0);
		await shot(w, "2-accepted-with-right-arrow");

		// Emptying the box does not bring the spent suggestion back.
		await box.fill("");
		await expect(ghost).toHaveCount(0);

		// Typing and sending drop it for good; the next reply makes a new one.
		await send(w, "Second question");
		await expect(page.getByText("Second answer.", { exact: true })).toBeVisible({ timeout: T });
		await expect(ghost).toHaveText(SUGGESTION, { timeout: T });
		assert.equal(suggestionAsks(w).length, 2);

		// Tab takes it too while nothing is running.
		await box.focus();
		await page.keyboard.press("Tab");
		await expect(box).toHaveValue(SUGGESTION);
		await box.fill("");

		// Off: no request is made and nothing is shown.
		const sections = page.getByRole("navigation", { name: "Settings sections" });
		if ((await sections.count()) === 0) await page.getByRole("button", { name: "Settings", exact: true }).click();
		await expect(sections).toBeVisible({ timeout: T });
		await sections.getByRole("button", { name: "Your Namzu", exact: true }).click();
		const row = page.getByRole("switch", { name: /Prompt suggestions/ });
		await expect(row).toBeChecked({ timeout: T });
		// The Desktop host reads the setting before each suggestion, so this row does not wait for a restart.
		await expect(page.getByText("Prompt suggestions", { exact: true }).locator("..").getByText("After restart")).toHaveCount(0);
		await shot(w, "3-setting-on");
		await row.click();
		await expect(row).not.toBeChecked({ timeout: T });
		await shot(w, "4-setting-off");
		await page.getByRole("button", { name: "Close settings" }).click();

		const before = suggestionAsks(w).length;
		await send(w, "Fix it again");
		await expect(page.getByText("Fixed it again.", { exact: true })).toBeVisible({ timeout: T });
		await expect(ghost).toHaveCount(0);
		await shot(w, "5-no-ghost-when-off");
		assert.equal(suggestionAsks(w).length, before, "no request is made while the setting is off");
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
