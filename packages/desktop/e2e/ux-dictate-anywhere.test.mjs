// Speaking into any app, in real Electron on a Mac. The speech model is stood in for by the listening
// workers (fake-listening-workers.cjs) and the Mac helper by a socket this flow answers, at the path
// the app's helper would listen on. The pill's microphone is Chromium's generated one. No key is
// registered, no window is seen and nothing is typed outside the app under test.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/ux-dictate-anywhere.test.mjs
import assert from "node:assert/strict";
import {
	chmodSync,
	mkdirSync,
	readFileSync,
	truncateSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	macHelperPaths,
	macHelperSourceHash,
	macHelperSourcePath,
} from "../../computer-use/dist/a11y/macos-helper.js";
import {
	LISTENING_ASSETS,
	LISTENING_MODEL_REVISION,
} from "../dist/main/local-listening-assets.js";
import {
	createWorld,
	dispose,
	expect,
	launch,
	openProjectHome,
	relaunch,
} from "./harness.mjs";

const T = 60000;
const KEYS = "Ctrl+Alt+D";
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
			files: LISTENING_ASSETS.map(({ name, bytes, sha256 }) => ({
				name,
				bytes,
				sha256,
			})),
		}),
	);
}

/** A helper that looks built to the app, and answers on its socket what `state` says. */
async function standInHelper(home) {
	const hash = macHelperSourceHash(readFileSync(macHelperSourcePath(), "utf8"));
	const paths = macHelperPaths({ NAMZU_HOME: home }, hash);
	mkdirSync(dirname(paths.executable), { recursive: true });
	writeFileSync(paths.executable, "a stand-in that is never started\n");
	chmodSync(paths.executable, 0o700);
	writeFileSync(
		paths.state,
		JSON.stringify({ hash: paths.hash, signing: "identity" }),
	);
	mkdirSync(dirname(paths.socket), { recursive: true });
	const state = { field: "text", typed: [], asked: [] };
	/** What the helper would tell of the watched key, all at once. */
	state.key = (...states) =>
		state.hold.socket.write(
			states
				.map((said) => `${JSON.stringify({ event: "hold_key", state: said })}\n`)
				.join(""),
		);
	const answers = {
		permissions: () => ({
			bundleId: "com.namzu.computer-use",
			path: paths.bundle,
			accessibility: true,
			screenCapture: true,
		}),
		shortcuts_taken: (request) => ({
			taken: request.shortcuts.map(() => false),
		}),
		dictation_target: () => ({
			token: 1,
			accessibility: true,
			field: state.field,
			terminal: false,
			app: "TextEdit",
			pid: 4242,
			hwnd: 77,
		}),
		dictation_place: () => ({
			accessibility: true,
			same: true,
			field: state.field,
			before: "m.",
			actionRevision: 5,
		}),
		live_person: () => ({ acting: false, escaped: false }),
		live_text: (request) => {
			state.typed.push(request);
			return { done: true, typed: request.text.length, hwnd: request.hwnd };
		},
		hold_key: () => ({}),
		// Nothing is quieted here: the flow only sees that the app asks, and in what order.
		sound_quiet: () => ({}),
		sound_restore: () => ({}),
	};
	const connections = new Set();
	const server = createServer((socket) => {
		connections.add(socket);
		socket.on("close", () => {
			connections.delete(socket);
			if (state.hold?.socket === socket) state.hold = undefined;
		});
		socket.on("error", () => {});
		socket.write(
			`${JSON.stringify({ ok: true, hello: true, version: 1, displays: [] })}\n`,
		);
		let buffer = "";
		socket.on("data", (data) => {
			buffer += data;
			for (
				let end = buffer.indexOf("\n");
				end >= 0;
				end = buffer.indexOf("\n")
			) {
				const request = JSON.parse(buffer.slice(0, end));
				buffer = buffer.slice(end + 1);
				if (request.cmd === "quit") continue;
				state.asked.push(request.cmd);
				// The watch of the held key stays on its own connection, which the events go down.
				if (request.cmd === "hold_key")
					state.hold = { socket, key: request.key };
				const answer = answers[request.cmd];
				socket.write(
					`${JSON.stringify(
						answer
							? { id: request.id, ok: true, ...answer(request) }
							: {
									id: request.id,
									ok: false,
									code: "unknown_command",
									message: "not here",
								},
					)}\n`,
				);
			}
		});
	});
	await new Promise((resolve, reject) =>
		server.once("error", reject).listen(paths.socket, resolve),
	);
	state.close = () => {
		for (const socket of connections) socket.destroy();
		return new Promise((resolve) => server.close(resolve));
	};
	return state;
}

