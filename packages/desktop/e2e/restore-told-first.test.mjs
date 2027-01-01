// A starting engine tells the conversation on screen before it answers anything. That much is drawn, and
// nothing more: the project still connects, what is written waits for it, and a tab closed or a project
// removed meanwhile has nothing drawn in its place.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/restore-told-first.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addFolderFromSearch, createWorld, dispose, expect, historySeenBy, launch, openEngineView, openProject, relaunch, send } from "./harness.mjs";

const T = 60000;
const HOLD = resolve(dirname(fileURLToPath(import.meta.url)), "hold-engines.cjs");
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const transcript = (w) => w.page.locator(".transcript");
const said = (w, words) => transcript(w).getByText(words, { exact: true });
const row = (w, title) => w.page.locator("nav.conversations li[data-thread-item]", { hasText: title });
const early = (w, count = 1) => expect(w.page.locator('.transcript[data-history-state="early"]')).toHaveCount(count, { timeout: T });
const opened = (w, count = 1) => expect(w.page.locator('.transcript[data-history-state="authoritative"]')).toHaveCount(count, { timeout: T });
const projects = (w) => w.page.evaluate(() => window.namzu.projects());
const statuses = async (w) => Object.fromEntries((await projects(w)).map((item) => [basename(item.path), item.status]));
/** Starts again; the engines of these folders start, and hear nothing before `letConnect`. */
async function startHeld(w, names) {
	w.env = { ...w.env, NAMZU_E2E_HOLD_ENGINES: names.join(",") };
	await relaunch(w);
}
const letConnect = (w, name) => w.app.evaluate((_electron, name) => globalThis.__letConnect(name), name);

async function flow(name, options, body) {
	test(name, { timeout: 600000 }, async () => {
		const w = await createWorld({ tabs: "hidden", mainPreload: HOLD, ...options });
		let failed = true;
		try {
			await launch(w);
			await body(w);
			assert.deepEqual(w.faults, []);
			failed = false;
		} finally {
			await dispose(w, { failed });
		}
	});
}

const NAMES = ["alpha", "beta", "gamma"];
const rules = [
	{ match: /written early/, steps: [{ text: "Reply there." }] },
	...NAMES.map((name) => ({ match: new RegExp(`${name} chat`), steps: [{ text: `Reply ${name}.` }] })),
];
/** Three projects with a conversation each; the one of gamma is on screen when the app closes. */
async function threeProjects(w) {
	for (const name of NAMES) {
		const folder = join(w.root, name);
		mkdirSync(join(folder, ".git"), { recursive: true });
		await addFolderFromSearch(w, folder);
		await expect(w.page.locator("[data-project-welcome]")).toContainText(`Welcome to ${name}.`, { timeout: T });
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
		await send(w, `${name} chat`);
		await expect(said(w, `Reply ${name}.`)).toBeVisible({ timeout: T });
	}
	for (const name of NAMES) await expect(row(w, `${name} chat`)).toBeVisible({ timeout: T });
}

flow("the conversation is on screen while its project connects, and what is sent waits for it", { rules }, async (w) => {
	await threeProjects(w);
	await startHeld(w, ["gamma"]);
	await early(w);
	await expect(said(w, "Reply gamma.")).toBeVisible();
	assert.equal((await statuses(w)).gamma, "connecting");
	const id = await box(w).getAttribute("data-draft-owner");
	const from = w.model.requests.length;
	await box(w).fill("written early");
	await box(w).press("Enter");
	await expect(box(w)).toHaveValue("written early");
	assert.equal(w.model.requests.length, from);
	assert.equal((await statuses(w)).gamma, "connecting");
	await letConnect(w, "gamma");
	await opened(w);
	await expect(said(w, "Reply there.")).toBeVisible({ timeout: T });
	await expect(said(w, "Reply gamma.")).toHaveCount(1);
	await expect(box(w)).toHaveAttribute("data-draft-owner", id);
	const asked = w.model.requests.slice(from).filter((request) => historySeenBy(request, "written early").copies > 0);
	assert.equal(asked.length, 1);
	assert.equal(historySeenBy(asked[0], "gamma chat").copies, 1);
	await expect.poll(() => statuses(w), { timeout: T }).toEqual({ alpha: "ready", beta: "ready", gamma: "ready" });
});

