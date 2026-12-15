// Settings restyle against the real Electron app: a group's rows in one card, the segmented toggle by
// keyboard and by pointer with no coloured border on focus, the reset icon only off the default (and
// putting the value back), and the search jump pulsing its row.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/settings-restyle.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const T = 60000;

async function openSection(w, section) {
	const nav = w.page.getByRole("navigation", { name: "Settings sections" });
	if ((await nav.count()) === 0) await w.page.getByRole("button", { name: "Settings", exact: true }).click();
	await expect(nav).toBeVisible({ timeout: T });
	await nav.getByRole("button", { name: section, exact: true }).click();
	await expect(w.page.getByRole("heading", { level: 1, name: section, exact: true })).toBeVisible({ timeout: T });
}

test("Settings: cards, the segmented toggle, the reset icon and the search pulse", { timeout: 240000 }, async () => {
	const w = await createWorld({ model: "gpt-e2e-1", models: ["gpt-e2e-1"], answerHistory: "h" });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const { page } = w;
		await openSection(w, "General");

		// Rows sit inside a card whose title is outside it.
		const card = await page.evaluate(() => {
			const row = document.querySelector("#setting-startup");
			const box = row.closest(".settings-card");
			const cs = getComputedStyle(box);
			const title = document.querySelector(".settings-section-title");
			return {
				inside: Boolean(box),
				radius: cs.borderTopLeftRadius,
				border: cs.borderTopWidth,
				titleOutside: title ? !box.contains(title) : true,
				padding: getComputedStyle(row).paddingLeft,
			};
		});
		assert.equal(card.inside, true);
		assert.equal(card.radius, "12px");
		assert.equal(card.border, "1px");
		assert.equal(card.titleOutside, true);
		assert.equal(card.padding, "16px");

		// The segmented toggle: a pointer picks, the arrow keys move, focus is a soft tint and never a border.
		const home = page.getByRole("radio", { name: "Start on the home screen" });
		const last = page.getByRole("radio", { name: "Continue where I left off" });
		await home.check({ force: true });
		await expect(home).toBeChecked();
		await last.focus();
		await page.keyboard.press("ArrowRight");
		await expect(home).toBeChecked();
		await page.keyboard.press("ArrowLeft");
		await expect(last).toBeChecked();
		await page.keyboard.press("Tab");
		await page.keyboard.press("Shift+Tab");
		const focus = await last.evaluate((el) => {
			const item = el.closest(".settings-segment");
			const cs = getComputedStyle(item);
			return { border: cs.borderTopWidth, outline: cs.outlineStyle, image: cs.backgroundImage };
		});
		assert.equal(focus.border, "0px");
		assert.equal(focus.outline, "none");

		// The reset icon exists only while the value differs from the default.
		await openSection(w, "Desktop app");
		const tray = page.getByRole("switch", { name: "System tray" });
		await expect(page.getByRole("button", { name: "Use the default for System tray" })).toHaveCount(0);
		await tray.click();
		const reset = page.getByRole("button", { name: "Use the default for System tray" });
		await expect(reset).toBeVisible({ timeout: T });
		assert.deepEqual(await reset.evaluate((el) => [el.getBoundingClientRect().width, el.getBoundingClientRect().height]), [20, 20]);
		await reset.click();
		await expect(tray).toBeChecked();
		await expect(page.getByRole("button", { name: "Use the default for System tray" })).toHaveCount(0);

		// A search result lands on its row and pulses it.
		await page.getByRole("searchbox").or(page.getByPlaceholder("Search")).first().fill("System tray");
		await page.getByRole("button", { name: /System tray/ }).first().click();
		await expect(page.locator("#setting-system-tray, #setting-tray").first()).toHaveAttribute("data-pulse", "", { timeout: T });
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