const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const press = (w) =>
	w.app.evaluate((_electron, keys) => globalThis.__keys.get(keys)(), KEYS);
/** The pill's page, or undefined before the first press. */
const pill = (w) =>
	w.app.windows().find((page) => page.url().endsWith("dictate-anywhere.html"));
const listening = async (w) => {
	await expect.poll(() => !!pill(w), { timeout: T }).toBe(true);
	await expect(pill(w).getByRole("status", { name: "Listening" })).toBeVisible({
		timeout: T,
	});
};
/** Says it, and waits until audio from the pill has carried it to the recognizer. */
const say = async (w, text) => {
	await w.app.evaluate(
		(_electron, words) => globalThis.__heard.say(words),
		text,
	);
	await expect
		.poll(() => w.app.evaluate(() => globalThis.__heard.reported()), {
			timeout: T,
		})
		.toBe(true);
};
const clipboard = (w) =>
	w.app.evaluate(({ clipboard: board }) => board.readText());
const pillVisible = (w) =>
	w.app.evaluate(({ BrowserWindow }) =>
		BrowserWindow.getAllWindows()
			.filter((window) =>
				window.webContents.getURL().endsWith("dictate-anywhere.html"),
			)
			.map((window) => ({
				visible: window.isVisible(),
				focused: window.isFocused(),
				focusable: window.isFocusable(),
			})),
	);

