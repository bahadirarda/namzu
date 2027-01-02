// A conversation that waits for a yes is answered from its row's card in the sidebar, without being
// opened: with the pointer and with the keyboard. Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && node --test e2e/answer-from-sidebar.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.NAMZU_E2E_SHOTS;

const writes = (word) => ({
	match: new RegExp(`write the ${word} note`, "i"),
	steps: [{ tool: "write", args: { path: `${word}.txt`, content: `${word}\n` } }, { text: `Wrote ${word}.` }],
});

test("a waiting conversation is answered from its row's card", { timeout: 300000 }, async () => {
	const w = await createWorld({ rules: [writes("first"), writes("second")] });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const { page } = w;
		const newTab = () => page.getByRole("button", { name: "New conversation tab" }).click();
		const row = (word) => page.locator("li[data-thread-item]").filter({ hasText: `write the ${word} note` }).first();
		const peek = page.locator('[data-slot="thread-hover-card"][data-request]');
		const elsewhere = () => page.getByRole("button", { name: "New conversation tab" }).hover();
		// A timer of the page's own, longer than the card's waits: by when it runs, a card that was
		// going to open or close has.
		const settle = () => page.evaluate(() => new Promise((done) => setTimeout(done, 700)));
		const shot = async (name) => {
			if (!SHOTS) return;
			mkdirSync(SHOTS, { recursive: true });
			await page.screenshot({ path: join(SHOTS, `${name}.png`) });
		};
		const asks = async (word) => {
			await newTab();
			await send(w, `Please write the ${word} note`);
			await expect(page.getByRole("region", { name: "Permission to act" })).toBeVisible({ timeout: T });
		};

		// With the pointer: hover the waiting row, move into its card, press the yes.
		await asks("first");
		await newTab();
		await expect(page.getByRole("region", { name: "Permission to act" })).toHaveCount(0);
		const before = await page.locator('[role="tab"][aria-selected="true"]').first().textContent();
		await row("first").locator(".sidebar-conversation-button").hover();
		await expect(peek).toBeVisible({ timeout: T });
		await expect(peek.locator(".thread-hover-card-title")).toHaveText(/write the first note/i);
		await expect(peek.getByRole("button", { name: "Deny", exact: true })).toBeVisible();
		await expect(peek.getByRole("button", { name: "More about this request" })).toHaveCount(0);
		await shot("waiting-row-card");
		assert.equal(existsSync(join(w.project, "first.txt")), false, "nothing is written before the answer");

		const title = peek.locator(".thread-hover-card-title");
		const deny = peek.getByRole("button", { name: "Deny", exact: true });
		const box = page.getByRole("textbox", { name: "Message Namzu" });
		const firstRow = row("first").locator(".sidebar-conversation-button");
		// The open conversation scrolls itself while a reply is written: that leaves the card.
		await title.hover();
		await box.dispatchEvent("scroll");
		await settle();
		await expect(peek).toBeVisible();
		// The keyboard in the card keeps it when the pointer goes.
		await deny.focus();
		await elsewhere();
		await settle();
		await expect(peek).toBeVisible();
		await expect(deny).toBeFocused();
		// The pointer in the card keeps it when the keyboard goes.
		await title.hover();
		await box.focus();
		await settle();
		await expect(peek).toBeVisible();
		// So does the pointer back on its row.
		await firstRow.hover();
		await settle();
		await expect(peek).toBeVisible();
		// With neither, it goes.
		await elsewhere();
		await expect(peek).toHaveCount(0);
		// A scroll that carries the row takes the card with it.
		await firstRow.hover();
		await expect(peek).toBeVisible();
		await row("first").locator("xpath=..").dispatchEvent("scroll");
		await expect(peek).toHaveCount(0);
		await elsewhere();
		await firstRow.hover();
		await expect(peek).toBeVisible();
		const yes = peek.getByRole("button", { name: "Allow once", exact: true });
		await yes.hover();
		await expect(yes).not.toHaveAttribute("aria-disabled", "true");
		await yes.click();
		await expect.poll(() => existsSync(join(w.project, "first.txt")), { timeout: T }).toBe(true);
		await expect(peek).toHaveCount(0);
		assert.equal(await page.locator('[role="tab"][aria-selected="true"]').first().textContent(), before, "the open conversation is the same");

		// With the keyboard: focus the row, Tab into the card, Enter on the yes, and focus is not lost.
		await elsewhere();
		await asks("second");
		await newTab();
		const button = row("second").locator(".sidebar-conversation-button");
		// The new conversation puts the keyboard in its box when it opens, and would take it from a row
		// that a script focused. From there a key moves it on, as for a person: it stays where it went.
		await expect(box).toBeFocused({ timeout: T });
		await page.keyboard.press("Tab");
		await button.focus();
		await expect(peek).toBeVisible({ timeout: T });
		const secondYes = peek.getByRole("button", { name: "Allow once", exact: true });
		await expect(secondYes).not.toHaveAttribute("aria-disabled", "true");
		await page.keyboard.press("Tab");
		await expect.poll(() => peek.evaluate((node) => node.contains(document.activeElement))).toBe(true);
		// No other row opens a card while this one has the keyboard. The event stands in for a pointer
		// that this card would be in the way of.
		await row("first").dispatchEvent("pointerover", { pointerType: "mouse" });
		await settle();
		await expect(page.locator('[data-slot="thread-hover-card"]')).toHaveCount(1);
		await expect(peek).toBeVisible();
		// Escape leaves the card with the request still waiting, and the row has the keyboard again.
		await page.keyboard.press("Escape");
		await expect(peek).toHaveCount(0);
		await expect(button).toBeFocused();
		assert.equal(existsSync(join(w.project, "second.txt")), false, "Escape answers nothing");
		await elsewhere();
		await button.blur();
		await button.focus();
		await expect(peek).toBeVisible({ timeout: T });
		for (let step = 0; step < 6; step++) {
			if (await secondYes.evaluate((node) => node === document.activeElement)) break;
			await page.keyboard.press("Tab");
		}
		await expect(secondYes).toBeFocused();
		await expect(secondYes).not.toHaveAttribute("aria-disabled", "true");
		await page.keyboard.press("Enter");
		await expect.poll(() => existsSync(join(w.project, "second.txt")), { timeout: T }).toBe(true);
		await expect(peek).toHaveCount(0);

		// Answered by key, the row has the keyboard again, with its usual card until Escape.
		await expect(button).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(page.locator('[data-slot="thread-hover-card"]')).toHaveCount(0);

		// A row that waits for nothing keeps the card that the pointer does not enter.
		await elsewhere();
		await row("first").locator(".sidebar-conversation-button").hover();
		const usual = page.locator('[data-slot="thread-hover-card"]');
		await expect(usual).toBeVisible({ timeout: T });
		assert.equal(await usual.evaluate((node) => getComputedStyle(node).pointerEvents), "none");
		await expect(peek).toHaveCount(0);

		assert.deepEqual(w.faults ?? [], [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
