// Real-Electron harness for Namzu Desktop. No paid model, no owner data:
// a frozen copy of dist/, a temp userData, a temp NAMZU_HOME and a temp HOME,
// the real CLI host (packages/cli/dist) and a scripted local model server.
import { execFileSync, spawn } from "node:child_process";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readlinkSync,
	rmSync,
	symlinkSync,
	writeFileSync,
	existsSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { holdDisplayForThisProcess } from "./display-lock.mjs";
import { startFakeMessages } from "./fake-messages.mjs";
import { startFakeModel } from "./fake-model.mjs";
import { checkLogs, collectLogs, engineStderrFile } from "./log-check.mjs";
import { quietLaunch } from "./mac-quiet.mjs";

// Parallel test files share one display; only one of them drives Electron at a time (see display-lock.mjs).
await holdDisplayForThisProcess();

const here = dirname(fileURLToPath(import.meta.url));
export const desktopRoot = resolve(here, "..");
export const repoRoot = resolve(desktopRoot, "../..");
const require = createRequire(join(desktopRoot, "package.json"));
const { _electron, expect } = require("@playwright/test");
export { expect };

// Only what a display and a shell need is inherited; no credential variable of the caller reaches the app.
const INHERIT =
	/^(PATH|DISPLAY|XAUTHORITY|LANG|LC_[A-Z_]+|TMPDIR|TERM|TZ|SHELL|USER|LOGNAME|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|WSL_DISTRO_NAME|WSL_INTEROP)$/;

/** Freeze dist/ so a sibling rebuild cannot pull files out from under a run. */
export function freezeApp(root) {
	const app = join(root, "app");
	if (existsSync(app)) return app;
	mkdirSync(app, { recursive: true });
	cpSync(join(desktopRoot, "dist"), join(app, "dist"), { recursive: true });
	cpSync(join(desktopRoot, "package.json"), join(app, "package.json"));
	symlinkSync(
		join(desktopRoot, "node_modules"),
		join(app, "node_modules"),
		"dir",
	);
	return app;
}

/**
 * `firstRun: "show"` leaves the first-run page in place for a flow about it; every other flow starts
 * with the first run already over, the way a person who pressed Skip would.
 * @param {{ firstRun?: "show", rules?: any[], seed?: (ctx: any) => Promise<void> | void, models?: (string | { id: string, [key: string]: unknown })[], keepRoot?: string, files?: Record<string,string> }} opts
 */
export async function createWorld(opts = {}) {
	const root = opts.keepRoot ?? mkdtempSync(join(tmpdir(), "namzu-e2e-"));
	const dirs = {
		root,
		project: join(root, "project"),
		home: join(root, "namzu"),
		osHome: join(root, "os-home"),
		userData: join(root, "userdata"),
		shots: join(root, "shots"),
	};
	for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
	mkdirSync(join(dirs.project, ".git"), { recursive: true });
	writeFileSync(
		join(dirs.project, "namzu.config.json"),
		JSON.stringify({ sandbox: { enabled: false } }),
	);
	for (const [name, body] of Object.entries(opts.files ?? {})) {
		mkdirSync(dirname(join(dirs.project, name)), { recursive: true });
		writeFileSync(join(dirs.project, name), body);
	}
	if (!opts.noPrefs && !existsSync(join(dirs.home, "preferences.json"))) {
		writeFileSync(
			join(dirs.home, "preferences.json"),
			JSON.stringify({
				version: 3,
				providers: opts.providers ?? [{ id: "openai", model: opts.model ?? "gpt-e2e-1" }],
				subagents: { active: [] },
			}),
		);
	}
	const model = await startFakeModel(opts.rules ?? [], {
		models: opts.models,
		strictHistory: opts.strictHistory,
		title: opts.title,
		answerHistory: opts.answerHistory,
		answerAudit: opts.answerAudit,
		commitMessage: opts.commitMessage,
		promptSuggestion: opts.promptSuggestion,
	});
	// A second scripted provider, on the Messages wire, for a flow that switches between two services.
	const messages = opts.messagesRules
		? await startFakeMessages(opts.messagesRules, { models: opts.messagesModels })
		: undefined;
	const world = {
		...dirs,
		model,
		messages,
		app: null,
		page: null,
		cleanup: null,
		pathPrefix: opts.pathPrefix,
		env: opts.env,
		noKey: opts.noKey === true,
		electronArgs: opts.electronArgs,
		tabs: opts.tabs,
		noCli: opts.noCli === true,
		pageNeverLoads: opts.pageNeverLoads === true,
		firstRun: opts.firstRun,
		/** A CommonJS file loaded into the app's main process before the app's own code. */
		mainPreload: opts.mainPreload,
	};
	await opts.seed?.(world);
	return world;
}

