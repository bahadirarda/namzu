// A project's name is pressed while it still connects, or while its chat is still being opened, and
// what is then said into the microphone goes into the box of what opens, as typed words do, and the
// microphone stays on when that box arrives.
// The speech model is stood in for and the microphone is a silent generated stream: no capture device
// is opened. The engine is held until the flow lets it go. Scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/dictated-while-opening.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, launch, relaunch, send } from "./harness.mjs";
import { LISTENING_ASSETS, LISTENING_MODEL_REVISION } from "../dist/main/local-listening-assets.js";

const T = 60000;
const OWN_CHAT = "coordinator:\n  firstTurn: false\n";
const NO_CHAT = "coordinator:\n  enabled: false\n";
const here = dirname(fileURLToPath(import.meta.url));

/** The installed state the app reads by size alone; the files are holes, so nothing is written. */
function seedListening(userData) {
	const directory = join(userData, "local-listening");
	mkdirSync(join(directory, "models"), { recursive: true });
	for (const asset of LISTENING_ASSETS) {
		const file = join(directory, "models", asset.name);
		writeFileSync(file, "");
		truncateSync(file, asset.bytes);
	}
	writeFileSync(
		join(directory, "installation.json"),
		JSON.stringify({
			v: 1,
			modelRevision: LISTENING_MODEL_REVISION,
			diskBytes: 0,
			installedAt: new Date().toISOString(),
			files: LISTENING_ASSETS.map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 })),
		}),
	);
}

const silentMicrophone = (page) =>
	page.evaluate(() => {
		navigator.mediaDevices.getUserMedia = async () => {
			const context = new AudioContext();
			const source = context.createConstantSource();
			source.offset.value = 0;
			const out = context.createMediaStreamDestination();
			source.connect(out);
			source.start();
			return out.stream;
		};
	});

const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const button = (w, name) => w.page.getByRole("button", { name, exact: true });
const say = (w, text) => w.app.evaluate((_electron, words) => globalThis.__heard.say(words), text);

