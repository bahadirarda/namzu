// The first computer-use step with no decision model: a card above the message box offers to check this
// computer and set up a faster decision model. Real Electron, real CLI host, a scripted model, a stand-in
// computer whose only window is a browser, a stand-in nvidia-smi and a stand-in Ollama on 127.0.0.1:11434
// that already holds Kev 4B. Yes checks the computer, the second yes connects the model and tests it.
// Pictures go to OFFER_SHOTS when it is set.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/computer-use-decision-offer.test.mjs
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { totalmem } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const SHOTS = process.env.OFFER_SHOTS;
const OLLAMA_PORT = 11434;
const T = 60000;

// What the machine check finds and says. On an Apple silicon Mac it reads the computer's own shared memory
// and never asks nvidia-smi; elsewhere the stand-in card below is what it finds.
const MACHINE =
	process.platform === "darwin" && process.arch === "arm64"
		? `Apple silicon, ${Math.round(totalmem() / 1024 ** 3)} GB shared memory`
		: "NVIDIA GeForce RTX 3090, 24 GB";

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
	const error = await new Promise((resolve) => {
		server.once("error", resolve);
		server.listen(OLLAMA_PORT, "127.0.0.1", () => resolve(undefined));
	});
	if (error) return { busy: true, close: async () => {} };
	return {
		busy: false,
		close: () =>
			new Promise((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
}

async function shot(world, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await world.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** Nothing inside the card reaches past the card's own edge, and the card fits the window. */
async function overflowing(page) {
	return page.evaluate(() => {
		const card = document.querySelector('[data-testid="decision-offer-card"]');
		if (!card) return ["no card"];
		const box = card.getBoundingClientRect();
		const edge = box.right + 1;
		const out = [...card.querySelectorAll("*")]
			.filter((el) => el.getBoundingClientRect().right > edge)
			.map((el) => `${el.tagName.toLowerCase()}.${el.className}`);
		if (box.right > window.innerWidth) out.push("card past the window");
		return out;
	});
}

test("offers a faster decision model at the first computer-use step", { timeout: 300000 }, async (t) => {
	const ollama = await startFakeOllama();
	if (ollama.busy) {
		t.skip(`port ${OLLAMA_PORT} is in use on this machine, so the stand-in server cannot take it`);
		return;
	}
	let world;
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
			],
			seed: (ctx) => {
				writeFileSync(
					join(ctx.home, "config.yaml"),
					"network:\n  enabled: false\ncomputerUse:\n  enabled: true\n",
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

		await send(world, "Please list the windows");
		// Each computer action is the person's to allow; allow until the model's last words show. A yes that
		// also lets the screen be looked at for the rest of the conversation says "Allow", never "Allow once".
		const act = page.getByRole("region", { name: "Permission to act" });
		const access = page.getByRole("region", { name: "Use of an app" });
		await expect
			.poll(
				async () => {
					if (await page.getByText("Listed the windows.").first().isVisible()) return true;
					if (await access.count()) await access.getByRole("button", { name: "Allow", exact: true }).click();
					else if (await act.count()) await act.getByRole("button", { name: "Allow", exact: true }).click();
					return false;
				},
				{ timeout: T },
			)
			.toBe(true);

		// After the reply, once: the offer, in plain words, with three choices.
		await expect(card).toContainText("Computer use can be quicker", { timeout: T });
		await expect(card).toContainText("A small helper model on this computer can choose where to click");
		await expect(card).toContainText("Computer use keeps working as it does now");
		for (const name of ["Yes, check this computer", "Not now", "Don't ask again"])
			await expect(card.getByRole("button", { name })).toBeVisible();
		assert.deepEqual(await overflowing(page), [], "the offer card fits");
		await shot(world, "01-offer");

		// Yes: the machine check, then the model that is already on this computer, said with what was found.
		await card.getByRole("button", { name: "Yes, check this computer" }).click();
		await expect(card.getByTestId("decision-offer-machine")).toContainText(MACHINE, {
			timeout: T,
		});
		await expect(card).toContainText("Kev 4B is already on this computer");
		await expect(card).toContainText("unsure on more yes/no points");
		assert.deepEqual(await overflowing(page), [], "the plan card fits");
		await shot(world, "02-checked");
		const config = () => readFileSync(join(world.home, "config.yaml"), "utf8");
		assert.doesNotMatch(config(), /provider: local/, "nothing is connected before the second yes");

		// The second yes connects it and tests it.
		await card.getByRole("button", { name: "Use Kev 4B" }).click();
		await expect(card.getByRole("status")).toContainText("Kev 4B is connected", { timeout: T });
		assert.match(config(), /provider: local/);
		assert.match(config(), /kev:4b-q4_K_M/);
		assert.deepEqual(await overflowing(page), [], "the result card fits");
		await shot(world, "03-ready");

		// The answer is kept in its own record, and the card closes.
		const record = join(world.home, "computer-use-decision-offer.json");
		assert.ok(existsSync(record), "the offer's own record was written");
		assert.equal(JSON.parse(readFileSync(record, "utf8")).answer, "later");
		await card.getByRole("button", { name: "Close" }).click();
		await expect(card).toHaveCount(0);

		assert.deepEqual(world.faults ?? [], [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		try {
			if (world) await dispose(world, { failed });
		} finally {
			await ollama.close();
		}
	}
});