/** The program, arguments and environment the app of this world is started with. */
function startOf(world) {
	const appDir = freezeApp(world.root);
	// The strip of conversation tabs is off by default now. The flows written for the strip keep it
	// on unless the world says `tabs: "hidden"`, which is the default a new person gets.
	const settingsFile = join(world.userData, "desktop-settings.json");
	if (world.tabs !== "hidden" && !existsSync(settingsFile))
		writeFileSync(settingsFile, JSON.stringify({ version: 1, showConversationTabs: true }));
	// The first run is over for every flow but the ones about it, so each starts on the normal welcome.
	const firstRunFile = join(world.userData, "first-run.json");
	if (world.firstRun !== "show" && !existsSync(firstRunFile))
		writeFileSync(
			firstRunFile,
			JSON.stringify({ version: 1, finishedAt: "2026-01-01T00:00:00.000Z", outcome: "skipped" }),
		);
	const env = {};
	for (const [k, v] of Object.entries(process.env)) {
		// Windows spells it `Path`: one name, so a flow's own PATH replaces it instead of sitting beside it.
		const name = process.platform === "win32" && k.toUpperCase() === "PATH" ? "PATH" : k;
		if (INHERIT.test(name) && v !== undefined) env[name] = v;
	}
	// Programs the flow wants found first on PATH (a stand-in for an installed engine CLI).
	if (world.pathPrefix) env.PATH = [world.pathPrefix, env.PATH].filter(Boolean).join(delimiter);
	// Nothing reaches the real npm registry: the engine update check asks a dead loopback port unless a flow serves one.
	env.NAMZU_ENGINE_REGISTRY = "http://127.0.0.1:9";
	Object.assign(env, world.env ?? {});
	Object.assign(env, {
		HOME: world.osHome,
		USERPROFILE: world.osHome,
		XDG_CONFIG_HOME: join(world.osHome, ".config"),
		NAMZU_HOME: world.home,
		NAMZU_DESKTOP_CLI: join(here, "cli-entry.mjs"),
		NAMZU_E2E_MODEL_URL: world.model.url,
		// The engine host appends its stderr here (cli-entry.mjs); log-check.mjs reads it when the flow ends.
		NAMZU_E2E_STDERR_FILE: engineStderrFile(world),
		...(world.messages
			? {
					NAMZU_E2E_MESSAGES_URL: world.messages.url,
					ANTHROPIC_API_KEY: "e2e-not-a-secret-anthropic",
				}
			: {}),
	});
	// A flow about the engine the app fetches runs the app with no developer override, so the engine
	// it chooses is the one it was given and not the checkout's own.
	if (world.noCli) delete env.NAMZU_DESKTOP_CLI;
	// A first-timer has no provider: nothing in the environment names a key.
	if (!world.noKey) env.OPENAI_API_KEY = "e2e-not-a-secret";
	// Under WSL the CLI also reads the sign-ins of the paired Windows account. The owner's must
	// never decide what a test sees: a first-timer has none, and a flow with a scripted key would
	// otherwise be answered by the real, possibly expired, sign-in instead of the scripted one.
	delete env.WSL_DISTRO_NAME;
	delete env.WSL_INTEROP;
	// On a Mac the windows stay unseen and never active (mac-quiet.mjs).
	return quietLaunch({
		executablePath: require("electron"),
		args: [...(world.mainPreload ? ["-r", world.mainPreload] : []), appDir, `--user-data-dir=${world.userData}`, "--no-sandbox", ...(world.electronArgs ?? [])],
		env,
	}, world.pathPrefix);
}

/**
 * Starts the app as the system does: a process nobody drives. For a start that hands over to another one.
 * Playwright ends the whole process group of a launch that came to nothing, and the helper that is about
 * to make the other start is still in it.
 */
export function startAlone(world) {
	const { executablePath, args, env } = startOf(world);
	return spawn(executablePath, args, { env, detached: true, stdio: "ignore" });
}

