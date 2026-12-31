// A person who went elsewhere while a conversation was being made is not pulled back to it: the one
// made waits as a tab, and the message goes to it once. A person who stayed is taken to it.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/made-elsewhere.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openEngineView, openProjectHome, relaunch, send } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const T = 60000;
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const row = (w, title) => w.page.locator("nav.conversations li[data-thread-item]", { hasText: title });
const tab = (w, title) => w.page.getByRole("tab", { name: title });
/** In the transcript alone: a row under the resting pointer shows the same words in its card. */
const said = (w, words) => w.page.locator("[data-transcript-turn]").getByText(words, { exact: true });
const rules = [
	{ match: /alpha question/, steps: [{ text: "alpha answer" }] },
	{ match: /beta question/, steps: [{ text: "beta answer" }] },
];

/** The next conversation asked of main is not made before `__make()`. */
const holdMaking = (w) =>
	w.app.evaluate(({ ipcMain }) => {
		const channel = "namzu:newConversation";
		const answer = ipcMain._invokeHandlers.get(channel);
		const held = new Promise((done) => {
			globalThis.__make = done;
		});
		globalThis.__asked = 0;
		ipcMain._invokeHandlers.set(channel, async (...args) => {
			globalThis.__asked++;
			await held;
			ipcMain._invokeHandlers.set(channel, answer);
			return answer(...args);
		});
	});
const asked = (w) => w.app.evaluate(() => globalThis.__asked);
const make = (w) => w.app.evaluate(() => globalThis.__make());

/** A project with one conversation, then a start on the home screen, which has none. */
async function atHome(w) {
	await launch(w);
	await openProjectHome(w);
	await send(w, "alpha question");
	await expect(said(w, "alpha answer")).toBeVisible({ timeout: T });
	await w.page.evaluate(() => window.namzu.setSettings({ startup: "home" }));
	await relaunch(w);
	await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
	await expect(row(w, "alpha question")).toBeVisible({ timeout: T });
	await expect(box(w)).toBeEnabled({ timeout: T });
}

async function flow(name, seed, body) {
	test(name, { timeout: 300000 }, async () => {
		const w = await createWorld({ rules, seed });
		let failed = true;
		try {
			await atHome(w);
			await body(w);
			assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(w, { failed });
		}
	});
}

const repository = ({ project }) => {
	const git = (...args) => execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", ...args], { cwd: project });
	git("init", "-q", "-b", "main");
	git("add", "namzu.config.json");
	git("commit", "-q", "-m", "start");
};

for (const worktree of [false, true]) {
	const where = worktree ? ", its worktree with it" : "";
	flow(`another conversation pressed while the first message's is made stays in front${where}`, worktree ? repository : undefined, async (w) => {
		if (worktree) await w.page.getByRole("checkbox", { name: "Worktree" }).check();
		await holdMaking(w);
		await send(w, "beta question");
		await expect.poll(() => asked(w), { timeout: T }).toBe(1);
		await row(w, "alpha question").click();
		await expect(said(w, "alpha answer")).toBeVisible({ timeout: T });
		await make(w);
		// The message is sent: its conversation is listed under its words and answered.
		await expect(row(w, "beta question")).toHaveCount(1, { timeout: T });
		await expect.poll(() => w.model.requests.filter((request) => JSON.stringify(request).includes("beta question")).length, { timeout: T }).toBeGreaterThan(0);
		await expect(tab(w, "beta question")).toBeVisible({ timeout: T });
		await expect(tab(w, "alpha question")).toHaveAttribute("aria-selected", "true");
		await expect(said(w, "alpha answer")).toBeVisible();
		await expect(said(w, "beta answer")).toHaveCount(0);
		await row(w, "beta question").click();
		await expect(said(w, "beta answer")).toBeVisible({ timeout: T });
		await expect(w.page.locator("[data-message-role=\"user\"]").filter({ hasText: "beta question" })).toHaveCount(1);
	});
}

flow("a person who stayed is taken to the conversation made for the first message", undefined, async (w) => {
	await holdMaking(w);
	await send(w, "beta question");
	await expect.poll(() => asked(w), { timeout: T }).toBe(1);
	await make(w);
	await expect(said(w, "beta answer")).toBeVisible({ timeout: T });
	await expect(tab(w, "beta question")).toHaveAttribute("aria-selected", "true");
	await expect(box(w)).toBeEnabled({ timeout: T });
});

/** Opening a tab is not answered before `__move()`: what the window does meanwhile is seen. */
const holdMove = (w) =>
	w.app.evaluate(({ ipcMain }) => {
		const channel = "namzu:workspaceAction";
		const answer = ipcMain._invokeHandlers.get(channel);
		const held = new Promise((done) => {
			globalThis.__move = done;
		});
		globalThis.__moves = 0;
		ipcMain._invokeHandlers.set(channel, async (event, action, ...rest) => {
			if (action?.kind === "open") {
				globalThis.__moves++;
				await held;
			}
			return answer(event, action, ...rest);
		});
	});
