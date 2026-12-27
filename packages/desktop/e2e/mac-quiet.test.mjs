// The quiet run on a Mac stands in for what would leave the app under test. A stand-in counts only if
// the app's own code meets it, so an app made for the purpose imports Electron the way Namzu does (an ES
// module) and says what it finds. Nothing here opens a window, and no key is registered for real: the
// app calls the shortcut members only after it has seen that every one of them is a stand-in.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { quietLaunch } from "./mac-quiet.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "..", "package.json"));
const skip = process.platform !== "darwin" && "the quiet run is the Mac's";

const PATCHED = {
	shell: ["openExternal", "openPath", "showItemInFolder", "beep", "trashItem"],
	dialog: [
		"showOpenDialog",
		"showOpenDialogSync",
		"showSaveDialog",
		"showSaveDialogSync",
		"showMessageBox",
		"showMessageBoxSync",
		"showErrorBox",
	],
	globalShortcut: [
		"register",
		"registerAll",
		"isRegistered",
		"unregister",
		"unregisterAll",
	],
	Notification: ["show", "close"],
	Menu: ["popup", "closePopup"],
	desktopCapturer: ["getSources"],
	systemPreferences: ["askForMediaAccess", "isTrustedAccessibilityClient"],
	app: [
		"setLoginItemSettings",
		"setAsDefaultProtocolClient",
		"removeAsDefaultProtocolClient",
		"moveToApplicationsFolder",
		"addRecentDocument",
		"setActivationPolicy",
		"focus",
		"relaunch",
	],
	"app.dock": ["show", "bounce"],
	BrowserWindow: [
		"show",
		"showInactive",
		"isVisible",
		"hide",
		"focus",
		"blur",
		"isFocused",
		"minimize",
		"restore",
		"isMinimized",
		"setFullScreen",
		"isFullScreen",
		"setSimpleFullScreen",
		"setKiosk",
		"setVisibleOnAllWorkspaces",
		"getFocusedWindow",
	],
};

const PROBE = `
import { app, BrowserWindow, Menu, Notification, desktopCapturer, dialog, globalShortcut, shell, systemPreferences } from "electron";
import { writeFileSync } from "node:fs";

app.whenReady().then(() => {
	const targets = { shell, dialog, globalShortcut, Notification: Notification.prototype, Menu: Menu.prototype, desktopCapturer, systemPreferences, app, "app.dock": app.dock, BrowserWindow: BrowserWindow.prototype };
	const real = [];
	for (const [module, names] of Object.entries(JSON.parse(process.env.PROBE_PATCHED)))
		for (const name of names) {
			const target = name === "getFocusedWindow" ? BrowserWindow : targets[module];
			// The property itself: a read of a globalShortcut member gives a bound function, which looks native either way.
			const found = Object.getOwnPropertyDescriptor(target, name)?.value;
			if (!found || String(found).includes("[native code]")) real.push(module + "." + name);
		}
	const answers = [];
	if (!real.some((member) => member.startsWith("globalShortcut."))) {
		const [one, two, three] = ["Control+Alt+F17", "Control+Alt+F18", "Control+Alt+F19"];
		const held = () => [one, two, three].map((keys) => globalShortcut.isRegistered(keys));
		answers.push(globalShortcut.register(one, () => {}), held());
		globalShortcut.registerAll([two, three], () => {});
		answers.push(held());
		globalShortcut.unregister(one);
		answers.push(held());
		globalShortcut.unregisterAll();
		answers.push(held());
	}
	writeFileSync(process.env.PROBE_OUT, JSON.stringify({ real, answers, mainPreload: globalThis.__probeMainPreload === true }));
	app.exit(0);
});
`;

/** Starts the made app as the harness starts Namzu, with a flow's own main preload, and waits for it to end. */
async function start(t, { before } = {}) {
	const root = mkdtempSync(join(tmpdir(), "namzu-e2e-quiet-probe-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const appDir = join(root, "app");
	mkdirSync(appDir);
	writeFileSync(
		join(appDir, "package.json"),
		JSON.stringify({
			name: "quiet-probe",
			version: "0.0.0",
			type: "module",
			main: "main.js",
		}),
	);
	writeFileSync(join(appDir, "main.js"), PROBE);
	const mainPreload = join(root, "main-preload.cjs");
	writeFileSync(mainPreload, "globalThis.__probeMainPreload = true;\n");
	const out = join(root, "found.json");
	const launch = quietLaunch({
		executablePath: require("electron"),
		args: [
			"-r",
			mainPreload,
			appDir,
			`--user-data-dir=${join(root, "userdata")}`,
			"--no-sandbox",
		],
		env: {
			PATH: process.env.PATH,
			HOME: root,
			TMPDIR: tmpdir(),
			PROBE_OUT: out,
			PROBE_PATCHED: JSON.stringify(PATCHED),
		},
	});
	let args = launch.args;
	if (before) {
		const first = join(root, "before.cjs");
		writeFileSync(first, before);
		args = ["-r", first, ...args];
	}
	const child = spawn(launch.executablePath, args, {
		env: launch.env,
		stdio: ["ignore", "ignore", "pipe"],
	});
	t.after(() => child.kill("SIGKILL"));
	let stderr = "";
	child.stderr.on("data", (chunk) => {
		stderr += chunk;
	});
	const code = await new Promise((done, failed) => {
		child.on("error", failed);
		child.on("close", done);
	});
	let found;
	try {
		found = JSON.parse(readFileSync(out, "utf8"));
	} catch {}
	return { code, stderr, found };
}

// A real Electron starts, and the first run of a checkout also builds the quiet library.
const slow = { skip, timeout: 180_000 };

test(
	"the app's own imports meet every stand-in, and the flow's main preload runs too",
	slow,
	async (t) => {
		const { code, stderr, found } = await start(t);
		assert.equal(code, 0, stderr);
		assert.deepEqual(found.real, [], "members the app would reach for real");
		assert.deepEqual(found.answers, [
			true,
			[true, false, false],
			[true, true, true],
			[false, true, true],
			[false, false, false],
		]);
		assert.equal(found.mainPreload, true);
	},
);

test(
	"an app that would reach the real register does not start, and the run names it",
	slow,
	async (t) => {
		// The stand-ins are put on as on a plain object, which a proxy never reads.
		const { code, stderr, found } = await start(t, {
			before: 'require("node:util").types.isProxy = () => false;\n',
		});
		assert.equal(code, 97, stderr);
		assert.match(stderr, /would reach the real globalShortcut\.register/);
		assert.equal(found, undefined, "none of the app's code ran");
	},
);
