// Settings restyle against the real Electron app: a group's rows in one card with each row's sentence in
// view, the segmented toggle by keyboard and by pointer with no coloured border on focus, the reset
// icon only off the default (and putting the value back), and the search jump pulsing its row.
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
				align: Math.abs(row.querySelector("h3").getBoundingClientRect().left - document.querySelector(".settings-page-header h1").getBoundingClientRect().left),
			};
		});
		assert.equal(card.inside, true);
		assert.equal(card.radius, "12px");
		assert.equal(card.border, "1px");
		assert.equal(card.titleOutside, true);
		assert.equal(card.padding, "0px");
		assert.ok(card.align <= 1, "setting labels align with the page title");
		// A row says what it does outright; there is no button to ask for it.
		await expect(page.locator("#setting-startup").getByText("Continue where you left off, or start on the home screen.", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "About When Namzu starts" })).toHaveCount(0);
		// A card does not clip: a popover, a menu or the focus tint may reach past its edge.
		for (const section of ["General", "Desktop app", "Appearance"]) {
			await openSection(w, section);
			const clipped = await page.evaluate(() => [...document.querySelectorAll(".settings-card")].filter((c) => getComputedStyle(c).overflow !== "visible").length);
			assert.equal(clipped, 0, `${section}: no card clips its content`);
		}
		await openSection(w, "General");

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
		const trayLabel = process.platform === "darwin" ? "Menu bar" : "System tray";
		const tray = page.getByRole("switch", { name: trayLabel, exact: true });
		const reset = page.getByRole("button", { name: `Use the default for ${trayLabel}` });
		await expect(reset).toHaveCount(0);
		// The icon's place is reserved: the control sits at the same spot with and without it.
		const spot = () => tray.evaluate((el) => {
			const b = el.getBoundingClientRect();
			const row = el.closest(".settings-row").getBoundingClientRect();
			return [b.left, b.top - row.top, b.width, b.height, row.height];
		});
		const without = await spot();
		await tray.click();
		await expect(reset).toBeVisible({ timeout: T });
		assert.deepEqual(await reset.evaluate((el) => [el.getBoundingClientRect().width, el.getBoundingClientRect().height]), [20, 20]);
		assert.deepEqual(await spot(), without, "the switch and the row do not move when the icon appears");
		await reset.click();
		await expect(tray).toBeChecked();
		await expect(reset).toHaveCount(0);

		// A search result lands on its row and pulses it.
		await page.getByRole("searchbox").or(page.getByPlaceholder("Search")).first().fill("System tray");
		await page.getByRole("button", { name: /System tray/ }).first().click();
		await expect(page.locator("#setting-system-tray, #setting-tray").first()).toHaveAttribute("data-pulse", "", { timeout: T });

		// Exercise the real consent dialog in this disposable profile. No computer task runs.
		await openSection(w, "Computer use");
		const full = page.getByRole("switch", { name: "Full access", exact: true });
		const enable = page.getByRole("button", { name: "Turn on full access", exact: true });
		// The bar starts with Full access on. Turning it off asks nothing; turning it on again asks.
		await expect(full).toBeChecked();
		await full.click();
		await expect(full).not.toBeChecked();
		await expect(enable).toHaveCount(0);
		await full.click();
		await expect(enable).toBeVisible();
		await page.getByRole("button", { name: "Cancel", exact: true }).last().click();
		await expect(full).not.toBeChecked();
		await full.click();
		await enable.click();
		await expect(full).toBeChecked();
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
