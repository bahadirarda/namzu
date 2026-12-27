// Messages typed while a reply runs wait as one-line rows on a card on top of the message box, not in the
// conversation: one each in the order they will be used, with Send now (and Edit / Remove where the message can
// still be taken back) on its line, an inline editor, and a message becomes an ordinary bubble the moment the
// model receives it. A message sent while the model is writing is read at once, and a waited subagent goes on by
// itself to let one be read, so the flows that need a message still waiting hold a reply that has given its finish
// reason but not closed its stream, or one whose command is still running. Real Electron app, real CLI host,
// scripted provider. No paid model.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/ux-pending-messages.test.mjs
// Pictures go to $NAMZU_E2E_SHOTS when set.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { constants, mkdirSync, writeFileSync } from "node:fs";
import { open, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.NAMZU_E2E_SHOTS;
const flat = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p.text ?? "").join("") : "");
/** The messages a request carried that this flow typed. */
const typed = (request) =>
	(request.messages ?? [])
		.filter((m) => m.role === "user")
		.map((m) => flat(m.content))
		.filter((t) => /(^|\n)(ilk|ikinci|ucuncu|dorduncu|besinci|altinci)/.test(t));

async function shot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** The first reply, held before the model has answered: a message sent into it would be read at once. */
const HELD_AT_THE_MODEL = [{ tool: "bash", args: { command: "echo birinci" }, hold: "h" }, { text: "Ilk cevap." }];
/** The first reply, held as it ends: it is let finish, so a message sent into it waits for the next step. */
const HELD_AS_IT_ENDS = [{ say: "Bakiyorum.", tool: "read", args: { path: "notes.txt" }, holdEnd: "h" }, { text: "Ilk cevap." }];
/**
 * The first reply, held while its command runs: a message sent into it waits for the next step. The command
 * reads a named pipe, so it ends when the flow writes to it and at no time of its own.
 */
const HELD_AT_A_COMMAND = [{ tool: "bash", args: { command: "cat gate" } }, { text: "Ilk cevap." }];

function flow(name, body, first = HELD_AT_THE_MODEL) {
	test(name, { timeout: 280000 }, async () => {
		const world = await createWorld({
			files: { "notes.txt": "some notes\n" },
			rules: [
				// The first message of a conversation carries a "[Sent at ...]" line before it, so this rule is not anchored.
				{ match: /ilk-mesaj/, steps: first },
				{ match: /^ikinci/, steps: [{ text: "Ikinci cevap." }] },
				{ match: /^ucuncu/, steps: [{ text: "Ucuncu cevap." }] },
				{ match: /^dorduncu/, steps: [{ text: "Dorduncu cevap." }] },
				{ match: /^besinci/, steps: [{ text: "Besinci cevap." }] },
				{ match: /^altinci/, steps: [{ text: "Altinci cevap." }] },
			],
		});
		// Full access is offered only after the person opts in (Allow bypass permissions mode), and only the
		// user's own file can say so.
		writeFileSync(join(world.home, "config.yaml"), "permissions:\n  allowBypassMode: true\n");
		if (first === HELD_AT_A_COMMAND) execFileSync("mkfifo", [join(world.project, "gate")]);
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			await world.page.getByRole("button", { name: /^Permissions/ }).click();
			await world.page.getByRole("menuitemradio", { name: /Full access/ }).click();
			await world.page.getByRole("alertdialog", { name: "Allow Namzu full access?" }).getByRole("button", { name: "Enable full access" }).click();
			await expect(world.page.getByRole("button", { name: /Permissions: Full access/ })).toBeVisible({ timeout: T });
			await send(world, "ilk-mesaj");
			// The reply is under way, and where it is held as it ends its words are on screen.
			await expect.poll(() => world.model.requests.length, { timeout: T }).toBeGreaterThanOrEqual(1);
			if (first === HELD_AS_IT_ENDS) await expect(world.page.getByText("Bakiyorum.", { exact: true })).toBeVisible({ timeout: T });
			// Where it is to wait at a command, the command is on screen as running.
			if (first === HELD_AT_A_COMMAND) await expect(world.page.locator(".normal-transcript").getByText("cat gate").first()).toBeVisible({ timeout: T });
			await body(world);
			failed = false;
		} finally {
			// A flow that failed leaves no command reading: with a reader this ends it, with none it is refused.
			if (first === HELD_AT_A_COMMAND) await open(join(world.project, "gate"), constants.O_WRONLY | constants.O_NONBLOCK).then((pipe) => pipe.close(), () => {});
			await dispose(world, { failed });
		}
	});
}

