// Two things only the whole app can show about the message box. A search of earlier messages puts a
// match on screen without saving it, sends the match it shows, and leaves a dismissed "/" list
// closed. A goal is set by a "/goal" line the person wrote, never by one that was pasted, runs its
// turns with no message of theirs, and takes no further turn once stopped. Real Electron app, real
// CLI host, scripted provider.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && node --test e2e/search-and-goal.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const T = 60000;
const RULES = [
	{ match: /ikinci-mesaj/, steps: [{ text: "Ikinci cevap." }] },
	{ match: /ucuncu-mesaj/, steps: [{ text: "Ucuncu cevap." }] },
	{ match: /yapistirilan-satir/, steps: [{ text: "Yazi olarak okundu." }] },
	{ match: /sonraki-soru/, steps: [{ text: "Sonraki cevap." }] },
	{ match: /gorev-hedefi/, steps: [{ text: "Hedef adimi.", hold: "goal" }] },
];

const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const flat = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p.text ?? "").join("") : "");
/** A message's words without the host's own reminders. */
const own = (m) => flat(m.content).replace(/<system-reminder[^>]*>[\s\S]*?<\/system-reminder>/g, "").trim();
/**
 * How many model requests were asked with these words: in the newest user message this flow wrote,
 * or that a goal's turn wrote of it. The host may put context messages of its own after it.
 */
const asked = (w, words) =>
	w.model.requests.filter((r) => {
		const said = (r.messages ?? [])
			.filter((m) => m.role === "user")
			.map(own)
			.filter((text) => RULES.some((rule) => rule.match.test(text)));
		return said.at(-1)?.includes(words) ?? false;
	}).length;
const reply = (w, words) => w.page.locator("[data-message-role=assistant]", { hasText: words });

function flow(name, body) {
	test(name, { timeout: 280000 }, async () => {
		const world = await createWorld({ rules: RULES });
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			await body(world);
			assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

async function sendAndWait(w, text, answer) {
	await box(w).fill(text);
	await w.page.getByRole("button", { name: "Send message" }).click();
	await expect(reply(w, answer)).toHaveCount(1, { timeout: T });
}

/** Ctrl+R in the box, then the words looked for, typed one key at a time. */
async function search(w, words) {
	await box(w).press("Control+r");
	await expect(w.page.locator("[data-message-search]")).toBeVisible();
	await box(w).pressSequentially(words);
}

flow("a searched match is not saved until taken, and Send sends what the search shows", async (w) => {
	await sendAndWait(w, "ikinci-mesaj", "Ikinci cevap.");
	await sendAndWait(w, "ucuncu-mesaj", "Ucuncu cevap.");

	await box(w).fill("yarim taslak");
	await search(w, "ikin");
	await expect(box(w)).toHaveValue("ikinci-mesaj");
	// The page goes away while the match is on screen: the draft that comes back is the person's own.
	await w.page.reload();
	await w.page.waitForLoadState("domcontentloaded");
	await expect(box(w)).toHaveValue("yarim taslak", { timeout: T });

	// A "/" list that was closed stays closed when a search is cancelled.
	const list = w.page.getByRole("listbox");
	await box(w).fill("");
	await box(w).pressSequentially("/");
	await expect(list).toHaveCount(1);
	// While the list is open the box is not the textbox it is otherwise: the keys go to what has focus.
	await w.page.keyboard.press("Escape");
	await expect(list).toHaveCount(0);
	await box(w).press("Control+r");
	await box(w).press("Escape");
	await expect(w.page.locator("[data-message-search]")).toHaveCount(0);
	await expect(box(w)).toHaveValue("/");
	await expect(list).toHaveCount(0);

	await box(w).fill("");
	await search(w, "ucun");
	await expect(box(w)).toHaveValue("ucuncu-mesaj");
	assert.equal(asked(w, "ucuncu-mesaj"), 1, "looking sent nothing");
	await w.page.getByRole("button", { name: "Send message" }).click();
	await expect(reply(w, "Ucuncu cevap.")).toHaveCount(2, { timeout: T });
	assert.equal(asked(w, "ucuncu-mesaj"), 2, "the shown match was sent");
	await expect(box(w)).toHaveValue("");
});

flow("a pasted /goal line is words; a written one starts a goal that Stop holds", async (w) => {
	const banner = w.page.locator("[data-goal-banner]");
	// A paste as the box receives one, without touching the system clipboard.
	await box(w).evaluate((element, words) => {
		const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
		set.call(element, words);
		element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
	}, "/goal yapistirilan-satir");
	await w.page.getByRole("button", { name: "Send message" }).click();
	await expect(reply(w, "Yazi olarak okundu.")).toHaveCount(1, { timeout: T });
	await expect(banner).toHaveCount(0);

	await box(w).fill("");
	await box(w).pressSequentially("/goal gorev-hedefi");
	await w.page.getByRole("button", { name: "Send message" }).click();
	await expect(banner).toHaveAttribute("data-goal-banner", "going", { timeout: T });
	await expect(banner).toContainText("Pursuing goal");
	await expect(box(w)).toHaveValue("");
	await expect.poll(() => asked(w, "gorev-hedefi"), { timeout: T }).toBe(1);
	// The turn is the app's own: the goal's words are not drawn as a message of the person's.
	await expect(w.page.locator("[data-message-role=user]", { hasText: "gorev-hedefi" })).toHaveCount(0);

	await w.page.getByRole("button", { name: "Stop reply" }).click();
	await expect(banner).toContainText("Paused goal", { timeout: T });
	w.model.release("goal");
	await sendAndWait(w, "sonraki-soru", "Sonraki cevap.");
	await expect(banner).toContainText("Paused goal");
	await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0);
	assert.equal(asked(w, "gorev-hedefi"), 1, "a stopped goal took no further turn");
});
