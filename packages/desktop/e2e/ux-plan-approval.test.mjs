import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const plan = "# Add the welcome note\n\nWrite a short welcome in `welcome.txt`.\n";
const writePlan = {
	tool: "write",
	args: (messages) => {
		const path = JSON.stringify(messages).match(/at ([^"\\]+\/plans\/plan\.md)(?=[. ;])/u)?.[1];
		assert.ok(path, "the model received the session plan path");
		return { path, content: plan };
	},
};
const showPlan = { tool: "exit_plan_mode", args: {} };

for (const approve of [true, false]) {
	test(approve ? "approving a plan applies accept-edits to the next call" : "feedback keeps the conversation in Plan only", { timeout: 240000 }, async () => {
		const world = await createWorld({
			answerHistory: true,
			tabs: "hidden",
			rules: [{
				match: /prepare a welcome note/i,
				steps: [
					writePlan,
					showPlan,
					...(approve ? [{ tool: "write", args: { path: "welcome.txt", content: "Welcome!\n" } }] : []),
					{ text: approve ? "The welcome note is ready." : "I will revise the plan." },
				],
			}],
		});
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			await world.page.getByRole("button", { name: /^Permissions:/ }).click();
			await world.page.getByRole("menuitemradio", { name: /Plan only/ }).click();
			await expect(world.page.locator('[data-composer-permission="plan"]')).toBeVisible();
			await send(world, "Prepare a welcome note.");
			const card = world.page.getByRole("region", { name: "Plan approval" });
			await expect(card.getByRole("heading", { name: "Add the welcome note" })).toBeVisible({ timeout: 90000 });
			if (approve) {
				// One button goes on, with the first way offered; the other ways are in the menu beside it.
				await expect(card.getByRole("button", { name: "Yes, and use auto mode" })).toBeVisible();
				await expect(card.getByRole("button", { name: "Yes, and auto-accept edits" })).toHaveCount(0);
				await card.getByRole("button", { name: "More ways to continue" }).click();
				await world.page.getByRole("menuitem", { name: "Yes, and auto-accept edits" }).click();
				await expect(world.page.locator('[data-composer-permission="accept-edits"]')).toBeVisible();
				await expect(world.page.getByText("The welcome note is ready.", { exact: true })).toBeVisible();
				assert.equal(await readFile(join(world.project, "welcome.txt"), "utf8"), "Welcome!\n");
			} else {
				await card.getByRole("textbox", { name: "What should change in the plan?" }).fill("Use a shorter greeting.");
				await card.getByRole("button", { name: "No, keep planning" }).click();
				await expect(world.page.getByText("I will revise the plan.", { exact: true })).toBeVisible();
				await expect(world.page.locator('[data-composer-permission="plan"]')).toBeVisible();
				assert.ok(world.model.requests.some(({ messages }) => JSON.stringify(messages).includes("Use a shorter greeting.")));
			}
			assert.deepEqual(world.faults ?? [], []);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

test("a plan changed before approving is the one saved, shown and followed", { timeout: 240000 }, async () => {
	const edited = plan.replace("short welcome", "two-line welcome");
	const world = await createWorld({
		answerHistory: true,
		tabs: "hidden",
		rules: [{
			match: /prepare a welcome note/i,
			steps: [writePlan, showPlan, { text: "The welcome note is ready." }],
		}],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await world.page.getByRole("button", { name: /^Permissions:/ }).click();
		await world.page.getByRole("menuitemradio", { name: /Plan only/ }).click();
		await send(world, "Prepare a welcome note.");
		const card = world.page.getByRole("region", { name: "Plan approval" });
		await expect(card.getByRole("heading", { name: "Add the welcome note" })).toBeVisible({ timeout: 90000 });
		const usual = card.getByRole("button", { name: "Yes, and use auto mode" });
		const withEdits = card.getByRole("button", { name: "Approve with edits" });

		await card.getByRole("button", { name: "Edit", exact: true }).click();
		const box = card.getByRole("textbox", { name: "Plan text" });
		await expect(box).toBeFocused();
		await expect(box).toHaveValue(plan);
		await expect(card.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
		await expect(usual).toBeVisible();

		await box.fill(edited);
		await expect(withEdits).toBeVisible();
		await box.fill(plan);
		await expect(usual).toBeVisible();
		await expect(withEdits).toHaveCount(0);
		await box.fill("");
		await expect(withEdits).toBeDisabled();
		await expect(card.getByRole("button", { name: "More ways to continue" })).toBeDisabled();

		// An Esc that ends an input method's composition is the input method's own.
		await box.fill(edited);
		await box.focus();
		await box.dispatchEvent("keydown", { key: "Escape", isComposing: true, bubbles: true });
		await expect(box).toBeFocused();

		// Esc leaves the box and answers nothing.
		await box.press("Escape");
		await expect(box).not.toBeFocused();
		await expect(box).toHaveValue(edited);
		await expect(world.page.locator('[data-composer-permission="plan"]')).toBeVisible();

		await withEdits.click();
		await expect(world.page.getByText("The welcome note is ready.", { exact: true })).toBeVisible({ timeout: 90000 });
		const sent = JSON.stringify(world.model.requests.at(-1).messages);
		assert.match(sent, /The plan was edited before the user approved it/u);
		assert.match(sent, /two-line welcome/u);
		const path = JSON.stringify(world.model.requests.at(-1).messages).match(/at ([^"\\]+\/plans\/plan\.md)(?=[. ;])/u)?.[1];
		assert.ok(path, "the model was told where the plan is");
		assert.equal(await readFile(path, "utf8"), edited);
		await world.page.getByRole("button", { name: /You approved the plan/ }).click();
		await expect(world.page.getByRole("region", { name: "Plan text" })).toContainText("two-line welcome");
		assert.deepEqual(world.faults ?? [], []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a change that was not approved is there again when the same plan is shown again", { timeout: 240000 }, async () => {
	const edited = plan.replace("short welcome", "two-line welcome");
	const world = await createWorld({
		answerHistory: true,
		tabs: "hidden",
		rules: [
			{
				match: /prepare a welcome note/i,
				steps: [writePlan, showPlan, { text: "Unexpected." }],
			},
			{
				match: /add the date too/i,
				steps: [showPlan, showPlan, { text: "The welcome note is ready." }],
			},
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await world.page.getByRole("button", { name: /^Permissions:/ }).click();
		await world.page.getByRole("menuitemradio", { name: /Plan only/ }).click();
		await send(world, "Prepare a welcome note.");
		const card = world.page.getByRole("region", { name: "Plan approval" });
		const box = card.getByRole("textbox", { name: "Plan text" });
		const feedback = card.getByRole("textbox", { name: "What should change in the plan?" });
		const withEdits = card.getByRole("button", { name: "Approve with edits" });
		await card.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 90000 });
		await box.fill(edited);

		// A message closes the card without a decision.
		const message = world.page.getByRole("textbox", { name: "Message Namzu" });
		await message.fill("Add the date too.");
		await message.press("Enter");
		await expect.poll(() => world.model.requests.some(({ messages }) => JSON.stringify(messages).includes("Add the date too.")), { timeout: 90000 }).toBe(true);
		await expect(box).toHaveValue(edited, { timeout: 90000 });
		await expect(withEdits).toBeEnabled();

		// So does keeping on planning: the change was not sent, and it is not lost.
		await feedback.fill("Present it once more.");
		const before = world.model.requests.length;
		await card.getByRole("button", { name: "No, keep planning" }).click();
		await expect.poll(() => world.model.requests.length, { timeout: 90000 }).toBeGreaterThan(before);
		await expect(feedback).toHaveValue("", { timeout: 90000 });
		await expect(box).toHaveValue(edited);

		await withEdits.click();
		await expect(world.page.getByText("The welcome note is ready.", { exact: true })).toBeVisible({ timeout: 90000 });
		assert.match(JSON.stringify(world.model.requests.at(-1).messages), /two-line welcome/u);
		assert.deepEqual(world.faults ?? [], []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
