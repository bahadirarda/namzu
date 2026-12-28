// Chapters: a reply pinned from the row under it, the column of marks that leads back to it, its
// name, and both kept after a restart. Real Electron app, real CLI host, scripted model, no paid
// call. Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/chapters.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, relaunch, send } from "./harness.mjs";

const T = 60000;

const long = (tag) =>
	Array.from(
		{ length: 20 },
		(_, i) => `${tag} paragraph ${i + 1}. Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.`,
	).join("\n\n");

const RULES = [
	{ match: /first question/, steps: [{ text: long("One") }] },
	{ match: /second question/, steps: [{ text: long("Two") }] },
	{ match: /third question/, steps: [{ text: long("Three") }] },
];

const rail = (page) => page.getByRole("navigation", { name: "Chapters" });
const names = (page) => rail(page).getByRole("listitem");
/** Points at the marks, which lists the names. */
const list = async (page) => {
	await rail(page).locator(".chapter-rail-dashes").hover();
	await expect(names(page).first()).toBeVisible();
};
/** The first paragraph of the reply tagged `tag`, as the conversation draws it. */
const opening = (page, tag) => page.locator(".normal-transcript p", { hasText: new RegExp(`^${tag} paragraph 1\\.`) });

/** Where `locator` stands under the top edge of the conversation. */
async function under(page, locator) {
	const view = await page.locator(".transcript").boundingBox();
	const at = await locator.boundingBox();
	return at.y - view.y;
}

async function pin(page, tag) {
	const reply = page.locator('.normal-transcript [data-message-role="assistant"]', {
		hasText: `${tag} paragraph 1.`,
	});
	const button = reply.getByRole("button", { name: "Pin as chapter" });
	// Read back to the row under the reply with the wheel, as a person does: the view holds to the end
	// against anything else that moves it.
	const view = await page.locator(".transcript").boundingBox();
	await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
	const below = (await button.boundingBox()).y - (view.y + view.height / 2);
	await page.mouse.wheel(0, below);
	await expect.poll(async () => Math.abs((await button.boundingBox()).y - (view.y + view.height / 2)), { timeout: T }).toBeLessThan(view.height / 4);
	await reply.hover({ position: { x: 40, y: (await button.boundingBox()).y - (await reply.boundingBox()).y + 4 } });
	await button.click();
	await expect(reply.getByRole("button", { name: "Unpin chapter" })).toHaveCount(1);
}

test("a pinned reply is a chapter that can be gone to, renamed and deleted, also after a restart", { timeout: 280000 }, async () => {
	const world = await createWorld({ rules: RULES });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		let { page } = world;
		for (const [words, tag] of [["first question", "One"], ["second question", "Two"], ["third question", "Three"]]) {
			await send(world, words);
			await expect(page.getByText(new RegExp(`^${tag} paragraph 20\\.`))).toBeAttached({ timeout: T });
			await expect(page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		}
		await expect(rail(page)).toHaveCount(0);

		// Pinned in the other order: the column follows the conversation.
		await pin(page, "Two");
		await expect(rail(page)).toBeVisible();
		await pin(page, "One");
		await list(page);
		await expect(names(page)).toHaveText(["Start of conversation", /^One paragraph 1\./, /^Two paragraph 1\./]);

		await list(page);
		await rail(page).getByRole("button", { name: /^Two paragraph/ }).click();
		await expect.poll(async () => Math.abs(await under(page, opening(page, "Two")) - 32), { timeout: T }).toBeLessThanOrEqual(16);
		await list(page);
		await rail(page).getByRole("button", { name: "Start of conversation" }).click();
		await expect.poll(() => page.locator(".transcript").evaluate((t) => t.scrollTop), { timeout: T }).toBe(0);

		await list(page);
		await rail(page).getByRole("button", { name: /^Two paragraph/ }).dblclick();
		const name = rail(page).getByRole("textbox", { name: "Chapter name" });
		await name.fill("The plan");
		await name.press("Enter");
		await list(page);
		await expect(names(page)).toHaveText(["Start of conversation", /^One paragraph 1\./, "The plan"]);

		await relaunch(world);
		page = world.page;
		await expect(rail(page)).toBeVisible({ timeout: T });
		await list(page);
		await expect(names(page)).toHaveText(["Start of conversation", /^One paragraph 1\./, "The plan"]);
		await list(page);
		await rail(page).getByRole("button", { name: "The plan" }).click();
		await expect.poll(async () => Math.abs(await under(page, opening(page, "Two")) - 32), { timeout: T }).toBeLessThanOrEqual(16);

		for (const entry of [/^One paragraph/, /^The plan$/]) {
			await list(page);
			await rail(page).getByRole("button", { name: entry }).click({ button: "right" });
			await page.getByRole("menuitem", { name: "Delete" }).click();
		}
		// Nothing pinned: the column is gone.
		await expect(rail(page)).toHaveCount(0);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
