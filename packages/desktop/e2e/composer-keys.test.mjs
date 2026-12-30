// The message box's keyboard and send hygiene, in the real app: up/down walks the messages sent in
// this conversation and gives the unsent draft back, Ctrl+Enter holds a message for after the reply
// without ever answering an approval card, an input method that is composing never sends, Stop says
// "Stopping" until the reply ends, a paste longer than the box says what it left out, and closing a
// draft pane that holds words asks first. Real Electron app, real CLI host, scripted provider.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/composer-keys.test.mjs
// Pictures go to $NAMZU_E2E_SHOTS when set.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.NAMZU_E2E_SHOTS;
const flat = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p.text ?? "").join("") : "");
/** The messages a request carried that this flow typed. */
const typed = (request) =>
	(request.messages ?? [])
		.filter((m) => m.role === "user")
		// The first message of a conversation carries the time it was sent, as its own first line.
		.map((m) => flat(m.content).replace(/^\[Sent at [^\]\n]*\]\n/, ""))
		.filter((t) => /^(ilk|ikinci|ucuncu|dorduncu|yarim|ime|onay)/.test(t));
/** How many model requests carried this message as their newest user message. */
const startedWith = (w, text) => w.model.requests.filter((r) => typed(r).at(-1) === text).length;

async function shot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const RULES = [
	// A reply held as it ends is let finish, so a message sent into it waits for the next step. One held
	// before the model has answered is ended by such a message, which is then read at once.
	{ match: /^ilk-acik/, steps: [{ say: "Bakiyorum.", tool: "bash", args: { command: "echo birinci" }, holdEnd: "h" }, { text: "Ilk cevap." }] },
	{ match: /^ilk/, steps: [{ tool: "bash", args: { command: "echo birinci" }, hold: "h" }, { text: "Ilk cevap." }] },
	{ match: /^ikinci/, steps: [{ text: "Ikinci cevap." }] },
	{ match: /^ucuncu/, steps: [{ text: "Ucuncu cevap." }] },
	{ match: /^dorduncu/, steps: [{ text: "Dorduncu cevap." }] },
	{ match: /^onay/, steps: [{ tool: "write", args: { path: "out.txt", content: "merhaba\n" } }, { text: "Onay cevap." }] },
	{ match: /^ime/, steps: [{ text: "Ime cevap." }] },
];

// A Mac moves the caret with Cmd and the arrows; Home and End only scroll there.
const HOME = process.platform === "darwin" ? "Meta+ArrowLeft" : "Home";
const END = process.platform === "darwin" ? "Meta+ArrowRight" : "End";
const PAGE_END = process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End";
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
/** The same box, also while an open list makes it a combobox. */
const line = (w) => w.page.getByLabel("Message Namzu", { exact: true });
const rows = (w) => w.page.locator("[data-pending-tail] [data-pending-message-id]");
const counter = (w) => w.page.locator("[data-history-counter]");

async function fullAccess(w) {
	await w.page.getByRole("button", { name: /^Permissions/ }).click();
	await w.page.getByRole("menuitemradio", { name: /Full access/ }).click();
	await w.page.getByRole("alertdialog", { name: "Allow Namzu full access?" }).getByRole("button", { name: "Enable full access" }).click();
	await expect(w.page.getByRole("button", { name: /Permissions: Full access/ })).toBeVisible({ timeout: T });
}