/** A folder project of the app's own, with its own chat or none, on a start where the microphone is stood in for. */
async function flow(setting, body) {
	const w = await createWorld({
		answerHistory: true,
		tabs: "hidden",
		mainPreload: join(here, "fake-listening-workers.cjs"),
		rules: [{ match: /older chat/, steps: [{ text: "Older answer." }] }],
		seed: (world) => {
			mkdirSync(world.home, { recursive: true });
			writeFileSync(join(world.home, "config.yaml"), setting);
			seedListening(world.userData);
		},
		env: { NAMZU_NETWORK: "off" },
	});
	let failed = true;
	try {
		await launch(w);
		await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
		await w.page.getByLabel("Project name").fill("Garden");
		await w.page.getByRole("button", { name: "Create project" }).click();
		await expect(w.page.locator("[data-project-group]").first()).toContainText("Garden", { timeout: T });
		await expect(box(w)).toHaveAttribute("data-draft-owner", /^(?!project:)/, { timeout: T });
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
		await expect(box(w)).toBeEnabled({ timeout: T });
		await send(w, "older chat");
		await expect(w.page.getByText("Older answer.", { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		await body(w, await box(w).getAttribute("data-draft-owner"));
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
}

const pressName = (w) => w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
const startTake = async (w) => {
	await button(w, "Turn on voice input").click();
	await expect(w.page.locator(".voice-listening")).toHaveText("Listening…", { timeout: T });
};

/** The chat is not answered with until the flow says so: the box in front holds what is for it. */
const holdChat = (w) =>
	w.app.evaluate(({ ipcMain }) => {
		const channel = "namzu:openOverview";
		const answer = ipcMain._invokeHandlers.get(channel);
		const held = new Promise((release) => (globalThis.__releaseHeld = release));
		ipcMain._invokeHandlers.set(channel, async (...args) => {
			const value = await answer(...args);
			await held;
			return value;
		});
	});

/** The box of what opened has the words, the take goes on into it, and the older conversation has none. */
async function goesOn(w, older) {
	await expect(box(w)).toHaveAttribute("data-draft-owner", /^(?!project:|typed-ahead:)/, { timeout: T });
	await expect(w.page.getByText("Older answer.", { exact: true })).toHaveCount(0, { timeout: T });
	await expect(box(w)).toHaveValue("typed, said early", { timeout: T });
	await say(w, "and later");
	await expect(box(w)).toHaveValue("typed, said early and later", { timeout: 15000 });
	await expect(w.page.locator(".voice-listening")).toBeVisible();
	await button(w, "Turn off voice input").click();
	await expect(w.page.locator(".voice-listening")).toBeHidden({ timeout: T });
	await expect(box(w)).toHaveValue("typed, said early and later");
	// Back in the conversation left behind: its box has nothing of it.
	await w.page.getByRole("button", { name: "older chat", exact: true }).first().click();
	await expect(box(w)).toHaveAttribute("data-draft-owner", older, { timeout: T });
	await expect(box(w)).toHaveValue("");
}

for (const [kind, setting] of [
	["with its own chat", OWN_CHAT],
	["with no chat of its own", NO_CHAT],
])
	test(`what is dictated while a project ${kind} connects stays with the box it opens`, { timeout: 280000 }, () =>
		flow(setting, async (w, older) => {
			const gates = join(w.root, "gates");
			mkdirSync(gates, { recursive: true });
			writeFileSync(join(gates, "files.connect.hold"), "");
			w.env = { ...w.env, NAMZU_E2E_GATE_DIR: gates };
			await relaunch(w);
			await expect(w.page.getByText("Older answer.", { exact: true })).toBeVisible({ timeout: T });
			await expect.poll(() => existsSync(join(gates, "files.connect.held")), { timeout: T }).toBe(true);
			await silentMicrophone(w.page);
			await pressName(w);
			await expect(box(w)).toHaveAttribute("data-draft-owner", /^project:/, { timeout: T });
			await w.page.keyboard.type("typed, ");
			await startTake(w);
			await say(w, "said early");
			await expect(box(w)).toHaveValue("typed, said early", { timeout: T });
			rmSync(join(gates, "files.connect.hold"));
			await goesOn(w, older);
		}),
	);

test("what is dictated while a project's chat is being opened is in that chat's box", { timeout: 280000 }, () =>
	flow(OWN_CHAT, async (w, older) => {
		await silentMicrophone(w.page);
		await holdChat(w);
		await pressName(w);
		await expect(box(w)).toHaveAttribute("data-draft-owner", /^typed-ahead:/, { timeout: T });
		await w.page.keyboard.type("typed, ");
		await startTake(w);
		await say(w, "said early");
		await expect(box(w)).toHaveValue("typed, said early", { timeout: 15000 });
		await w.app.evaluate(() => globalThis.__releaseHeld());
		await goesOn(w, older);
	}),
);

test("a dictation begun before a project's name is pressed stays in its box and ends there", { timeout: 280000 }, () =>
	flow(OWN_CHAT, async (w, older) => {
		await silentMicrophone(w.page);
		await holdChat(w);
		await startTake(w);
		await say(w, "said before");
		await expect(box(w)).toHaveValue("said before", { timeout: 15000 });
		await pressName(w);
		await expect(box(w)).toHaveAttribute("data-draft-owner", /^typed-ahead:/, { timeout: T });
		await w.page.keyboard.type("typed for the chat");
		await w.app.evaluate(() => globalThis.__releaseHeld());
		await expect(box(w)).toHaveAttribute("data-draft-owner", /^(?!project:|typed-ahead:)/, { timeout: T });
		await expect(box(w)).toHaveValue("typed for the chat", { timeout: T });
		await expect(w.page.locator(".voice-listening")).toBeHidden({ timeout: T });
		await expect(button(w, "Turn on voice input")).toBeVisible({ timeout: T });
		await w.page.getByRole("button", { name: "older chat", exact: true }).first().click();
		await expect(box(w)).toHaveAttribute("data-draft-owner", older, { timeout: T });
		await expect(box(w)).toHaveValue("said before", { timeout: T });
	}),
);

test("the project pressed last takes nothing said for the one before, and the microphone is off", { timeout: 280000 }, () =>
	flow(NO_CHAT, async (w) => {
		await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
		await w.page.getByLabel("Project name").fill("Meadow");
		await w.page.getByRole("button", { name: "Create project" }).click();
		await expect(w.page.getByRole("button", { name: /^Open Meadow/ }).first()).toBeVisible({ timeout: T });
		await expect(box(w)).toHaveAttribute("data-draft-owner", /^(?!project:)/, { timeout: T });
		const gates = join(w.root, "gates");
		mkdirSync(gates, { recursive: true });
		writeFileSync(join(gates, "files.connect.hold"), "");
		w.env = { ...w.env, NAMZU_E2E_GATE_DIR: gates };
		await relaunch(w);
		await expect.poll(() => existsSync(join(gates, "files.connect.held")), { timeout: T }).toBe(true);
		await silentMicrophone(w.page);
		await pressName(w);
		await expect(box(w)).toHaveAttribute("data-draft-owner", /^project:/, { timeout: T });
		const garden = await box(w).getAttribute("data-draft-owner");
		await startTake(w);
		await say(w, "for the garden");
		await expect(box(w)).toHaveValue("for the garden", { timeout: 15000 });
		await w.page.getByRole("button", { name: /^Open Meadow/ }).first().click();
		await expect(box(w)).not.toHaveAttribute("data-draft-owner", garden, { timeout: T });
		await expect(w.page.locator(".voice-listening")).toBeHidden({ timeout: T });
		await expect(box(w)).toHaveValue("");
		rmSync(join(gates, "files.connect.hold"));
		await expect(box(w)).toHaveAttribute("data-draft-owner", /^(?!project:|typed-ahead:)/, { timeout: T });
		await expect(box(w)).toHaveValue("");
		await expect(w.page.locator(".voice-listening")).toBeHidden();
	}),
);
