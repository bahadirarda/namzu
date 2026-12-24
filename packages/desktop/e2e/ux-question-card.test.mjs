// A question the agent puts to the person, in the real app: the card above the message box, its choices,
// the recommended mark, "Other" for the person's own words, a multiple choice, the keys (a number, Enter on
// the main keys and on the number pad, Ctrl+Enter, Esc), and the answer reaching the model. The scripted
// model calls ask_user_question; the next request it receives is read to see what the person's answer was.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-question-card.test.mjs
// Pictures go to $NAMZU_E2E_SHOTS when set (dark and light at 1280 by 833, and 900 by 700).
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 90000;
const SHOTS = process.env.NAMZU_E2E_SHOTS;

const AUDIENCE = {
	question: "Who is the audience for the deck?",
	header: "Audience",
	options: [
		{ label: "Board", description: "High level, a few slides", recommended: true },
		{ label: "Engineers", description: "Details and diagrams" },
	],
};
const ENVIRONMENTS = {
	question: "Which environments should it cover?",
	header: "Environment",
	multiSelect: true,
	allowFreeText: false,
	options: [
		{ label: "Staging", description: "The shared test setup" },
		{ label: "Production" },
		{ label: "Local" },
	],
};

const rule = (match, questions) => ({
	match,
	steps: [{ tool: "ask_user_question", args: { questions } }, { text: "Noted, going on." }],
});

function flow(name, options, body) {
	test(name, { timeout: 240000 }, async () => {
		const world = await createWorld({ answerHistory: true, tabs: "hidden", ...options });
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			await body(world);
			assert.deepEqual(world.faults ?? [], [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

const card = (w) => w.page.getByRole("region", { name: "A question from Namzu" });
const row = (w, name) => card(w).locator('[role="radio"], [role="checkbox"]').filter({ hasText: name });
const send_ = (w) => card(w).getByRole("button", { name: /^Send/ });

/** The tool result the model was handed after the person answered: the last tool message it received. */
function toolResult(w) {
	const request = [...w.model.requests].reverse().find((r) => r.messages?.some((m) => m.role === "tool"));
	assert.ok(request, "the model received a request that carries the tool result");
	const tool = [...request.messages].reverse().find((m) => m.role === "tool");
	return typeof tool.content === "string" ? tool.content : JSON.stringify(tool.content);
}

async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [x, y]) => {
			for (const b of BrowserWindow.getAllWindows()) b.setContentSize(x, y);
		},
		[width, height],
	);
	await w.page.waitForFunction(([x]) => Math.abs(window.innerWidth - x) < 2, [width]);
}

async function appearance(w, next) {
	await w.page.evaluate((value) => {
		localStorage.setItem("namzu.appearance", value);
		window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: value }));
	}, next);
	await expect(w.page.locator("html")).toHaveClass(next === "dark" ? /dark/ : /^(?!.*dark)/);
}

async function shot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
				.map((a) => a.finished.catch(() => {})),
		),
	);
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** The layout audit: the card sits inside the window, nothing in it overflows sideways, and no two rows overlap. */
async function audit(w, label) {
	const found = await w.page.evaluate(() => {
		const card = document.querySelector(".question-card");
		if (!card) return { missing: true };
		const box = card.getBoundingClientRect();
		const bad = [];
		if (box.left < 0 || box.right > window.innerWidth + 0.5) bad.push("the card leaves the window");
		if (card.scrollWidth > card.clientWidth + 1) bad.push("the card scrolls sideways");
		const rows = [...card.querySelectorAll(".question-row")].map((el) => el.getBoundingClientRect());
		for (let i = 1; i < rows.length; i++)
			if (rows[i].top < rows[i - 1].bottom - 0.5) bad.push(`row ${i + 1} overlaps row ${i}`);
		for (const el of card.querySelectorAll(".question-row, .question-text, .approval-button")) {
			const b = el.getBoundingClientRect();
			if (b.right > box.right + 0.5 || b.left < box.left - 0.5) bad.push(`${el.className} sticks out of the card`);
		}
		const composer = document.querySelector("[data-chat-composer-body]")?.getBoundingClientRect();
		if (composer && box.bottom > composer.top + 24) bad.push("the card covers the message box");
		return { bad, width: box.width, height: box.height };
	});
	assert.ok(!found.missing, `${label}: there is a card`);
	assert.deepEqual(found.bad, [], `${label}: the card passes the layout audit`);
}

