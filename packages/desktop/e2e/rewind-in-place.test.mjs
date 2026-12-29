// "Restore conversation" goes back inside the same conversation: the message returns to the box, a line
// marks the place, and the rewind can be taken back before it is sent, undone and redone after, also
// after a restart. Real Electron app, real CLI host, scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/rewind-in-place.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONVERSATION_ITEM, createWorld, dispose, expect, launch, openProjectHome, relaunch, send } from "./harness.mjs";

const T = 60000;

const RULES = [
	{ match: /first question/, steps: [{ text: "First answer" }] },
	{ match: /second question/, steps: [{ text: "Second answer" }] },
	{ match: /different question/, steps: [{ text: "Different answer" }] },
	{ match: /third question/, steps: [{ text: "Third answer" }] },
];

function flow(name, body) {
	test(name, { timeout: 280000 }, async () => {
		const world = await createWorld({ rules: RULES });
		let failed = true;
		try {
			await launch(world);
			await openProjectHome(world);
			const at = parts(world);
			await send(world, "first question");
			await expect(at.answer("First answer")).toBeVisible({ timeout: T });
			await send(world, "second question");
			await expect(at.answer("Second answer")).toBeVisible({ timeout: T });
			await body(world);
			assert.deepEqual(world.faults, []);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

/** Read again after a restart: the page is another one. */
function parts(world) {
	const { page } = world;
	const prompts = page.locator('.normal-transcript [data-message-role="user"]');
	return {
		page,
		prompts,
		box: page.getByRole("textbox", { name: "Message Namzu" }),
		answer: (text) => page.locator(".normal-transcript").getByText(text, { exact: true }),
		line: page.locator(".normal-transcript .transcript-rewind"),
		press: (name) => page.locator(".transcript-rewind").getByRole("button", { name }).click(),
		/** Goes back to before the person's second message. */
		async rewind() {
			await prompts.nth(1).hover();
			await prompts.nth(1).getByRole("button", { name: "Rewind to here" }).click();
			await page.getByRole("menuitem", { name: "Restore conversation", exact: true }).click();
		},
	};
}

const given = (world) => JSON.stringify(world.model.requests.at(-1).messages);

flow("a rewind stays in its conversation and can be taken back, before it is sent and after, also after a restart", async (world) => {
	let at = parts(world);
	const conversations = () => world.page.locator(`.sidebar-recents ${CONVERSATION_ITEM}`);
	const listed = await conversations().count();
	const asked = world.model.requests.length;

	// Not sent yet: the later messages are out of view, their words in the box, nothing changed.
	await at.rewind();
	await expect(at.box).toHaveValue("second question");
	await expect(at.line).toContainText("Rewinds here when you send. Your files stay as they are.");
	await expect(at.prompts).toHaveCount(1);
	await expect(at.answer("Second answer")).toHaveCount(0);
	await at.press("Undo rewind");
	await expect(at.line).toHaveCount(0);
	await expect(at.prompts).toHaveCount(2);
	await expect(at.answer("Second answer")).toBeVisible();
	await expect(at.box).toHaveValue("");
	assert.equal(world.model.requests.length, asked, "neither press asked the model anything");

	await at.rewind();
	await at.box.fill("a different question");
	await at.page.getByRole("button", { name: "Send message" }).click();
	await expect(at.answer("Different answer")).toBeVisible({ timeout: T });
	await expect(at.line).toContainText("Rewound here");
	await expect(at.prompts).toHaveCount(2);
	await expect(at.answer("Second answer")).toHaveCount(0);
	assert.doesNotMatch(given(world), /second question|Second answer/, "the model is no longer given what was rewound");
	await expect(conversations()).toHaveCount(listed);

	await at.press("Undo rewind");
	await expect(at.answer("Second answer")).toBeVisible({ timeout: T });
	await expect(at.answer("Different answer")).toHaveCount(0);
	await expect(at.line).toContainText("Rewind undone");

	await relaunch(world);
	at = parts(world);
	await expect(at.answer("Second answer")).toBeVisible({ timeout: T });
	await expect(at.line).toContainText("Rewind undone");
	await expect(at.answer("Different answer")).toHaveCount(0);
	await at.press("Redo rewind");
	await expect(at.answer("Different answer")).toBeVisible({ timeout: T });
	await expect(at.answer("Second answer")).toHaveCount(0);
	await expect(at.line).toContainText("Rewound here");

	// What is on screen is what goes on: the next message is answered from there.
	await send(world, "third question");
	await expect(at.answer("Third answer")).toBeVisible({ timeout: T });
	assert.match(given(world), /a different question/);
	assert.doesNotMatch(given(world), /second question/);
});

flow("a rewind not sent is gone with a restart, and its words stay in the box without rewinding", async (world) => {
	let at = parts(world);
	await at.rewind();
	await expect(at.box).toHaveValue("second question");
	await expect(at.line).toHaveCount(1);

	await relaunch(world);
	at = parts(world);
	await expect(at.answer("Second answer")).toBeVisible({ timeout: T });
	await expect(at.line).toHaveCount(0);
	await expect(at.box).toHaveValue("second question", { timeout: T });
	await at.page.getByRole("button", { name: "Send message" }).click();
	await expect(at.prompts).toHaveCount(3, { timeout: T });
	await expect(at.answer("Second answer").last()).toBeVisible({ timeout: T });
	await expect(at.line).toHaveCount(0);
});

flow("words typed while a rewind is being read stay, after the message that comes back", async (world) => {
	const at = parts(world);
	// The answer is held until the words are typed, so it arrives after them on any machine.
	await world.app.evaluate(({ ipcMain }) => {
		const channel = "namzu:prepareRewind";
		const answer = ipcMain._invokeHandlers.get(channel);
		const held = new Promise((release) => (globalThis.__releaseRewind = release));
		ipcMain._invokeHandlers.set(channel, async (...args) => {
			const prepared = await answer(...args);
			globalThis.__rewindRead = true;
			await held;
			return prepared;
		});
	});
	await at.rewind();
	await expect.poll(() => world.app.evaluate(() => globalThis.__rewindRead === true), { timeout: T }).toBe(true);
	await at.box.click();
	await world.page.keyboard.type("typed ");
	await world.app.evaluate(() => globalThis.__releaseRewind());
	await expect(at.line).toContainText("Rewinds here when you send.");
	await expect(at.box).toHaveValue("second question\n\ntyped ");
	const owner = await at.box.getAttribute("data-draft-owner");
	const stored = () => world.page.evaluate((id) => window.namzu.draft(id), owner);
	await expect.poll(stored, { timeout: T }).toBe("second question\n\ntyped ");
	// Taken back unsent, only the message's words leave the box.
	await at.press("Undo rewind");
	await expect(at.line).toHaveCount(0);
	await expect(at.box).toHaveValue("typed ");
	await at.box.click();
	await world.page.keyboard.press("End");
	await world.page.keyboard.type("meanwhile");
	await expect(at.box).toHaveValue("typed meanwhile");
	await expect.poll(stored, { timeout: T }).toBe("typed meanwhile");
});
