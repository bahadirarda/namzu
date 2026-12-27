// "Set it up for me": the first computer-use offer and Settings, Models, Decision model hand the install
// to a new conversation. Real Electron, real CLI host, a scripted model, a stand-in computer, a stand-in
// nvidia-smi, and a stand-in Ollama that is started only later, after the click. Nothing is installed.
// The flow: the card and the Settings row show the button; the click opens a conversation titled "Set up
// the local decision model" whose first message is the prepared one, in ask-first mode although the
// person's own mode is Full access; the engine read then changes (the server comes up with Kev 4B) and
// the card says Ready. Pictures go to SETUP_SHOTS when it is set.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/setup-chat.test.mjs
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { totalmem } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, rested, send } from "./harness.mjs";

const SHOTS = process.env.SETUP_SHOTS;
const OLLAMA_PORT = 11434;
const T = 60000;

// What the machine check finds and says. On an Apple silicon Mac it reads the computer's own shared memory
// and never asks nvidia-smi; elsewhere the stand-in card below is what it finds.
const MACHINE =
	process.platform === "darwin" && process.arch === "arm64"
		? `Apple silicon, ${Math.round(totalmem() / 1024 ** 3)} GB shared memory`
		: "NVIDIA GeForce RTX 3090, 24 GB";

/** Whether something already answers on the port a model server would take. */
const portInUse = () =>
	new Promise((resolve) => {
		const socket = connect(OLLAMA_PORT, "127.0.0.1");
		socket.once("connect", () => {
			socket.destroy();
			resolve(true);
		});
		socket.once("error", () => resolve(false));
	});

/** A server that answers like Ollama holding Kev 4B, and like a chat server with no probabilities. */
async function startFakeOllama() {
	const server = createServer((req, res) => {
		req.resume();
		req.on("end", () => {
			const json = (status, value) => {
				res.writeHead(status, { "content-type": "application/json" });
				res.end(JSON.stringify(value));
			};
			if (req.url === "/api/tags") return json(200, { models: [{ name: "kev:4b-q4_K_M", size: 2700000000 }] });
			if (req.url === "/v1/chat/completions")
				return json(200, { choices: [{ message: { role: "assistant", content: '{"answer":"yes"}' } }] });
			return json(404, { error: "not found" });
		});
	});
	await new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(OLLAMA_PORT, "127.0.0.1", () => resolve(undefined));
	});
	return () =>
		new Promise((resolve) => {
			server.close(() => resolve());
			server.closeAllConnections();
		});
}

async function resize(world, width, height) {
	await world.app.evaluate(
		({ BrowserWindow }, size) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(size.width, size.height);
		},
		{ width, height },
	);
	await expect.poll(() => world.page.evaluate(() => window.innerWidth)).toBe(width);
}

async function theme(world, mode) {
	await world.page.evaluate((value) => {
		localStorage.setItem("namzu.appearance", value);
		window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: value }));
	}, mode);
	if (mode === "light") await expect(world.page.locator("html")).not.toHaveClass(/dark/);
	else await expect(world.page.locator("html")).toHaveClass(/dark/);
}

/** Nothing inside the element reaches past its own right edge, and it fits the window. */
async function overflowing(page, selector) {
	return page.evaluate((sel) => {
		const root = document.querySelector(sel);
		if (!root) return [`no ${sel}`];
		const box = root.getBoundingClientRect();
		const edge = box.right + 1;
		const out = [...root.querySelectorAll("*")]
			.filter((el) => el.getBoundingClientRect().right > edge)
			.map((el) => `${el.tagName.toLowerCase()}.${el.className}`);
		if (box.right > window.innerWidth) out.push("past the window");
		return out;
	}, selector);
}

/** The picture at 1280 and 640 wide, dark and light, with the layout checked at every size. */
async function shots(world, name, selector) {
	const { page } = world;
	for (const [width, height, panel] of [
		[1280, 820, "dock"],
		[640, 720, "card"],
	]) {
		await resize(world, width, height);
		await rested(world, panel);
		for (const mode of ["dark", "light"]) {
			await theme(world, mode);
			assert.deepEqual(await overflowing(page, selector), [], `${name} at ${width} (${mode}) overflows`);
			if (!SHOTS) continue;
			mkdirSync(SHOTS, { recursive: true });
			await page.evaluate(async (sel) => {
				document.querySelector(sel)?.scrollIntoView({ block: "center" });
				await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			}, selector);
			await page.screenshot({ path: join(SHOTS, `${name}-${width}-${mode}.png`) });
		}
	}
	await theme(world, "dark");
	await resize(world, 1280, 820);
}

