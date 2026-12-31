// The microphone in the message box writes into the box, in real Electron. The speech model is not
// needed: the listening worker threads are stood in for (fake-listening-workers.cjs) and the page's
// microphone is a silent generated stream, so no capture device is ever opened.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-dictation.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, truncateSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, launch, openProjectHome, relaunch } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";
import { LISTENING_ASSETS, LISTENING_MODEL_REVISION } from "../dist/main/local-listening-assets.js";

const T = 60000;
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

/** A silent stream the page makes itself stands in for the microphone. */
const silentMicrophone = (page) =>
	page.evaluate(() => {
		navigator.mediaDevices.getUserMedia = async () => {
			const context = new AudioContext();
			const source = context.createConstantSource();
			source.offset.value = 0;
			const out = context.createMediaStreamDestination();
			source.connect(out);
			source.start();
			window.__microphone = out.stream.getTracks();
			return out.stream;
		};
	});

const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const button = (w, name) => w.page.getByRole("button", { name, exact: true });
const say = (w, text) => w.app.evaluate((_electron, words) => globalThis.__heard.say(words), text);
const caretTo = (w, at) =>
	box(w).evaluate((element, position) => {
		element.focus();
		element.setSelectionRange(position, position);
	}, at);

test(
	"dictation writes into the box at the caret, sends nothing, and Escape takes it back",
	{ timeout: 240000 },
	async () => {
		const w = await createWorld({
			mainPreload: join(here, "fake-listening-workers.cjs"),
			seed: (world) => seedListening(world.userData),
		});
		let failed = true;
		try {
			await launch(w);
			await silentMicrophone(w.page);
			// The box of a conversation with no project, still empty: the first words make its place
			// ready behind it, and the take goes on into the same box.
			await expect(box(w)).toBeEnabled({ timeout: T });
			await button(w, "Turn on voice input").click();
			await expect(w.page.locator(".voice-listening")).toHaveText("Listening…", { timeout: T });
			await say(w, "hello");
			await expect(box(w)).toHaveValue("hello", { timeout: T });
			await say(w, "there");
			await expect(box(w)).toHaveValue("hello there", { timeout: T });
			await button(w, "Turn off voice input").click();
			await expect(w.page.locator(".voice-listening")).toBeHidden({ timeout: T });

			await openProjectHome(w);
			// No first message yet: the microphone is there to use all the same.
			const mic = button(w, "Turn on voice input");
			await expect(mic).toBeVisible({ timeout: T });
			await expect(mic).toHaveAttribute("aria-disabled", "false");
			await box(w).fill("Please");

			await mic.click();
			await expect(w.page.locator(".voice-listening")).toHaveText("Listening…", { timeout: T });
			await say(w, "open the notes");
			await expect(box(w)).toHaveValue("Please open the notes", { timeout: T });
			await say(w, "and write a list.");
			await expect(box(w)).toHaveValue("Please open the notes and write a list.", { timeout: T });
			await button(w, "Turn off voice input").click();
			await expect(w.page.locator(".voice-listening")).toBeHidden({ timeout: T });
			await expect(box(w)).toHaveValue("Please open the notes and write a list.");

			// A second take in the middle of the text, then Escape.
			await caretTo(w, "Please".length);
			await button(w, "Turn on voice input").click();
			await expect(w.page.locator(".voice-listening")).toBeVisible({ timeout: T });
			await say(w, "first");
			await expect(box(w)).toHaveValue("Please first open the notes and write a list.", { timeout: T });
			await box(w).press("Escape");
			await expect(box(w)).toHaveValue("Please open the notes and write a list.", { timeout: T });
			await expect(w.page.locator(".voice-listening")).toBeHidden({ timeout: T });
			await expect(w.page.locator("[data-message-role='user']")).toHaveCount(0);

			// The other way stands behind the arrow, and is remembered.
			await button(w, "Voice input mode").click();
			await expect(w.page.getByRole("menuitemradio", { name: "Dictation" })).toBeChecked();
			await w.page.getByRole("menuitemradio", { name: "Hands-free" }).click();
			await expect(w.page.getByRole("menu")).toHaveCount(0);
			await relaunch(w);
			await expect(box(w)).toBeVisible({ timeout: T });
			await expect(button(w, "Voice input mode")).toBeVisible({ timeout: T });
			await button(w, "Voice input mode").click();
			await expect(w.page.getByRole("menuitemradio", { name: "Hands-free" })).toBeChecked();
			await w.page.keyboard.press("Escape");
			await expect(box(w)).toHaveValue("Please open the notes and write a list.");

			assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(w, { failed });
		}
	},
);

/** The system takes the microphone away, as when it is unplugged. */
const unplug = (w) => w.page.evaluate(() => window.__microphone.forEach((track) => track.dispatchEvent(new Event("ended"))));

test("a dictation that is cut off says what became of the words", { timeout: 240000 }, async () => {
	const w = await createWorld({
		mainPreload: join(here, "fake-listening-workers.cjs"),
		seed: (world) => seedListening(world.userData),
	});
	let failed = true;
	try {
		await launch(w);
		await silentMicrophone(w.page);
		await openProjectHome(w);
		const notice = w.page.locator(".voice-notice");
		const listen = async () => {
			await button(w, "Turn on voice input").click();
			await expect(w.page.locator(".voice-listening")).toHaveText("Listening…", { timeout: T });
		};

		await listen();
		await say(w, "a whole sentence.");
		await expect(box(w)).toHaveValue("a whole sentence.", { timeout: T });
		await unplug(w);
		await expect(w.page.locator(".voice-listening")).toBeHidden({ timeout: T });
		await expect(notice).toContainText("The microphone stopped working. What you said up to then is in the message box.");
		await expect(box(w)).toHaveValue("a whole sentence.");
		// The words are gone from the box: so is what was said of them.
		await box(w).fill("");
		await expect(notice).toHaveCount(0);

		await listen();
		await unplug(w);
		await expect(notice).toContainText("The microphone stopped working. Check that it is connected");
		await expect(notice).not.toContainText("message box");
		await expect(w.page.locator(".voice-listening")).toBeHidden({ timeout: T });

		await listen();
		await say(w, "some words");
		await expect(box(w)).toHaveValue("some words", { timeout: T });
		await w.app.evaluate(() => globalThis.__heard.fail());
		await say(w, "lost words");
		await expect(notice).toContainText("The end of what you said may be missing.", { timeout: T });
		await expect(box(w)).toHaveValue("some words");
		failed = false;
	} finally {
		// The recognizer's failure is this flow's own and is logged.
		await dispose(w, { failed, allow: [...ALLOWED, { source: "main", pattern: /stand-in recognizer failed|voiceInput/i, reason: "The flow fails the recognizer itself." }] });
	}
});