function flow(name, { access = true } = {}, body) {
	test(name, { timeout: 280000 }, async () => {
		// Full access is on offer only after the person opts in, in their own config file.
		const world = await createWorld({
			rules: RULES,
			seed: (w) => writeFileSync(join(w.home, "config.yaml"), "permissions:\n  allowBypassMode: true\n"),
		});
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			if (access) await fullAccess(world);
			await body(world);
			assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

/** Sends with the Send button and waits for the answer, so the message is part of the history. */
async function sendAndWait(w, text, answer) {
	await box(w).fill(text);
	await w.page.getByRole("button", { name: "Send message" }).click();
	await expect(w.page.locator("[data-message-role=assistant]", { hasText: answer })).toHaveCount(1, { timeout: T });
}

flow("up and down walk the messages sent here and give the unsent draft back", {}, async (w) => {
	await sendAndWait(w, "ikinci-mesaj", "Ikinci cevap.");
	await sendAndWait(w, "ucuncu-mesaj", "Ucuncu cevap.");
	const before = w.model.requests.length;
	await expect(box(w)).toHaveValue("");
	// Up in an empty box recalls the newest message, with a counter, and sends nothing.
	await box(w).press("ArrowUp");
	await expect(box(w)).toHaveValue("ucuncu-mesaj");
	await expect(counter(w)).toContainText("Earlier message 1 of 2");
	await shot(w, "history-1");
	await box(w).press("ArrowUp");
	await expect(box(w)).toHaveValue("ikinci-mesaj");
	await expect(counter(w)).toContainText("Earlier message 2 of 2");
	// At the oldest message the key does nothing more.
	await box(w).press("ArrowUp");
	await expect(box(w)).toHaveValue("ikinci-mesaj");
	// An older message is recalled with the caret at its start, so the first Down only moves the
	// caret to its end; the next one walks forward.
	await box(w).press("ArrowDown");
	await expect(box(w)).toHaveValue("ikinci-mesaj");
	await box(w).press("ArrowDown");
	await expect(box(w)).toHaveValue("ucuncu-mesaj");
	// Past the newest, the box is empty again and the counter is gone.
	await box(w).press("ArrowDown");
	await expect(box(w)).toHaveValue("");
	await expect(counter(w)).toHaveCount(0);

	// A draft being typed is kept: up from its end only moves the caret, up from its start recalls,
	// and coming back down restores it.
	await box(w).fill("yarim kalan");
	await box(w).press("ArrowUp");
	await expect(box(w)).toHaveValue("yarim kalan");
	await box(w).press(HOME);
	await box(w).press("ArrowUp");
	await expect(box(w)).toHaveValue("ucuncu-mesaj");
	await box(w).press(END);
	await box(w).press("ArrowDown");
	await expect(box(w)).toHaveValue("yarim kalan");

	// A recalled message is only text in the box: editing it ends the walk, and nothing was sent.
	await box(w).fill("");
	await box(w).press("ArrowUp");
	await expect(counter(w)).toBeVisible();
	await box(w).press(END);
	await box(w).pressSequentially(" duzenlendi");
	await expect(counter(w)).toHaveCount(0);
	await expect(box(w)).toHaveValue("ucuncu-mesaj duzenlendi");
	assert.equal(w.model.requests.length, before, "recalling and editing sent nothing");
});

flow("Ctrl+Enter holds a message for after the reply and Enter steers it into the reply", {}, async (w) => {
	await box(w).fill("ilk-acik-mesaj");
	await w.page.getByRole("button", { name: "Send message" }).click();
	// The reply is held as it ends: its words are on screen.
	await expect(w.page.getByText("Bakiyorum.", { exact: true })).toBeVisible({ timeout: T });
	// The empty box teaches both keys while a reply runs.
	// The short hint is the placeholder; the box's tooltip carries the whole sentence (composer-input.ts).
	await expect(box(w)).toHaveAttribute("placeholder", /^(Ctrl|Cmd)\+Enter to queue$/);
	await expect(box(w)).toHaveAttribute("title", /Enter sends now · (Ctrl|Cmd)\+Enter or Tab sends after this reply/);
	await shot(w, "keys-placeholder");
	await box(w).fill("ucuncu-mesaj");
	await box(w).press("Control+Enter");
	await expect(rows(w)).toHaveCount(1);
	await expect(rows(w).first()).toContainText("After this reply");
	await expect(box(w)).toHaveValue("");
	await box(w).fill("dorduncu-mesaj");
	// The box empties before the app has answered for the held message, and Enter sends nothing until it
	// has: the send button is offered for these words only then.
	await expect(w.page.getByRole("button", { name: "Send to current reply" })).toBeEnabled({ timeout: T });
	await box(w).press("Enter");
	// The message sent into the reply is listed before the one held for after it.
	await expect(rows(w)).toHaveCount(2);
	await expect(rows(w).first()).toContainText("Sending to this reply");
	await expect(rows(w).nth(1)).toContainText("After this reply");
	w.model.release("h");
	// The held message ran once, as its own turn, after the reply.
	await expect(w.page.locator("[data-message-role=assistant]", { hasText: "Ucuncu cevap." })).toHaveCount(1, { timeout: T });
	assert.equal(startedWith(w, "ucuncu-mesaj"), 1, "the held message started exactly one turn");
	await expect(rows(w)).toHaveCount(0, { timeout: T });
});

flow("a held Enter or Tab picks nothing from an open list, and a held arrow walks it", {}, async (w) => {
	const before = w.model.requests.length;
	const rowAt = (n) => w.page.getByRole("option").nth(n);
	for (const held of ["Enter", "Tab"]) {
		// Down before there is a list; what comes once it is open are the repeats of that press.
		await box(w).click();
		await w.page.keyboard.down(held);
		await line(w).click();
		await w.page.keyboard.type("/ini");
		await expect(rowAt(0)).toHaveAttribute("aria-selected", "true", { timeout: T });
		await w.page.keyboard.down(held);
		await w.page.keyboard.up(held);
		await expect(line(w)).toBeFocused();
		await expect(line(w)).toHaveValue("/ini");
		await expect(rowAt(0)).toBeVisible();
		await line(w).fill("");
	}
	await w.page.keyboard.type("/");
	await expect(rowAt(0)).toHaveAttribute("aria-selected", "true", { timeout: T });
	await w.page.keyboard.down("ArrowDown");
	await w.page.keyboard.down("ArrowDown");
	await w.page.keyboard.up("ArrowDown");
	await expect(rowAt(2)).toHaveAttribute("aria-selected", "true");
	assert.equal(w.model.requests.length, before, "nothing was sent");
});

flow("Ctrl+Enter in the message box never answers an approval card", { access: false }, async (w) => {
	await box(w).fill("onay-mesaj");
	await w.page.getByRole("button", { name: "Send message" }).click();
	const card = w.page.getByRole("region", { name: "Permission to act" });
	await expect(card).toBeVisible({ timeout: T });
	// The person goes back to the box and types; Ctrl+Enter there means "hold this", not "accept".
	await box(w).click();
	await box(w).fill("ucuncu-mesaj");
	await box(w).press("Control+Enter");
	await expect(rows(w)).toHaveCount(1);
	await expect(rows(w).first()).toContainText("After this reply");
	await expect(card).toBeVisible();
	assert.equal(existsSync(join(w.project, "out.txt")), false, "the file was not written: the card was not answered");
	assert.equal(startedWith(w, "ucuncu-mesaj"), 0, "the held message did not reach the model");
	await shot(w, "keys-approval-untouched");
	// Ctrl+Enter inside the card still allows it, once the card's short click guard has ended (it says so on the button).
	await expect(card.getByRole("button", { name: "Allow once", exact: true })).not.toHaveAttribute("aria-disabled", "true", { timeout: T });
	await card.getByRole("button", { name: "Allow once", exact: true }).focus();
	await w.page.keyboard.press("Control+Enter");
	await expect(card).toHaveCount(0, { timeout: T });
	await expect(w.page.locator("[data-message-role=assistant]", { hasText: "Ucuncu cevap." })).toHaveCount(1, { timeout: T });
	assert.equal(existsSync(join(w.project, "out.txt")), true);
	assert.equal(startedWith(w, "ucuncu-mesaj"), 1, "the held message started exactly one turn");
});

flow("an input method that is composing never sends", {}, async (w) => {
	await box(w).fill("ime-mesaj");
	const enter = (init) =>
		box(w).evaluate((el, extra) => {
			const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...extra });
			el.dispatchEvent(event);
			return event.defaultPrevented;
		}, init);
	// Confirming a candidate: the browser flag, and the legacy key code on engines that drop the flag.
	assert.equal(await enter({ isComposing: true }), false);
	assert.equal(await enter({ keyCode: 229 }), false);
	await expect(box(w)).toHaveValue("ime-mesaj");
	assert.equal(w.model.requests.length, 0, "nothing was sent while composing");
	// The same key outside composition sends, exactly once.
	await box(w).press("Enter");
	await expect(w.page.locator("[data-message-role=assistant]", { hasText: "Ime cevap." })).toHaveCount(1, { timeout: T });
	assert.equal(startedWith(w, "ime-mesaj"), 1);
});

flow("Stop says Stopping until the reply ends, then the box is free again", {}, async (w) => {
	await box(w).fill("ilk-mesaj");
	await w.page.getByRole("button", { name: "Send message" }).click();
	await expect.poll(() => w.model.requests.length, { timeout: T }).toBeGreaterThanOrEqual(1);
	// Record every moment the stop button says it is stopping; the state may be short.
	await w.page.evaluate(() => {
		window.__stopping = { seen: false, label: "" };
		const look = () => {
			const button = document.querySelector("button[data-stopping=true]");
			if (button) {
				window.__stopping.seen = true;
				window.__stopping.label = button.getAttribute("aria-label");
			}
		};
		new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true });
	});
	await w.page.getByRole("button", { name: "Stop reply" }).click();
	await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
	const seen = await w.page.evaluate(() => window.__stopping);
	assert.equal(seen.seen, true, "the stop button said it was stopping");
	assert.equal(seen.label, "Stopping reply");
	// The reply ended: no stopping state remains, and the next message goes out normally.
	await expect(w.page.locator("button[data-stopping=true]")).toHaveCount(0);
	// Nothing of the reply had come, so the message goes back to the box. Typing before it is there
	// would leave it in the conversation, and Enter would wait for the take-back to finish.
	await expect(box(w)).toHaveValue("ilk-mesaj", { timeout: T });
	await box(w).fill("ikinci-mesaj");
	await w.page.getByRole("button", { name: "Send message" }).click();
	await expect(w.page.locator("[data-message-role=assistant]", { hasText: "Ikinci cevap." })).toHaveCount(1, { timeout: T });
	await expect(w.page.getByRole("button", { name: "Stopping reply" })).toHaveCount(0);
});

