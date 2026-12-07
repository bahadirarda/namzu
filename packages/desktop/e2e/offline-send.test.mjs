// A computer with no network, in the real app: the composer says so in one quiet line, a message
// sent meanwhile is held with its words kept in the box, and it goes out by itself when the
// connection is back. Real Electron app, real CLI host, scripted provider.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/offline-send.test.mjs
// Pictures go to $NAMZU_E2E_SHOTS when set.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.NAMZU_E2E_SHOTS;
const LINE = "You are offline. Namzu will continue when the connection is back.";

async function shot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

test("a message sent offline is held and goes out when the connection is back", { timeout: 280000 }, async () => {
	const world = await createWorld({ rules: [{ match: /^merhaba/, steps: [{ text: "Selam, buradayim." }] }] });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const w = world;
		const box = w.page.getByRole("textbox", { name: "Message Namzu" });
		await expect(w.page.getByText(LINE)).toHaveCount(0);

		await w.page.context().setOffline(true);
		await expect(w.page.getByText(LINE)).toBeVisible({ timeout: T });
		await box.fill("merhaba dunya");
		await w.page.getByRole("button", { name: "Send message" }).click();
		await w.page.waitForTimeout(500);
		assert.equal(await box.textContent(), "merhaba dunya", "the words stay in the box while held");
		assert.equal(w.model.requests.length, 0, "nothing is sent while offline");
		await shot(w, "offline-held");

		await w.page.context().setOffline(false);
		await expect(w.page.locator("[data-message-role=assistant]", { hasText: "Selam, buradayim." })).toHaveCount(1, {
			timeout: T,
		});
		await expect(w.page.getByText(LINE)).toHaveCount(0);
		await shot(w, "offline-back");
		
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
