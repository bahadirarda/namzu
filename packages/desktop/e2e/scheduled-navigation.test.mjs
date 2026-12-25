import { test } from "node:test";
import { createWorld, dispose, expect, launch } from "./harness.mjs";

test("title-bar history goes back to a new conversation and forward to Scheduled", async () => {
	const world = await createWorld({ tabs: "hidden" });
	let failed = true;
	try {
		await launch(world);
		const { page } = world;
		const sidebar = page.locator("#namzu-sidebar");
		const back = page.getByRole("button", { name: "Go back" });
		const forward = page.getByRole("button", { name: "Go forward" });
		// The app opens on a new conversation that needs no project.
		const draft = page.getByRole("heading", { name: "Start a conversation", exact: true });
		const box = page.locator("[data-composer-home]");
		const scheduled = page.getByRole("heading", { name: "Scheduled tasks" });

		await expect(sidebar.getByRole("button", { name: "New project", exact: true })).toBeVisible();
		await expect(draft).toBeVisible();
		await expect(box).toBeVisible();
		await expect(back).toBeDisabled();
		// Asking for a new conversation while on one is no step in the history.
		await sidebar.getByRole("button", { name: "New conversation", exact: true }).click();
		await expect(draft).toBeVisible();
		await expect(back).toBeDisabled();
		await sidebar.getByRole("button", { name: "Scheduled", exact: true }).click();
		await expect(scheduled).toBeVisible();
		await expect(back).toBeEnabled();
		await expect(forward).toBeDisabled();

		await back.click();
		await expect(draft).toBeVisible();
		await expect(box).toBeVisible();
		await expect(scheduled).toHaveCount(0);
		await expect(back).toBeDisabled();
		await expect(forward).toBeEnabled();

		await forward.click();
		await expect(scheduled).toBeVisible();
		await expect(back).toBeEnabled();
		await expect(forward).toBeDisabled();
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
