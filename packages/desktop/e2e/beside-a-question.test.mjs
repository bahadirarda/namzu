// What waits beside a running reply, in the real app: a question the reply did not stop for, a task
// it offered, and the box for a command's password. Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/beside-a-question.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;

function flow(name, options, body, extra = {}) {
	test(name, { timeout: 240000, ...extra }, async () => {
		const world = await createWorld(options);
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

const textOf = (content) =>
	typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("");
/** What the person said, as the model received it, request by request. */
const userWords = (request) =>
	(request.messages ?? []).filter((message) => message.role === "user").map((message) => textOf(message.content));
const askedWith = (w, words) => w.model.requests.some((request) => userWords(request).some((text) => text.includes(words)));
const results = (w) =>
	w.model.requests.flatMap((request) =>
		(request.messages ?? []).filter((message) => message.role === "tool").map((message) => textOf(message.content)),
	);

const question = (w) => w.page.getByRole("region", { name: "A question from Namzu" });
const suggestion = (w) => w.page.getByRole("complementary", { name: "Suggested task" });
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });

const PROMPT = "In parser.ts, keep the time zone when a date is read.";
const BESIDE = {
	match: /build the report/i,
	steps: [
		{
			tool: "ask_user_question_async",
			args: { questions: [{ title: "Which audience is this for?", options: ["Board", "Engineers"] }] },
		},
		{ tool: "suggest_task", args: { title: "Fix the date parser", tldr: "It drops the time zone.", prompt: PROMPT } },
		{ text: "The report is drafted; tell me the audience when you can." },
	],
};

flow(
	"a question and a suggested task wait beside the reply, and neither stops it",
	{
		model: "gpt-6-luna",
		models: ["gpt-6-luna"],
		rules: [
			BESIDE,
			{ match: /time zone when a date is read/i, steps: [{ text: "Fixed the parser." }] },
			{ match: /> Which audience/, steps: [{ text: "Written for them." }] },
		],
	},
	async (w) => {
		await send(w, "Please build the report");
		// The reply goes on past both and ends with nobody having answered.
		await expect(w.page.getByText("The report is drafted").first()).toBeVisible({ timeout: T });
		await expect(question(w)).toBeVisible();
		await expect(question(w)).toContainText("Which audience is this for?");
		await expect(question(w).getByRole("radio", { checked: true })).toHaveCount(0);
		await expect(question(w).getByRole("button", { name: "Send", exact: true })).toBeDisabled();
		await expect(box(w)).toBeEnabled();
		await expect(suggestion(w)).toContainText("Fix the date parser");
		// A folder with no commit offers no worktree.
		await expect(suggestion(w).getByRole("button", { name: "Start in a worktree" })).toHaveCount(0);

		// Both are drawn from the conversation, so a reloaded window has them again.
		await w.page.reload();
		await w.page.waitForLoadState("domcontentloaded");
		await expect(question(w)).toBeVisible({ timeout: T });
		await expect(suggestion(w)).toBeVisible({ timeout: T });

		// Started behind the conversation on screen, which stays where it is.
		assert.equal(askedWith(w, PROMPT), false, "nothing starts by itself");
		await suggestion(w).getByRole("button", { name: "Start in this folder" }).click();
		await expect.poll(() => askedWith(w, PROMPT), { timeout: T }).toBe(true);
		await expect(suggestion(w)).toHaveCount(0);
		await expect(w.page.getByText("The report is drafted").first()).toBeVisible();
		await expect(w.page.getByText("Fixed the parser.")).toHaveCount(0);

		await question(w).getByRole("radio", { name: /Engineers/ }).click();
		await question(w).getByRole("button", { name: "Send", exact: true }).click();
		await expect(w.page.getByText("Written for them.").first()).toBeVisible({ timeout: T });
		await expect(question(w)).toHaveCount(0);
		const answer = "> Which audience is this for?\nEngineers";
		// The host adds messages of its own after the person's, so every one of the latest request is read.
		const latest = userWords(w.model.requests.at(-1)).join("\n");
		assert.equal(latest.split(answer).length - 1, 1, "the answer is sent once, as the person's own message");

		// Neither comes back.
		await w.page.reload();
		await w.page.waitForLoadState("domcontentloaded");
		await expect(w.page.getByText("Written for them.").first()).toBeVisible({ timeout: T });
		await expect(question(w)).toHaveCount(0);
		await expect(suggestion(w)).toHaveCount(0);
	},
);

flow(
	"an answer the app turns away stays in its card and is not put in the box as well",
	{
		model: "gpt-6-luna",
		models: ["gpt-6-luna"],
		rules: [
			{
				match: /build the summary/i,
				steps: [
					{ tool: "ask_user_question_async", args: { questions: [{ title: "Anything to add?" }] } },
					{ text: "The summary is drafted." },
				],
			},
		],
	},
	async (w) => {
		await send(w, "Please build the summary");
		await expect(w.page.getByText("The summary is drafted").first()).toBeVisible({ timeout: T });
		// Longer than a message may be, so the app refuses to take it.
		const answer = "x".repeat(50_001);
		const field = question(w).getByRole("textbox");
		await field.fill(answer);
		await question(w).getByRole("button", { name: "Send", exact: true }).click();
		// Said by the message box, not as a card inside the conversation.
		await expect(w.page.locator(".toast-root").filter({ hasText: "under 50,000 characters" })).toBeVisible({
			timeout: T,
		});
		await expect(question(w).getByRole("textbox")).toHaveValue(answer);
		await expect(box(w)).toHaveValue("");
	},
);

const PASSPHRASE = "open sesame 7c1f";

/** One look at every file under a folder, for those that hold the text. */
function lookForText(folder, text) {
	const found = [];
	for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
		if (!entry.isFile()) continue;
		const path = join(entry.parentPath, entry.name);
		if (path.includes(join("app", "node_modules"))) continue;
		if (readFileSync(path).includes(text)) found.push(path);
	}
	return found;
}