flow("a tab closed or a project removed meanwhile does not come back", { rules, tabs: "shown" }, async (w) => {
	await threeProjects(w);
	const tab = () => w.page.getByRole("tab", { name: "gamma chat" });
	await startHeld(w, ["gamma"]);
	await early(w);
	await tab().click({ button: "middle" });
	await expect(tab()).toHaveCount(0, { timeout: T });
	await expect(said(w, "Reply gamma.")).toHaveCount(0);
	await letConnect(w, "gamma");
	await expect.poll(async () => (await statuses(w)).gamma, { timeout: T }).toBe("ready");
	await expect(tab()).toHaveCount(0);
	await expect(said(w, "Reply gamma.")).toHaveCount(0);

	await row(w, "gamma chat").click();
	await expect(said(w, "Reply gamma.")).toBeVisible({ timeout: T });
	await startHeld(w, ["gamma"]);
	await early(w);
	const removed = w.page.evaluate(async () => {
		const { id } = (await window.namzu.projects()).find((item) => item.name === "gamma");
		await window.namzu.removeProject(id);
	});
	await letConnect(w, "gamma");
	await removed;
	await expect(tab()).toHaveCount(0, { timeout: T });
	await expect(said(w, "Reply gamma.")).toHaveCount(0);
	await expect(row(w, "gamma chat")).toHaveCount(0);
	assert.deepEqual(Object.keys(await statuses(w)).sort(), ["alpha", "beta"]);
});

