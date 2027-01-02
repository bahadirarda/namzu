// Namzu started again while the last one is still quitting, with the real single-instance lock: two
// processes of the app on one user data folder. The windows of the quitting one are gone at once, the
// new one waits without a word and then opens its own window with the file it was given. One that gets
// no word from a running Namzu asks whether to end it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, watch, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, launch, startAlone } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const home = /^(Good (morning|afternoon|evening)|Working late\?)$/;
const here = dirname(fileURLToPath(import.meta.url));

/**
 * On Linux a page is ended by telling it to end itself, and this is its last line. Elsewhere its process is
 * ended from outside and says nothing. Only the flow that ends its page on purpose may log it.
 */
const PAGE_ENDED = {
	source: "main",
	pattern: /FATAL:content\/child\/child_thread_impl\.cc:\d+\] Crashing because hung$/,
	reason: "The flow ends the window's page on purpose (forcefullyCrashRenderer).",
};

/**
 * Starts Namzu and waits until its window is on the screen. Its page can be read before that: the window
 * is shown once the page has painted.
 */
async function open(world) {
	const { app, page } = await launch(world);
	await expect(page.getByRole("heading", { name: home })).toBeVisible({ timeout: 60000 });
	const window = await app.browserWindow(page);
	await expect.poll(() => window.evaluate((shown) => shown.isVisible()), { timeout: 60000 }).toBe(true);
	return { app, page };
}

/**
 * Quits the app and holds its very last step: the work of the quit is done, the lock is still held.
 * The next quit goes through.
 * Answers how many windows were on the screen at each step: asked, the work began, the work is done.
 */
const quitAndHold = (app) =>
	app.evaluate(
		({ app, BrowserWindow }) =>
			new Promise((held) => {
				const onScreen = [];
				const hold = (event) => {
					onScreen.push(
						BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed() && window.isVisible()).length,
					);
					// The app's own listener came first and stops the quit until its work is done.
					if (event.defaultPrevented) return;
					event.preventDefault();
					app.off("before-quit", hold);
					held(onScreen);
				};
				app.on("before-quit", hold);
				app.quit();
			}),
	);

/** The last step that matters of the next quit goes wrong, once. */
const failNextQuit = (app) =>
	app.evaluate(() => {
		const { Server } = process.getBuiltinModule("node:http");
		const { closeAllConnections } = Server.prototype;
		Server.prototype.closeAllConnections = () => {
			Server.prototype.closeAllConnections = closeAllConnections;
			throw new Error("made to fail");
		};
	});

/** The running Namzus of this world, and the helpers that wait for one to end to start it again. */
const namzusOf = (world) =>
	process.platform === "win32"
		? []
		: execFileSync("ps", ["-A", "-ww", "-o", "pid=,command="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })
				.split("\n")
				.filter((line) => line.includes(`--user-data-dir=${world.userData}`) && /--type=relauncher|^(?!.*--type=)/.test(line));

/** After a flow that failed, a Namzu nobody drives may have come back. */
const endNamzus = (world) => {
	for (const line of namzusOf(world)) process.kill(Number.parseInt(line, 10), "SIGKILL");
};

/** What the watched starts of this world did, and the way to wait for one of those lines. */
function watched(world) {
	const file = join(world.root, "second-start.ndjson");
	writeFileSync(file, "");
	world.env = { ...world.env, NAMZU_E2E_SECOND_START_FILE: file };
	world.mainPreload = join(here, "second-start-watch.cjs");
	const lines = () => readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
	return {
		lines,
		line: (wanted) =>
			new Promise((found) => {
				const look = () => {
					const line = lines().find(wanted);
					if (!line) return;
					watcher.close();
					found(line);
				};
				const watcher = watch(file, look);
				look();
			}),
	};
}