export async function launch(world) {
	const app = await _electron.launch(startOf(world));
	world.app = app;
	collectLogs(world);
	await app.evaluate(({ dialog }, project) => {
		globalThis.__e2eDialog = { open: [project], box: 1, boxes: [] };
		dialog.showOpenDialog = async () => ({
			canceled: false,
			filePaths: globalThis.__e2eDialog.open,
		});
		dialog.showMessageBox = async (...args) => {
			const options = args.at(-1);
			globalThis.__e2eDialog.boxes.push({
				title: options.title,
				message: options.message,
			});
			return { response: globalThis.__e2eDialog.box, checkboxChecked: false };
		};
	}, world.project);
	const page = await app.firstWindow();
	await app.evaluate(({ BrowserWindow }) => {
		for (const w of BrowserWindow.getAllWindows()) w.setSize(1280, 820);
	});
	// A flow that makes the page fail to load on purpose (`pageNeverLoads`) has no document to wait for:
	// the window shows the app's own card, a navigation Playwright's lifecycle events for the first
	// frame may never report as loaded. That flow awaits the card from the main process instead.
	if (!world.pageNeverLoads) await page.waitForLoadState("domcontentloaded");
	// Playwright's actions (click, fill, press) wait without a limit by default; a hang inside one then shows only as the
	// test's own timeout, with no line saying which step. Bounded, the step that never became actionable names itself.
	page.setDefaultTimeout(60000);
	world.page = page;
	world.faults = [];
	page.on("pageerror", (e) => world.faults.push(e.message));
	return { app, page };
}

/**
 * Make the frozen copy record every frame it paints (window.__frames), from before the bundle.
 * Call with the app closed and before the launch to measure; the file lives only in the copy.
 */
export function instrumentFrames(world) {
	const renderer = join(freezeApp(world.root), "dist/renderer");
	cpSync(join(here, "frame-probe.js"), join(renderer, "frame-probe.js"));
	const index = join(renderer, "index.html");
	const html = readFileSync(index, "utf8");
	if (!html.includes("frame-probe.js"))
		writeFileSync(
			index,
			html.replace("<title>", '<script src="./frame-probe.js"></script><title>'),
		);
}

/**
 * Let the page read terminal screens (the terminals draw to a canvas, so there is no text to find).
 * The flag is read when the first terminal is made, so the page is loaded again after it is set.
 */
export async function enableTerminalDebug(world) {
	await world.page.evaluate(() => localStorage.setItem("namzu.terminal.debug", "1"));
	await world.page.reload();
	await world.page.waitForLoadState("domcontentloaded");
}

/**
 * Close Namzu as a person does: close its last window, or on a Mac, where the app stays running with no
 * window, quit it. Both ask what a quit asks.
 */
export async function closeNamzu(world) {
	await world.app.evaluate(({ app, BrowserWindow }) => {
		if (process.platform === "darwin") app.quit();
		else BrowserWindow.getAllWindows()[0].close();
	});
}

/** Whether the app's process has ended, by itself or killed. One that was closed can no longer be asked for. */
function ended(app) {
	try {
		const proc = app.process();
		return proc.exitCode !== null || proc.signalCode !== null;
	} catch {
		return false;
	}
}

export async function relaunch(world) {
	// An app that has ended is not asked to quit: the question can wait without end. On Linux a program it
	// started may still hold the connection the question goes over, so the end of that connection is not heard.
	if (world.app && !ended(world.app)) await world.app.close().catch(() => undefined);
	return launch(world);
}

/**
 * What still runs of this world, one line each: processes whose command names its folder or, on Linux,
 * that work inside it, and those of the process groups given. For a failure to say what was left.
 */
