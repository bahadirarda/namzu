// A start draws the box of the conversation it brings back before that conversation's engine has
// answered: it holds the stored words, takes more, and an Enter pressed there goes once the
// conversation is read. A conversation that turns out to be gone keeps what was typed. A command
// typed there is not kept as words for the model: it stays in the box.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/restore-box-first.test.mjs
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, historySeenBy, launch, openEngineView, openProject, relaunch, send } from "./harness.mjs";

const T = 60000;
const HOLD_LIST = resolve(dirname(fileURLToPath(import.meta.url)), "hold-list.cjs");
const COUNT = resolve(dirname(fileURLToPath(import.meta.url)), "hold-connection-event.cjs");
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const sendButton = (w) => w.page.getByRole("button", { name: "Send message" });
/** How often the windows asked for a conversation since the start, see hold-connection-event.cjs. */
const opened = (world) => world.app.evaluate(() => globalThis.__opened);
const tabs = (world) =>
	world.page.evaluate(async () => (await window.namzu.workspace()).layout.windows.flatMap(({ root }) => root?.tabs ?? []));
/** The answer hold-list.cjs gives for the gone conversation is logged as any refused call. */
const GONE = {
	source: "main",
	pattern: /Error occurred in handler for 'namzu:openConversation': Error: This conversation does not belong/,
	reason: "hold-list.cjs answers so for the case of a conversation the engine no longer has.",
};

/** A project whose chat has a reply in it, with `words` left unsent in its box. */
async function written(world, words) {
	await launch(world);
	await openProject(world);
	await send(world, "alpha question");
	await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
	await box(world).fill(words);
	const id = await box(world).getAttribute("data-draft-owner");
	await expect.poll(() => world.page.evaluate((id) => window.namzu.draft(id), id), { timeout: T }).toBe(words);
	return id;
}