const rows = (w) => w.page.locator("[data-pending-tail] [data-pending-message-id]");
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });

async function steer(w, text) {
	await box(w).fill(text);
	await box(w).press("Enter");
}
async function hold(w, text) {
	await box(w).fill(text);
	// Tab queues only once the app has answered for the message before it; until then it moves on to the
	// next control. The box empties before that answer, so what says it came is the send button, which is
	// offered for these words only then.
	await expect(w.page.getByRole("button", { name: "Send to current reply" })).toBeEnabled({ timeout: T });
	await box(w).press("Tab");
	await expect(box(w)).toHaveValue("", { timeout: T });
}

flow("a message typed while working waits as a row on top of the message box", async (w) => {
	await expect(w.page.locator("[data-pending-tail]")).toHaveCount(0);
	await steer(w, "ikinci-mesaj");
	await expect(rows(w)).toHaveCount(1);
	await expect(rows(w).first()).toContainText("Sending to this reply");
	// It is on a card of its own, 8 above the message box, under the first message, and not in the conversation. A row
	// rises a few pixels into its place as it arrives, so it is measured once it has arrived.
	await rows(w).first().evaluate((el) => Promise.allSettled(el.getAnimations().map((animation) => animation.finished)));
	const layout = await w.page.evaluate(() => {
		const card = document.querySelector("[data-pending-tail]").getBoundingClientRect();
		const first = [...document.querySelectorAll(".normal-transcript [data-message-role=user]")].at(-1).getBoundingClientRect();
		const shell = document.querySelector("[data-slot=composer-shell]").getBoundingClientRect();
		return { inTranscript: !!document.querySelector(".normal-transcript [data-pending-message-id]"), belowFirst: card.top >= first.bottom - 1, onTheBox: Math.abs(shell.top - card.bottom - 8) <= 2 };
	});
	assert.deepEqual(layout, { inTranscript: false, belowFirst: true, onTheBox: true });
	// A message already going into the reply has nothing to press (Send now is for the ones that wait for its end).
	await expect(rows(w).first().getByRole("button", { name: /^Send now/ })).toHaveCount(0);
	await shot(w, "pending-1-message");
	await hold(w, "ucuncu-mesaj");
	await expect(rows(w)).toHaveCount(2);
	await expect(rows(w).nth(1)).toContainText("After this reply");
	// Two or more wait folded into one bar; open, each row shows its actions under the pointer.
	await w.page.locator("[data-pending-tail] .pending-toggle").click();
	await rows(w).nth(1).hover();
	await expect(rows(w).nth(1).getByRole("button", { name: /^Send now/ })).toBeVisible();
	await shot(w, "pending-2-messages");
	for (const text of ["dorduncu-mesaj", "besinci-mesaj", "altinci-mesaj"]) await hold(w, text);
	await expect(rows(w)).toHaveCount(5);
	await shot(w, "pending-5-messages");
	// A message sent into the reply cannot be taken back; no action is offered on it, since Send now would have nothing left to do.
	await expect(rows(w).first().getByRole("button", { name: /^Edit/ })).toHaveCount(0);
	await expect(rows(w).first().getByRole("button", { name: /^Remove/ })).toHaveCount(0);
	await expect(rows(w).first().getByRole("button", { name: /^Send now/ })).toHaveCount(0);
}, HELD_AS_IT_ENDS);

// A named pipe and `cat` are what hold this reply, so it does not run on Windows.
if (process.platform !== "win32") {
	flow("a message behind a running command says what it waits for, and can be sent by moving the command", async (w) => {
		await steer(w, "ikinci-mesaj");
		await expect(rows(w)).toHaveCount(1);
		// The row says what the message waits for.
		await expect(rows(w).first()).toContainText("Waiting for cat gate");
		await hold(w, "ucuncu-mesaj");
		await expect(rows(w)).toHaveCount(2);
		// It is for after the reply, not for the end of the command, and does not claim otherwise.
		await expect(rows(w).nth(1)).not.toContainText("Waiting for cat gate");
		// Behind a command that can be moved, sending now is offered as that. The message already going into
		// the reply has nothing to press.
		await expect(rows(w).nth(1).getByRole("button", { name: /^Run the command in the background and send now/ })).toBeVisible();
		await expect(rows(w).first().getByRole("button", { name: /^Send now/ })).toHaveCount(0);
		await shot(w, "pending-behind-a-command");
		await writeFile(join(w.project, "gate"), "gate-open\n");
		// The command ends: the steered message goes into the next request, the held one waits for the reply.
		await expect.poll(() => w.model.requests.findIndex((r) => typed(r).includes("ikinci-mesaj")), { timeout: T }).toBeGreaterThan(0);
		const firstWith = w.model.requests.findIndex((r) => typed(r).includes("ikinci-mesaj"));
		assert.equal(typed(w.model.requests[firstWith]).includes("ucuncu-mesaj"), false, "the held message did not ride along");
		await expect(rows(w)).toHaveCount(0, { timeout: T });
		await expect(w.page.locator("[data-message-role=user]", { hasText: "ikinci-mesaj" })).toHaveCount(1);
		await expect(w.page.locator("[data-message-role=user]", { hasText: "ucuncu-mesaj" })).toHaveCount(1);
	}, HELD_AT_A_COMMAND);
}