flow(
	"a picture and a cut message wait for the opening, and say nothing untrue before it",
	{
		rules: [{ match: /picture chat/, steps: [{ text: `${"A long reply. ".repeat(2500)}The end of it.` }] }],
		files: { "sky.png": Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") },
	},
	async (w) => {
		await openProject(w);
		await w.app.evaluate((_electron, path) => {
			globalThis.__e2eDialog.open = [path];
		}, join(w.project, "sky.png"));
		await w.page.getByRole("button", { name: "Add", exact: true }).click();
		await w.page.getByRole("menuitem", { name: /Add files or photos/ }).click();
		await expect(w.page.getByText("sky.png").first()).toBeAttached({ timeout: T });
		await send(w, "picture chat");
		await expect(transcript(w)).toContainText("The end of it.", { timeout: T });
		const name = basename(w.project);
		const sent = () => transcript(w).locator(".attachment-item");
		const height = async () => (await sent().boundingBox()).height;
		const whole = () => transcript(w).getByRole("button", { name: "Show the whole message" });

		await startHeld(w, [name]);
		await early(w);
		await expect(sent()).toHaveAttribute("data-attachment-state", "pending");
		const before = await height();
		await whole().click();
		await expect(whole()).toBeEnabled();
		await expect(transcript(w).getByRole("alert")).toHaveCount(0);
		await letConnect(w, name);
		await opened(w);
		await expect(transcript(w).getByRole("button", { name: "Preview sky.png" })).toBeVisible({ timeout: T });
		assert.equal(await height(), before);
		await expect(transcript(w).getByRole("alert")).toHaveCount(0);
		await whole().click();
		await expect(transcript(w)).toContainText("The end of it.", { timeout: T });
	},
);

/** Starts again with every engine held: the words are there before, and once after. */
async function toldAndOpened(w, words, panes = 1) {
	const names = (await projects(w)).map((item) => basename(item.path));
	await startHeld(w, names);
	await early(w, panes);
	for (const line of words) await expect(said(w, line)).toBeVisible();
	for (const name of names) await letConnect(w, name);
	await opened(w, panes);
	for (const line of words) await expect(said(w, line)).toHaveCount(1);
}

test("a worktree, a chat without a project, a reply cut off, another engine and two panes", { timeout: 600000 }, async () => {
	const pathPrefix = mkdtempSync(join(tmpdir(), "namzu-e2e-bin-"));
	// A `codex` that answers every message with the same words.
	writeFileSync(
		join(pathPrefix, "codex"),
		`#!/usr/bin/env node
if (process.argv[2] === "--version") { console.log("codex-cli 0.0.0-fake"); process.exit(0); }
if (process.argv[2] !== "app-server") process.exit(2);
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
const model = { id: "fake-sol", model: "fake-sol", displayName: "Fake sol", isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: "medium" }], defaultReasoningEffort: "medium" };
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
	const { id, method, params } = JSON.parse(line);
	if (id === undefined) return;
	if (method === "initialize") send({ id, result: { userAgent: "fake", codexHome: "/tmp" } });
	else if (method === "account/read") send({ id, result: { account: { type: "chatgpt" }, requiresOpenaiAuth: true } });
	else if (method === "model/list") send({ id, result: { data: [model], nextCursor: null } });
	else if (method === "thread/start") send({ id, result: { model: params.model, thread: { id: "fake-thread", cwd: params.cwd, status: { type: "idle" } } } });
	else if (method === "turn/start") {
		const turn = { id: "fake-turn", status: "completed" };
		const at = { threadId: params.threadId, turnId: turn.id };
		send({ method: "item/completed", params: { ...at, item: { type: "agentMessage", id: "fake-answer", text: "Reply of another engine.", phase: "final_answer" } } });
		send({ method: "turn/completed", params: { threadId: params.threadId, turn } });
		send({ id, result: { turn } });
	} else send({ id, result: {} });
}).on("close", () => process.exit(0));
`,
	);
	chmodSync(join(pathPrefix, "codex"), 0o755);
	const w = await createWorld({
		tabs: "shown",
		mainPreload: HOLD,
		pathPrefix,
		rules: [
			{ match: /worktree chat/, steps: [{ text: "Reply from the worktree." }] },
			{ match: /loose chat/, steps: [{ text: "Reply without a project." }] },
			{ match: /cut off chat/, steps: [{ hold: "reply", text: "Never said." }] },
		],
		seed: ({ project }) => {
			const git = (...args) => execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", ...args], { cwd: project });
			git("init", "-q", "-b", "main");
			git("add", "namzu.config.json");
			git("commit", "-q", "-m", "start");
		},
	});
	const home = async () => {
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
	};
	let failed = true;
	try {
		await launch(w);
		await openProject(w);

		await home();
		await w.page.getByRole("checkbox", { name: "Worktree" }).check();
		await send(w, "worktree chat");
		await expect(said(w, "Reply from the worktree.")).toBeVisible({ timeout: T });
		const beside = await box(w).getAttribute("data-draft-owner");
		await toldAndOpened(w, ["worktree chat", "Reply from the worktree."]);

		await home();
		await send(w, "cut off chat");
		await expect.poll(() => w.model.requests.some((request) => historySeenBy(request, "cut off chat").copies > 0), { timeout: T }).toBe(true);
		await toldAndOpened(w, ["cut off chat"]);

		await home();
		await w.page.getByRole("button", { name: /^Model[:,]/ }).click();
		await openEngineView(w.page);
		await w.page.getByRole("radio", { name: /Codex CLI/ }).click();
		await expect(w.page.getByRole("button", { name: /Fake sol/i }).first()).toBeVisible({ timeout: T });
		await w.page.keyboard.press("Escape");
		await send(w, "other engine chat");
		await expect(said(w, "Reply of another engine.")).toBeVisible({ timeout: T });
		await toldAndOpened(w, ["other engine chat", "Reply of another engine."]);

		await home();
		await w.page.getByRole("checkbox", { name: "Worktree" }).uncheck();
		await w.page.locator(".composer-project-text").first().click();
		await w.page.getByRole("button", { name: /Don’t work in a project/ }).click();
		await send(w, "loose chat");
		await expect(said(w, "Reply without a project.")).toBeVisible({ timeout: T });
		await toldAndOpened(w, ["loose chat", "Reply without a project."]);

		// Side by side with a conversation of the project: each engine tells its own.
		await w.page.evaluate(async (tabId) => {
			const { layout, windowId } = await window.namzu.workspace();
			const group = layout.windows.find((item) => item.id === windowId).root;
			await window.namzu.workspaceAction({
				kind: "move",
				tabId,
				sourceGroupId: group.id,
				targetWindowId: windowId,
				targetGroupId: group.id,
				position: "right",
			});
		}, beside);
		await opened(w, 2);
		await toldAndOpened(w, ["Reply without a project.", "Reply from the worktree."], 2);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
		rmSync(pathPrefix, { recursive: true, force: true });
	}
});
