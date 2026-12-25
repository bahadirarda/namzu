import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome, relaunch } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

test("closed conversation tabs reopen in order and in their pane across restarts", { timeout: 240000 }, async () => {
	const rules = ["alpha", "beta", "gamma"].map((name) => ({
		match: new RegExp(name),
		steps: [{ text: `Reply to ${name}.` }],
	}));
	const world = await createWorld({ rules });
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		const pane = (index) => world.page.getByRole("region", { name: `Conversation group ${index}` });
		const title = (index, name) => pane(index).getByRole("tab", { name: new RegExp(`${name} chat`) });
		const send = async (index, name) => {
			const group = pane(index);
			await group.getByRole("textbox", { name: "Message Namzu" }).fill(`${name} chat`);
			await group.getByRole("button", { name: "Send message" }).click();
			await expect(group.getByText(`Reply to ${name}.`, { exact: true })).toBeVisible({ timeout: 60000 });
		};
		const close = async (index, name) => {
			// A narrow pane folds its tab strip into a count menu, so the tab is chosen from the sidebar.
			await world.page.locator("nav.conversations li[data-thread-item]", { hasText: `${name} chat` }).locator(".sidebar-conversation-button").click();
			await expect(title(index, name)).toHaveAttribute("aria-selected", "true");
			// A tab chord is dropped while the window is still reading the conversation just chosen; its box accepts typing once that is done.
			await expect(pane(index).getByRole("textbox", { name: "Message Namzu" })).toBeEnabled();
			await world.page.keyboard.press("ControlOrMeta+w");
			await expect(title(index, name)).toHaveCount(0);
		};
		const reopen = () => world.page.keyboard.press("ControlOrMeta+Shift+t");

		// Adding the project opened its own chat in a tab. It is closed, so the first pane holds only
		// what is opened here and closing its last one collapses it.
		const projectChat = world.page.locator(".conversation-tab", { hasText: "project" }).getByRole("tab");
		await expect(projectChat).toHaveCount(1);
		await projectChat.click();
		await expect(projectChat).toHaveAttribute("aria-selected", "true");
		await expect(world.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled();
		await world.page.keyboard.press("ControlOrMeta+w");
		await expect(projectChat).toHaveCount(0);

		await send(1, "alpha");
		await pane(1).getByRole("button", { name: "New conversation tab" }).click({ button: "right" });
		await world.page.getByRole("menuitem", { name: "New conversation to the right" }).click();
		await send(2, "beta");
		await pane(2).getByRole("button", { name: "New conversation tab" }).click();
		await send(2, "gamma");
		const originalPane = await pane(2).getAttribute("data-workspace-group");
		assert.ok(originalPane);

		await close(2, "gamma");
		await close(1, "alpha");
		await reopen();
		// Closing the last tab in the first pane collapsed it, so alpha joins the focused pane.
		await expect(title(1, "alpha")).toHaveAttribute("aria-selected", "true");
		await world.page.keyboard.press("ControlOrMeta+k");
		await world.page.getByRole("combobox", { name: "Search conversations and actions" }).fill("Reopen closed tab");
		await world.page.locator(".command-palette-item", { hasText: "Reopen closed tab" }).click();
		await expect(title(1, "gamma")).toHaveAttribute("aria-selected", "true");
		await expect(pane(1)).toHaveAttribute("data-workspace-group", originalPane);

		await close(1, "gamma");
		await close(1, "alpha");
		const row = world.page.locator("nav.conversations li[data-thread-item]", { hasText: "alpha chat" });
		await row.hover();
		await row.getByRole("button", { name: "Archive", exact: true }).click();
		await expect(row).toHaveCount(0);
		await relaunch(world);
		await expect(title(1, "beta")).toBeVisible({ timeout: 60000 });
		// The project's engine is still connecting right after a restart; a failed attempt keeps the entry,
		// so the shortcut is pressed again until the engine is ready.
		await expect(async () => {
			await reopen();
			await expect(title(1, "gamma")).toHaveAttribute("aria-selected", "true", { timeout: 2000 });
		}).toPass({ timeout: 60000 });
		await expect(title(1, "alpha")).toHaveCount(0);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed, allow: ALLOWED });
	}
});
