// Settings, Models, Decision model, "Through your subscription": the section against the real
// Electron app and the real CLI host, with a stand-in plan sign-in in the credential store (a
// made-up token, never sent anywhere: this test never presses Test). The choice shows only because a
// subscription is signed in; Use connects it with no key, and the click-choice point is not offered.
// Pictures go to DECISION_SHOTS when it is set.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/decision-subscription.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const SHOTS = process.env.DECISION_SHOTS;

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


function fakeToken(expiresAt) {
	const payload = Buffer.from(
		JSON.stringify({
			exp: Math.floor(expiresAt / 1000),
			"https://api.openai.com/auth": { "chatgpt_account_id": "acct-e2e" },
		}),
	).toString("base64url");
	return `header.${payload}.signature`;
}

async function openDecision(world) {
	const { page } = world;
	await page.getByRole("button", { name: "Settings", exact: true }).click();
	await page
		.getByRole("navigation", { name: "Settings sections" })
		.getByRole("button", { name: "Models", exact: true })
		.click();
	return page.locator("#setting-decision-place");
}

test("offers the ChatGPT plan only when it is signed in, and tests it before saving", { timeout: 240000 }, async () => {
	let world;
	let failed = true;
	try {
		world = await createWorld({
			seed: (ctx) => {
				writeFileSync(join(ctx.home, "config.yaml"), "network:\n  enabled: false\n");
				const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
				writeFileSync(
					join(ctx.home, "credentials.json"),
					JSON.stringify({
						version: 1,
						codexSubscription: {
							accessToken: fakeToken(expiresAt),
							refreshToken: "refresh-e2e",
							expiresAt,
							accountId: "acct-e2e",
						},
					}),
					{ mode: 0o600 },
				);
			},
		});
		await launch(world);
		await openProject(world);
		const { page } = world;
		const section = await openDecision(world);
		await expect(page.getByRole("heading", { name: "Decision model", level: 2 })).toBeVisible();

		// The engine declared the capability and a plan is signed in, so the choice leads the list.
		await expect(section.getByText("Through your subscription", { exact: true })).toBeVisible();
		await expect(section.getByRole("radio", { name: "Off" })).toBeChecked();
		await shots(world, "01-off");

		await section.getByText("Through your subscription", { exact: true }).click();
		await expect(section.getByRole("radio", { name: "Through your subscription" })).toBeChecked();
		const rows = page.getByRole("list", { name: "Your subscriptions" });
		await expect(rows.locator('[data-subscription="codex"]')).toContainText("ChatGPT plan");
		await expect(rows.locator('[data-subscription="codex"]')).toContainText(
			"Short excerpts of your conversations are sent to your ChatGPT plan to answer quick questions about them.",
		);
		await expect(page.locator("#setting-decision-subscription")).toContainText("Small calls, no extra key, no download.");
		await expect(page.locator("#setting-decision-test")).toHaveCount(0);
		await shots(world, "02-subscription", "#setting-decision-subscription");

		// Use tests the plan before anything is saved. Here the plan cannot be reached (the world blocks
		// every outside host), so it says so, and nothing is written as connected.
		await rows.locator('[data-subscription="codex"]').getByRole("button", { name: "Use" }).click();
		const refused = page.getByRole("alert").filter({ hasText: "did not answer" });
		await expect(refused).toContainText("Nothing was saved");
		await expect(rows.locator('[data-subscription="codex"]').getByText("In use")).toHaveCount(0);
		assert.doesNotMatch(readFileSync(join(world.home, "config.yaml"), "utf8"), /provider: subscription/);
		assert.ok(!existsSync(join(world.home, "decision-connection.json")), "nothing was connected");
		assert.doesNotMatch(readFileSync(join(world.home, "credentials.json"), "utf8"), /decision/);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		if (world) await dispose(world, { failed });
	}
});

