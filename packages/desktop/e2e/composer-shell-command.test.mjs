// "!" typed into the empty message box makes it a command line, as in the terminal: the command runs
// in the conversation's folder, its output stands under it and goes to the model as the next message.
// Stop ends a long one without a reply, and what it printed waits above the box. A pasted line
// starting with "!" is a message like any other. A command takes the person's own words only: what is
// quoted beside it is never run. It keeps its mark where the box moves, over a restart and after a
// search is given up, and with the worktree switch on it runs in the worktree.
// Real Electron, real CLI host, scripted model. No paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/composer-shell-command.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, openProjectHome, relaunch, send } from "./harness.mjs";

const T = 60000;
const RULES = [
	{ match: /sum-4[2]/, steps: [{ text: "I read the sum." }] },
	{ match: /what did it print/, steps: [{ text: "It printed the sum." }] },
	{ match: /pasted-words/, steps: [{ text: "Only words." }] },
	{ match: /quoted-[2]/, steps: [{ text: "I read the quoted run." }] },
	{ match: /where do plans go/, steps: [{ text: "notes.md holds the plan" }] },
	{ match: /made-here/, steps: [{ text: "Made it." }] },
	{ match: /keep-thinking/, steps: [{ text: "Never read.", hold: "beside" }] },
];
const mark = (w) => w.page.getByTitle("Runs as a shell command");
const stoppedRow = (w) => w.page.locator("[data-pending-message-id]").filter({ hasText: "sleep 120" });
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const output = (w, text) => w.page.locator(".message-command pre").filter({ hasText: text }).first();

