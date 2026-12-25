// How a flow runs on a Mac: the app's windows are made but never seen and never in front, so the suite
// can run while someone uses the computer. `quietLaunch` turns the options of `_electron.launch` into:
//   - a clone of Electron.app marked as an agent application (no Dock icon, not activated at launch),
//   - the two halves of the quiet preload (mac-quiet-preload.cjs, mac-quiet.m),
//   - a system sandbox around the app and everything it starts: no network but loopback, none of the
//     programs that drive the desktop, the clipboard, the keychain or the login session, no
//     microphone or camera, and none of the person's own agent folders. A flow's own stand-ins for those
//     programs, in the folder it puts first on PATH, do run.
// Elsewhere it returns the options unchanged. NAMZU_E2E_SHOW_WINDOWS=1 shows the windows again; the
// sandbox and the rest stay.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const preload = join(here, "mac-quiet-preload.cjs");

/** The sandbox the app and its children run in (sandbox profile language). */
function profile() {
	const home = userInfo().homedir;
	const own = [".namzu", ".claude", ".codex", "Library/Application Support/Namzu", "Library/Application Support/Namzu Preview", "Library/LaunchAgents"]
		.map((path) => `(subpath ${JSON.stringify(join(home, path))})`)
		.join(" ");
	const programs = "osascript|screencapture|open|security|say|afplay|pbcopy|pbpaste|launchctl|caffeinate|swiftc|swift-frontend|codesign|cliclick|Namzu Computer Use";
	return `(version 1)
(allow default)
(deny process-exec (regex #"/(${programs})$"))
(allow process-exec (subpath (param "STAND_INS")))
; ps is set-user-id, which a sandbox may not start; the flows that count processes need it.
(allow process-exec (literal "/bin/ps") (with no-sandbox))
(deny network-outbound (remote ip "*:*"))
(allow network-outbound (remote ip "localhost:*"))
(deny file-read* file-write* ${own})
(deny appleevent-send)
(deny device-microphone)
(deny device-camera)
`;
}

/** Builds, once per Electron version and source, the cloned app, the library, the profile and the starter. */
function prepare(electron) {
	const bundle = electron.slice(0, electron.indexOf(".app/") + 4);
	const source = readFileSync(join(here, "mac-quiet.m"), "utf8");
	const rules = profile();
	const key = createHash("sha256").update(`${electron}\n${source}\n${rules}\nstand-ins`).digest("hex").slice(0, 16);
	const out = join(tmpdir(), `namzu-e2e-quiet-${key}`);
	const app = join(out, "Electron.app");
	const made = {
		starter: join(out, "electron"),
		library: join(out, "quiet.node"),
	};
	if (existsSync(made.starter)) return made;
	const staging = `${out}.${process.pid}`;
	rmSync(staging, { recursive: true, force: true });
	mkdirSync(staging, { recursive: true });
	// A copy-on-write clone: it takes next to no disk.
	execFileSync("/bin/cp", ["-Rc", bundle, join(staging, "Electron.app")]);
	execFileSync("/usr/bin/plutil", ["-replace", "LSUIElement", "-bool", "YES", join(staging, "Electron.app/Contents/Info.plist")]);
	execFileSync("/usr/bin/clang", [
		"-dynamiclib",
		"-fobjc-arc",
		"-O1",
		...["AppKit", "AVFoundation", "Security", "UserNotifications"].flatMap((name) => ["-framework", name]),
		"-o",
		join(staging, "quiet.node"),
		join(here, "mac-quiet.m"),
	]);
	writeFileSync(join(staging, "sandbox.sb"), rules);
	writeFileSync(
		join(staging, "electron"),
		`#!/bin/sh\nexec /usr/bin/sandbox-exec -D "STAND_INS=\${NAMZU_E2E_STAND_INS:-/var/empty}" -f '${join(out, "sandbox.sb")}' '${join(app, "Contents/MacOS/Electron")}' "$@"\n`,
	);
	chmodSync(join(staging, "electron"), 0o755);
	try {
		renameSync(staging, out);
	} catch (error) {
		// Another file of the run made it first.
		rmSync(staging, { recursive: true, force: true });
		if (!existsSync(made.starter)) throw error;
	}
	return made;
}

/**
 * @param {{ executablePath: string, args: string[], env: Record<string, string> }} options
 * @param {string} [standIns] the flow's own folder of stand-in programs
 */
export function quietLaunch(options, standIns) {
	if (process.platform !== "darwin") return options;
	const { starter, library } = prepare(options.executablePath);
	const show = process.env.NAMZU_E2E_SHOW_WINDOWS;
	return {
		...options,
		executablePath: starter,
		args: ["-r", preload, ...options.args],
		env: {
			...options.env,
			NAMZU_E2E_QUIET_LIBRARY: library,
			// The sandbox matches what a path resolves to.
			...(standIns ? { NAMZU_E2E_STAND_INS: realpathSync(standIns) } : {}),
			...(show ? { NAMZU_E2E_SHOW_WINDOWS: show } : {}),
		},
	};
}
