// Settings, Models, Decision model: the section against the real Electron app and the real CLI host,
// with a scripted model server standing where Ollama would be. Opens Settings, switches to On this
// computer, reads the curated models, asks before a download, uses the installed one and runs Test.
// Pictures go to DECISION_SHOTS when it is set.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/decision-model-settings.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const SHOTS = process.env.DECISION_SHOTS;
const OLLAMA_PORT = 11434;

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

/** Nothing inside the section reaches past the section's own right edge. */
async function overflowing(page) {
	return page.evaluate(() => {
		const section = document.querySelector(".decision-section");
		if (!section) return ["no section"];
		const edge = section.getBoundingClientRect().right + 1;
		return [...section.querySelectorAll("*")]
			.filter((el) => el.getBoundingClientRect().right > edge)
			.map((el) => `${el.tagName.toLowerCase()}.${el.className}`);
	});
}

/** The section, wide and narrow, dark and light; the layout is checked at every size. */
async function shots(world, name, anchor) {
	const { page } = world;
	for (const [width, height] of [
		[1280, 820],
		[640, 720],
	]) {
		await resize(world, width, height);
		for (const mode of ["dark", "light"]) {
			await theme(world, mode);
			assert.deepEqual(await overflowing(page), [], `${name} at ${width} (${mode}) overflows`);
			if (!SHOTS) continue;
			mkdirSync(SHOTS, { recursive: true });
			await page.evaluate(async (selector) => {
				(selector
					? document.querySelector(selector)
					: [...document.querySelectorAll("h2")].find((h) => h.textContent === "Decision model")
				)?.scrollIntoView({ block: "start" });
				await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			}, anchor);
			await page.screenshot({ path: join(SHOTS, `${name}-${width}-${mode}.png`) });
		}
	}
	await theme(world, "dark");
	await resize(world, 1280, 820);
}