flow(
	"a question is a card above the box, the recommended choice is named, and a pick with Send answers it",
	{ rules: [rule(/make the deck/i, [AUDIENCE])] },
	async (w) => {
		// A conversation beside the project's own: that one has no row, and the row is what says what it waits for.
		await w.page.getByRole("button", { name: "New conversation" }).first().click();
		await expect(w.page.locator("[data-project-welcome]")).toHaveCount(0, { timeout: T });
		await send(w, "Please make the deck");
		await expect(card(w)).toBeVisible({ timeout: T });
		await expect(card(w).getByText("Who is the audience for the deck?")).toBeVisible();
		await expect(row(w, /Board/)).toBeVisible();
		await expect(row(w, /Engineers/)).toBeVisible();
		await expect(card(w).getByPlaceholder("Something else")).toBeVisible();
		await expect(card(w).getByRole("button", { name: "Skip" })).toBeVisible();
		await expect(card(w).getByText("High level, a few slides")).toBeVisible();
		// The recommendation is said in words, on the one choice the model flagged.
		assert.equal(await card(w).getByText("Recommended", { exact: true }).count(), 1);
		await expect(row(w, /Board/).getByText("Recommended", { exact: true })).toBeVisible();
		// The conversation reads as waiting on a question, not on an approval.
		await expect(w.page.getByText("Question waiting").first()).toBeAttached();
		assert.equal(await w.page.getByRole("region", { name: "Permission to act" }).count(), 0);
		// The card is directly above the message box, in the same column.
		const above = await w.page.evaluate(() => {
			const c = document.querySelector(".question-card").getBoundingClientRect();
			const m = document.querySelector("[data-chat-composer-body]").getBoundingClientRect();
			return { gap: m.top - c.bottom };
		});
		assert.ok(above.gap >= 0 && above.gap < 80, `the card sits just above the box (gap ${above.gap})`);
		for (const [width, height, name] of [
			[1280, 833, "1280"],
			[900, 700, "900"],
		]) {
			await size(w, width, height);
			for (const mode of ["dark", "light"]) {
				await appearance(w, mode);
				await audit(w, `${mode} ${width}`);
				await shot(w, `question-${name}-${mode}`);
			}
		}
		await size(w, 1280, 833);
		await appearance(w, "dark");
		await row(w, /Engineers/).click();
		// A single choice is its own answer; Send is what hands it over.
		await expect(row(w, /Engineers/)).toHaveAttribute("aria-checked", "true");
		await send_(w).click();
		await expect(card(w)).toHaveCount(0, { timeout: T });
		await expect(w.page.getByText("Noted, going on.", { exact: true }).first()).toBeVisible({ timeout: T });
		assert.match(toolResult(w), /User answered "Who is the audience for the deck\?": "Engineers"/);
	},
);

flow(
	"the keys answer a batch: a number, Other with the number pad's Enter, a multiple choice and Ctrl+Enter",
	{ rules: [rule(/plan the rollout/i, [AUDIENCE, ENVIRONMENTS])] },
	async (w) => {
		await send(w, "Please plan the rollout");
		await expect(card(w)).toBeVisible({ timeout: T });
		await expect(card(w).getByText("1 of 2", { exact: true })).toBeVisible();
		// The card has the keyboard: the third row is Other, so 3 opens its box and puts the caret in it.
		await w.page.keyboard.press("3");
		const words = card(w).getByRole("textbox", { name: "Something else, in your own words" });
		await expect(words).toBeFocused();
		await shot(w, "question-other-open");
		await w.page.keyboard.type("the sales team");
		// Enter on the number pad confirms just as the main Enter does: on to the next question.
		await w.page.keyboard.press("NumpadEnter");
		await expect(card(w).getByText("Which environments should it cover?")).toBeVisible();
		await expect(card(w).getByText("2 of 2", { exact: true })).toBeVisible();
		await expect(card(w).getByRole("checkbox")).toHaveCount(3);
		await expect(card(w).getByText("Say it in your own words")).toHaveCount(0);
		await w.page.keyboard.press("1");
		await w.page.keyboard.press("2");
		await expect(row(w, /Staging/)).toHaveAttribute("aria-checked", "true");
		await expect(row(w, /Production/)).toHaveAttribute("aria-checked", "true");
		await expect(row(w, /Local/)).toHaveAttribute("aria-checked", "false");
		// Arrow keys move between rows; Space ticks the focused one.
		await w.page.keyboard.press("ArrowDown");
		await w.page.keyboard.press("ArrowDown");
		await expect(row(w, /Local/)).toBeFocused();
		await w.page.keyboard.press("Space");
		await expect(row(w, /Local/)).toHaveAttribute("aria-checked", "true");
		await w.page.keyboard.press("Space");
		await expect(row(w, /Local/)).toHaveAttribute("aria-checked", "false");
		await shot(w, "question-multiple");
		// A click this soon after a card appears is held (400 ms); wait for the hold to end, not for time.
		await expect(send_(w)).not.toHaveAttribute("data-held", "true");
		await w.page.keyboard.press("Control+Enter");
		await expect(card(w)).toHaveCount(0, { timeout: T });
		await expect(w.page.getByText("Noted, going on.", { exact: true }).first()).toBeVisible({ timeout: T });
		const result = toolResult(w);
		assert.match(result, /Audience \(own words\): "the sales team"/);
		assert.match(result, /Environment: "Staging", "Production"/);
	},
);

