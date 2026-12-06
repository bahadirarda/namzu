import { posix, win32 } from 'node:path'
import { readEnvironmentEntry, setEnvironmentEntry } from './process-environment.js'

export interface PythonRuntimeLocation {
	readonly root: string
	readonly binDir: string
}

/** The writable layer a command installs into: its own folder, laid out like a virtual environment. */
export interface PythonLayerLocation {
	readonly root: string
	readonly binDir: string
}

/** Settings that make the runtime's Python behave the same on every machine. */
export const PYTHON_RUNTIME_ENV = {
	PYTHONUTF8: '1',
	PYTHONIOENCODING: 'utf-8',
	PYTHONNOUSERSITE: '1',
	PYTHONDONTWRITEBYTECODE: '1',
	PIP_DISABLE_PIP_VERSION_CHECK: '1',
} as const

/** Drop the variables a person's own Python setup uses, which would poison the runtime. */
export function cleanPythonEnvironment<T extends Record<string, string | undefined>>(
	env: T,
	runtime: PythonRuntimeLocation,
	platform: NodeJS.Platform = process.platform,
): T {
	for (const name of Object.keys(env)) {
		const key = platform === 'win32' ? name.toUpperCase() : name
		if (key === 'PYTHONHOME' || key === 'PYTHONPATH' || key.startsWith('PIP_')) delete env[name]
	}
	for (const [name, value] of Object.entries(PYTHON_RUNTIME_ENV)) {
		setEnvironmentEntry(env as Record<string, string>, name, value, platform)
	}
	setEnvironmentEntry(env as Record<string, string>, 'NAMZU_PYTHON_RUNTIME', runtime.root, platform)
	return env
}

/**
 * Make `python`, `python3` and `pip` in a shell command the document runtime's.
 * The writable layer's folder (when it is ready) goes first on PATH, then the
 * base's, and the Python settings are set for this command's environment
 * only. Without a ready layer the base alone is used; without a runtime the
 * environment is returned unchanged.
 */
export function withPythonRuntime(
	env: Record<string, string>,
	runtime: PythonRuntimeLocation | undefined,
	platform: NodeJS.Platform = process.platform,
	layer?: PythonLayerLocation,
): Record<string, string> {
	if (!runtime) return env
	const entry = readEnvironmentEntry(env, 'PATH', platform)
	const path = platform === 'win32' ? win32 : posix
	cleanPythonEnvironment(env, runtime, platform)
	// A virtual environment of the person's own would point `pip` somewhere else.
	for (const key of Object.keys(env)) {
		if ((platform === 'win32' ? key.toUpperCase() : key) === 'VIRTUAL_ENV') delete env[key]
	}
	if (layer) setEnvironmentEntry(env, 'VIRTUAL_ENV', layer.root, platform)
	const [name, value] = entry ?? ['PATH', '']
	const front = layer ? `${layer.binDir}${path.delimiter}${runtime.binDir}` : runtime.binDir
	setEnvironmentEntry(
		env,
		name,
		value === '' ? front : `${front}${path.delimiter}${value}`,
		platform,
	)
	return env
}