flow("up in an empty composer edits the newest waiting message in place, keeping its order", async (w) => {
	await hold(w, "ucuncu-mesaj");
	await hold(w, "dorduncu-mesaj");
	await expect(rows(w)).toHaveCount(2);
	await box(w).press("ArrowUp");
	const editor = w.page.getByRole("textbox", { name: "Edit waiting message" });
	await expect(editor).toBeVisible();
	await expect(editor).toHaveValue("dorduncu-mesaj");
	await shot(w, "pending-editing");
	await editor.fill("dorduncu-mesaj duzenlendi");
	// Shift+Enter adds a line and does not save.
	await editor.press("Shift+Enter");
	await expect(editor).toBeVisible();
	await editor.press("Backspace");
	await editor.press("Enter");
	await expect(editor).toHaveCount(0);
	await expect(rows(w)).toHaveCount(2);
	await expect(rows(w).nth(0)).toContainText("ucuncu-mesaj");
	await expect(rows(w).nth(1)).toContainText("dorduncu-mesaj duzenlendi");
	// Esc cancels an edit.
	await rows(w).nth(0).getByRole("button", { name: /^Edit/ }).click();
	await w.page.getByRole("textbox", { name: "Edit waiting message" }).fill("vazgec");
	await w.page.getByRole("textbox", { name: "Edit waiting message" }).press("Escape");
	await expect(rows(w).nth(0)).toContainText("ucuncu-mesaj");
	// Remove takes a row out.
	await rows(w).nth(0).getByRole("button", { name: /^Remove/ }).click();
	await expect(rows(w)).toHaveCount(1);
	await shot(w, "pending-after-edit-and-remove");
	// What ran afterwards is the edited text, once.
	w.model.release("h");
	await expect.poll(() => w.model.requests.some((r) => typed(r).includes("dorduncu-mesaj duzenlendi")), { timeout: T }).toBe(true);
	assert.equal(w.model.requests.some((r) => typed(r).includes("ucuncu-mesaj")), false);
	await expect(rows(w)).toHaveCount(0);
});

flow("a message stops waiting when the model receives it, and then is a normal message", async (w) => {
	await steer(w, "ikinci-mesaj");
	// The steered message has its row before the next is typed; Tab queues only once it is on its way no more.
	await expect(rows(w)).toHaveCount(1);
	await hold(w, "ucuncu-mesaj");
	await expect(rows(w)).toHaveCount(2);
	await shot(w, "pending-before-delivery");
	w.model.release("h");
	// The steered message is part of the next request of the running reply; the held one waits for the reply.
	await expect.poll(() => w.model.requests.findIndex((r) => typed(r).includes("ikinci-mesaj")), { timeout: T }).toBeGreaterThan(0);
	const firstWith = w.model.requests.findIndex((r) => typed(r).includes("ikinci-mesaj"));
	assert.equal(typed(w.model.requests[firstWith]).includes("ucuncu-mesaj"), false, "the held message did not ride along");
	await expect(w.page.locator('[data-pending-kind="steer"]')).toHaveCount(0, { timeout: T });
	await expect(w.page.locator("[data-message-role=user]", { hasText: "ikinci-mesaj" })).toHaveCount(1);
	await shot(w, "pending-after-delivery");
	// Eventually the held one runs as its own turn and nothing waits.
	await expect(rows(w)).toHaveCount(0, { timeout: T });
	await expect(w.page.locator("[data-message-role=user]", { hasText: "ucuncu-mesaj" })).toHaveCount(1);
	const order = w.model.requests.map((r) => typed(r)).filter((t) => t.length).map((t) => t.join("|"));
	console.log("REQUESTS", JSON.stringify(order));
}, HELD_AS_IT_ENDS);
