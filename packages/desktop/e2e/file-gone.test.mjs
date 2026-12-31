// A link in a reply that leads to a page no longer there says so and offers to have it found; a source
// file that is gone only says so.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/file-gone.test.mjs
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const T = 60000;
/** Reading a file that is gone is logged as any refused call. */
const READ_GONE = {
	source: "main",
	pattern: /Error occurred in handler for 'namzu:readProjectFile': ProjectPathError: That file or folder was not found\./,
	reason: "The flow removes the files and opens them again.",
};
const GONE = "It may have been moved or deleted.";

test("a gone page offers to be found, a gone source file does not", { timeout: 300000 }, async () => {
	const world = await createWorld({
		files: { "report.html": "<h1>Report</h1>\n", "helper.ts": "export const helper = 1\n" },
		rules: [
			{ match: /find it and link/i, steps: [{ text: "Looking." }] },
			{ match: /show the files/i, steps: [{ text: "See [the report](report.html) and [the helper](helper.ts)." }] },
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const { page } = world;
		const button = page.getByRole("button", { name: "Have Namzu find it" });
		await send(world, "Show the files");
		const link = (name) => page.locator(".message-file-link", { hasText: name });
		await link("the helper").click({ timeout: T });
		await expect(page.locator(".file-panel")).toContainText("export const helper", { timeout: T });
		rmSync(join(world.project, "helper.ts"));
		await link("the helper").click();
		await expect(page.getByText(GONE)).toBeVisible({ timeout: T });
		await expect(button).toHaveCount(0);

		rmSync(join(world.project, "report.html"));
		await link("the report").click();
		await expect(page.getByText(GONE)).toBeVisible({ timeout: T });
		await button.click({ timeout: T });
		const asked = () => world.model.requests.filter((request) => JSON.stringify(request).includes("find it and link")).length;
		await expect.poll(asked, { timeout: T }).toBeGreaterThan(0);
		await expect(page.getByText("Looking.", { exact: true })).toBeVisible({ timeout: T });
		const sent = page.locator("[data-message-role=user]").filter({ hasText: "find it and link" });
		await expect(sent).toHaveCount(1);
		await expect(sent).toContainText("“report.html”");
		// The reply is over: it can be asked again.
		await expect(button).toBeEnabled({ timeout: T });
		assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED, READ_GONE] });
	}
});