const FOUR = (header, question) => ({
	question,
	header,
	options: [
		{ label: "Every day", description: "Runs once a day at the time you choose" },
		{ label: "Weekdays only", description: "Monday to Friday at the time you choose" },
		{ label: "Every week", description: "Once a week on a day you choose" },
		{ label: "Once only", description: "A single run at a specific date and time" },
	],
});

flow(
	"the card in pictures: four rows with descriptions, Something else being typed, the second question, a multiple choice",
	{
		rules: [
			rule(/schedule it/i, [
				FOUR("Name", "What should it be called?"),
				FOUR("Set up a scheduled task", "How often should it run?"),
				{ ...ENVIRONMENTS, header: "Where", question: "Where should it run?", allowFreeText: true },
			]),
		],
	},
	async (w) => {
		await send(w, "Please schedule it");
		await expect(card(w)).toBeVisible({ timeout: T });
		await size(w, 1280, 833);
		await appearance(w, "dark");
		await shot(w, "askcard-1-first");
		await card(w).getByPlaceholder("Something else").click();
		await w.page.keyboard.type("Twice a day");
		await shot(w, "askcard-2-typing");
		await w.page.keyboard.press("Enter");
		await expect(card(w).getByText("2 of 3", { exact: true })).toBeVisible();
		await shot(w, "askcard-3-second");
		await w.page.keyboard.press("2");
		await expect(card(w).getByText("3 of 3", { exact: true })).toBeVisible();
		await w.page.keyboard.press("1");
		await shot(w, "askcard-4-multi");
		await audit(w, "multi");
	},
);

flow(
	"Esc skips the question and the model is told nobody answered",
	{ rules: [rule(/make the deck/i, [AUDIENCE])] },
	async (w) => {
		await send(w, "Please make the deck");
		await expect(card(w)).toBeVisible({ timeout: T });
		await w.page.keyboard.press("Escape");
		await expect(card(w)).toHaveCount(0, { timeout: T });
		await expect(w.page.getByText("Noted, going on.", { exact: true }).first()).toBeVisible({ timeout: T });
		assert.match(toolResult(w), /did not answer/);
	},
);

flow(
	"the number pad's Enter picks the focused choice, and Send stays off until something is answered",
	{ rules: [rule(/make the deck/i, [AUDIENCE])] },
	async (w) => {
		await send(w, "Please make the deck");
		await expect(card(w)).toBeVisible({ timeout: T });
		await expect(send_(w)).toBeDisabled();
		await w.page.keyboard.press("ArrowDown");
		await expect(row(w, /Engineers/)).toBeFocused();
		await w.page.keyboard.press("NumpadEnter");
		// A single choice is its own answer: Send takes the focus, and a second Enter sends it.
		await expect(send_(w)).toBeFocused();
		await expect(row(w, /Engineers/)).toHaveAttribute("aria-checked", "true");
		await shot(w, "question-picked");
		await expect(send_(w)).not.toHaveAttribute("data-held", "true");
		await w.page.keyboard.press("NumpadEnter");
		await expect(card(w)).toHaveCount(0, { timeout: T });
		await expect(w.page.getByText("Noted, going on.", { exact: true }).first()).toBeVisible({ timeout: T });
		assert.match(toolResult(w), /"Engineers"/);
	},
);

flow(
	"stopping the reply while a question waits closes the card and leaves a usable box",
	{ rules: [rule(/make the deck/i, [AUDIENCE])] },
	async (w) => {
		await send(w, "Please make the deck");
		await expect(card(w)).toBeVisible({ timeout: T });
		await w.page.getByRole("button", { name: "Stop reply" }).click();
		await expect(card(w)).toHaveCount(0, { timeout: T });
		await expect(w.page.getByText("Question waiting")).toHaveCount(0);
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		// The conversation takes another message.
		await send(w, "Please make the deck again");
		await expect(card(w)).toBeVisible({ timeout: T });
	},
);