test("Set it up for me opens an ask-first conversation with the prepared message and notices the model", { timeout: 360000 }, async (t) => {
	if (await portInUse()) {
		t.skip(`port ${OLLAMA_PORT} is in use on this machine, so the stand-in server cannot take it`);
		return;
	}
	let world;
	let closeOllama;
	let failed = true;
	try {
		world = await createWorld({
			providers: [{ id: "anthropic", model: "claude-sonnet-5-5" }],
			messagesRules: [
				{
					match: /list the windows/i,
					steps: [
						{ tool: "search_tools", args: { query: "select:computer_use" } },
						{ tool: "computer_use", args: { type: "list_windows" } },
						{ tool: "computer_use", args: { type: "screenshot", window_id: "0x4a00007" } },
						{ text: "Listed the windows." },
					],
				},
				{
					match: /Set up a small local model/,
					steps: [{ text: "I will check for a model server first and show you every command before I run it." }],
				},
			],
			seed: (ctx) => {
				// Full access is the person's own mode here: the setup conversation must still ask first.
				writeFileSync(
					join(ctx.home, "config.yaml"),
					"network:\n  enabled: false\ncomputerUse:\n  enabled: true\npermissions:\n  allowBypassMode: true\n",
				);
				// A stand-in nvidia-smi: a 24 GB card, found first on PATH.
				const bin = join(ctx.root, "bin");
				mkdirSync(bin, { recursive: true });
				writeFileSync(join(bin, "nvidia-smi"), "#!/bin/sh\necho 'NVIDIA GeForce RTX 3090, 24576'\n");
				chmodSync(join(bin, "nvidia-smi"), 0o755);
				ctx.pathPrefix = bin;
			},
		});
		world.log = join(world.root, "clicks.jsonl");
		world.env = { NAMZU_E2E_BROWSER_COMPUTER: "1", NAMZU_E2E_BROWSER_LOG: world.log };
		await launch(world);
		await openProject(world);
		const { page } = world;
		const card = page.getByRole("region", { name: "Faster decision model" });

		// Full access for this conversation: the person's own choice, far from ask-first.
		await page.getByRole("button", { name: /^Permissions/ }).click();
		await page.getByRole("menuitemradio", { name: /Full access/ }).click();
		await page
			.getByRole("alertdialog", { name: "Allow Namzu full access?" })
			.getByRole("button", { name: "Enable full access" })
			.click();
		await expect(page.getByRole("button", { name: /Permissions: Full access/ })).toBeVisible({ timeout: T });

		// Settings, Models, Decision model: the button is there while no server is found, with its hint.
		await page.getByRole("button", { name: "Settings", exact: true }).click();
		await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Models", exact: true }).click();
		const row = page.locator("#setting-decision-setup");
		await expect(row.getByRole("button", { name: "Set it up for me" })).toBeVisible({ timeout: T });
		await expect(row).toContainText("Namzu opens a conversation and does the install with you, step by step.");
		await shots(world, "settings-button", "#setting-decision-setup");
		await page.getByRole("button", { name: "Close settings" }).click();

		await send(world, "Please list the windows");
		await expect(page.getByText("Listed the windows.").first()).toBeVisible({ timeout: T });

		// The first computer-use offer carries the new choice beside the usual three.
		await expect(card).toContainText("Computer use can be quicker", { timeout: T });
		for (const name of ["Yes, check this computer", "Set it up for me", "Not now", "Don't ask again"])
			await expect(card.getByRole("button", { name })).toBeVisible();
		await shots(world, "card-button", '[data-testid="decision-offer-card"]');

		// The click opens a new conversation, titled, with the prepared message sent.
		await card.getByRole("button", { name: "Set it up for me" }).click();
		const conversation = page.locator("[data-thread-item]", { hasText: "Set up the local decision model" });
		await expect(conversation.first()).toBeVisible({ timeout: T });
		const prepared = page.getByText("Set up a small local model for Namzu's decision helper on this computer.");
		await expect(prepared.first()).toBeVisible({ timeout: T });
		await expect(page.getByText("ask me before every command that installs or changes something").first()).toBeVisible();
		await expect(page.getByText(MACHINE).first()).toBeVisible();
		// Ask first, though the person's own mode was Full access, and nothing was added to an allowlist.
		await expect(page.getByRole("button", { name: /Permissions: Ask first/ })).toBeVisible({ timeout: T });
		await expect(page.getByText("I will check for a model server first").first()).toBeVisible({ timeout: T });
		const rules = join(world.project, ".namzu");
		for (const file of ["settings.local.json", "settings.json"]) {
			try {
				const text = readFileSync(join(rules, file), "utf8");
				assert.doesNotMatch(text, /allow/i, `${file} gained an allow rule`);
			} catch (error) {
				if (error.code !== "ENOENT") throw error;
			}
		}

		// The card is now the job's own: working, with Open the conversation and Check it.
		await expect(card).toContainText("Setting up in a conversation…");
		await expect(card.getByRole("button", { name: "Open the conversation" })).toBeVisible();
		await expect(card.getByRole("button", { name: "Check it" })).toBeVisible();
		// The picture is of the whole window: the opened conversation with the card above its message box.
		await shots(world, "conversation-opened", '[data-testid="decision-offer-card"]');

		// Check it with no server: still waiting, nothing connected.
		await card.getByRole("button", { name: "Check it" }).click();
		await expect(card).toContainText("Setting up in a conversation…");
		assert.doesNotMatch(readFileSync(join(world.home, "config.yaml"), "utf8"), /provider: local/);

		// The engine's read changes: the server comes up holding Kev 4B. Namzu notices, connects, tests.
		closeOllama = await startFakeOllama();
		await expect(card.getByTestId("setup-chat-line")).toContainText("Kev 4B", { timeout: 40000 });
		const line = await card.getByTestId("setup-chat-line").innerText();
		assert.match(line, /^Kev 4B is connected\. It answers, but gives no probabilities|^Ready: Kev 4B on this computer/);
		assert.match(readFileSync(join(world.home, "config.yaml"), "utf8"), /provider: local/);
		await shots(world, "card-ready", '[data-testid="decision-offer-card"]');
		assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		try {
			if (world) await dispose(world, { failed });
		} finally {
			await closeOllama?.();
		}
	}
});