test("started again while it still quits, Namzu waits and brings its window", { timeout: 300000 }, async () => {
	const world = await createWorld({ env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		const first = await open(world);
		const pid = first.app.process().pid;
		const ended = once(first.app.process(), "exit");
		assert.deepEqual(await quitAndHold(first.app), [1, 0, 0], "the window is gone before the work of the quit");

		// The second start carries a file, as "Open with" gives it.
		const given = join(world.root, "given.nzx");
		writeFileSync(given, "not a package");
		world.electronArgs = [given];
		const second = watched(world);
		const starting = launch(world);
		// A second start that ends instead of waiting fails the flow here.
		const waits = await Promise.race([second.line((line) => line.waits), starting.then(() => undefined)]);
		assert.ok(waits, "the second start waits for the first");
		assert.equal(waits.waits, pid);
		await first.app.evaluate(({ app }) => void setImmediate(() => app.quit()));
		assert.equal((await ended)[0], 0);

		const { page } = await starting;
		// The file is no real package: that this is said shows that it came along.
		await expect(page.getByRole("alertdialog", { name: "This file was not added" })).toBeVisible({ timeout: 60000 });
		const log = readFileSync(join(world.userData, "logs", "desktop.ndjson"), "utf8");
		assert.match(log, /second_launch_waited/);
		assert.doesNotMatch(log, /second_launch_refused/);
		assert.deepEqual(second.lines().filter((line) => line.question), []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a start that comes while a quit is still being decided is told to wait, not that Namzu is there", { timeout: 300000 }, async () => {
	const world = await createWorld({ env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		const { app, page } = await open(world);
		// An app that has ended can no longer be asked for its process.
		const child = app.process();
		const ended = once(child, "exit");
		// The quit has only begun to ask the windows what they hold when the other start knocks.
		const now = await app.evaluate(({ app }) => {
			app.quit();
			app.emit("second-instance", {}, [process.execPath], process.cwd(), {});
			return Date.now();
		});
		assert.equal((await ended)[0], 0);
		assert.equal(existsSync(join(world.userData, "second-launch-answered")), false);
		const word = JSON.parse(readFileSync(join(world.userData, "closing-instance"), "utf8"));
		assert.equal(word.pid, child.pid);
		assert.ok(word.until > now);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a start that comes while Namzu says that something did not save brings its window forward", { timeout: 300000 }, async () => {
	const world = await createWorld({ env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		const { app, page } = await open(world);
		// The page holds something that can be saved, but does not save.
		await page.evaluate(() => {
			window.namzuUnsavedWork = {
				list: () => [{ what: "notes.md", savable: true }],
				save: async () => ["notes.md"],
			};
		});
		const told = await app.evaluate(
			({ app, BrowserWindow, dialog }) =>
				new Promise((done) => {
					dialog.showMessageBox = async ({ message, buttons }) => {
						const save = buttons.indexOf("Save and quit");
						if (save >= 0) return { response: save };
						// This box stays open while the other start knocks.
						const [window] = BrowserWindow.getAllWindows();
						window.hide();
						app.emit("second-instance", {}, [process.execPath], process.cwd(), {});
						done({ message, visible: window.isVisible() });
						return new Promise((close) => {
							globalThis.__closeBox = () => close({ response: 0 });
						});
					};
					app.quit();
				}),
		);
		assert.deepEqual(told, { message: "Some of your work couldn’t be saved.", visible: true });
		assert.equal(existsSync(join(world.userData, "second-launch-answered")), true);
		assert.equal(existsSync(join(world.userData, "closing-instance")), false);
		await page.evaluate(() => {
			window.namzuUnsavedWork = { list: () => [], save: async () => [] };
		});
		await app.evaluate(() => globalThis.__closeBox());
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a quit that fails brings back a window that was not on the screen yet, with its page", { timeout: 300000 }, async () => {
	const world = await createWorld({ env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		const { app, page } = await open(world);
		await failNextQuit(app);
		const before = await app.evaluate(
			({ app, BrowserWindow, dialog }) =>
				new Promise((failedToQuit) => {
					const [window] = BrowserWindow.getAllWindows();
					window.hide();
					// The page ends, and the reload that follows is held until the quit has begun its work.
					const later = globalThis.setTimeout;
					const reloads = [];
					globalThis.setTimeout = (run, ms, ...args) => {
						if (ms !== 500) return later(run, ms, ...args);
						reloads.push(run);
						return later(() => {}, 0);
					};
					let held;
					window.webContents.once("render-process-gone", () => {
						globalThis.setTimeout = later;
						held = reloads.length > 0;
						// The first time the quit is only looked at, the second time its work has begun.
						app.once("before-quit", () =>
							app.once("before-quit", () => {
								for (const reload of reloads) reload();
							}),
						);
						app.quit();
					});
					dialog.showErrorBox = (title) => {
						globalThis.__loaded = false;
						window.webContents.once("did-finish-load", () => {
							globalThis.__loaded = true;
						});
						failedToQuit({ title, held, visible: window.isVisible() });
					};
					window.webContents.forcefullyCrashRenderer();
				}),
		);
		assert.deepEqual(before, { title: "Namzu couldn’t close cleanly", held: true, visible: true });
		await expect.poll(() => app.evaluate(() => globalThis.__loaded), { timeout: 60000 }).toBe(true);
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED, PAGE_ENDED] });
	}
});

test("after a quit that failed, the next one asks about unsaved work again", { timeout: 300000 }, async () => {
	const world = await createWorld({ env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		const { app, page } = await open(world);
		await page.evaluate(() => {
			window.namzuUnsavedWork = {
				list: () => [{ what: "notes.md", savable: true }],
				save: async () => [],
			};
		});
		await failNextQuit(app);
		const said = await app.evaluate(
			({ app, dialog }) =>
				new Promise((done) => {
					const boxes = [];
					// A quit that goes through without asking ends here.
					const unasked = (event) => {
						if (event.defaultPrevented) return;
						event.preventDefault();
						finish([...boxes, "quit"]);
					};
					const finish = (said) => {
						app.off("before-quit", unasked);
						done(said);
					};
					// Agreed to the first time; the second time the person stays.
					dialog.showMessageBox = async ({ title, buttons }) => {
						boxes.push(title);
						if (boxes.length === 1) return { response: buttons.indexOf("Quit and discard") };
						finish(boxes);
						return { response: buttons.indexOf("Stay") };
					};
					dialog.showErrorBox = (title) => {
						boxes.push(title);
						app.quit();
					};
					app.on("before-quit", unasked);
					app.quit();
				}),
		);
		assert.deepEqual(said, [
			"Quitting loses unsaved work",
			"Namzu couldn’t close cleanly",
			"Quitting loses unsaved work",
		]);
		await page.evaluate(() => {
			window.namzuUnsavedWork = { list: () => [], save: async () => [] };
		});
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a restart whose quit failed does not come after a later quit", { timeout: 300000 }, async () => {
	const world = await createWorld({ env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		const { app, page } = await open(world);
		await failNextQuit(app);
		await app.evaluate(({ dialog }) => {
			globalThis.__box = new Promise((shown) => {
				dialog.showErrorBox = (title) => shown(title);
			});
		});
		await page.evaluate(() => window.namzu.restartApp());
		assert.equal(await app.evaluate(() => globalThis.__box), "Namzu couldn’t close cleanly");
		// A helper that waits cannot be called off: whatever ends this Namzu would start the next.
		assert.deepEqual(namzusOf(world).filter((line) => line.includes("--type=relauncher")), []);

		const ended = once(app.process(), "exit");
		await app.evaluate(({ app }) => void setImmediate(() => app.quit()));
		assert.equal((await ended)[0], 0);
		assert.deepEqual(namzusOf(world), []);
		failed = false;
	} finally {
		if (failed) endNamzus(world);
		await dispose(world, { failed });
	}
});

test("a restart asked for in the app brings Namzu back once", { timeout: 300000 }, async () => {
	const world = await createWorld({ env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		const starts = watched(world);
		const { app, page } = await open(world);
		const child = app.process();
		const ended = once(child, "exit");
		// Pressed twice.
		await page.evaluate(() => {
			void window.namzu.restartApp();
			void window.namzu.restartApp();
		});
		assert.equal((await ended)[0], 0);
		const { window: next } = await starts.line((line) => line.window && line.window !== child.pid);
		assert.deepEqual(namzusOf(world).map((line) => Number.parseInt(line, 10)), [next]);
		process.kill(next, "SIGTERM");
		await expect.poll(() => namzusOf(world), { timeout: 60000 }).toEqual([]);
		failed = false;
	} finally {
		if (failed) endNamzus(world);
		await dispose(world, { failed });
	}
});

test("a running Namzu that says nothing is asked about, and Cancel leaves it alone", { timeout: 300000 }, async () => {
	const world = await createWorld({ env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		const first = await open(world);
		await first.app.evaluate(({ app }) => void app.removeAllListeners("second-instance"));

		const second = watched(world);
		// It hands the question to a start of its own and ends.
		await once(startAlone(world), "exit");
		const asked = await second.line((line) => line.question);
		assert.equal(asked.question, "Namzu is already running but not responding.");
		assert.deepEqual(asked.buttons, ["End the old Namzu and start", "Cancel"]);
		// The start that asked ends; the one it asked about goes on.
		await expect
			.poll(() => {
				try {
					return process.kill(asked.pid, 0);
				} catch {
					return false;
				}
			}, { timeout: 60000 })
			.toBe(false);
		await expect(first.page.getByRole("heading", { name: home })).toBeVisible();
		assert.deepEqual(second.lines().filter((line) => line.window), [], "the second start has no window");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