test(
	"a key starts and ends speaking, into Namzu's own box or another app's field",
	{ timeout: 240000, skip: process.platform !== "darwin" },
	async () => {
		const w = await createWorld({
			mainPreload: join(here, "fake-listening-workers.cjs"),
			seed: (world) => seedListening(world.userData),
		});
		const helper = await standInHelper(w.home);
		let failed = true;
		try {
			await launch(w);
			await w.app.evaluate(({ globalShortcut, systemPreferences }) => {
				globalThis.__keys = new Map();
				// The harness's stand-in keeps the keys from the system; this keeps what they would run.
				const register = globalShortcut.register;
				globalShortcut.register = (keys, run) => {
					globalThis.__keys.set(keys, run);
					return register(keys, run);
				};
				systemPreferences.getMediaAccessStatus = () => "granted";
			});
			await w.page.evaluate(
				(keys) => window.namzu.setSettings({ dictateAnywhereShortcut: keys }),
				KEYS,
			);
			await expect
				.poll(
					() => w.app.evaluate((_e, keys) => globalThis.__keys.has(keys), KEYS),
					{ timeout: T },
				)
				.toBe(true);
			await openProjectHome(w);
			await w.app.evaluate(({ clipboard: board }) =>
				board.writeText("untouched"),
			);

			// Namzu's own box has the keyboard: the words stand at the caret.
			await box(w).fill("Please");
			await box(w).focus();
			await press(w);
			await listening(w);
			assert.deepEqual(await pillVisible(w), [
				{ visible: true, focused: false, focusable: false },
			]);
			await say(w, "open the notes");
			await press(w);
			await expect(box(w)).toHaveValue("Please open the notes", { timeout: T });
			await expect
				.poll(async () => (await pillVisible(w))[0].visible, { timeout: T })
				.toBe(false);
			assert.equal(await clipboard(w), "untouched");
			assert.equal(
				helper.typed.length,
				0,
				"Namzu's own box is never typed into with keys",
			);

			// The same box, now holding another conversation's words: nothing is written into it.
			await box(w).fill("");
			await box(w).focus();
			await press(w);
			await listening(w);
			await w.page.getByRole("tab", { name: /: project$/ }).click();
			await expect(w.page.locator("[data-project-welcome]")).toBeVisible({ timeout: T });
			await box(w).focus();
			await say(w, "words meant for the new one");
			await press(w);
			await expect(pill(w).getByRole("status")).toHaveText(
				"You moved. Copied to the clipboard.",
				{ timeout: T },
			);
			await expect(box(w)).toHaveValue("");
			assert.equal(await clipboard(w), "words meant for the new one");
			await expect
				.poll(async () => (await pillVisible(w))[0].visible, { timeout: T })
				.toBe(false);
			await w.app.evaluate(({ clipboard: board }) =>
				board.writeText("untouched"),
			);

			// Namzu's window loses the keyboard while its box was being spoken into: nothing is written.
			await box(w).fill("Please");
			await box(w).focus();
			await press(w);
			await listening(w);
			await say(w, "secret for mail");
			await w.app.evaluate(({ BrowserWindow }) =>
				BrowserWindow.getFocusedWindow()?.blur(),
			);
			await press(w);
			await expect(pill(w).getByRole("status")).toHaveText(
				"You moved. Copied to the clipboard.",
				{ timeout: T },
			);
			await expect(box(w)).toHaveValue("Please");
			assert.equal(await clipboard(w), "secret for mail");
			assert.equal(helper.typed.length, 0);
			await expect
				.poll(async () => (await pillVisible(w))[0].visible, { timeout: T })
				.toBe(false);
			await w.app.evaluate(({ clipboard: board }) =>
				board.writeText("untouched"),
			);

			// Another app has the keyboard: the helper types at its caret.
			await w.app.evaluate(({ BrowserWindow }) =>
				BrowserWindow.getFocusedWindow()?.blur(),
			);
			const sound = () =>
				helper.asked.filter((cmd) => cmd.startsWith("sound_"));
			const heard = sound().length;
			await press(w);
			await listening(w);
			await say(w, "and write a list.");
			// Muted once the start sound is over, and back as the take stops listening.
			await expect
				.poll(() => sound().slice(heard), { timeout: T })
				.toEqual(["sound_quiet"]);
			await press(w);
			await expect
				.poll(() => sound().slice(heard), { timeout: T })
				.toEqual(["sound_quiet", "sound_restore"]);
			await expect.poll(() => helper.typed.length, { timeout: T }).toBe(1);
			const [typed] = helper.typed;
			assert.equal(typed.text, " and write a list.");
			assert.equal(typed.dictation, 1);
			assert.equal(typed.pid, 4242);
			assert.equal(typed.hwnd, 77);
			assert.equal(await clipboard(w), "untouched");

			// Escape cannot be pressed here; a password field is not listened in at all.
			helper.field = "password";
			await press(w);
			await expect(pill(w).getByRole("status")).toHaveText(
				"Not in a password field.",
				{ timeout: T },
			);
			assert.equal(helper.typed.length, 1);
			// Where nothing is listened to, nothing is muted.
			assert.equal(sound().length, heard + 2);
			await expect
				.poll(async () => (await pillVisible(w))[0].visible, { timeout: T })
				.toBe(false);
			// The held key: nothing is watched until one is chosen.
			assert.equal(helper.hold, undefined);
			helper.field = "text";
			await w.page.evaluate(() =>
				window.namzu.setSettings({ dictateAnywhereHoldKey: "right-command" }),
			);
			await expect
				.poll(() => helper.hold?.key, { timeout: T })
				.toBe("right-command");

			// Held, spoken into and let go.
			helper.key("down");
			await listening(w);
			await say(w, "held words");
			// Longer than a tap, however fast the steps above went.
			await new Promise((resolve) => setTimeout(resolve, 300));
			helper.key("up");
			await expect.poll(() => helper.typed.length, { timeout: T }).toBe(2);
			assert.equal(helper.typed[1].text, " held words");

			// Two taps keep it listening with the key up, until the next press.
			helper.key("down", "up", "down", "up");
			await listening(w);
			await say(w, "kept words");
			assert.equal(helper.typed.length, 2);
			helper.key("down", "up");
			await expect.poll(() => helper.typed.length, { timeout: T }).toBe(3);
			assert.equal(helper.typed[2].text, " kept words");

			// A chosen key is watched again as soon as the app is back.
			await relaunch(w);
			await expect
				.poll(() => helper.hold?.key, { timeout: T })
				.toBe("right-command");
			await w.app.evaluate(({ clipboard: board }) =>
				board.writeText("untouched"),
			);

			// Off again: the connection that watched is gone.
			await w.page.evaluate(() =>
				window.namzu.setSettings({ dictateAnywhereHoldKey: "off" }),
			);
			await expect.poll(() => helper.hold, { timeout: T }).toBeUndefined();
			assert.equal(await clipboard(w), "untouched");
			assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await helper.close();
			await dispose(w, { failed });
		}
	},
);