test("a connected ChatGPT plan shows what it helps with, and Off sends nothing", { timeout: 240000 }, async () => {
	let world;
	let failed = true;
	try {
		world = await createWorld({
			seed: (ctx) => {
				writeFileSync(
					join(ctx.home, "config.yaml"),
					[
						"network:",
						"  enabled: false",
						"decision:",
						"  provider: subscription",
						"  route: codex",
						"  points:",
						"    notify: on",
						"    memory: shadow",
						"    skill: on",
						"    goal: on",
						"    pick: off",
						"",
					].join("\n"),
				);
				const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
				writeFileSync(
					join(ctx.home, "credentials.json"),
					JSON.stringify({
						version: 1,
						codexSubscription: {
							accessToken: fakeToken(expiresAt),
							refreshToken: "refresh-e2e",
							expiresAt,
							accountId: "acct-e2e",
						},
					}),
					{ mode: 0o600 },
				);
			},
		});
		await launch(world);
		await openProject(world);
		const { page } = world;
		const section = await openDecision(world);
		await expect(section.getByText("Through your ChatGPT plan")).toBeVisible();
		const rows = page.getByRole("list", { name: "Your subscriptions" });
		await expect(rows.locator('[data-subscription="codex"]').getByText("In use")).toBeVisible();
		// What it helps with: the three quiet points and the goal check, never the click choice.
		for (const label of ["Tell me when a reply needs me", "Remember what matters", "Offer to save a skill"])
			await expect(page.getByRole("switch", { name: label })).toBeVisible();
		await expect(page.getByRole("switch", { name: "Choose the control to click" })).toHaveCount(0);
		await expect(page.getByRole("switch", { name: "Remember what matters" })).not.toBeChecked();
		await expect(page.getByRole("switch", { name: "Tell me when a reply needs me" })).toBeChecked();
		await shots(world, "03-connected", "#setting-decision-point-notify");

		await section.getByText("Off", { exact: true }).click();
		await expect(section.getByText("Nothing is sent anywhere.")).toBeVisible();
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		if (world) await dispose(world, { failed });
	}
});

async function offerShot(world, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	for (const [width, height] of [
		[1280, 820],
		[640, 720],
	]) {
		await resize(world, width, height);
		for (const mode of ["dark", "light"]) {
			await theme(world, mode);
			const box = await world.page.getByTestId("decision-offer-card").evaluate((card) => {
				const edge = card.getBoundingClientRect().right + 1;
				return [...card.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > edge).length;
			});
			assert.equal(box, 0, `${name} at ${width} (${mode}) overflows`);
			await world.page.screenshot({ path: join(SHOTS, `${name}-${width}-${mode}.png`) });
		}
	}
	await theme(world, "dark");
	await resize(world, 1280, 820);
}

test("the computer-use offer asks about the plan, with no machine check", { timeout: 300000 }, async () => {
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
				writeFileSync(join(ctx.home, "config.yaml"), "network:\n  enabled: false\ncomputerUse:\n  enabled: true\n");
				const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
				writeFileSync(
					join(ctx.home, "credentials.json"),
					JSON.stringify({
						version: 1,
						codexSubscription: {
							accessToken: fakeToken(expiresAt),
							refreshToken: "refresh-e2e",
							expiresAt,
							accountId: "acct-e2e",
						},
					}),
					{ mode: 0o600 },
				);
			},
		});
		world.log = join(world.root, "clicks.jsonl");
		world.env = { NAMZU_E2E_BROWSER_COMPUTER: "1", NAMZU_E2E_BROWSER_LOG: world.log };
		await launch(world);
		await openProject(world);
		const { page } = world;
		const card = page.getByRole("region", { name: "Faster decision model" });
		await send(world, "Please list the windows");
		const act = page.getByRole("region", { name: "Permission to act" });
		const access = page.getByRole("region", { name: "Use of an app" });
		await expect
			.poll(
				async () => {
					if (await page.getByText("Listed the windows.").first().isVisible()) return true;
					if (await access.count()) await access.getByRole("button", { name: "Allow", exact: true }).click();
					else if (await act.count()) await act.getByRole("button", { name: /^Allow( once)?$/ }).click();
					return false;
				},
				{ timeout: 60000 },
			)
			.toBe(true);

		await expect(card).toContainText("Use your ChatGPT plan for quick decisions?", { timeout: 60000 });
		await expect(card).toContainText("Small calls, no extra key, no download.");
		await expect(card).toContainText("Short excerpts of your conversations are sent to your ChatGPT plan to answer quick questions about them.");
		for (const name of ["Yes", "On this computer instead", "Not now", "Don't ask again"])
			await expect(card.getByRole("button", { name, exact: true })).toBeVisible();
		await expect(card.getByRole("button", { name: "Yes, check this computer" })).toHaveCount(0);
		await expect(card.getByRole("button", { name: "Set it up for me" })).toHaveCount(0);
		await offerShot(world, "04-offer");

		// Not now is a plain answer; nothing was connected and nothing was checked.
		await card.getByRole("button", { name: "Not now", exact: true }).click();
		await expect(card).toHaveCount(0);
		assert.doesNotMatch(readFileSync(join(world.home, "config.yaml"), "utf8"), /decision:/);
		assert.equal(JSON.parse(readFileSync(join(world.home, "computer-use-decision-offer.json"), "utf8")).answer, "later");
		assert.ok(!existsSync(join(world.home, "decision-connection.json")), "nothing was connected");
		assert.deepEqual(world.faults ?? [], []);
		failed = false;
	} finally {
		if (world) await dispose(world, { failed });
	}
});
