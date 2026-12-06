import { type PythonEnvLayer, ensurePythonLayer } from './python-env.js'
import { type PythonRuntime, findPythonRuntime } from './python-runtime.js'

interface State {
	runtime: PythonRuntime
	layer?: PythonEnvLayer
}

let state: State | undefined
let started: Promise<void> | undefined
let layerSettled: Promise<void> | undefined
let checked = false

/**
 * Find the runtime; never throws and never starts a process. The runtime counts as present when its
 * folder has a valid `runtime.json` and the interpreter file is there: a file check, nothing is
 * run, nothing is timed. Safe to call on every engine start: it runs once per process until
 * {@link resetPythonRuntimeState}.
 */
export function startPythonRuntimeCheck(): Promise<void> {
	started ??= (async () => {
		try {
			const runtime = await findPythonRuntime()
			if (runtime) state = { runtime }
		} catch {
			// an unreadable folder is the same as none
		}
		checked = true
	})()
	return started
}

/** True once the file check has finished, so a caller can skip an await (a resolved await still yields a tick). */
export function pythonRuntimeChecked(): boolean {
	return checked
}

/** The runtime once found. Synchronous: the shell tool must not wait on the disk. */
export function foundPythonRuntime(): PythonRuntime | undefined {
	return state?.runtime
}

/** The runtime when its folder is present and valid, else undefined. Synchronous; no process runs. */
export function presentPythonRuntime(): PythonRuntime | undefined {
	return state?.runtime
}

/** @deprecated Same as {@link presentPythonRuntime}: nothing is health-checked before use. */
export function healthyPythonRuntime(): PythonRuntime | undefined {
	return presentPythonRuntime()
}

/** The writable layer once it exists, else undefined (a command then runs on the base). Synchronous. */
export function readyPythonLayer(): PythonEnvLayer | undefined {
	return state?.layer
}

/**
 * Resolves with the layer, creating it on first use (undefined when there is no runtime or the
 * layer cannot be made). A command that installs a library waits for this so its install lands in
 * the layer, not the base. Nothing else makes the layer, so a command that does not use pip never
 * waits for it.
 */
export async function settledPythonLayer(): Promise<PythonEnvLayer | undefined> {
	await started
	const mine = state
	if (!mine) return undefined
	if (!mine.layer) {
		layerSettled ??= ensurePythonLayer(mine.runtime).then(
			(layer) => {
				if (state === mine && layer) mine.layer = layer
			},
			() => undefined,
		)
		await layerSettled
	}
	return state?.layer
}

export function resetPythonRuntimeState(): void {
	state = undefined
	started = undefined
	checked = false
	layerSettled = undefined
}
