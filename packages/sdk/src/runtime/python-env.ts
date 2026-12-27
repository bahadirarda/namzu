import { execFile } from 'node:child_process'
import {
	chmod,
	copyFile,
	mkdir,
	open,
	readFile,
	rename,
	rm,
	stat,
	writeFile,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { atomicWriteFile } from '../utils/atomic-write.js'
import { cleanPythonEnvironment } from '../utils/python-on-path.js'
import type { PythonRuntime } from './python-runtime.js'

/**
 * The writable layer on top of the read-only document runtime. The runtime's own folder is
 * replaced on every update and must stay as it was built, so a library the person or the agent
 * adds with `pip install` goes into a virtual environment of its own that can see the base's
 * libraries (`--system-site-packages`). What was added is kept in a requirements file beside
 * the layers, so a new runtime version gets the same libraries back.
 */

/** Where the layers live. Desktop points `NAMZU_PYTHON_ENV_DIR` at a folder in its data folder. */
export const PYTHON_ENV_DIR_VARIABLE = 'NAMZU_PYTHON_ENV_DIR'

export interface PythonEnvOptions {
	env?: NodeJS.ProcessEnv
	home?: string
	platform?: NodeJS.Platform
}

/** A layer that exists and answered. */
export interface PythonEnvLayer {
	/** The layer's folder; `VIRTUAL_ENV` for a command. */
	root: string
	binDir: string
	interpreter: string
	runtimeVersion: string
}

interface LayerMarker {
	schema: 1
	runtimeVersion: string
	/** The base interpreter the layer was made from; a moved or replaced base makes a new layer. */
	base: string
	/** False until the libraries listed in the requirements file are back in this layer. */
	restored: boolean
}

const MARKER = '.namzu-layer.json'
const REQUIREMENTS = 'added-requirements.txt'
const CREATE_TIMEOUT_MS = 120_000
const FREEZE_TIMEOUT_MS = 30_000
const RESTORE_TIMEOUT_MS = 15 * 60_000
const LOCK_STALE_MS = 5 * 60_000

const pathFor = (platform: NodeJS.Platform) => (platform === 'win32' ? win32 : posix)

/** The folder that holds every layer and the requirements file. */
export function pythonEnvParent(options: PythonEnvOptions = {}): string {
	const env = options.env ?? process.env
	const path = pathFor(options.platform ?? process.platform)
	const named = env[PYTHON_ENV_DIR_VARIABLE]?.trim()
	if (named) return named
	return path.join(options.home ?? homedir(), '.namzu', 'runtimes', 'python-env')
}

export function pythonEnvPaths(
	runtime: Pick<PythonRuntime, 'runtimeVersion'>,
	options: PythonEnvOptions = {},
) {
	const platform = options.platform ?? process.platform
	const path = pathFor(platform)
	const parent = pythonEnvParent(options)
	const root = path.join(parent, runtime.runtimeVersion)
	const binDir = platform === 'win32' ? path.join(root, 'Scripts') : path.join(root, 'bin')
	return {
		parent,
		root,
		binDir,
		interpreter: path.join(binDir, platform === 'win32' ? 'python.exe' : 'python'),
		marker: path.join(root, MARKER),
		requirements: path.join(parent, REQUIREMENTS),
		lock: path.join(parent, '.layer.lock'),
	}
}

function run(
	file: string,
	args: string[],
	env: NodeJS.ProcessEnv,
	timeout: number,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
	return new Promise((resolve) => {
		execFile(
			file,
			args,
			{ env, timeout, killSignal: 'SIGKILL', windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
			(error, stdout, stderr) =>
				resolve({ ok: !error, stdout: String(stdout), stderr: String(stderr) }),
		)
	})
}

async function exists(file: string): Promise<boolean> {
	try {
		return (await stat(file)).isFile()
	} catch {
		return false
	}
}

async function readMarker(file: string): Promise<LayerMarker | undefined> {
	try {
		const parsed = JSON.parse(await readFile(file, 'utf8')) as Partial<LayerMarker>
		if (parsed.schema !== 1 || typeof parsed.runtimeVersion !== 'string') return undefined
		if (typeof parsed.base !== 'string') return undefined
		return {
			schema: 1,
			runtimeVersion: parsed.runtimeVersion,
			base: parsed.base,
			restored: parsed.restored === true,
		}
	} catch {
		return undefined
	}
}

async function writeMarker(file: string, marker: LayerMarker): Promise<void> {
	// Replaced whole: a marker read half-written would have the layer emptied and made again.
	await atomicWriteFile(file, `${JSON.stringify(marker)}\n`)
}

/** `pip` and `pip3` for a layer made without pip of its own: they run the base's pip module. */
async function writePipLaunchers(
	paths: ReturnType<typeof pythonEnvPaths>,
	platform: NodeJS.Platform,
): Promise<void> {
	const path = pathFor(platform)
	if (platform === 'win32') {
		const text = '@echo off\r\n"%~dp0python.exe" -m pip %*\r\n'
		for (const name of ['pip.cmd', 'pip3.cmd']) await writeFile(path.join(paths.binDir, name), text)
		// Only python.exe exists in a Windows layer; `python3` must resolve too.
		const three = path.join(paths.binDir, 'python3.exe')
		if (!(await exists(three))) await copyFile(paths.interpreter, three)
		return
	}
	const text = '#!/bin/sh\nexec "$(dirname "$0")/python" -m pip "$@"\n'
	for (const name of ['pip', 'pip3']) {
		const file = path.join(paths.binDir, name)
		await writeFile(file, text)
		await chmod(file, 0o755)
	}
}

async function takeLock(file: string): Promise<boolean> {
	try {
		const handle = await open(file, 'wx')
		await handle.close()
		return true
	} catch {
		try {
			if (Date.now() - (await stat(file)).mtimeMs > LOCK_STALE_MS) {
				await rm(file, { force: true })
				const handle = await open(file, 'wx')
				await handle.close()
				return true
			}
		} catch {
			// somebody else holds it
		}
		return false
	}
}

const working = new Map<string, Promise<PythonEnvLayer | undefined>>()
const restoring = new Map<string, Promise<boolean>>()

function layerEnv(runtime: PythonRuntime, base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	return cleanPythonEnvironment({ ...base }, runtime)
}

async function restore(
	runtime: PythonRuntime,
	paths: ReturnType<typeof pythonEnvPaths>,
	env: NodeJS.ProcessEnv,
	marker: LayerMarker,
): Promise<boolean> {
	let wanted = ''
	try {
		wanted = (await readFile(paths.requirements, 'utf8')).trim()
	} catch {
		// nothing was ever added
	}
	if (wanted === '') {
		await writeMarker(paths.marker, { ...marker, restored: true }).catch(() => undefined)
		return true
	}
	const result = await run(
		paths.interpreter,
		[
			'-I',
			'-m',
			'pip',
			'install',
			'--no-input',
			'--disable-pip-version-check',
			'-r',
			paths.requirements,
		],
		layerEnv(runtime, env),
		RESTORE_TIMEOUT_MS,
	)
	if (result.ok)
		await writeMarker(paths.marker, { ...marker, restored: true }).catch(() => undefined)
	return result.ok
}

function startRestore(
	runtime: PythonRuntime,
	paths: ReturnType<typeof pythonEnvPaths>,
	env: NodeJS.ProcessEnv,
	marker: LayerMarker,
): void {
	if (restoring.has(paths.root)) return
	const pending = restore(runtime, paths, env, marker)
		.catch(() => false)
		.finally(() => restoring.delete(paths.root))
	restoring.set(paths.root, pending)
}

async function ensure(
	runtime: PythonRuntime,
	options: PythonEnvOptions,
): Promise<PythonEnvLayer | undefined> {
	const platform = options.platform ?? process.platform
	const paths = pythonEnvPaths(runtime, options)
	const env = options.env ?? process.env
	const layer: PythonEnvLayer = {
		root: paths.root,
		binDir: paths.binDir,
		interpreter: paths.interpreter,
		runtimeVersion: runtime.runtimeVersion,
	}

	const marker = await readMarker(paths.marker)
	if (
		marker &&
		marker.runtimeVersion === runtime.runtimeVersion &&
		marker.base === runtime.interpreter &&
		(await exists(paths.interpreter))
	) {
		if (!marker.restored) startRestore(runtime, paths, env, marker)
		return layer
	}

	try {
		await mkdir(paths.parent, { recursive: true })
	} catch {
		return undefined
	}
	if (!(await takeLock(paths.lock))) return undefined
	try {
		// `--clear` empties a stale layer of the same version in place; the folders of other
		// versions are left alone.
		const made = await run(
			runtime.interpreter,
			['-I', '-m', 'venv', '--clear', '--system-site-packages', '--without-pip', paths.root],
			layerEnv(runtime, env),
			CREATE_TIMEOUT_MS,
		)
		if (!made.ok || !(await exists(paths.interpreter))) return undefined
		await writePipLaunchers(paths, platform)
		const probe = await run(
			paths.interpreter,
			['-I', '-m', 'pip', '--version'],
			layerEnv(runtime, env),
			FREEZE_TIMEOUT_MS,
		)
		if (!probe.ok) return undefined
		const fresh: LayerMarker = {
			schema: 1,
			runtimeVersion: runtime.runtimeVersion,
			base: runtime.interpreter,
			restored: false,
		}
		await writeMarker(paths.marker, fresh)
		startRestore(runtime, paths, env, fresh)
		return layer
	} catch {
		return undefined
	} finally {
		await rm(paths.lock, { force: true }).catch(() => undefined)
	}
}

/**
 * Make sure the layer for this runtime exists and answers; create it from the base when it does
 * not (or when it was made from another base). Never throws: `undefined` means "use the base".
 * The libraries added before are reinstalled into a new layer in the background.
 */
export function ensurePythonLayer(
	runtime: PythonRuntime,
	options: PythonEnvOptions = {},
): Promise<PythonEnvLayer | undefined> {
	const key = `${pythonEnvPaths(runtime, options).root}\0${runtime.interpreter}`
	let pending = working.get(key)
	if (!pending) {
		pending = ensure(runtime, options)
			.catch(() => undefined)
			.then((layer) => {
				// A failure may be fixed by the next try; only a layer is remembered.
				if (!layer) working.delete(key)
				return layer
			})
		working.set(key, pending)
	}
	return pending
}

/** Forget what was made in this process (tests). */
export function clearPythonLayerCache(): void {
	working.clear()
	restoring.clear()
}

/** Resolves when the background reinstall of earlier additions into this layer is over. */
export function pythonLayerRestored(
	runtime: Pick<PythonRuntime, 'runtimeVersion'>,
	options: PythonEnvOptions = {},
): Promise<boolean> {
	return restoring.get(pythonEnvPaths(runtime, options).root) ?? Promise.resolve(true)
}

/** The `name==version` lines of a requirements file, sorted. */
function parseRequirements(text: string): string[] {
	return text
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line !== '' && !line.startsWith('#') && !line.startsWith('-'))
		.sort((a, b) => a.localeCompare(b))
}

/** What was added to Namzu's Python on this machine, as `name==version`. */
export async function readAddedPackages(options: PythonEnvOptions = {}): Promise<string[]> {
	const path = pathFor(options.platform ?? process.platform)
	try {
		return parseRequirements(
			await readFile(path.join(pythonEnvParent(options), REQUIREMENTS), 'utf8'),
		)
	} catch {
		return []
	}
}

/**
 * Write down what the layer holds beyond the base (`pip freeze --local`), so a new runtime
 * version can bring it back. While earlier additions are still being reinstalled, or when that
 * did not finish, the list is only added to, never shortened: a library that did not come back
 * (no network) must not be forgotten.
 */
export async function recordAddedPackages(
	runtime: PythonRuntime,
	options: PythonEnvOptions = {},
): Promise<string[] | undefined> {
	const paths = pythonEnvPaths(runtime, options)
	const env = options.env ?? process.env
	const marker = await readMarker(paths.marker)
	if (!marker || !(await exists(paths.interpreter))) return undefined
	const settled = await (restoring.get(paths.root) ?? Promise.resolve(marker.restored))
	const frozen = await run(
		paths.interpreter,
		['-I', '-m', 'pip', 'freeze', '--local', '--disable-pip-version-check'],
		layerEnv(runtime, env),
		FREEZE_TIMEOUT_MS,
	)
	if (!frozen.ok) return undefined
	const now = parseRequirements(frozen.stdout).filter((line) => /^[A-Za-z0-9._-]+==/.test(line))
	const before = await readAddedPackages(options)
	const merged = settled
		? now
		: [
				...new Map(
					[...before, ...now].map((line) => [line.split('==')[0]?.toLowerCase(), line]),
				).values(),
			]
	const next = [...merged].sort((a, b) => a.localeCompare(b))
	const temporary = `${paths.requirements}.tmp`
	try {
		await writeFile(temporary, next.length === 0 ? '' : `${next.join('\n')}\n`)
		await rename(temporary, paths.requirements)
	} catch {
		return undefined
	}
	return next
}

/** True for a shell command that may have changed the layer, so its list is worth refreshing. */
export function commandMentionsPip(command: string): boolean {
	return /(^|[\s;&|(`"'/\\])(pip3?|python3?(\.exe)?\s+(-\S+\s+)*-m\s+pip|uv\s+pip)(\s|$)/.test(
		command,
	)
}

/** What is on disk for this runtime's layer, without making one. */
export async function inspectPythonLayer(
	runtime: PythonRuntime,
	options: PythonEnvOptions = {},
): Promise<{ root: string; created: boolean; restored: boolean }> {
	const paths = pythonEnvPaths(runtime, options)
	const marker = await readMarker(paths.marker)
	const created =
		marker !== undefined &&
		marker.runtimeVersion === runtime.runtimeVersion &&
		marker.base === runtime.interpreter &&
		(await exists(paths.interpreter))
	return { root: paths.root, created, restored: created && marker?.restored === true }
}