flow("a paste longer than the box is attached whole as a text file", {}, async (w) => {
	await box(w).fill("a".repeat(49990));
	await w.app.evaluate(({ clipboard }) => clipboard.writeText("b".repeat(100)));
	await box(w).focus();
	await box(w).press(PAGE_END);
	await box(w).press("ControlOrMeta+V");
	// All 100 characters are in the file, none in the box, and nothing was cut off.
	await expect(w.page.getByRole("button", { name: "Remove pasted-text.txt" })).toBeVisible({ timeout: T });
	await expect(w.page.getByRole("listitem").filter({ has: w.page.getByRole("button", { name: "Remove pasted-text.txt" }) })).toContainText("· 100 B");
	const value = await box(w).evaluate((el) => el.value);
	assert.equal(value, "a".repeat(49990));
	await expect(w.page.getByText(/were left out/)).toHaveCount(0);
	await shot(w, "paste-too-long");
});

flow("closing a draft pane that holds words asks first, and an empty one just closes", {}, async (w) => {
	const page = w.page;
	const tabs = page.locator(".conversation-tab");
	const front = page.locator('.conversation-tab[data-active="true"]');
	// The message box is on screen before the new pane's tab is: the pane in front already has one, so
	// the box alone does not say the new tab arrived. Count the strip before and after, and wait for
	// the tab itself, so no count below is read while a tab is still on its way in.
	const newConversation = async () => {
		await expect(front).toHaveCount(1, { timeout: T });
		const before = await tabs.count();
		await page.getByRole("button", { name: "New conversation" }).first().click();
		await expect(tabs).toHaveCount(before + 1, { timeout: T });
		await expect(front).toHaveCount(1, { timeout: T });
		await expect(box(w)).toBeVisible({ timeout: T });
		return before + 1;
	};
	const open = await newConversation();
	// Nothing typed: the tab closes without a question.
	await front.getByRole("button", { name: /^Close tab/ }).click();
	// The file's own bound for an app step on a loaded runner (T), as every other wait here uses; the
	// default five seconds is a guess about the machine, not about the app.
	await expect(tabs).toHaveCount(open - 1, { timeout: T });
	await expect(page.getByRole("alertdialog", { name: "Discard draft?" })).toHaveCount(0);

	const count = await newConversation();
	await box(w).fill("yarim kalan mesaj");
	await front.getByRole("button", { name: /^Close tab/ }).click();
	const dialog = page.getByRole("alertdialog", { name: "Discard draft?" });
	await expect(dialog).toBeVisible({ timeout: T });
	await shot(w, "discard-draft");
	// Cancel keeps the pane and the words.
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toHaveCount(0);
	await expect(tabs).toHaveCount(count);
	await expect(box(w)).toHaveValue("yarim kalan mesaj");
	// The close chord asks the same question; Discard closes the pane and deletes the draft.
	await box(w).press("ControlOrMeta+W");
	await expect(dialog).toBeVisible({ timeout: T });
	await dialog.getByRole("button", { name: "Discard" }).click();
	await expect(tabs).toHaveCount(count - 1, { timeout: T });
	await expect(dialog).toHaveCount(0);
	assert.equal(w.model.requests.length, 0, "no message was sent");
});