test("a command typed after ! runs in the folder, and its output is answered and kept", { timeout: 360000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "hidden", env: { SHELL: "/bin/sh" } });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);

		// Typed, "!" makes the box a command line; Backspace on the empty line leaves it.
		await box(w).click();
		await w.page.keyboard.type("!");
		await expect(box(w)).toHaveValue("");
		await expect(box(w)).toHaveAttribute("placeholder", "Type a shell command");
		await expect(w.page.getByTitle("Runs as a shell command")).toBeVisible();
		await w.page.keyboard.press("Backspace");
		await expect(w.page.getByTitle("Runs as a shell command")).toHaveCount(0);

		// The command makes a file beside what it prints: it ran in the conversation's folder.
		await w.page.keyboard.type("!echo sum-$((40+2)); touch ran-here");
		await w.page.keyboard.press("Enter");
		await expect(output(w, "sum-42")).toBeVisible({ timeout: T });
		await expect(w.page.getByText("I read the sum.", { exact: true }).first()).toBeVisible({ timeout: T });
		assert.ok(existsSync(join(w.project, "ran-here")), "the command ran in the project folder");
		await expect(w.page.getByTitle("Runs as a shell command")).toHaveCount(0);
		await expect(box(w)).toHaveValue("");

		// The next question is answered from it: the model was given the command and what it printed.
		await box(w).fill("what did it print");
		await w.page.keyboard.press("Enter");
		await expect(w.page.getByText("It printed the sum.", { exact: true }).first()).toBeVisible({ timeout: T });
		assert.match(JSON.stringify(w.model.requests.at(-1)), /sum-42/);

		// Pasted or filled, "!" is text: it is sent as written and nothing runs.
		await box(w).fill("!touch pasted-words");
		await expect(w.page.getByTitle("Runs as a shell command")).toHaveCount(0);
		await w.page.keyboard.press("Enter");
		await expect(w.page.getByText("Only words.", { exact: true }).first()).toBeVisible({ timeout: T });
		assert.equal(existsSync(join(w.project, "pasted-words")), false, "a filled line ran nothing");

		// The up arrow walks back to the command as a command, without running it.
		await w.page.keyboard.press("ArrowUp");
		await expect(box(w)).toHaveValue("!touch pasted-words");
		await w.page.keyboard.press("ArrowUp");
		await w.page.keyboard.press("ArrowUp");
		await expect(box(w)).toHaveValue("echo sum-$((40+2)); touch ran-here");
		await expect(w.page.getByTitle("Runs as a shell command")).toBeVisible();
		// The first press only takes the caret to the end of the recalled line.
		for (let step = 0; step < 4; step++) await w.page.keyboard.press("ArrowDown");
		await expect(box(w)).toHaveValue("");

		// Stop ends a command that is still running, and no reply starts.
		const asked = w.model.requests.length;
		await w.page.keyboard.type("!echo begun-$((1+1)); sleep 120; echo never-printed");
		await w.page.keyboard.press("Enter");
		await expect(w.page.locator(".message-command").filter({ hasText: "Running…" })).toBeVisible({ timeout: T });
		await w.page.getByRole("button", { name: "Stop" }).click();
		await expect(stoppedRow(w).locator("pre").filter({ hasText: "begun-2" })).toBeVisible({ timeout: T });
		await expect(stoppedRow(w).getByText("Stopped before it finished")).toBeVisible();
		await expect(w.page.getByRole("button", { name: "Stop" })).toHaveCount(0, { timeout: T });
		assert.equal(w.model.requests.length, asked, "a stopped command starts no reply");

		// The command and what it printed are still there after a restart.
		await relaunch(w);
		await expect(output(w, "sum-42")).toBeVisible({ timeout: T });
		await expect(w.page.locator(".message-command").filter({ hasText: "Running…" })).toHaveCount(0);
		await expect(stoppedRow(w).locator("pre").filter({ hasText: "begun-2" })).toBeVisible({ timeout: T });

		// A command run beside a reply ends with the same Stop as the reply.
		await send(w, "keep-thinking");
		await expect(w.page.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: T });
		await box(w).click();
		await w.page.keyboard.type("!echo side-$((2+2)); touch side-began; sleep 121");
		await w.page.keyboard.press("Enter");
		await expect.poll(() => existsSync(join(w.project, "side-began")), { timeout: T }).toBe(true);
		await w.page.getByRole("button", { name: "Stop" }).click();
		const beside = w.page.locator("[data-pending-message-id]").filter({ hasText: "sleep 121" });
		await expect(beside.locator("pre").filter({ hasText: "side-4" })).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop" })).toHaveCount(0, { timeout: T });
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("a command line takes no quoted text, and keeps its mark where its box goes", { timeout: 360000 }, async () => {
	const w = await createWorld({ rules: RULES, tabs: "hidden", env: { SHELL: "/bin/sh" }, files: { "notes.md": "keep me\n" } });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);

		await send(w, "where do plans go");
		const said = w.page.getByText("notes.md holds the plan", { exact: true }).first();
		await expect(said).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop" })).toHaveCount(0, { timeout: T });
		await said.evaluate((element) => {
			const range = document.createRange();
			range.selectNodeContents(element);
			window.getSelection().removeAllRanges();
			window.getSelection().addRange(range);
		});
		await w.page.getByRole("button", { name: "Quote the selected text" }).click();
		const chip = w.page.getByRole("list", { name: "Referenced files and quotes" }).getByText("Quote", { exact: true });
		await expect(chip).toBeVisible();

		// The quoted line would empty notes.md if the shell had it.
		await box(w).click();
		await w.page.keyboard.type("!echo quoted-$((1+1))");
		await expect(mark(w)).toBeVisible();
		await w.page.keyboard.press("Enter");
		await expect(output(w, "quoted-2")).toBeVisible({ timeout: T });
		await expect(w.page.getByText("I read the quoted run.", { exact: true }).first()).toBeVisible({ timeout: T });
		assert.equal(readFileSync(join(w.project, "notes.md"), "utf8"), "keep me\n", "what was quoted did not run");
		await expect(chip).toBeVisible();

		// A search that is given up gives the command line back.
		await box(w).click();
		await w.page.keyboard.type("!echo kept-mark");
		await box(w).press("Control+r");
		await expect(w.page.locator("[data-message-search]")).toBeVisible();
		await box(w).press("Escape");
		await expect(box(w)).toHaveValue("echo kept-mark");
		await expect(mark(w)).toBeVisible();

		// Half written, it is still a command after a restart.
		await relaunch(w);
		await expect(box(w)).toHaveValue("echo kept-mark", { timeout: T });
		await expect(mark(w)).toBeVisible();

		// And where the start screen's box moves, it moves as a command and leaves no mark behind.
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
		await expect(box(w)).toBeEnabled({ timeout: T });
		await expect(box(w)).toHaveValue("");
		await box(w).click();
		await w.page.keyboard.type("!echo moved");
		await w.page.getByRole("button", { name: "Choose project" }).click();
		await w.page.getByRole("button", { name: "Don’t work in a project" }).click();
		await expect(box(w)).toHaveValue("echo moved", { timeout: T });
		await expect(mark(w)).toBeVisible({ timeout: T });
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("with the worktree switch on, a command runs in the worktree", { timeout: 360000 }, async () => {
	const w = await createWorld({
		rules: RULES,
		tabs: "hidden",
		env: { SHELL: "/bin/sh" },
		seed: ({ project }) => {
			writeFileSync(join(project, "notes.md"), "keep me\n");
			const git = (...args) => execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", ...args], { cwd: project });
			git("init", "-q", "-b", "main");
			git("add", "namzu.config.json", "notes.md");
			git("commit", "-q", "-m", "start");
		},
	});
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await w.page.getByRole("checkbox", { name: "Worktree" }).check();
		await box(w).click();
		await w.page.keyboard.type("!touch made-here; pwd");
		await w.page.keyboard.press("Enter");
		await expect(w.page.getByText("Made it.", { exact: true }).first()).toBeVisible({ timeout: T });
		assert.equal(existsSync(join(w.project, "made-here")), false, "the command did not run in the project folder");
		await expect(w.page.locator("[data-worktree-name]")).toBeVisible();
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

const ran = (w) => (existsSync(join(w.project, "ran")) ? readFileSync(join(w.project, "ran"), "utf8") : "");
/** One case in a project's conversation, with a shell every computer has. */
function flow(name, body) {
	test(name, { timeout: 360000 }, async () => {
		const w = await createWorld({ rules: RULES, tabs: "hidden", env: { SHELL: "/bin/sh" } });
		let failed = true;
		try {
			await launch(w);
			await openProject(w);
			await body(w);
			assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(w, { failed });
		}
	});
}

flow("the keys that queue a message run no command during a reply", async (w) => {
	await send(w, "keep-thinking");
	await expect(w.page.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: T });
	// Where sending queues, the button says so of a message, not of a command, which runs at once.
	await w.page.evaluate(() => window.namzu.setSettings({ followUpBehavior: "queue" }));
	await box(w).click();
	await w.page.keyboard.type("words");
	await expect(w.page.getByRole("button", { name: "Queue message" })).toBeVisible({ timeout: T });
	await box(w).fill("");
	await w.page.keyboard.type("!echo once");
	await expect(w.page.getByRole("button", { name: "Send message" })).toBeVisible();
	await w.page.evaluate(() => window.namzu.setSettings({ followUpBehavior: "steer" }));
	await expect(w.page.getByRole("button", { name: "Send to current reply" })).toBeVisible({ timeout: T });
	for (const chord of ["Control+Enter", "Meta+Enter"]) await box(w).press(chord);
	await w.page.keyboard.type(" >> ran");
	await expect(box(w)).toHaveValue("echo once >> ran");
	await w.page.keyboard.press("Tab");
	await expect(box(w)).not.toBeFocused();
	await expect(box(w)).toHaveValue("echo once >> ran");
	// Enter runs it, also beside the reply.
	await box(w).press("Enter");
	await expect.poll(() => ran(w), { timeout: T }).toBe("once\n");
});

flow("Enter still held down runs no command written meanwhile", async (w) => {
	await box(w).click();
	await w.page.keyboard.down("Enter");
	await w.page.keyboard.type("!echo held >> ran");
	await w.page.keyboard.down("Enter");
	await expect(box(w)).toHaveValue("echo held >> ran");
	await w.page.keyboard.up("Enter");
	await w.page.keyboard.press("Enter");
	await expect.poll(() => ran(w), { timeout: T }).toBe("held\n");
});