export function processesLeft(world, groups = []) {
	if (process.platform === "win32") return [];
	let table;
	try {
		table = execFileSync("ps", ["-A", "-o", "pid=,pgid=,command="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
	} catch (error) {
		return [`the processes could not be listed: ${error.message}`];
	}
	const worksInside = (pid) => {
		try {
			return process.platform === "linux" && readlinkSync(`/proc/${pid}/cwd`).startsWith(world.root);
		} catch {
			return false;
		}
	};
	return table.split("\n").flatMap((line) => {
		const found = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
		if (!found) return [];
		const [, pid, group, command] = found;
		if (!groups.includes(Number(group)) && !command.includes(world.root) && !worksInside(pid)) return [];
		return [`pid ${pid} group ${group}: ${command.slice(0, 240)}`];
	});
}

/** Whether `work` settled within `ms`: the limit of a wait that has no other end. */
async function within(work, ms) {
	let timer;
	const limit = new Promise((resolve) => {
		timer = setTimeout(resolve, ms, false);
	});
	try {
		return await Promise.race([work.then(() => true, () => true), limit]);
	} finally {
		clearTimeout(timer);
	}
}

/** Picks what the sidebar's recent list shows (All, Needs you, Running, Archived) in its "Group and sort" menu. */
export async function showInSidebar(world, name) {
	const { page } = world;
	await page.locator(".sidebar-recents").getByRole("button", { name: "Group and sort" }).click();
	const menu = page.getByRole("menu", { name: "Group and sort" });
	await menu.getByRole("menuitemradio", { name, exact: true }).click();
	await page.keyboard.press("Escape");
	await expect(menu).toHaveCount(0);
}

/** The recent list turned to the archived conversations; returns the list. */
export async function openArchived(world) {
	await showInSidebar(world, "Archived");
	await expect(world.page.locator(".sidebar-recents-label")).toHaveText("Archived", { timeout: 60000 });
	return world.page.locator("[data-archive-list]");
}

/** Back from the archived conversations to the recent ones. */
export async function backToRecents(world) {
	await showInSidebar(world, "All");
	await expect(world.page.locator(".sidebar-recents-label")).toHaveText("Recents", { timeout: 60000 });
}

/**
 * Brings a closed sidebar over the page the way a pointer does, by coming onto its button, and returns it.
 * Only coming onto the button counts, so the pointer is taken off it first. It leaves again once the
 * pointer has gone on into the page.
 */
export async function peekSidebar(world) {
	const { page } = world;
	const size = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
	await page.mouse.move(size.w - 40, size.h / 2);
	await page.getByRole("button", { name: /^Toggle sidebar/ }).hover();
	const sidebar = page.locator("#namzu-sidebar");
	await expect(sidebar).toHaveClass(/(^| )peek( |$)/, { timeout: 60000 });
	// It comes in with a short slide, so nothing is measured before that has ended.
	await sidebar.evaluate((el) => Promise.allSettled(el.getAnimations().map((a) => a.finished)));
	return sidebar;
}

/**
 * A conversation's row in the sidebar. The project's pinned Overview row (on by default) is also an
 * `li[data-thread-item]`, but it has no age, no hover actions and is not a conversation, so a flow that
 * counts or measures conversations leaves it out.
 */
export const CONVERSATION_ITEM = "li[data-thread-item]:not(.sidebar-overview-list *)";

/**
 * Documentation pictures are opt-in: nothing is photographed (a picture can take longer than the flow
 * it documents on a loaded machine, and a run must not rewrite tracked files) unless NAMZU_E2E_PICTURES=1,
 * or the file's own folder variable (for example ENGINE_SHOTS) is set, which turns them on for that run.
 * A picture a test reads or asserts on, or the failure picture, never goes through here.
 */
export const picturesOn = () => process.env.NAMZU_E2E_PICTURES === "1";

/** The folder a file's pictures go to: its own variable when set (which also turns pictures on), else the default. */
export function pictureDir(override, fallback) {
	if (override) process.env.NAMZU_E2E_PICTURES = "1";
	return override ?? fallback;
}

/** `target.screenshot(options)` when pictures are on, nothing otherwise. The folder is made on the way. */
export async function picture(target, options) {
	if (!picturesOn()) return undefined;
	mkdirSync(dirname(options.path), { recursive: true });
	return target.screenshot(options);
}

/** Writes the PNG `makePng` returns (base64) to `file` when pictures are on; `makePng` is not called otherwise. */
export async function pictureFromBase64(file, makePng) {
	if (!picturesOn()) return;
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, Buffer.from(await makePng(), "base64"));
}

export async function shoot(world, name) {
	try {
		await world.page?.screenshot({ path: join(world.shots, `${name}.png`) });
	} catch {}
}

export async function dispose(world, { failed = false, allow } = {}) {
	const wasFailed = failed;
	const opts = { allow };
	if (failed) await shoot(world, "failure");
	// A quit that never completes (a native error dialog held open in the main process, a shutdown that never
	// ends) used to hold the whole flow until the runner's own limit, with no word about it. The app is closed
	// by its own quit; if that has not finished by the limit, the process is killed and the flow fails saying so.
	let quitStuck = false;
	// An app that has already ended is not asked to quit (see relaunch).
	if (world.app && !ended(world.app)) {
		// A flow that already closed the app (to relaunch it, or to check what outlives it) leaves an object
		// whose process can no longer be asked for; closing it again is a no-op.
		let proc;
		try {
			proc = world.app.process();
		} catch {}
		if (!(await within(world.app.close(), 60000))) {
			quitStuck = true;
			proc?.kill("SIGKILL");
		}
	}
	// The app's stderr is complete only once its pipe has closed; judge after that, not after the close call returns.
	// A program the app left behind can hold that pipe open without end.
	const logsDone = Promise.all(world.logsSettled ?? []);
	let pipeHeld;
	if (!(await within(logsDone, 60000))) {
		pipeHeld = processesLeft(world);
		for (const stream of world.logStreams ?? []) stream.destroy();
		await logsDone;
	}
	await world.model?.close().catch(() => undefined);
	await world.messages?.close().catch(() => undefined);
	// Judged after the app has closed, so everything it wrote on the way out is in. A flow that already
	// failed keeps its own error; the lines are still printed.
	let logError;
	try {
		if (world.logs) checkLogs(world, opts?.allow);
	} catch (error) {
		logError = error;
		failed = true;
	}
	if (quitStuck) {
		logError ??= new Error("the app did not finish quitting within 60 s (killed); see the kept artifacts");
		failed = true;
	}
	if (pipeHeld) {
		const left = pipeHeld.map((line) => `  ${line}`).join("\n") || "  none that names this world";
		const message = `the app's stderr was still open 60 s after the app was closed: a program it left behind holds it. Still running:\n${left}`;
		if (logError) console.error(message);
		else logError = new Error(message);
		failed = true;
	}
	if (failed) console.error(`e2e artifacts kept: ${world.root}`);
	else rmSync(world.root, { recursive: true, force: true });
	if (logError && !wasFailed) throw logError;
	if (logError) console.error(logError.message);
}

/** Whether the world's settings turn a project's own chat off (`coordinator.enabled: false`). */
function projectChatOff(world) {
	const file = join(world.home, "config.yaml");
	return existsSync(file) && /^coordinator:\n[ \t]+enabled: false$/m.test(readFileSync(file, "utf8"));
}

/** Open the stubbed project through the real "Add new project" menu. */
export async function openProject(world) {
	const { page } = world;
	const welcome = page.getByRole("button", {
		name: "Add new project",
		exact: true,
	});
	await expect(welcome.first()).toBeVisible({ timeout: 30000 });
	await welcome.last().click();
	await page.getByRole("menuitem", { name: "Use an existing folder" }).click();
	// The fixture's namzu.config.json carries sandbox settings, so the in-app consent
	// asks "Trust this folder?" before the project opens; the user must confirm it.
	const consent = page.getByRole("dialog", { name: "Trust this folder?" });
	await expect(consent).toBeVisible({ timeout: 30000 });
	await consent.getByRole("button", { name: "Trust this folder" }).click();
	// A new project's home is drawn, and its box takes words, while the project connects; the screen
	// then moves onto the project's own chat. Wait for the chat, unless the world's settings turn it
	// off, so that a flow types into the box it means.
	if (!projectChatOff(world))
		await expect(page.locator("[data-project-welcome]")).toBeVisible({ timeout: 60000 });
	// Typing starts only once the box accepts it: the app holds sending while the project's first
	// conversation is made.
	await expect(
		page.getByRole("textbox", { name: "Message Namzu" }),
	).toBeEnabled({ timeout: 60000 });
}

/**
 * Choose an existing folder the way a person does, with the folder button beside the sidebar's +
 *: the chooser returns `path`, and every folder asks
 * "Trust this folder?" before a project exists, so the dialog is answered with Trust unless
 * `trust` is false (a folder that is gone raises its notice instead of asking).
 */
export async function addExistingFolder(world, path, { trust = true } = {}) {
	const { page } = world;
	await world.app.evaluate((_e, folder) => {
		globalThis.__e2eDialog.open = [folder];
	}, path);
	await page.getByRole("button", { name: "Use an existing folder", exact: true }).first().click();
	if (!trust) return;
	const consent = page.getByRole("dialog", { name: "Trust this folder?" });
	await expect(consent).toBeVisible({ timeout: 30000 });
	await consent.getByRole("button", { name: "Trust this folder" }).click();
}

/**
 * The same as `addExistingFolder`, the way the app offers it now that the sidebar has one + beside
 * Projects (it opens the New project form): the sidebar's Search, then "Add project: use an existing
 * folder". The chooser returns `path`; `trust: false` leaves the "Trust this folder?" question alone,
 * for a folder that raises its notice instead of asking.
 */
export async function addFolderFromSearch(world, path, { trust = true } = {}) {
	const { page } = world;
	await world.app.evaluate((_e, folder) => {
		globalThis.__e2eDialog.open = [folder];
	}, path);
	await page.locator("[data-sidebar-search]").click();
	await page.getByRole("option", { name: /^Add project: use an existing folder/ }).click();
	if (!trust) return;
	const consent = page.getByRole("dialog", { name: "Trust this folder?" });
	await expect(consent).toBeVisible({ timeout: 30000 });
	await consent.getByRole("button", { name: "Trust this folder" }).click();
}

/**
 * A new conversation in the project just opened, on its home screen: the greeting or the project's
 * heading over the box, and the project picker under it. `openProject` leaves the project's own chat
 * on screen, which has neither.
 */
export async function openProjectHome(world) {
	await openProject(world);
	await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
	await expect(world.page.locator("[data-composer-home]")).toBeVisible({ timeout: 60000 });
	await expect(world.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: 60000 });
}

