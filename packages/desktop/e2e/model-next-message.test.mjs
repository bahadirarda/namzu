import assert from "node:assert/strict";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome, send } from "./harness.mjs";

test("Desktop applies a pending model after the reply and offers speed only where supported", { timeout: 120000 }, async () => {
	const fastModel = "gpt-5.5";
	const standardModel = "gpt-e2e-1";
	const world = await createWorld({
		model: fastModel,
		models: [fastModel, standardModel],
		strictHistory: true,
		answerHistory: true,
		rules: [
			{ match: /hold this reply/, steps: [{ hold: "reply", text: "First reply finished." }] },
			{ match: /use the pending model/, steps: [{ text: "Second reply finished." }] },
		],
	});
	const withdrawn = join(world.root, "withdraw-route");
	world.env = { NAMZU_E2E_WITHDRAW_ROUTE_FILE: withdrawn };
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		const { page } = world;
		const picker = page.getByRole("button", { name: /^Model:/ });
		const menu = page.getByRole("dialog", { name: "Model picker" });
		// Owner decision (2026-12-06): speed is a lightning-bolt button before the model name, not a section of the model menu.
		const speed = page.getByRole("button", { name: /^Speed:/ });
		const speedMenu = page.getByRole("dialog", { name: "Speed" });
		const stop = page.getByRole("button", { name: "Stop reply" });
		await expect(speed).toHaveAccessibleName("Speed: Standard");
		await speed.click();
		await expect(speedMenu.getByText("Default speed")).toBeVisible();
		await expect(speedMenu.getByText("Billed at 2.5 times the standard rate.")).toBeVisible();
		await expect(speedMenu.getByRole("radio", { name: /^Fast/ })).not.toBeChecked();
		await speedMenu.getByRole("radio", { name: /^Fast/ }).click();
		await expect(speed).toHaveAccessibleName("Speed: Fast");

		await send(world, "hold this reply");
		await expect(stop).toBeVisible();
		await picker.click();
		await menu.getByRole("radio", { name: new RegExp(standardModel) }).click();
		// While the reply runs, what is added to it keeps its model, and the note says so.
		const held = page.getByRole("status").filter({ hasText: "Your new model starts after this reply. What you add to this reply keeps the current one." });
		const pending = page.getByRole("status").filter({ hasText: "Applies to your next message" });
		await expect(held).toBeVisible();
		await expect(picker).toHaveAccessibleName(new RegExp(standardModel));
		await expect(page.getByText("First reply finished.")).toHaveCount(0);
		world.model.release("reply");
		await expect(page.getByText("First reply finished.", { exact: true })).toBeVisible();
		await expect(stop).toHaveCount(0);
		await expect(held).toHaveCount(0);
		await expect(pending).toBeVisible();
		assert.equal(world.model.requests.find((request) => request.service_tier === "priority")?.model, fastModel);

		await picker.click();
		await expect(menu.getByRole("radio", { name: new RegExp(standardModel) }).first()).toBeChecked();
		await expect(menu.getByText("Loading effort levels…")).toHaveCount(0);
		await expect(page.getByRole("dialog", { name: "Model picker" }).getByRole("group", { name: "Speed" })).toHaveCount(0);
		await expect(speed).toHaveCount(0);
		await page.keyboard.press("Escape");

		writeFileSync(withdrawn, "");
		await send(world, "use the pending model");
		await expect(page.getByText(/This model is not set up yet/)).toBeVisible();
		await expect(pending).toBeVisible();
		await expect(page.getByRole("textbox", { name: "Message Namzu" })).toHaveValue("use the pending model");
		assert.equal(world.model.requests.some(({ model }) => model === standardModel), false);
		unlinkSync(withdrawn);

		await page.getByRole("button", { name: "Send message" }).click();
		await expect(page.getByText("Second reply finished.", { exact: true })).toBeVisible();
		await expect(pending).toHaveCount(0);
		assert.equal(world.model.requests.at(-1)?.model, standardModel);
		assert.equal(world.model.requests.at(-1)?.service_tier, undefined);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
