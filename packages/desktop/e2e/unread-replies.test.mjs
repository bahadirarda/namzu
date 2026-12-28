// Coming back to replies not seen yet: a "New messages" line stands where they start, also after a
// restart, and while the person reads above it the button to the end counts them and stops there
// first. Real Electron app, real CLI host, scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/unread-replies.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, relaunch, send } from "./harness.mjs";

const T = 60000;

const long = (tag) =>
	Array.from(
		{ length: 24 },
		(_, i) => `${tag} paragraph ${i + 1}. Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.`,
	).join("\n\n");

const rules = () => [
	{ match: /alpha chat/, steps: [{ text: long("Fill") }] },
	{ match: /slow question/, steps: [{ hold: "late", text: long("Late") }] },
	{ match: /beta chat/, steps: [{ text: "Reply beta." }] },
];
/** A short exchange whose message stays in view, to be edited. */
const gamma = { match: /gamma question/, steps: [{ text: "Reply gamma." }] };

function flow(name, body, first = []) {
	test(name, { timeout: 280000 }, async () => {
		const world = await createWorld({ rules: [...first, ...rules()] });
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			// The project's own chat has no row in the sidebar, so the conversation is one beside it.
			await world.page.getByRole("button", { name: "New conversation tab" }).click();
			await expect(world.page.locator("[data-project-welcome]")).toHaveCount(0, { timeout: T });
			await send(world, "alpha chat");
			await expect(world.page.getByText(/^Fill paragraph 24\./)).toBeAttached({ timeout: T });
			await turnOver(world.page);
			await body(world);
			assert.deepEqual(world.faults, []);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

const turnOver = (page) => expect(page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
const row = (page, title) => page.locator("li[data-thread-item]", { hasText: title }).first();
const newMessages = (page) => page.getByRole("separator", { name: "New messages" });
/** How far the end of the conversation is under the view. */
const gap = (page) =>
	page.evaluate(() => {
		const t = document.querySelector(".transcript");
		return t.scrollHeight - t.clientHeight - t.scrollTop;
	});
/** Where `locator` stands under the top edge of the conversation. */
async function under(page, locator) {
	const view = await page.locator(".transcript").boundingBox();
	const box = await locator.boundingBox();
	return box.y - view.y;
}

flow("replies that arrived while you were away start below a line, also after a restart", async (world) => {
	let { page } = world;
	await send(world, "slow question");
	await page.getByRole("button", { name: "New conversation tab" }).click();
	await send(world, "beta chat");
	await expect(page.getByText("Reply beta.", { exact: true })).toBeVisible({ timeout: T });
	world.model.release("late");
	await expect(row(page, "alpha chat")).toHaveAttribute("data-status", "unread", { timeout: T });

	await relaunch(world);
	page = world.page;
	await row(page, "alpha chat").click();
	await expect(page.getByText(/^Late paragraph 24\./)).toBeVisible({ timeout: T });
	await expect(newMessages(page)).toHaveCount(1);
	// Between what was asked and the first words of the reply to it.
	const asked = await under(page, page.getByText("slow question", { exact: true }).last());
	const line = await under(page, newMessages(page));
	const first = await under(page, page.getByText(/^Late paragraph 1\./));
	assert.ok(asked < line && line < first, `asked ${asked}, line ${line}, reply ${first}`);
	// It opens at the newest words, as any conversation with news does.
	await expect.poll(() => gap(page), { timeout: T }).toBeLessThanOrEqual(1);

	// Seen now: leaving and coming back draws no line.
	await row(page, "beta chat").click();
	await expect(page.getByText("Reply beta.", { exact: true })).toBeVisible({ timeout: T });
	await row(page, "alpha chat").click();
	await expect(page.getByText(/^Late paragraph 24\./)).toBeVisible({ timeout: T });
	await expect(newMessages(page)).toHaveCount(0);
});

flow("reading higher up, the button counts the new reply and goes to where it starts before the end", async (world) => {
	const { page } = world;
	await send(world, "slow question");
	await expect(page.getByRole("button", { name: "Stop reply" })).toBeVisible({ timeout: T });
	const view = await page.locator(".transcript").boundingBox();
	await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
	await page.mouse.wheel(0, -1500);
	await expect(page.getByRole("button", { name: "Jump to latest messages" })).toBeVisible({ timeout: T });
	world.model.release("late");

	const counted = page.getByRole("button", { name: "1 new reply" });
	await expect(counted).toBeVisible({ timeout: T });
	await turnOver(page);
	await counted.click();
	// First to the line, which rests just under the top edge.
	await expect.poll(() => under(page, newMessages(page)), { timeout: T }).toBeLessThanOrEqual(48);
	assert.ok((await under(page, newMessages(page))) >= 0, "the line is in view");
	assert.ok((await gap(page)) > 48, "the end is still below");
	await expect(counted).toHaveCount(0);

	// Then to the end. The line stays where the reply starts.
	await page.getByRole("button", { name: "Jump to latest messages" }).click();
	await expect.poll(() => gap(page), { timeout: T }).toBeLessThanOrEqual(1);
	await expect(page.locator(".transcript-latest")).toHaveCount(0);
	await expect(newMessages(page)).toHaveCount(1);
});

flow("the reply to an edit left before it began starts below a line", async (world) => {
	const { page } = world;
	const prompts = page.locator('.normal-transcript [data-message-role="user"]');
	await send(world, "gamma question");
	await expect(page.getByText("Reply gamma.", { exact: true })).toBeVisible({ timeout: T });
	await turnOver(page);
	await prompts.last().hover();
	await prompts.last().getByRole("button", { name: "Edit message" }).click();
	const editor = page.getByRole("textbox", { name: "Edit your message" });
	await editor.fill("slow question");
	await editor.press("Enter");
	await expect(editor).toHaveCount(0, { timeout: T });
	await page.getByRole("button", { name: "New conversation tab" }).click();
	await send(world, "beta chat");
	await expect(page.getByText("Reply beta.", { exact: true })).toBeVisible({ timeout: T });
	world.model.release("late");
	await expect(row(page, "alpha chat")).toHaveAttribute("data-status", "unread", { timeout: T });

	await row(page, "alpha chat").click();
	await expect(page.getByText(/^Late paragraph 24\./)).toBeVisible({ timeout: T });
	await expect(newMessages(page)).toHaveCount(1);
}, [gamma]);
