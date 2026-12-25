// The first-run page against the real Electron app, the real CLI host and a scripted model: the page
// for a new profile, its Ready rows, Connect, the folder search with fake history folders in a scratch
// home, trust only for what was ticked and confirmed, Start, Skip, and never again.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-first-run.test.mjs
// Pictures (NAMZU_E2E_PICTURES=1) go to e2e-pictures/ux-20261208/first-run/.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { DEFAULT_PRODUCT_NAME } from "@namzu/sdk/brand/text";
import { createWorld, dispose, expect, launch, picture, relaunch, repoRoot } from "./harness.mjs";

const T = 60000;
const SHOTS = resolve(repoRoot, "e2e-pictures/ux-20261208/first-run");
const MARKER = "FIRST-RUN-MESSAGE-TEXT-MARKER";
const KEY = "e2e-first-run-secret-key-0001";

const page = (w) => w.page;
const heading = (w) => page(w).getByRole("heading", { level: 1 });
const start = (w) => page(w).getByRole("button", { name: "Start", exact: true });
const skip = (w) => page(w).getByRole("button", { name: "Skip", exact: true });
const welcome = (w) => page(w).getByRole("button", { name: "Add new project", exact: true }).first();
const firstRunFile = (w) => join(w.userData, "first-run.json");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

async function theme(w, mode) {
	await w.page.evaluate((value) => {
		localStorage.setItem("namzu.appearance", value);
		window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: value }));
	}, mode);
	if (mode === "dark") await expect(w.page.locator("html")).toHaveClass(/dark/);
	else await expect(w.page.locator("html")).not.toHaveClass(/dark/);
}
const resize = (w, width, height) =>
	w.app.evaluate(
		({ BrowserWindow }, size) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(size.width, size.height);
		},
		{ width, height },
	);

/** What the page must hold at this size: no sideways scroll, nothing past the window, Start in view. */
async function checkLayout(w, size) {
	const facts = await w.page.evaluate(() => {
		const column = document.querySelector(".first-run-column")?.getBoundingClientRect();
		const footer = document.querySelector(".first-run-footer")?.getBoundingClientRect();
		const startButton = [...document.querySelectorAll("button")]
			.find((b) => b.textContent === "Start")
			?.getBoundingClientRect();
		const overflowing = [...document.querySelectorAll(".first-run *")].filter((el) => {
			const r = el.getBoundingClientRect();
			return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1);
		}).length;
		const inner = document.querySelector(".first-run-footer-inner")?.getBoundingClientRect();
		const chevron = document.querySelector(".first-run-chevron")?.getBoundingClientRect();
		const rows = document.querySelector(".first-run-rows")?.getBoundingClientRect();
		return {
			columnLeft: column?.left ?? 0,
			columnRight: column?.right ?? 0,
			innerLeft: inner?.left ?? 0,
			innerRight: inner?.right ?? 0,
			chevronRight: chevron?.right ?? 0,
			chevronWidth: chevron?.width ?? 0,
			rowsRight: rows?.right ?? 0,
			scrollX: document.documentElement.scrollWidth - window.innerWidth,
			columnWidth: column?.width ?? 0,
			startInside: Boolean(startButton && startButton.bottom <= window.innerHeight && startButton.top >= 0),
			footerBottom: footer?.bottom ?? 0,
			height: window.innerHeight,
			overflowing,
		};
	});
	assert.ok(facts.scrollX <= 0, `${size}: no sideways scroll`);
	assert.ok(facts.columnWidth <= 768, `${size}: the column is at most 768 wide`);
	assert.ok(facts.startInside, `${size}: Start is inside the window`);
	assert.ok(facts.footerBottom <= facts.height + 1, `${size}: the footer is inside the window`);
	// The footer's buttons and note line up with the column above them, with or without a scrollbar.
	assert.ok(Math.abs(facts.columnLeft - facts.innerLeft) <= 0.5, `${size}: the footer starts where the column starts`);
	assert.ok(Math.abs(facts.columnRight - facts.innerRight) <= 0.5, `${size}: the footer ends where the column ends`);
	// The open or closed mark of the models list sits at the right edge of its rows.
	assert.ok(facts.chevronWidth > 0, `${size}: the models list shows its mark`);
	assert.ok(Math.abs(facts.rowsRight - facts.chevronRight) <= 8, `${size}: the mark sits at the right edge of the rows (${facts.chevronRight} vs ${facts.rowsRight})`);
	assert.equal(facts.overflowing, 0, `${size}: nothing sits outside the window`);
}

