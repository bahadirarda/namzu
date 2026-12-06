/**
 * The launcher switch the schedule service's Windows task starts the app with:
 * `Namzu.exe --schedule-daemon [--cli <bin.js>] --home <folder>`. It runs the schedule daemon as a
 * plain Node on the packaged CLI and exits with its code, before the app takes its single-instance
 * lock or opens a window, a tray or the updater. Namzu.exe is a GUI-subsystem program, so no console
 * appears, and no shell sits between the task and the app (a hidden, encoded PowerShell is what
 * security software blocks).
 *
 * In the versioned layout the task names the stable launcher (`Namzu.exe`), not this program: the
 * launcher runs the CURRENT version's app attached with the same arguments and returns its exit
 * code (`namzu-launcher-core::launch::daemon`), so the task never names a version folder and
 * `--cli` is absent. The app then finds its own packaged CLI here, at run time. `--cli` is still
 * read for a task a flat install registered.
 */

import { spawn } from 'node:child_process'
import { posix, win32 } from 'node:path'

export const SCHEDULE_DAEMON_FLAG = '--schedule-daemon'
/** The exit code for a launch the switch cannot make sense of (a usage error). */
export const SCHEDULE_LAUNCH_USAGE = 64

export type ScheduleLaunch =
	| { readonly kind: 'none' }
	| { readonly kind: 'invalid'; readonly reason: string }
	| { readonly kind: 'daemon'; readonly home: string; readonly cli?: string }

const isAbsolutePath = (value: string): boolean =>
	win32.isAbsolute(value) || posix.isAbsolute(value)
const baseName = (value: string): string => win32.basename(value)

/** Reads `--name value` and `--name=value`; the last one wins. */
function optionValue(args: readonly string[], name: string): string | undefined | null {
	let found: string | undefined
	for (let i = 0; i < args.length; i++) {
		const arg = args[i] ?? ''
		if (arg === name) {
			const next = args[i + 1]
			if (next === undefined || next.startsWith('--')) return null
			found = next
			i++
		} else if (arg.startsWith(`${name}=`)) found = arg.slice(name.length + 1)
	}
	return found
}

/** `argv` is `process.argv` of the app (program first). */
export function parseScheduleLaunch(argv: readonly string[]): ScheduleLaunch {
	const args = argv.slice(1)
	if (!args.includes(SCHEDULE_DAEMON_FLAG)) return { kind: 'none' }
	const home = optionValue(args, '--home')
	if (home === undefined || home === null || home === '')
		return { kind: 'invalid', reason: '--home <folder> is required' }
	if (!isAbsolutePath(home)) return { kind: 'invalid', reason: '--home must be an absolute path' }
	const cli = optionValue(args, '--cli')
	if (cli === null || cli === '') return { kind: 'invalid', reason: '--cli needs a path' }
	// Only a CLI entry file named bin.js is ever started: the switch is not a way to run any script.
	if (cli !== undefined && (!isAbsolutePath(cli) || !/^bin\.js$/i.test(baseName(cli))))
		return { kind: 'invalid', reason: '--cli must be the absolute path of a bin.js' }
	return { kind: 'daemon', home, ...(cli !== undefined ? { cli } : {}) }
}

/** The program and arguments that run the daemon: the app itself as Node on the CLI entry. */
export function scheduleDaemonCommand(
	execPath: string,
	cli: string,
	home: string,
	env: NodeJS.ProcessEnv,
): { program: string; args: string[]; env: NodeJS.ProcessEnv } {
	return {
		program: execPath,
		args: [cli, 'schedule', 'service', 'daemon', '--home', home],
		env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
	}
}

/** Runs the daemon hidden, waits for it and returns its exit code. */
export function runScheduleDaemon(command: {
	program: string
	args: string[]
	env: NodeJS.ProcessEnv
}): Promise<number> {
	return new Promise((resolve) => {
		const child = spawn(command.program, command.args, {
			env: command.env,
			windowsHide: true,
			stdio: 'ignore',
		})
		child.once('error', () => resolve(1))
		child.once('close', (code) => resolve(code ?? 1))
	})
}