/** A server that answers like Ollama listing one model, and like a chat server with no probabilities. */
async function startFakeOllama() {
	const requests = [];
	const pulls = { started: 0, closed: 0 };
	const server = createServer((req, res) => {
		if (req.method === "POST" && req.url === "/api/pull") {
			// A download that is half done and goes on until the app stops it.
			pulls.started += 1;
			requests.push({ method: req.method, url: req.url });
			res.writeHead(200, { "content-type": "application/x-ndjson" });
			res.write(`${JSON.stringify({ status: "pulling manifest" })}\n`);
			res.write(`${JSON.stringify({ status: "pulling abc", total: 5600000000, completed: 2800000000 })}\n`);
			res.on("close", () => {
				pulls.closed += 1;
			});
			req.resume();
			return;
		}
		let body = "";
		req.on("data", (chunk) => {
			body += chunk;
		});
		req.on("end", () => {
			requests.push({ method: req.method, url: req.url });
			const json = (status, value) => {
				res.writeHead(status, { "content-type": "application/json" });
				res.end(JSON.stringify(value));
			};
			if (req.url === "/api/tags")
				return json(200, { models: [{ name: "kev:4b-q4_K_M", size: 2700000000 }] });
			if (req.url === "/v1/chat/completions")
				return json(200, { choices: [{ message: { role: "assistant", content: '{"answer":"yes"}' } }] });
			return json(404, { error: "not found" });
		});
	});
	const listening = await new Promise((resolve) => {
		server.once("error", (error) => resolve(error));
		server.listen(OLLAMA_PORT, "127.0.0.1", () => resolve(undefined));
	});
	if (listening) return { busy: true, requests, close: async () => {} };
	return {
		busy: false,
		requests,
		pulls,
		close: () =>
			new Promise((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
}

test("sets up a decision model on this computer from Settings", { timeout: 240000 }, async (t) => {
	const ollama = await startFakeOllama();
	if (ollama.busy) {
		t.skip(`port ${OLLAMA_PORT} is in use on this machine, so the stand-in server cannot take it`);
		return;
	}
	let world;
	let failed = true;
	try {
		world = await createWorld({
			seed: (ctx) => writeFileSync(join(ctx.home, "config.yaml"), "network:\n  enabled: false\n"),
		});
		await launch(world);
		await openProject(world);
		const { page } = world;
		await page.getByRole("button", { name: "Settings", exact: true }).click();
		await page
			.getByRole("navigation", { name: "Settings sections" })
			.getByRole("button", { name: "Models", exact: true })
			.click();

		const section = page.locator("#setting-decision-place");
		await expect(page.getByRole("heading", { name: "Decision model", level: 2 })).toBeVisible();
		await expect(section.getByRole("radio", { name: "Off" })).toBeChecked();
		await expect(section.getByText("Through an API", { exact: true })).toBeVisible();
		await shots(world, "01-off");

		// The engine declared it can run a model here, so the choice is there.
		await section.getByText("On this computer", { exact: true }).click();
		await expect(section.getByRole("radio", { name: "On this computer" })).toBeChecked();
		const models = page.getByRole("list", { name: "Models for this computer" });
		await expect(models.locator('[data-model="kev-4b"]')).toContainText("Kev 4B");
		await expect(models.locator('[data-model="pplx-decider-flash"]')).toContainText("Perplexity Decider Flash");
		// One model per computer carries the mark; the more accurate one is only described.
		await expect(models.getByText("Recommended for this computer")).toHaveCount(1);
		await expect(models.locator('[data-model="pplx-decider-flash"]')).toContainText("More accurate, a bit slower.");
		await expect(models.locator('[data-model="pplx-decider-flash"]')).not.toContainText("Recommended");
		// The line under the choice follows the choice, not what is saved: nothing is connected yet.
		await expect(section.getByText("Nothing leaves this computer.")).toBeVisible();
		await expect(section.getByText("Nothing is sent anywhere.")).toHaveCount(0);
		await expect(page.locator("#setting-decision-local")).toContainText("Found Ollama");
		await shots(world, "02-this-computer");

		// A download asks first, with the size, and does nothing until the yes.
		const flash = models.locator('[data-model="pplx-decider-flash"]');
		await flash.getByRole("button", { name: "Get" }).click();
		await expect(flash.getByRole("group", { name: "Confirm the download" })).toContainText(
			"about 5.6 GB",
		);
		await shots(world, "03-confirm");
		await flash.getByRole("button", { name: "Cancel" }).click();
		await expect(flash.getByRole("button", { name: "Get" })).toBeVisible();
		assert.ok(
			!ollama.requests.some((r) => r.url === "/api/pull"),
			"nothing was downloaded before the yes",
		);

		// A download shows how far it is, can be stopped, and the stop reaches the server.
		await flash.getByRole("button", { name: "Get" }).click();
		await flash.getByRole("button", { name: "Download", exact: true }).click();
		await expect(flash).toContainText("Downloading Perplexity Decider Flash: 50% (2.8 GB of 5.6 GB).");
		await shots(world, "03b-downloading", '[data-model="pplx-decider-flash"]');
		await flash.getByRole("button", { name: "Stop" }).click();
		await expect(flash.getByRole("button", { name: "Get" })).toBeEnabled();
		await expect(page.locator("#setting-decision-local")).not.toContainText("The download was cancelled.");
		await expect.poll(() => ollama.pulls.closed).toBe(1);

		// Through an API shows the form; a key typed there is a password field.
		await section.getByText("Through an API", { exact: true }).click();
		await expect(page.getByLabel("Model", { exact: true })).toBeVisible();
		await expect(page.getByLabel("Key", { exact: true })).toHaveAttribute("type", "password");
		await shots(world, "04-api");
		await section.getByText("On this computer", { exact: true }).click();

		// The installed one is used; the section then shows where it runs, the test and the switches.
		const kev = models.locator('[data-model="kev-4b"]');
		await expect(kev).toContainText("Apache-2.0");
		await kev.getByRole("button", { name: "Use" }).click();
		await expect(section.getByText("On this computer: kev:4b-q4_K_M (Ollama)")).toBeVisible();
		await expect(kev.getByText("In use")).toBeVisible();
		const config = () => readFileSync(join(world.home, "config.yaml"), "utf8");
		assert.match(config(), /provider: local/);

		await page.locator("#setting-decision-test").getByRole("button", { name: "Test" }).click();
		await expect(page.locator("#setting-decision-test").getByRole("status")).toHaveText(
			"Connected, but this server returns no probabilities, so decisions stay with the rules.",
		);
		await shots(world, "05-tested", "#setting-decision-test");

		for (const label of [
			"Tell me when a reply needs me",
			"Remember what matters",
			"Offer to save a skill",
			"Choose the control to click",
		])
			await expect(page.getByRole("switch", { name: label })).toBeVisible();
		await page.getByRole("switch", { name: "Choose the control to click" }).click();
		await expect(page.getByRole("switch", { name: "Choose the control to click" })).not.toBeChecked();
		assert.match(config(), /pick: off/);
		await shots(world, "06-points", "#setting-decision-point-notify");

		await section.getByText("Off", { exact: true }).click();
		await expect(section.getByText("Nothing is sent anywhere.")).toBeVisible();
		await expect(page.locator("#setting-decision-test")).toHaveCount(0);
		assert.doesNotMatch(config(), /decision:/);

		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		try {
			if (world) await dispose(world, { failed });
		} finally {
			await ollama.close();
		}
	}
});
