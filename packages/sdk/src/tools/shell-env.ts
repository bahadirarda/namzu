/**
 * The environment a shell command starts with, built in one place.
 *
 * A foreground `bash` call, a background job and a monitor are the same kind of
 * shell: they must see the same `PATH` (the person's login folders, the bundled
 * Node, the document Python runtime, plugin tools) and the same git settings. The
 * foreground tool and the job registry both build theirs here, so one cannot
 * drift from the other.
 */

import { appendDirsToPath } from '../plugin/bin-path.js'
import {
	presentPythonRuntime,
	pythonRuntimeChecked,
	readyPythonLayer,
	startPythonRuntimeCheck,
} from '../runtime/python-state.js'
import { startLoginPathRead, withLoginPath } from '../utils/login-path.js'
import { withNodeOnPath } from '../utils/node-on-path.js'
import { withPythonRuntime } from '../utils/python-on-path.js'
import { withNonInteractiveEnv, withSafeGitConfig } from './git-config-env.js'

type PythonRuntime = NonNullable<ReturnType<typeof presentPythonRuntime>>
type PythonLayer = ReturnType<typeof readyPythonLayer>

/** What the Python half of the chain needs; read once per command. */
export interface ShellPythonState {
	readonly runtime: PythonRuntime | undefined
	readonly layer: PythonLayer
}

/**
 * Start the once-per-process reads the chain uses: the person's login `PATH`
 * (a short background shell) and the Python runtime check (file checks only).
 * Neither is awaited here. A test run is hermetic and never asks the machine's
 * shell, so the login read is skipped under Vitest.
 */
export function startShellEnvironmentReads(debug?: (message: string) => void): Promise<void> {
	const python = startPythonRuntimeCheck()
	if (process.env.VITEST !== undefined) return python
	return Promise.all([
		startLoginPathRead(debug === undefined ? {} : { debug }),
		python,
	]).then(() => undefined)
}

/** What is known of the Python runtime right now, without waiting. */
export function currentShellPythonState(): ShellPythonState {
	return {
		runtime: pythonRuntimeChecked() ? presentPythonRuntime() : undefined,
		layer: readyPythonLayer(),
	}
}

/**
 * `base` with the chain applied: login `PATH`, Node, the Python runtime,
 * plugin folders, then non-interactive and safe git settings (last, so a
 * folder the model wrote cannot get git to run the program its config names).
 */
export function shellEnvironment(
	base: Record<string, string>,
	options: {
		readonly python?: ShellPythonState
		readonly pluginBinDirs?: readonly string[]
		readonly platform?: NodeJS.Platform
	} = {},
): Record<string, string> {
	const platform = options.platform ?? process.platform
	return withSafeGitConfig(
		withNonInteractiveEnv(
			appendDirsToPath(
				withPythonRuntime(
					withNodeOnPath(withLoginPath(base)),
					options.python?.runtime,
					platform,
					options.python?.layer,
				),
				options.pluginBinDirs ?? [],
			),
		),
	)
}