const moving = (w) => expect.poll(() => w.app.evaluate(() => globalThis.__moves), { timeout: T }).toBe(1);
const move = (w) => w.app.evaluate(() => globalThis.__move());
/** The window has drawn, and has had the answers to whatever it asked because of that. */
const settled = (w) =>
	w.page.evaluate(async () => {
		for (let turn = 0; turn < 10; turn++) {
			await window.namzu.projects();
			await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
		}
	});
const ownerOf = (w) => box(w).getAttribute("data-draft-owner");
const savedWords = (w, owner) => w.page.evaluate((id) => window.namzu.draft(id), owner);

flow("what is typed on the home screen while its conversation comes to the front goes along", undefined, async (w) => {
	await holdMove(w);
	const home = await ownerOf(w);
	await box(w).fill("beta question");
	await box(w).press("Enter");
	await moving(w);
	await settled(w);
	await expect(box(w)).toBeEnabled();
	await expect(box(w)).toBeFocused();
	await w.page.keyboard.type("next words");
	await move(w);
	await expect(said(w, "beta answer")).toBeVisible({ timeout: T });
	await expect(tab(w, "beta question")).toHaveAttribute("aria-selected", "true");
	await expect(box(w)).toHaveValue("next words");
	assert.notEqual(await ownerOf(w), home);
	await expect.poll(() => savedWords(w, home), { timeout: T }).toBe("");
});

/** A `codex` that answers `app-server` as far as choosing it needs: who is signed in and its models. */
const FAKE_CODEX = `#!/usr/bin/env node
const readline = require("node:readline");
if (process.argv[2] === "--version") { console.log("codex-cli 0.0.0-fake"); process.exit(0); }
if (process.argv[2] !== "app-server") process.exit(2);
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
const efforts = [{ reasoningEffort: "medium" }];
const models = [{ id: "fake-sol", model: "fake-sol", displayName: "Fake Sol", isDefault: true, supportedReasoningEfforts: efforts, defaultReasoningEffort: "medium" }];
readline.createInterface({ input: process.stdin }).on("line", (line) => {
	const frame = JSON.parse(line);
	if (frame.id === undefined) return;
	if (frame.method === "initialize") send({ id: frame.id, result: { userAgent: "fake", codexHome: process.cwd() } });
	else if (frame.method === "account/read") send({ id: frame.id, result: { account: { type: "chatgpt" }, requiresOpenaiAuth: true } });
	else if (frame.method === "model/list") send({ id: frame.id, result: { data: models, nextCursor: null } });
	else send({ id: frame.id, result: {} });
}).on("close", () => process.exit(0));
`;

/** Counts the engine choices main has answered, so a flow does not end with one still under way. */
const watchChoice = (w) =>
	w.app.evaluate(({ ipcMain }) => {
		const channel = "namzu:selectHarness";
		const answer = ipcMain._invokeHandlers.get(channel);
		globalThis.__chosen = 0;
		ipcMain._invokeHandlers.set(channel, async (...args) => {
			try {
				return await answer(...args);
			} finally {
				globalThis.__chosen++;
			}
		});
	});

for (const leaves of [true, false]) {
	const name = leaves
		? "another conversation pressed while an engine choice makes one stays in front"
		: "a person who stayed is taken to the conversation an engine choice makes";
	test(name, { timeout: 300000 }, async () => {
		const pathPrefix = mkdtempSync(join(tmpdir(), "namzu-e2e-bin-"));
		writeFileSync(join(pathPrefix, "codex"), FAKE_CODEX);
		chmodSync(join(pathPrefix, "codex"), 0o755);
		const w = await createWorld({ rules, pathPrefix });
		let failed = true;
		try {
			await launch(w);
			await openProjectHome(w);
			await send(w, "alpha question");
			await expect(said(w, "alpha answer")).toBeVisible({ timeout: T });
			await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
			await send(w, "beta question");
			await expect(said(w, "beta answer")).toBeVisible({ timeout: T });
			await watchChoice(w);
			await holdMaking(w);
			// A conversation with a reply keeps its engine: choosing another one makes a conversation.
			await w.page.getByRole("button", { name: /^Model[:,]/ }).first().click();
			await openEngineView(w.page);
			await w.page.getByRole("radio", { name: /Codex CLI/ }).click();
			await expect.poll(() => asked(w), { timeout: T }).toBe(1);
			await w.page.keyboard.press("Escape");
			if (leaves) {
				await row(w, "alpha question").click();
				await expect(said(w, "alpha answer")).toBeVisible({ timeout: T });
			}
			await make(w);
			await expect(tab(w, "New conversation")).toBeVisible({ timeout: T });
			await expect.poll(() => w.app.evaluate(() => globalThis.__chosen), { timeout: T }).toBe(1);
			if (leaves) {
				await expect
					.poll(() => w.page.evaluate(async () => {
						const [project] = await window.namzu.projects();
						return (await window.namzu.conversations(project.id)).find((item) => item.title === "New conversation")?.harness;
					}), { timeout: T })
					.toBe("codex-cli");
				await expect(tab(w, "alpha question")).toHaveAttribute("aria-selected", "true");
				await expect(said(w, "alpha answer")).toBeVisible();
			} else {
				await expect(tab(w, "New conversation")).toHaveAttribute("aria-selected", "true");
				await expect(w.page.getByRole("button", { name: /Fake Sol/ }).first()).toBeVisible({ timeout: T });
				await expect(box(w)).toBeEnabled({ timeout: T });
			}
			assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(w, { failed });
			rmSync(pathPrefix, { recursive: true, force: true });
		}
	});
}

