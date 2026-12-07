import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

test("a quiet model reply takes over the activity line after deferred tools load", { timeout: 180000 }, async () => {
	const world = await createWorld({
		rules: [
			{
				match: /load tools and reply/,
				steps: [
					{ tool: "search_tools", args: { query: "select:task_create" } },
					{ hold: "reply", text: "The reply arrived." },
				],
			},
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await world.page.clock.install();
		await send(world, "load tools and reply");
		// A deferred-tool load is no live step (owner decision 2026-12-06), so there is no step line to take over: the
		// working row under the message carries the words, and its clock.
		const working = world.page.locator("output.working");
		await expect(working).toContainText("Waiting for the model reply", { timeout: 60000 });
		await world.page.clock.fastForward(120_000);
		await expect(working).toContainText("Still waiting for the model reply");
		await expect(working.locator(".working-elapsed")).toContainText(/[1-9]\d*m /);
		world.model.release("reply");
		await expect(world.page.getByText("The reply arrived.")).toBeVisible();
		await expect(world.page.locator(".activity-trigger[data-live]")).toHaveCount(0);
		await expect(working).toHaveAttribute("aria-hidden", "true");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