/**
 * Every file under a folder that holds the text, but the key files themselves. The app saves a file
 * under another name first and then renames it, so one that was listed may be gone when it is read,
 * and what it held may be in a file already passed: then the whole folder is looked through again.
 */
function holding(folder, text) {
	for (;;) {
		try {
			return lookForText(folder, text);
		} catch (error) {
			if (error.code !== "ENOENT") throw error;
		}
	}
}

flow(
	"a command's passphrase is typed into a hidden box and reaches the command alone",
	{
		rules: [
			{
				match: /read the key/i,
				steps: [{ tool: "bash", args: { command: "ssh-keygen -y -f signing-key" } }, { text: "Read the key." }],
			},
		],
		seed: (w) =>
			execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", PASSPHRASE, "-C", "e2e", "-f", join(w.project, "signing-key")]),
	},
	async (w) => {
		await send(w, "Please read the key");
		await w.page
			.getByRole("region", { name: "Permission to act" })
			.getByRole("button", { name: "Allow once", exact: true })
			.click({ timeout: T });
		const secret = w.page.getByRole("region", { name: "ssh-keygen asks for a password" });
		await expect(secret).toBeVisible({ timeout: T });
		const field = secret.locator("input[type=password]");
		await expect(field).toBeVisible();
		assert.equal(await field.evaluate((node) => node === node.ownerDocument.activeElement), false, "the box takes no focus");

		// A window loaded while the command waits is told again.
		await w.page.reload();
		await w.page.waitForLoadState("domcontentloaded");
		await expect(secret).toBeVisible({ timeout: T });

		await field.fill(PASSPHRASE);
		await secret.getByRole("button", { name: "OK", exact: true }).click();
		await expect(w.page.getByText("Read the key.").first()).toBeVisible({ timeout: T });
		await expect(secret).toHaveCount(0);
		await expect.poll(() => results(w).some((result) => result.includes("ssh-ed25519 ")), { timeout: T }).toBe(true);
		assert.equal(JSON.stringify(w.model.requests).includes(PASSPHRASE), false, "no model request carries it");
		assert.equal((await w.page.content()).includes(PASSPHRASE), false, "the page does not carry it");
		assert.deepEqual(holding(w.root, PASSPHRASE), [], "no file holds it");
	},
	// The helper is not offered on Windows.
	{ skip: process.platform === "win32" },
);

flow(
	"cards above the box stay in a small window, and Escape pressed there cancels the password",
	{
		model: "gpt-6-luna",
		models: ["gpt-6-luna"],
		rules: [
			{
				match: /check the key/i,
				steps: [
					{
						tool: "ask_user_question_async",
						args: {
							questions: [
								{ title: "Which audience is this for?", options: ["Board", "Engineers", "Customers", "Everyone"] },
							],
						},
					},
					{ tool: "bash", args: { command: "ssh-keygen -y -f signing-key" } },
					{ text: "The key was not read." },
				],
			},
		],
		seed: (w) =>
			execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", PASSPHRASE, "-C", "e2e", "-f", join(w.project, "signing-key")]),
	},
	async (w) => {
		await send(w, "Please check the key");
		await w.page
			.getByRole("region", { name: "Permission to act" })
			.getByRole("button", { name: "Allow once", exact: true })
			.click({ timeout: T });
		const secret = w.page.getByRole("region", { name: "ssh-keygen asks for a password" });
		await expect(secret).toBeVisible({ timeout: T });
		await expect(question(w)).toBeVisible();

		await w.app.evaluate(({ BrowserWindow }) => {
			for (const window of BrowserWindow.getAllWindows()) window.setContentSize(900, 600);
		});
		await expect.poll(() => w.page.evaluate(() => window.innerWidth)).toBe(900);
		await box(w).fill(Array.from({ length: 25 }, (_, line) => `line ${line + 1}`).join("\n"));
		// Nothing above the box starts above the conversation, so nothing is out of reach.
		const spare = () =>
			w.page.evaluate(() => {
				const stack = document.querySelector("[data-chat-composer-stack]");
				const stage = document.querySelector("[data-chat-composer-overlay]");
				return stack.getBoundingClientRect().top - stage.getBoundingClientRect().top;
			});
		await expect.poll(spare, { timeout: T }).toBeGreaterThanOrEqual(0);
		await expect(question(w).getByText("Which audience is this for?")).toBeInViewport({ ratio: 1 });
		// What does not fit is scrolled to, down to the password box.
		await secret.getByRole("button", { name: "Cancel" }).scrollIntoViewIfNeeded();
		await expect(secret.getByRole("button", { name: "Cancel" })).toBeInViewport({ ratio: 1 });
		await expect.poll(spare, { timeout: T }).toBeGreaterThanOrEqual(0);

		// The question above has no answer to the key, so it goes to the password box below it.
		await box(w).fill("");
		await box(w).press("Escape");
		await expect(secret).toHaveCount(0);
		await expect(w.page.getByText("The key was not read.").first()).toBeVisible({ timeout: T });
		await expect(question(w)).toBeVisible();
	},
);