test("the restored conversation's box is in use while its engine starts", { timeout: 300000 }, async () => {
	const world = await createWorld({
		tabs: "hidden",
		mainPreload: COUNT,
		rules: [
			{ match: /half a note/, steps: [{ text: "beta answer" }] },
			{ match: /alpha question/, steps: [{ text: "alpha answer" }] },
		],
	});
	const gates = join(world.root, "gates");
	const hold = join(gates, `${basename(world.project)}.connect.hold`);
	let failed = true;
	try {
		const id = await written(world, "half a note");
		mkdirSync(gates, { recursive: true });
		writeFileSync(hold, "");
		world.env = { ...world.env, NAMZU_E2E_GATE_DIR: gates };
		await relaunch(world);
		// The engine has not answered anything yet.
		await expect(box(world)).toBeEditable({ timeout: T });
		await expect(box(world)).toHaveValue("half a note");
		await expect(box(world)).toHaveAttribute("data-draft-owner", id);
		await expect(box(world)).toBeFocused();
		await expect(world.page.locator("[data-composer-home]")).toHaveCount(0);
		await expect(sendButton(world)).toBeDisabled();
		await box(world).press("End");
		await world.page.keyboard.type(" typed early");
		await box(world).press("Enter");
		await expect(box(world)).toHaveValue("half a note typed early");
		await expect.poll(() => world.page.evaluate((id) => window.namzu.draft(id), id), { timeout: T }).toBe(
			"half a note typed early",
		);
		// The conversation is asked for already, and what is asked now is not asked again below.
		await expect.poll(() => opened(world), { timeout: T }).toEqual({ openConversation: 1, readyConversation: 1 });

		rmSync(hold);
		await expect(world.page.getByText("beta answer", { exact: true })).toBeVisible({ timeout: T });
		assert.deepEqual(await opened(world), { openConversation: 1, readyConversation: 1 });
		await expect(box(world)).toHaveValue("", { timeout: T });
		await expect(box(world)).toHaveAttribute("data-draft-owner", id);
		const asked = world.model.requests.filter((request) => historySeenBy(request, "half a note typed early").copies > 0);
		assert.equal(asked.length, 1);
		assert.equal(historySeenBy(asked[0], "half a note typed early").copies, 1);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a restored tab closed while its engine starts stays closed", { timeout: 300000 }, async () => {
	const world = await createWorld({ mainPreload: COUNT, rules: [{ match: /alpha question/, steps: [{ text: "alpha answer" }] }] });
	const gates = join(world.root, "gates");
	const hold = join(gates, `${basename(world.project)}.connect.hold`);
	let failed = true;
	try {
		const id = await written(world, "");
		mkdirSync(gates, { recursive: true });
		writeFileSync(hold, "");
		world.env = { ...world.env, NAMZU_E2E_GATE_DIR: gates };
		await relaunch(world);
		await expect.poll(() => opened(world), { timeout: T }).toEqual({ openConversation: 1, readyConversation: 1 });
		assert.deepEqual(await tabs(world), [id]);
		await world.page.getByRole("button", { name: /^Close tab/ }).click();
		await expect.poll(() => tabs(world), { timeout: T }).toEqual([]);

		rmSync(hold);
		await expect
			.poll(() => world.page.evaluate(async () => (await window.namzu.projects()).every((item) => item.status === "ready")), { timeout: T })
			.toBe(true);
		// What was asked for it before it was closed has its answer.
		await expect.poll(() => world.app.evaluate(() => globalThis.__unanswered), { timeout: T }).toBe(0);
		assert.deepEqual(await tabs(world), []);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a conversation pressed on the home screen is asked for once, and again when it is opened again", { timeout: 300000 }, async () => {
	const world = await createWorld({ mainPreload: COUNT, rules: [{ match: /alpha question/, steps: [{ text: "alpha answer" }] }] });
	let failed = true;
	try {
		await written(world, "");
		await world.page.evaluate(() => window.namzu.setSettings({ startup: "home" }));
		// Its project is there from the first list on: nothing changes under what is asked.
		world.env = { ...world.env, NAMZU_E2E_HOLD_CONNECTION: "1" };
		await relaunch(world);
		await expect(world.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
		await world.page.locator(".conversation-tab").getByRole("tab").click();
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(sendButton(world)).toBeVisible({ timeout: T });
		await expect.poll(() => world.app.evaluate(() => globalThis.__unanswered), { timeout: T }).toBe(0);
		assert.deepEqual(await opened(world), { openConversation: 1, readyConversation: 1 });
		await world.page.getByRole("button", { name: /^Close tab/ }).click();
		await expect.poll(() => tabs(world), { timeout: T }).toEqual([]);
		await world.page.keyboard.press("ControlOrMeta+Shift+t");
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		await expect.poll(() => opened(world), { timeout: T }).toEqual({ openConversation: 2, readyConversation: 2 });
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a command typed before the restored conversation is read is not sent as words", { timeout: 300000 }, async () => {
	const world = await createWorld({ tabs: "hidden", env: { SHELL: "/bin/sh" }, rules: [{ match: /alpha question/, steps: [{ text: "alpha answer" }] }] });
	const gates = join(world.root, "gates");
	const hold = join(gates, `${basename(world.project)}.connect.hold`);
	let failed = true;
	try {
		const id = await written(world, "");
		mkdirSync(gates, { recursive: true });
		const requests = world.model.requests.length;
		for (const typed of ["/plan early words", "!echo early-shell"]) {
			await box(world).fill("");
			await expect.poll(() => world.page.evaluate((id) => window.namzu.draft(id), id), { timeout: T }).toBe("");
			writeFileSync(hold, "");
			world.env = { ...world.env, NAMZU_E2E_GATE_DIR: gates };
			await relaunch(world);
			await expect(box(world)).toBeEditable({ timeout: T });
			await expect(box(world)).toBeFocused();
			await world.page.keyboard.type(typed);
			await world.page.keyboard.press("Enter");
			// A line that starts like a command is not kept, and the box says Enter did nothing.
			if (typed.startsWith("/"))
				await expect(world.page.getByText(/Still getting ready/).first()).toBeVisible({ timeout: T });
			rmSync(hold);
			await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
			// Its words are there before it is opened, and a command is only run once it is.
			await expect(world.page.locator('.transcript[data-history-state="authoritative"]')).toBeVisible({ timeout: T });
			await expect(box(world)).toBeEditable({ timeout: T });
			if (typed.startsWith("!")) {
				// Once it is known that commands run here, the box is the command line "!" asked for.
				await expect(world.page.getByTitle("Runs as a shell command")).toBeVisible({ timeout: T });
				await expect(box(world)).toHaveValue("echo early-shell");
			} else {
				await expect(box(world)).toHaveValue(typed);
				await box(world).press("Enter");
				await expect(box(world)).toHaveValue("early words", { timeout: T });
			}
			assert.equal(world.model.requests.length, requests);
		}
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("words typed for a restored conversation that is gone stay with the person", { timeout: 300000 }, async () => {
	const world = await createWorld({
		tabs: "hidden",
		mainPreload: HOLD_LIST,
		rules: [{ match: /alpha question/, steps: [{ text: "alpha answer" }] }],
	});
	let failed = true;
	try {
		await written(world, "half a note");
		world.env = { ...world.env, NAMZU_E2E_GONE_AT_OPEN: "1" };
		await relaunch(world);
		await expect(box(world)).toBeEditable({ timeout: T });
		await expect(box(world)).toHaveValue("half a note");
		await box(world).press("End");
		await world.page.keyboard.type(", kept");
		await world.app.evaluate(() => globalThis.__releaseOpen());
		// Its tab closes; the box that takes its place holds the words.
		await expect(box(world)).toHaveValue("half a note, kept", { timeout: T });
		await expect(sendButton(world)).toBeEnabled({ timeout: T });
		await expect(box(world)).toHaveValue("half a note, kept");
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED, GONE] });
	}
});

/** A file let go over the window, as a drag from the file manager arrives. */
const dropNotes = `(() => {
	const transfer = new DataTransfer();
	transfer.items.add(new File(["plain notes"], "notes.txt", { type: "text/plain" }));
	for (const type of ["dragenter", "drop"])
		document.body.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true, clientX: 700, clientY: 300 }));
})()`;

test("a file dropped on the restored box while it is read is attached to that conversation", { timeout: 300000 }, async () => {
	const world = await createWorld({ tabs: "hidden", rules: [{ match: /alpha question/, steps: [{ text: "alpha answer" }] }] });
	const gates = join(world.root, "gates");
	const hold = join(gates, `${basename(world.project)}.connect.hold`);
	let failed = true;
	try {
		const id = await written(world, "half a note");
		mkdirSync(gates, { recursive: true });
		writeFileSync(hold, "");
		world.env = { ...world.env, NAMZU_E2E_GATE_DIR: gates };
		await relaunch(world);
		await expect(box(world)).toHaveValue("half a note", { timeout: T });
		await world.page.evaluate(dropNotes);
		rmSync(hold);
		await expect(world.page.getByText("notes.txt", { exact: true })).toBeVisible({ timeout: T });
		await expect(box(world)).toHaveAttribute("data-draft-owner", id);
		await expect(box(world)).toHaveValue("half a note");
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a message does not go without a file dropped on the restored box when its engine takes none", { timeout: 300000 }, async () => {
	const pathPrefix = mkdtempSync(join(tmpdir(), "namzu-e2e-bin-"));
	const said = join(pathPrefix, "said");
	// A `codex` that lists one model and writes down whatever else it is asked.
	writeFileSync(
		join(pathPrefix, "codex"),
		`#!/usr/bin/env node
if (process.argv[2] === "--version") { console.log("codex-cli 0.0.0-fake"); process.exit(0); }
if (process.argv[2] !== "app-server") process.exit(2);
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
const model = { id: "fake-sol", model: "fake-sol", displayName: "Fake sol", isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: "medium" }], defaultReasoningEffort: "medium" };
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
	const frame = JSON.parse(line);
	if (frame.id === undefined) return;
	require("node:fs").appendFileSync(${JSON.stringify(said)}, line + "\\n");
	if (frame.method === "initialize") send({ id: frame.id, result: { userAgent: "fake", codexHome: "/tmp" } });
	else if (frame.method === "account/read") send({ id: frame.id, result: { account: { type: "chatgpt" }, requiresOpenaiAuth: true } });
	else if (frame.method === "model/list") send({ id: frame.id, result: { data: [model], nextCursor: null } });
	else send({ id: frame.id, result: {} });
}).on("close", () => process.exit(0));
`,
	);
	chmodSync(join(pathPrefix, "codex"), 0o755);
	const world = await createWorld({ tabs: "hidden", pathPrefix });
	const gates = join(world.root, "gates");
	const hold = join(gates, `${basename(world.project)}.connect.hold`);
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await world.page.getByRole("button", { name: /^Model[:,]/ }).click();
		await openEngineView(world.page);
		await world.page.getByRole("radio", { name: /Codex CLI/ }).click();
		await expect(world.page.getByRole("button", { name: /Fake sol/i }).first()).toBeVisible({ timeout: T });
		await world.page.keyboard.press("Escape");
		await box(world).fill("look at");
		const id = await box(world).getAttribute("data-draft-owner");
		await expect.poll(() => world.page.evaluate((id) => window.namzu.draft(id), id), { timeout: T }).toBe("look at");
		mkdirSync(gates, { recursive: true });
		writeFileSync(hold, "");
		world.env = { ...world.env, NAMZU_E2E_GATE_DIR: gates };
		await relaunch(world);
		await expect(box(world)).toHaveValue("look at", { timeout: T });
		await world.page.evaluate(dropNotes);
		await box(world).press("End");
		await world.page.keyboard.type(" this file");
		await world.page.keyboard.press("Enter");
		rmSync(hold);
		await expect(world.page.getByText(/^Not sent/).first()).toBeVisible({ timeout: T });
		await expect(sendButton(world)).toBeEnabled({ timeout: T });
		await expect(box(world)).toHaveValue("look at this file");
		assert.doesNotMatch(readFileSync(said, "utf8"), /look at this file/);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
		rmSync(pathPrefix, { recursive: true, force: true });
	}
});