/** On the home screen, with words in the box and an older conversation's tab behind it: another engine is picked. */
function pickedAtHome(name, hold, body, allow = []) {
	test(name, { timeout: 300000 }, async () => {
		const pathPrefix = mkdtempSync(join(tmpdir(), "namzu-e2e-bin-"));
		writeFileSync(join(pathPrefix, "codex"), FAKE_CODEX);
		chmodSync(join(pathPrefix, "codex"), 0o755);
		const w = await createWorld({ rules, pathPrefix });
		let failed = true;
		try {
			await atHome(w);
			const home = await ownerOf(w);
			await box(w).fill("next words");
			await watchChoice(w);
			await hold(w);
			await w.page.getByRole("button", { name: /^Model[:,]/ }).first().click();
			await openEngineView(w.page);
			await w.page.getByRole("radio", { name: /Codex CLI/ }).click();
			await body(w, home);
			assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(w, { failed, allow: [...ALLOWED, ...allow] });
			rmSync(pathPrefix, { recursive: true, force: true });
		}
	});
}

pickedAtHome("an engine picked on the home screen takes its words along and opens no older conversation", holdMove, async (w, home) => {
	await moving(w);
	await settled(w);
	await expect(said(w, "alpha answer")).toHaveCount(0);
	assert.equal(await ownerOf(w), home);
	await move(w);
	await expect.poll(() => w.app.evaluate(() => globalThis.__chosen), { timeout: T }).toBe(1);
	await expect(tab(w, "New conversation")).toHaveAttribute("aria-selected", "true", { timeout: T });
	await expect(box(w)).toHaveValue("next words");
	await expect(box(w)).toBeEnabled({ timeout: T });
	const made = await ownerOf(w);
	assert.notEqual(made, home);
	await expect.poll(() => savedWords(w, made), { timeout: T }).toBe("next words");
	// No second copy is left for the next home screen.
	await expect.poll(() => savedWords(w, home), { timeout: T }).toBe("");
});

/** Main writes down every refusal it answers with. */
const REFUSED = { source: "main", pattern: /Error occurred in handler for 'namzu:workspaceAction': Error: That window is closing\./ };
/** The next tab asked for is refused, as while its window closes. */
const refuseMove = (w) =>
	w.app.evaluate(({ ipcMain }) => {
		const channel = "namzu:workspaceAction";
		const answer = ipcMain._invokeHandlers.get(channel);
		ipcMain._invokeHandlers.set(channel, async (event, action, ...rest) => {
			if (action?.kind !== "open") return answer(event, action, ...rest);
			ipcMain._invokeHandlers.set(channel, answer);
			throw new Error("That window is closing.");
		});
	});

pickedAtHome("an engine picked on the home screen whose tab is refused leaves a box that can be used", refuseMove, async (w, home) => {
	// The home gave way, so the conversation in front shows; the words wait where they were written.
	await expect(said(w, "alpha answer")).toBeVisible({ timeout: T });
	await expect(box(w)).toBeEnabled({ timeout: T });
	assert.equal(await savedWords(w, home), "next words");
}, [REFUSED]);

test("another conversation pressed while a new Pal's first one is made stays in front", { timeout: 300000 }, async () => {
	const w = await createWorld({ rules });
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await send(w, "alpha question");
		await expect(said(w, "alpha answer")).toBeVisible({ timeout: T });
		const { page } = w;
		await expect(async () => {
			await page.getByRole("button", { name: "Create your first Pal" }).click({ timeout: 2000 });
			await expect(page.getByRole("region", { name: "Meet your Pal" })).toBeVisible({ timeout: 2000 });
		}).toPass({ timeout: T });
		await page.getByRole("button", { name: "Customize your Pal" }).click();
		const customize = page.getByRole("dialog", { name: "Customize your Pal" });
		await customize.getByRole("textbox", { name: "Pal name" }).fill("Kiro");
		await holdMaking(w);
		await customize.getByRole("textbox", { name: "Pal name" }).press("Enter");
		await expect.poll(() => asked(w), { timeout: T }).toBe(1);
		await row(w, "alpha question").click();
		await expect(said(w, "alpha answer")).toBeVisible({ timeout: T });
		await make(w);
		await expect(tab(w, "Kiro")).toBeVisible({ timeout: T });
		await expect(tab(w, "alpha question")).toHaveAttribute("aria-selected", "true");
		await expect(said(w, "alpha answer")).toBeVisible();
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