export async function send(world, text) {
	const box = world.page.getByRole("textbox", { name: "Message Namzu" });
	await box.fill(text);
	await world.page.getByRole("button", { name: "Send message" }).click();
}

/** Answer the next native message boxes with this button index (1 = the affirmative one). */
export const answerDialogs = (world, index) =>
	world.app.evaluate((_e, i) => {
		globalThis.__e2eDialog.box = i;
	}, index);
export const dialogsSeen = (world) =>
	world.app.evaluate(() => globalThis.__e2eDialog.boxes);

/**
 * What a scripted provider received for one request, reduced to what a flow asserts about history:
 * how many messages carry `text`, and each message's role with its length, so a leftover empty or
 * partial assistant message from an abandoned turn shows in the failure.
 */
export function historySeenBy(request, text) {
	const flat = (content) =>
		typeof content === "string"
			? content
			: Array.isArray(content)
				? content.map((part) => part.text ?? "").join("")
				: "";
	const messages = request?.messages ?? [];
	return {
		copies: messages.filter((message) => flat(message.content).includes(text)).length,
		roles: messages.map((message) => `${message.role}:${flat(message.content).length}`),
	};
}

/**
 * Starts watching the page for text that matches `pattern` and returns a function that resolves, with the
 * text that matched, once it has been on screen. A notice (a toast) lives a few seconds; a check that looks for it on a poll can miss it on
 * a slow machine, so the page itself reports the moment it shows up. Call it before the action that causes it.
 */
