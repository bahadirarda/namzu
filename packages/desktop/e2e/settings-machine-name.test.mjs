// The Namzu network rows, the machine name among them, against the real Electron app and the real CLI
// host: only the terminal app runs that network, so Settings shows none of them, search finds no such
// row, and a name saved in the config file stays as written. The network stays off.
// Pictures go to SETTINGS_SHOTS when set.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/settings-machine-name.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.SETTINGS_SHOTS;
const SAVED = JSON.stringify({ network: { machineName: "quiet-harbor" } });

async function shot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

test("machine name: this app shows no network rows, and the saved name stays as written", { timeout: 240000 }, async () => {
	const world = await createWorld({
		rules: [],
		env: { NAMZU_NETWORK: "off" },
		seed: (w) => writeFileSync(join(w.home, "config.yaml"), SAVED),
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const w = world;
		const sections = w.page.getByRole("navigation", { name: "Settings sections" });
		if ((await sections.count()) === 0)
			await w.page.getByRole("button", { name: "Settings", exact: true }).click();
		await expect(sections).toBeVisible({ timeout: T });
		await sections.getByRole("button", { name: "Capabilities", exact: true }).click();
		// The engine's own rows are on the page, so an absent row is not one still being read.
		await expect(w.page.getByRole("heading", { level: 2, name: "Long conversations", exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("heading", { name: "Your Namzu network" })).toHaveCount(0);
		await expect(w.page.getByRole("textbox", { name: "This machine’s name" })).toHaveCount(0);
		await expect(w.page.getByRole("button", { name: /Generate another/ })).toHaveCount(0);
		await shot(w, "no-network-rows");

		await w.page.getByRole("searchbox", { name: "Search settings" }).fill("machine name");
		await expect(w.page.getByRole("region", { name: "Search results" })).toBeVisible({ timeout: T });
		await expect(w.page.locator(".settings-result-label", { hasText: "This machine’s name" })).toHaveCount(0);

		assert.match(readFileSync(join(w.home, "config.yaml"), "utf8"), /machineName"?: ?"?quiet-harbor/);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