flow(
	"a question the app cannot read is skipped, so the turn is not left waiting",
	{
		rules: [
			rule(/make the deck/i, [{ ...AUDIENCE, question: `Who is the audience? ${"Please say. ".repeat(200)}` }]),
		],
	},
	async (w) => {
		await send(w, "Please make the deck");
		await expect(w.page.getByText("Noted, going on.", { exact: true }).first()).toBeVisible({ timeout: T });
		assert.equal(await card(w).count(), 0);
		assert.match(toolResult(w), /did not answer/);
	},
);

flow(
	"Esc in the box for words only leaves it, and a second Esc skips the question",
	{ rules: [rule(/make the deck/i, [AUDIENCE])] },
	async (w) => {
		await send(w, "Please make the deck");
		await expect(card(w)).toBeVisible({ timeout: T });
		await w.page.keyboard.press("3");
		const words = card(w).getByRole("textbox", { name: "Something else, in your own words" });
		await expect(words).toBeFocused();
		await w.page.keyboard.type("the sales team");
		await w.page.keyboard.press("Escape");
		await expect(card(w)).toBeVisible();
		await expect(words).not.toBeFocused();
		await expect(words).toHaveValue("the sales team");
		await w.page.keyboard.press("Escape");
		await expect(card(w)).toHaveCount(0, { timeout: T });
		await expect(w.page.getByText("Noted, going on.", { exact: true }).first()).toBeVisible({ timeout: T });
		assert.match(toolResult(w), /did not answer/);
	},
);

const LONG_TEXT = {
	question:
		"What time should it run? Your timezone is Europe/Istanbul (UTC+03:00), so give a local time such as 9:00 or 18:30. For a one-time run, include the date too.",
	header: "Time",
	kind: "text",
	placeholder: "e.g. 09:00, or 2026-12-10 14:00",
	description: "Local time",
};
const SLIDES = {
	question: "How many slides should the deck have?",
	header: "Slides",
	kind: "number",
	min: 1,
	max: 20,
	step: 1,
	defaultValue: 5,
	unit: "slides",
};
const typedRule = (match, questions) => ({
	match,
	steps: [{ tool: "ask_user_question", args: { title: "Set up a scheduled task", questions } }, { text: "Noted, going on." }],
});

flow(
	"a written question and a number question: the placeholder, Enter for a new line, Ctrl+Enter, bounds, and the typed answers reach the model",
	{ rules: [typedRule(/schedule the deck/i, [AUDIENCE, LONG_TEXT, SLIDES])] },
	async (w) => {
		await send(w, "Please schedule the deck");
		await expect(card(w)).toBeVisible({ timeout: T });
		await expect(card(w).getByText("Set up a scheduled task")).toBeVisible();
		await expect(card(w).getByText("1 of 3", { exact: true })).toBeVisible();
		await row(w, /Board/).click();
		// A single choice goes on by itself, to the written question.
		await expect(card(w).getByText("2 of 3", { exact: true })).toBeVisible();
		const box = card(w).getByRole("textbox");
		await expect(box).toHaveAttribute("placeholder", "e.g. 09:00, or 2026-12-10 14:00");
		await expect(box).toBeFocused();
		await expect(card(w).getByText("Local time", { exact: true })).toBeVisible();
		const next = card(w).getByRole("button", { name: "Next", exact: true });
		await expect(next).toBeDisabled();
		await shot(w, "question-text-empty");
		await w.page.keyboard.type("09:00");
		await w.page.keyboard.press("Enter");
		await w.page.keyboard.type("tomorrow");
		assert.equal(await box.inputValue(), "09:00\ntomorrow", "Enter is a new line in the box");
		await expect(next).toBeEnabled();
		await audit(w, "text question");
		await shot(w, "question-text-typed");
		await next.click();
		await expect(card(w).getByText("3 of 3", { exact: true })).toBeVisible();
		const number = card(w).locator('input[type="number"]');
		await expect(number).toHaveValue("5");
		await expect(card(w).getByText("slides", { exact: true })).toBeVisible();
		await shot(w, "question-number");
		const submit = card(w).getByRole("button", { name: "Submit", exact: true });
		await number.fill("42");
		await expect(submit).toBeDisabled();
		await number.fill("7");
		await expect(submit).toBeEnabled();
		// A key that lands in the first moments after a card appears is ignored on purpose (the card marks
		// those moments with data-held), so the answer is sent once the card says it takes one.
		await expect(submit).not.toHaveAttribute("data-held", "true");
		await w.page.keyboard.press("Control+Enter");
		await expect(card(w)).toHaveCount(0, { timeout: T });
		await expect(w.page.getByText("Noted, going on.", { exact: true }).first()).toBeVisible({ timeout: T });
		const result = toolResult(w);
		assert.match(result, /Time: "09:00\ntomorrow"/);
		assert.match(result, /"7"/);
	},
);
