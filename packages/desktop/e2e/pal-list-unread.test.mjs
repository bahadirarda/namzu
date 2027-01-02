// A Pal list that cannot be read: nothing is sent to a Pal on a model the window never checked, the
// words stay in the box, and the list is read again when the Pal is opened or Enter is pressed. Real
// Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/pal-list-unread.test.mjs
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, launch, openProject, relaunch, send } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const T = 60000;
const A = "gpt-6-luna";
const DECOY = "gpt-decoy-free";
const escape = (id) => new RegExp(id.replace(/\./g, "\\."));

/** Pick a model in the model chip inside `scope`, closing its popup by the chip (Escape would close a dialog too). */
async function pick(scope, page, model) {
	const chip = scope.getByRole("button", { name: /^Model/ });
	await chip.click();
	await page.getByRole("radio", { name: escape(model) }).click();
	await expect(chip).toHaveAttribute("aria-label", escape(model), { timeout: T });
	if ((await chip.getAttribute("aria-expanded")) === "true") await chip.click();
}

/** Create a Pal named Kiro with `model`, chosen on the welcome page. */
async function createKiro(w, model) {
	const { page } = w;
	await expect(async () => {
		await page.getByRole("button", { name: "Create your first Pal" }).click({ timeout: 2000 });
		await expect(page.getByRole("region", { name: "Meet your Pal" })).toBeVisible({ timeout: 2000 });
	}).toPass({ timeout: T });
	await pick(page.locator(".pal-onboarding-model"), page, model);
	const dialog = page.getByRole("dialog", { name: "Customize your Pal" });
	await expect(async () => {
		if (await dialog.isVisible()) return;
		await page.getByRole("button", { name: "Customize your Pal" }).last().click({ timeout: 2000 });
		await expect(dialog).toBeVisible({ timeout: 2000 });
	}).toPass({ timeout: T });
	await dialog.getByRole("textbox", { name: "Pal name" }).fill("Kiro");
	await dialog.getByRole("textbox", { name: "Pal name" }).press("Enter");
	await expect(page.getByRole("tab", { name: "Kiro" })).toBeVisible({ timeout: T });
}

test("a Pal list that cannot be read lets no message go with an unchecked model", { timeout: 280000 }, async () => {
	const w = await createWorld({
		rules: [{ match: /./, steps: [{ text: "ok" }] }],
		models: [A, DECOY],
		providers: [{ id: "openai", model: DECOY }],
		mainPreload: join(fileURLToPath(new URL(".", import.meta.url)), "fail-pals.cjs"),
	});
	const carrying = (words) => w.model.requests.filter((r) => JSON.stringify(r.messages).includes(words));
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await createKiro(w, A);
		await send(w, "kestrel");
		await expect(w.page.getByText("ok", { exact: true })).toHaveCount(1, { timeout: T });
		// The conversation it was in is the one the app opens again, now with a list that fails.
		w.env = { ...w.env, NAMZU_E2E_PALS_FAIL: "1" };
		await relaunch(w);
		const { page } = w;
		await expect(page.getByText("ok", { exact: true })).toHaveCount(1, { timeout: T });
		const box = page.getByRole("textbox", { name: /^Message/ });
		await expect(box).toBeEnabled({ timeout: T });
		await box.fill("heron");
		await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled({ timeout: 10000 });
		await expect(page.getByText("The Pal list could not be read.").first()).toBeVisible({ timeout: T });
		await box.press("Enter");
		// Said for the press too, not that it is still getting ready.
		await expect(page.getByText("The Pal list could not be read.")).toHaveCount(2, { timeout: 10000 });
		await expect(box).toHaveText("heron");
		assert.equal(carrying("heron").length, 0, "nothing was sent while the Pal was unread");
		// The list answers again: going to the Pal reads it, and the words go on the Pal's own model.
		await w.app.evaluate(() => {
			globalThis.__palsFail = false;
		});
		await page.getByRole("button", { name: "New conversation" }).first().click();
		await expect(page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
		await page.getByRole("button", { name: /Kiro/ }).first().click();
		await expect(box).toHaveText("heron", { timeout: T });
		await page.getByRole("button", { name: "Send message" }).click();
		await expect(page.getByText("ok", { exact: true })).toHaveCount(2, { timeout: T });
		assert.deepEqual(
			carrying("heron").map((r) => r.model),
			[A],
		);
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, {
			failed,
			// The read this flow makes fail is logged, as it should be.
			allow: [...ALLOWED, { source: "main", pattern: /Error occurred in handler for .namzu:pals.: Error: The Pal list could not be read/ }],
		});
	}
});

test("a message held by an unread Pal list can go from where the person is, once the list is there", { timeout: 280000 }, async () => {
	const w = await createWorld({
		rules: [{ match: /./, steps: [{ text: "ok" }] }],
		models: [A, DECOY],
		providers: [{ id: "openai", model: DECOY }],
		mainPreload: join(fileURLToPath(new URL(".", import.meta.url)), "fail-pals.cjs"),
	});
	const carrying = (words) => w.model.requests.filter((r) => JSON.stringify(r.messages).includes(words));
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await createKiro(w, A);
		await send(w, "kestrel");
		await expect(w.page.getByText("ok", { exact: true })).toHaveCount(1, { timeout: T });
		// The conversation it was in is the one the app opens again, now with a list that fails.
		w.env = { ...w.env, NAMZU_E2E_PALS_FAIL: "1" };
		await relaunch(w);
		const { page } = w;
		await expect(page.getByText("ok", { exact: true })).toHaveCount(1, { timeout: T });
		const box = page.getByRole("textbox", { name: /^Message/ });
		await expect(box).toBeEnabled({ timeout: T });
		await box.fill("heron");
		await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled({ timeout: 10000 });
		await expect(page.getByText("The Pal list could not be read.").first()).toBeVisible({ timeout: T });
		await box.press("Enter");
		// Said for the press too, not that it is still getting ready.
		await expect(page.getByText("The Pal list could not be read.")).toHaveCount(2, { timeout: 10000 });
		await expect(box).toHaveText("heron");
		assert.equal(carrying("heron").length, 0, "nothing was sent while the Pal was unread");
		// The list answers again, and the person stays in the conversation and presses Enter: that reads
		// the list, and the message can go.
		await w.app.evaluate(() => {
			globalThis.__palsFail = false;
		});
		await box.press("Enter");
		await expect(page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: 10000 });
		await expect(box).toHaveText("heron");
		await page.getByRole("button", { name: "Send message" }).click();
		await expect(page.getByText("ok", { exact: true })).toHaveCount(2, { timeout: T });
		assert.deepEqual(
			carrying("heron").map((r) => r.model),
			[A],
		);
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, {
			failed,
			// The read this flow makes fail is logged, as it should be.
			allow: [...ALLOWED, { source: "main", pattern: /Error occurred in handler for .namzu:pals.: Error: The Pal list could not be read/ }],
		});
	}
});