export async function watchText(page, pattern) {
	const key = `watch${Math.random().toString(36).slice(2)}`;
	await page.evaluate(
		([name, source, flags]) => {
			const re = new RegExp(source, flags);
			window.__watched ??= {};
			window.__watched[name] = new Promise((done) => {
				const look = () => {
					const found = re.exec(document.body.innerText);
					if (found) {
						observer.disconnect();
						done(found[0]);
					}
				};
				const observer = new MutationObserver(look);
				observer.observe(document.body, { subtree: true, childList: true, characterData: true });
				look();
			});
		},
		[key, pattern.source, pattern.flags],
	);
	return () => page.evaluate((name) => window.__watched[name], key);
}

/**
 * The model popup keeps the engine, where it runs and the provider filter behind its "More" row.
 * Opens that view (the popup must already be open on its model list).
 */
export async function openModelMore(page) {
	await page.locator(".model-picker-more").click();
	await expect(page.getByRole("heading", { name: "More", exact: true })).toBeVisible({
		timeout: 30000,
	});
}

/** From the open model popup, to the engine list: More, then the engine chip. */
export async function openEngineView(page) {
	await openModelMore(page);
	await page.getByRole("button", { name: /^Engine:/ }).click();
}

/** From the open model popup, list the models of another provider: More, then that provider. */
export async function showProvider(page, name) {
	await openModelMore(page);
	await page.getByRole("radio", { name, exact: typeof name === "string" }).click();
}

/**
 * The project's panel docks beside the conversation or floats over it, by the width. The app reads the new
 * width after the window has it and then moves the conversation's column to what the panel leaves, so in
 * between the column is narrower than it ever rests at. The layout is measured once it is there.
 */
export async function rested(w, panel) {
	await expect(w.page.locator(".pane-session")).toHaveAttribute("data-mode", panel, { timeout: 60_000 });
	await w.page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
				.map((a) => a.finished.catch(() => {})),
		),
	);
}
