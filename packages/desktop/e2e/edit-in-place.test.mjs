// The person's last message, changed where it stands: left again, sent in its place, refused and tried
// again, with its files, and with a send key of the person's own. Real Electron app, real CLI host,
// scripted model, no paid call. What happens to an edit when another message goes out first is in
// edit-left-open.test.mjs.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/edit-in-place.test.mjs
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, relaunch, send } from "./harness.mjs";

const T = 60000;

const RULES = [
	{ match: /first question/, steps: [{ text: "First answer" }] },
	{ match: /better\s+question/, steps: [{ text: "Better answer" }] },
	{ match: /about the notes again/, steps: [{ text: "Read them again" }] },
	{ match: /about the notes/, steps: [{ text: "Read them" }] },
];

function flow(name, options, body) {
	test(name, { timeout: 240000 }, async () => {
		const world = await createWorld({ rules: RULES, ...options });
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			await body(world);
			assert.deepEqual(world.faults, []);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

function parts(world) {
	const { page } = world;
	const prompts = page.locator('.normal-transcript [data-message-role="user"]');
	return {
		page,
		prompts,
		box: page.getByRole("textbox", { name: "Message Namzu" }),
		editor: page.getByRole("textbox", { name: "Edit your message" }),
		answer: (text) => page.locator(".normal-transcript").getByText(text, { exact: true }),
		button: (name) => page.locator(".message-editor").getByRole("button", { name, exact: true }),
		/** Opens the editor on the last message, as a person does from its row. */
		async edit() {
			await prompts.last().hover();
			await prompts.last().getByRole("button", { name: "Edit message" }).click();
		},
	};
}

/** The words of everything the model was given in its newest request. */
const given = (world) => JSON.stringify(world.model.requests.at(-1).messages);

/** Attaches a file from outside the project, so its words travel with the message. */
async function attach(world, file) {
	const { page } = world;
	await world.app.evaluate((_electron, path) => {
		globalThis.__e2eDialog.open = [path];
	}, join(world.root, file));
	await page.getByRole("button", { name: "Add", exact: true }).click();
	await page.getByRole("menuitem", { name: /Add files or photos/ }).click();
	await expect(page.getByText(file).first()).toBeAttached({ timeout: T });
}

flow("an edit left again changes nothing, and one sent takes the message's place; the box keeps its words", {}, async (world) => {
	const { page, prompts, box, editor, answer, button, edit } = parts(world);
	await send(world, "first question");
	await expect(answer("First answer")).toBeVisible({ timeout: T });
	await box.fill("half typed, not sent");
	const asked = world.model.requests.length;

	// Escape and Cancel both leave the message as it was.
	await edit();
	await expect(editor).toHaveValue("first question");
	await expect(editor).toBeFocused();
	await editor.fill("changed my mind");
	await editor.press("Escape");
	await expect(editor).toHaveCount(0);
	await edit();
	await expect(editor).toHaveValue("first question");
	await editor.fill("changed my mind twice");
	await button("Cancel").click();
	await expect(editor).toHaveCount(0);
	await expect(prompts).toHaveCount(1);
	await expect(prompts.first()).toContainText("first question");
	await expect(answer("First answer")).toBeVisible();
	await expect(box).toHaveValue("half typed, not sent");
	assert.equal(world.model.requests.length, asked, "leaving an edit sends nothing");

	await edit();
	await editor.fill("a better question");
	await expect(page.locator(".message-editor-note")).toContainText("replaces this message and its reply");
	await editor.press("Enter");
	await expect(answer("Better answer")).toBeVisible({ timeout: T });
	await expect(editor).toHaveCount(0);
	await expect(prompts).toHaveCount(1);
	await expect(prompts.first()).toContainText("a better question");
	await expect(answer("First answer")).toHaveCount(0);
	await expect(box).toHaveValue("half typed, not sent");
	assert.doesNotMatch(given(world), /first question|First answer/, "the model is no longer given what was replaced");
});

const REFUSE = join(tmpdir(), `namzu-e2e-refuse-${process.pid}`);

flow(
	"a send the engine refuses keeps the changed words in the editor and replaces nothing",
	{ env: { NAMZU_E2E_REFUSE_PROMPT_FILE: REFUSE } },
	async (world) => {
		const { page, prompts, box, editor, answer, button, edit } = parts(world);
		await send(world, "first question");
		await expect(answer("First answer")).toBeVisible({ timeout: T });
		const asked = world.model.requests.length;
		/** Sends new words while the engine takes no message. */
		const refuse = async () => {
			await edit();
			await editor.fill("a better question");
			writeFileSync(REFUSE, "");
			try {
				await button("Send").click();
				await expect(page.locator(".message-editor .unsent-mark")).toHaveText("Not sent", { timeout: T });
			} finally {
				rmSync(REFUSE, { force: true });
			}
			await expect(editor).toHaveValue("a better question");
			// The message is as it was, the try is not drawn beside it, and the box is left alone.
			await expect(prompts).toHaveCount(1);
			await expect(answer("First answer")).toBeVisible();
			await expect(box).toHaveValue("");
			assert.equal(world.model.requests.length, asked);
		};

		// Left after a refusal, the message is as it was, with no copy of the try beside it, and the
		// changed words are in the box, to be sent as a new message.
		await refuse();
		await button("Cancel").click();
		await expect(editor).toHaveCount(0);
		await expect(prompts).toHaveCount(1);
		await expect(prompts.first()).toContainText("first question");
		await expect(page.getByText("Not sent", { exact: true })).toHaveCount(0);
		await expect(box).toHaveValue("a better question");
		await box.fill("");

		// Sent again after a refusal, it goes, and nothing of the refused try stays.
		await refuse();
		await button("Send").click();
		await expect(answer("Better answer")).toBeVisible({ timeout: T });
		await expect(editor).toHaveCount(0);
		await expect(prompts).toHaveCount(1);
		await expect(prompts.first()).toContainText("a better question");
		await expect(page.getByText("Not sent", { exact: true })).toHaveCount(0);
		await expect(box).toHaveValue("");
	},
);

flow("words too long to send stay in the editor, with why said", {}, async (world) => {
	const { page, prompts, editor, answer, button, edit } = parts(world);
	await send(world, "first question");
	await expect(answer("First answer")).toBeVisible({ timeout: T });
	const asked = world.model.requests.length;
	const tooLong = `a better question ${"x".repeat(50_000)}`;
	await edit();
	await editor.fill(tooLong);
	await button("Send").click();
	await expect(page.getByRole("alert")).toContainText("Enter a message under 50,000 characters.", { timeout: T });
	await expect(editor).toHaveValue(tooLong);
	await expect(prompts).toHaveCount(1);
	await expect(answer("First answer")).toBeVisible();
	assert.equal(world.model.requests.length, asked);
});

flow(
	"the message's files go with the new words, also after a restart, and a file waiting in the box stays there",
	{
		seed: (world) => {
			writeFileSync(join(world.root, "notes.txt"), "the notes say saffron\n");
			writeFileSync(join(world.root, "extra.txt"), "the extra says juniper\n");
		},
	},
	async (world) => {
		const first = parts(world);
		await attach(world, "notes.txt");
		await send(world, "about the notes");
		await expect(first.answer("Read them")).toBeVisible({ timeout: T });

		await relaunch(world);
		const { page, prompts, editor, answer, button, edit } = parts(world);
		await expect(answer("Read them")).toBeVisible({ timeout: T });
		await attach(world, "extra.txt");
		await edit();
		await expect(editor).toHaveValue("about the notes");
		// What goes with the words is shown with them.
		await expect(prompts.first()).toContainText("notes.txt");
		await expect(page.locator(".message-editor-note")).not.toContainText("Couldn’t bring back");
		await editor.fill("about the notes again");
		await button("Send").click();
		await expect(answer("Read them again")).toBeVisible({ timeout: T });
		await expect(prompts).toHaveCount(1);
		await expect(prompts.first()).toContainText("notes.txt");
		assert.match(given(world), /saffron/, "the file went with the new words");
		assert.doesNotMatch(given(world), /juniper/, "the file in the box did not");
		await expect(page.getByRole("list", { name: "Attached files" })).toContainText("extra.txt");
		await expect(prompts.first()).not.toContainText("extra.txt");
	},
);

flow("with a send key of the person's own, Enter in the editor only adds a line", {}, async (world) => {
	const { page, editor, answer, edit } = parts(world);
	await send(world, "first question");
	await expect(answer("First answer")).toBeVisible({ timeout: T });

	await page.keyboard.press("ControlOrMeta+,");
	await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Keyboard", exact: true }).click();
	await page.getByRole("searchbox", { name: "Search command shortcuts" }).fill("Send message");
	await page.getByRole("button", { name: /^Send message: .*Press to change/ }).click();
	await page.keyboard.press("Control+F8");
	await expect(page.getByRole("button", { name: "Send message: Ctrl+F8. Press to change." })).toBeEnabled();
	await page.keyboard.press("Escape");
	await expect(page.getByRole("heading", { level: 1, name: "Keyboard" })).toBeHidden();

	const asked = world.model.requests.length;
	await edit();
	await editor.fill("a better");
	await editor.press("Enter");
	await editor.pressSequentially("question");
	await expect(editor).toHaveValue("a better\nquestion");
	assert.equal(world.model.requests.length, asked);
	await editor.press("ControlOrMeta+Enter");
	await expect(answer("Better answer")).toBeVisible({ timeout: T });
});

flow(
	"refused words go to the box when a rewind takes their message out",
	{ env: { NAMZU_E2E_REFUSE_PROMPT_FILE: REFUSE } },
	async (world) => {
		const { page, prompts, box, editor, answer, button, edit } = parts(world);
		await send(world, "first question");
		await expect(answer("First answer")).toBeVisible({ timeout: T });
		await send(world, "about the notes");
		await expect(answer("Read them")).toBeVisible({ timeout: T });
		await prompts.nth(1).hover();
		await prompts.nth(1).getByRole("button", { name: "Rewind to here" }).click();
		await page.getByRole("menuitem", { name: "Restore conversation", exact: true }).click();
		await expect(box).toHaveValue("about the notes", { timeout: T });
		await box.fill("about the notes again");
		await page.getByRole("button", { name: "Send message" }).click();
		await expect(answer("Read them again")).toBeVisible({ timeout: T });

		await edit();
		await editor.fill("a better question");
		writeFileSync(REFUSE, "");
		try {
			await button("Send").click();
			await expect(page.locator(".message-editor .unsent-mark")).toHaveText("Not sent", { timeout: T });
		} finally {
			rmSync(REFUSE, { force: true });
		}
		await page.locator(".transcript-rewind").getByRole("button", { name: "Undo rewind" }).click();
		await expect(answer("Read them")).toBeVisible({ timeout: T });
		await expect(editor).toHaveCount(0);
		await expect(box).toHaveValue("a better question");
	},
);

flow("changed words not sent are still in the editor after a restart, and go once it is cancelled", {}, async (world) => {
	const first = parts(world);
	await send(world, "first question");
	await expect(first.answer("First answer")).toBeVisible({ timeout: T });
	await first.edit();
	await first.editor.fill("changed words nobody sent");

	await relaunch(world);
	let at = parts(world);
	await expect(at.editor).toHaveValue("changed words nobody sent", { timeout: T });
	await expect(at.box).toHaveValue("");
	await at.button("Cancel").click();
	await expect(at.editor).toHaveCount(0);
	await expect(at.box).toHaveValue("");

	await relaunch(world);
	at = parts(world);
	await expect(at.answer("First answer")).toBeVisible({ timeout: T });
	await expect(at.editor).toHaveCount(0);
	await expect(at.box).toHaveValue("");
});
