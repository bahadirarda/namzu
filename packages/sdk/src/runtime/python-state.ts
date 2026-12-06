import { type PythonEnvLayer, ensurePythonLayer } from './python-env.js'
import { type PythonHealth, checkPythonRuntime } from './python-health.js'
import { type PythonRuntime, findPythonRuntime } from './python-runtime.js'

interface State {
	runtime: PythonRuntime
	health?: PythonHealth
	layer?: PythonEnvLayer
}

let state: State | undefined
let started: Promise<void> | undefined
let layerSettled: Promise<void> | undefined

/**
 * Find the runtime and check it in the background; never throws and never
 * blocks a turn. Safe to call on every engine start: it runs once per process
 * until {@link resetPythonRuntimeState}.
 */
export function startPythonRuntimeCheck(): Promise<void> {
	started ??= (async () => {
		try {
			const runtime = await findPythonRuntime()
			if (!runtime) return
			state = { runtime }
			state.health = await checkPythonRuntime(runtime)
			if (state.health.ok) {
				// The writable layer is made behind the check and never waited for; until it exists
				// a command runs on the base.
				const mine = state
				layerSettled = ensurePythonLayer(runtime).then(
					(layer) => {
						if (state === mine && layer) mine.layer = layer
					},
					() => undefined,
				)
			}
		} catch {
			// a broken runtime is the same as none
		}
	})()
	return started
}

/** The runtime once found, healthy or not. Synchronous: the shell tool must not wait on the disk. */
export function foundPythonRuntime(): PythonRuntime | undefined {
	return state?.runtime
}

/** The runtime once it passed its health check, else undefined. Synchronous. */
export function healthyPythonRuntime(): PythonRuntime | undefined {
	return state?.health?.ok === true ? state.runtime : undefined
}

/** The writable layer once it exists, else undefined (a command then runs on the base). Synchronous. */
export function readyPythonLayer(): PythonEnvLayer | undefined {
	return state?.layer
}

/**
 * Resolves with the layer when its creation is over (undefined when there is none). A command
 * that installs a library waits for this so its install lands in the layer, not the base.
 */
export async function settledPythonLayer(): Promise<PythonEnvLayer | undefined> {
	await started
	await layerSettled
	return state?.layer
}

export function resetPythonRuntimeState(): void {
	state = undefined
	started = undefined
	layerSettled = undefined
}
