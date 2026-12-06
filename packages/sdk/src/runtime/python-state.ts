import { type PythonHealth, checkPythonRuntime } from './python-health.js'
import { type PythonRuntime, findPythonRuntime } from './python-runtime.js'

interface State {
	runtime: PythonRuntime
	health?: PythonHealth
}

let state: State | undefined
let started: Promise<void> | undefined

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

export function resetPythonRuntimeState(): void {
	state = undefined
	started = undefined
}
