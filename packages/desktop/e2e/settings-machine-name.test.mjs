// The machine name row in Settings, against the real Electron app and the real CLI host: the box
// shows the name made up for this computer, "Generate another" saves a new one, and clearing the
// box goes back to the made-up name. The network stays off. Pictures go to SETTINGS_SHOTS when set.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/settings-machine-name.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.SETTINGS_SHOTS;
const NAME = /^[a-z]+-[a-z]+$/;

async function shot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const configFile = (w) => () => {
	const path = join(w.home, "config.yaml");
	return existsSync(path) ? readFileSync(path, "utf8") : "";
};

test("machine name: made up, shown in the box, another one on demand, empty goes back", { timeout: 240000 }, async () => {
	const world = await createWorld({ rules: [], env: { NAMZU_NETWORK: "off" } });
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
		const box = w.page.getByRole("textbox", { name: "This machine’s name" });
		await expect(box).toBeVisible({ timeout: T });
		await box.scrollIntoViewIfNeeded();
		const first = await box.inputValue();
		assert.match(first, NAME);
		await shot(w, "machine-name-made-up");

		await w.page.getByRole("button", { name: /Generate another/ }).click();
		await expect.poll(configFile(w), { timeout: T }).toMatch(/machineName: [a-z]+-[a-z]+/);
		const second = await box.inputValue();
		assert.match(second, NAME);
		assert.notEqual(second, first);
		await shot(w, "machine-name-another");

		// Emptying the box saves nothing of its own: the made-up name comes back.
		await box.fill("");
		await box.press("Enter");
		await expect.poll(configFile(w), { timeout: T }).not.toMatch(/machineName/);
		await expect.poll(() => box.inputValue(), { timeout: T }).toBe(first);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
