import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, launch, openProject, relaunch, send } from "./harness.mjs";

const PROVIDER = "openai";

const here = dirname(fileURLToPath(import.meta.url));
const NOT_SET_UP = /This model is not set up yet/;

test("a restart with a stored key whose first read fails never says the model is not set up", { timeout: 240000 }, async () => {
	const model = "gpt-e2e-restart";
	const world = await createWorld({
		model,
		models: [model, "gpt-e2e-other"],
		noKey: true,
		rules: [{ match: /^Hello after restart$/, steps: [{ text: "Answered after the restart." }] }],
		// A model server running on this computer would be picked as the model before the stored key is read.
		env: { NAMZU_E2E_FS_PRELOAD: join(here, "first-read-fails.cjs"), NAMZU_E2E_NO_LOCAL_MODELS: "1" },
		seed: (w) => {
			const file = join(w.home, "api-keys.json");
			writeFileSync(file, JSON.stringify({ version: 1, keys: { [PROVIDER]: "e2e-not-a-secret" } }));
			chmodSync(file, 0o600);
		},
	});
	let failed = true;
	try {
		for (const launching of [launch, relaunch]) {
			await launching(world);
			// The first run trusts the folder; after the restart the app reopens it on its own.
			if (launching === launch) await openProject(world);
			const { page } = world;
			// The saved model is the one selected, and no setup banner shows.
			await expect(page.getByRole("button", { name: /^Model:/ })).toHaveAccessibleName(new RegExp(model));
			await expect(page.getByText(NOT_SET_UP)).toHaveCount(0);
			await send(world, "Hello after restart");
			await expect(page.getByText("Answered after the restart.", { exact: true })).toBeVisible();
			await expect(page.getByText(NOT_SET_UP)).toHaveCount(0);
			assert.equal(world.model.requests.at(-1)?.model, model);
		}
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