async function shootAll(w, state) {
	for (const [width, height] of [
		[1440, 900],
		[900, 700],
	]) {
		await resize(w, width, height);
		for (const mode of ["dark", "light"]) {
			await theme(w, mode);
			await checkLayout(w, `${state} ${width}x${height} ${mode}`);
			mkdirSync(SHOTS, { recursive: true });
			await picture(w.page, { path: join(SHOTS, `first-run-${state}-${mode}-${width}x${height}.png`) });
		}
	}
	await theme(w, "dark");
	await resize(w, 1280, 820);
}

async function fakeSignIn() {
	let starts = 0;
	let approved;
	const claims = Buffer.from(
		JSON.stringify({ "https://api.openai.com/auth": { ["chatgpt" + "_account_id"]: "test-account" } }),
	).toString("base64url");
	const token = `header.${claims}.test-signature`;
	const server = createServer(async (request, response) => {
		response.setHeader("content-type", "application/json");
		switch (request.url) {
			case "/api/accounts/deviceauth/usercode":
				starts++;
				response.end(JSON.stringify({ device_auth_id: String(starts), user_code: `TEST-${starts}`, interval: "0.05" }));
				break;
			case "/api/accounts/deviceauth/token": {
				let body = "";
				for await (const chunk of request) body += chunk;
				if (JSON.parse(body).device_auth_id === approved)
					response.end(JSON.stringify({ authorization_code: "authorized", code_verifier: "test-verifier" }));
				else response.writeHead(404).end("{}");
				break;
			}
			case "/oauth/token":
				response.end(JSON.stringify({ access_token: token }));
				break;
			default:
				response.writeHead(404).end("{}");
		}
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	return {
		url: `http://127.0.0.1:${server.address().port}`,
		token,
		approve: (id) => {
			approved = id;
		},
		close: () =>
			new Promise((done) => {
				server.close(done);
				server.closeAllConnections();
			}),
	};
}

/** Fake history of another tool in the scratch home, naming folders the flow made. Message text is a marker. */
function seedHistory(w) {
	const made = {};
	const gitFolder = (name, url) => {
		const dir = join(w.root, "work", name);
		mkdirSync(join(dir, ".git"), { recursive: true });
		if (url) writeFileSync(join(dir, ".git", "config"), `[remote "origin"]\n\turl = ${url}\n`);
		made[name] = realpathSync(dir);
		return dir;
	};
	const history = (slug, cwd, ago) => {
		const dir = join(w.osHome, ".claude", "projects", slug);
		mkdirSync(dir, { recursive: true });
		const file = join(dir, "session.jsonl");
		writeFileSync(
			file,
			`${JSON.stringify({ type: "summary", message: MARKER })}\n${JSON.stringify({ cwd, message: MARKER })}\n`,
		);
		const when = new Date(Date.now() - ago * 86_400_000);
		return import("node:fs").then(({ utimesSync }) => utimesSync(file, when, when));
	};
	return Promise.all([
		history("atlas-api", gitFolder("atlas-api", "https://user:hunter2@example.com/acme/atlas-api.git"), 2),
		history("atlas-web", gitFolder("atlas-web", "git@example.com:acme/atlas-web.git"), 3),
		history("recipe-box", gitFolder("recipe-box"), 9),
		history("gone", join(w.root, "work", "no-longer-here"), 1),
	]).then(() => made);
}

function flow(name, options, body) {
	test(name, { timeout: 300000 }, async () => {
		const world = await createWorld({
			firstRun: "show",
			...options,
			// With no key, a model server running on this computer must not count as a model.
			...(options.noKey ? { env: { NAMZU_E2E_NO_LOCAL_MODELS: "1" } } : {}),
		});
		let failed = true;
		const extra = [];
		try {
			await body(world, extra);
			assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			try {
				await dispose(world, { failed });
			} finally {
				for (const close of extra) await close();
			}
		}
	});
}

flow("a new profile with no model sees the page, cannot start, skips, and never sees it again", { noKey: true, noPrefs: true }, async (w) => {
	await launch(w);
	await expect(heading(w)).toHaveText(`Welcome to ${DEFAULT_PRODUCT_NAME}`, { timeout: T });
	await expect(page(w).getByText(/^Setting up .+\.$/)).toBeVisible();
	const fold = page(w).getByRole("button", { name: "Connect a model", exact: true });
	await expect(fold).toHaveAttribute("aria-expanded", "true");
	await expect(start(w)).toBeDisabled();
	await expect(page(w).getByText("Connect a model to start.")).toBeVisible();
	await expect(page(w).getByText("Ready", { exact: true })).toHaveCount(0);
	await shootAll(w, "empty");
	await skip(w).click();
	await expect(welcome(w)).toBeVisible({ timeout: T });
	assert.equal(readJson(firstRunFile(w)).outcome, "skipped");
	await relaunch(w);
	await expect(welcome(w)).toBeVisible({ timeout: T });
	await expect(heading(w).filter({ hasText: /^Welcome to/ })).toHaveCount(0);
});

flow("a ready model enables Start, which ends the first run", {}, async (w) => {
	await launch(w);
	await expect(heading(w)).toHaveText(`Welcome to ${DEFAULT_PRODUCT_NAME}`, { timeout: T });
	await expect(page(w).locator("[data-ready]").first()).toBeVisible({ timeout: T });
	await expect(page(w).getByText("Ready", { exact: true }).first()).toBeVisible();
	await expect(start(w)).toBeEnabled();
	await expect(page(w).getByText("Keys and sign-ins stay on this computer.")).toBeVisible();
	await expect(page(w).getByRole("button", { name: "Add more models", exact: true })).toHaveAttribute("aria-expanded", "false");
	await shootAll(w, "main");
	await page(w).getByRole("button", { name: "Add more models", exact: true }).click();
	await expect(page(w).getByRole("button", { name: /^Connect / }).first()).toBeVisible();
	await shootAll(w, "addmore");
	await start(w).click();
	await expect(welcome(w)).toBeVisible({ timeout: T });
	assert.equal(readJson(firstRunFile(w)).outcome, "started");
	await relaunch(w);
	await expect(welcome(w)).toBeVisible({ timeout: T });
	await expect(heading(w).filter({ hasText: /^Welcome to/ })).toHaveCount(0);
});

flow("Connect signs in with a scripted sign-in and the row becomes Ready", { noKey: true, noPrefs: true }, async (w, extra) => {
	const auth = await fakeSignIn();
	extra.push(auth.close);
	w.env = { ...w.env, NAMZU_E2E_SIGNIN_URL: auth.url };
	writeFileSync(join(w.home, "config.yaml"), "network:\n  enabled: false\n");
	await launch(w);
	await w.app.evaluate(({ shell }) => {
		globalThis.signInLinks = [];
		shell.openExternal = async (url) => {
			globalThis.signInLinks.push(url);
		};
	});
	await expect(start(w)).toBeDisabled({ timeout: T });
	await page(w).locator('[data-provider="codex"]').getByRole("button", { name: /^Connect / }).click();
	// The browser is opened once and Namzu waits for it to come back; the one-time code is one press away.
	await expect(page(w).getByText("Approve the sign-in in your browser.")).toBeVisible({ timeout: T });
	assert.equal((await w.app.evaluate(() => globalThis.signInLinks)).length, 1);
	await page(w).getByRole("button", { name: "Use a code instead", exact: true }).click();
	await expect(page(w).getByText("TEST-1", { exact: true })).toBeVisible({ timeout: T });
	auth.approve("1");
	const ready = page(w).locator("[data-ready]").filter({ hasText: /GPT/ });
	await expect(ready).toBeVisible({ timeout: T });
	await expect(ready.getByText("Ready", { exact: true })).toBeVisible();
	await expect(start(w)).toBeEnabled();
	assert.ok(!(await page(w).content()).includes(auth.token), "the sign-in token is never on the page");
});

flow("Connect saves a pasted key, moves the row up and never shows the key again", { noKey: true, noPrefs: true }, async (w) => {
	await launch(w);
	await expect(start(w)).toBeDisabled({ timeout: T });
	await page(w).getByRole("button", { name: /^Connect DeepSeek/ }).click();
	const field = page(w).getByLabel(/^Paste your DeepSeek key/);
	await field.fill(KEY);
	await page(w).getByRole("button", { name: "Save", exact: true }).click();
	const ready = page(w).locator("[data-ready]").filter({ hasText: "DeepSeek" });
	await expect(ready).toBeVisible({ timeout: T });
	await expect(start(w)).toBeEnabled();
	assert.ok(!(await page(w).content()).includes(KEY), "the key is never on the page afterwards");
	const answers = await page(w).evaluate(async () => JSON.stringify(await window.namzu.providerConnections()));
	assert.ok(!answers.includes("e2e-first-run-secret-key"), "the key is never in what main sends back");
});

flow("Find my projects reads nothing until pressed, trusts only what was ticked and confirmed", {}, async (w) => {
	const made = await seedHistory(w);
	await launch(w);
	// Count the calls to the search from the main process.
	const counted = await w.app.evaluate(({ ipcMain }) => {
		const handlers = ipcMain._invokeHandlers;
		const original = handlers?.get("namzu:scanProjects");
		if (!original) return false;
		globalThis.scanCalls = 0;
		handlers.set("namzu:scanProjects", (...args) => {
			globalThis.scanCalls++;
			return original(...args);
		});
		return true;
	});
	assert.equal(counted, true, "the search handler can be counted");
	await expect(heading(w)).toHaveText(`Welcome to ${DEFAULT_PRODUCT_NAME}`, { timeout: T });
	await expect(start(w)).toBeEnabled({ timeout: T });
	assert.equal(await w.app.evaluate(() => globalThis.scanCalls), 0, "nothing is searched before the button");
	assert.equal(existsSync(join(w.userData, "trusted-folders.json")), false);

	await page(w).getByRole("button", { name: "Find my projects", exact: true }).click();
	await expect(page(w).getByText("3 folders found")).toBeVisible({ timeout: T });
	assert.equal(await w.app.evaluate(() => globalThis.scanCalls), 1);
	for (const name of ["atlas-api", "atlas-web", "recipe-box"]) await expect(page(w).getByText(name, { exact: true })).toBeVisible();
	await expect(page(w).getByText("no-longer-here")).toHaveCount(0);
	await expect(page(w).getByText(/acme\/atlas-api/)).toBeVisible();
	await expect(page(w).getByText(/no git remote/)).toBeVisible();
	const boxes = page(w).getByRole("checkbox");
	assert.equal(await boxes.count(), 3);
	for (let i = 0; i < 3; i++) await expect(boxes.nth(i)).not.toBeChecked();
	const text = await page(w).content();
	assert.ok(!text.includes(MARKER) && !text.includes("hunter2"), "no message text and no credential on the page");
	const raw = await page(w).evaluate(async () => JSON.stringify(await window.namzu.scanProjects()));
	assert.ok(!raw.includes(MARKER) && !raw.includes("hunter2"), "no message text and no credential in the search answer");
	await expect(page(w).getByRole("button", { name: /^Trust and add/ })).toHaveCount(0);
	await shootAll(w, "found-none-ticked");

	await page(w).getByRole("checkbox", { name: "Select atlas-api" }).check();
	await page(w).getByRole("checkbox", { name: "Select atlas-web" }).check();
	await expect(page(w).getByText(/^Trusting a folder lets .+ read and change files in it\./)).toBeVisible();
	const trustButton = page(w).getByRole("button", { name: "Trust and add 2 folders", exact: true });
	await expect(trustButton).toBeVisible();
	assert.equal(existsSync(join(w.userData, "trusted-folders.json")), false, "ticking trusts nothing");
	await shootAll(w, "found");
	await trustButton.click();
	await expect(page(w).getByText("Added", { exact: true })).toHaveCount(2, { timeout: T });
	// The trust record of each folder is written when its engine connects, a little after the row says Added.
	const trustedNow = () => {
		const file = join(w.userData, "trusted-folders.json");
		return existsSync(file) ? Object.keys(readJson(file).folders ?? {}).map((p) => realpathSync(p)).sort() : [];
	};
	await expect.poll(trustedNow, { timeout: T }).toHaveLength(2);
	const trusted = trustedNow();
	assert.deepEqual(trusted, [made["atlas-api"], made["atlas-web"]].sort(), "exactly the two confirmed folders are trusted");
	assert.ok(!trusted.includes(made["recipe-box"]));
	await start(w).click();
	await expect(page(w).getByText("atlas-api", { exact: true }).first()).toBeVisible({ timeout: T });
});

flow("ticked folders that were not confirmed are not trusted by Start", {}, async (w) => {
	await seedHistory(w);
	await launch(w);
	await expect(start(w)).toBeEnabled({ timeout: T });
	await page(w).getByRole("button", { name: "Find my projects", exact: true }).click();
	await page(w).getByRole("checkbox", { name: "Select recipe-box" }).check();
	await expect(page(w).getByRole("button", { name: "Trust and add 1 folder", exact: true })).toBeVisible();
	await start(w).click();
	await expect(welcome(w)).toBeVisible({ timeout: T });
	const file = join(w.userData, "trusted-folders.json");
	assert.equal(existsSync(file) ? Object.keys(readJson(file).folders ?? {}).length : 0, 0, "nothing was trusted");
});

flow("a search with nothing in the history says so and offers adding a folder", {}, async (w) => {
	await launch(w);
	await expect(start(w)).toBeEnabled({ timeout: T });
	await page(w).getByRole("button", { name: "Find my projects", exact: true }).click();
	await expect(page(w).getByText("No folders found. You can add one yourself.")).toBeVisible({ timeout: T });
	await expect(page(w).getByRole("button", { name: "Search again", exact: true })).toBeVisible();
	await expect(page(w).getByRole("button", { name: "Choose folder", exact: true })).toBeVisible();
});

flow("the extras switches write their own settings and computer use asks first", {}, async (w) => {
	await launch(w);
	// The switch is named for what it does on this system (the Dock, the taskbar, or the app's icon).
	const attention = { darwin: "Dock badge and bounce", win32: "Taskbar badge and flash" }[process.platform] ?? "Icon badge";
	const notifications = page(w).getByRole("switch", { name: attention });
	const computer = page(w).getByRole("switch", { name: "Computer use" });
	await expect(notifications).toHaveAttribute("aria-checked", "true", { timeout: T });
	await expect(computer).toHaveAttribute("aria-checked", "false");
	await notifications.click();
	await expect(notifications).toHaveAttribute("aria-checked", "false");
	await expect.poll(() => readJson(join(w.userData, "desktop-settings.json")).attentionSignals).toBe(false);
	await computer.click();
	const dialog = page(w).getByRole("dialog");
	await expect(dialog).toBeVisible({ timeout: T });
	await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(computer).toHaveAttribute("aria-checked", "false");
	// Choices made on the page are kept when the window closes before the end.
	await relaunch(w);
	await expect(heading(w)).toHaveText(`Welcome to ${DEFAULT_PRODUCT_NAME}`, { timeout: T });
	await expect(page(w).getByRole("switch", { name: attention })).toHaveAttribute("aria-checked", "false", { timeout: T });
});

flow("a profile already in use never sees the page and is marked finished", {}, async (w) => {
	writeFileSync(
		join(w.userData, "trusted-folders.json"),
		JSON.stringify({
			version: 1,
			folders: { "/no/such/folder": { algo: "sha256", digest: "a", at: "2026-01-01T00:00:00.000Z", parts: {} } },
		}),
	);
	await launch(w);
	await expect(welcome(w)).toBeVisible({ timeout: T });
	await expect(heading(w).filter({ hasText: /^Welcome to/ })).toHaveCount(0);
	assert.equal(readJson(firstRunFile(w)).outcome, "existing");
});
