import { execFile } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
	IMPORT_TIMEOUT_MS,
	PYTHON_ENV_DIR_VARIABLE,
	PYTHON_HEALTH_SCRIPT,
	readAddedPackages,
} from '@namzu/sdk'
import type {
	DocumentRuntimeCheck,
	DocumentRuntimeFailure,
	DocumentRuntimeStatus,
} from '../shared/document-runtime-protocol.js'

/**
 * The Python the app carries (documents, data work and scripts). It sits under
 * `<resources>/runtime/python` (staged by `scripts/stage-installer.mjs`): a `runtime.json`, then
 * `python/` with the interpreter and the libraries inside it. This module tells the engine where it
 * is, and says in plain words whether it really runs.
 */

export const RUNTIME_FOLDER = 'runtime'
export const RUNTIME_SUBFOLDER = 'python'
/**
 * The one line that proves every library loads: the engine's own list, imported rather than copied.
 * The folder lookup and the check below stay local on purpose: the app looks in its own packed
 * folder first and reports the package count, and the check takes an injected runner for tests.
 * Both read the same runtime.json shape and run the same line, so they cannot drift on the list.
 */
export const IMPORT_LINE = PYTHON_HEALTH_SCRIPT
/**
 * The first import after an install is slow on Windows (every new file is scanned), so the check
 * the person asks for gets a generous limit; the engine's own constant. Nothing waits on it.
 */
export const CHECK_TIMEOUT_MS = IMPORT_TIMEOUT_MS

export type { DocumentRuntimeCheck, DocumentRuntimeFailure, DocumentRuntimeStatus }

export interface DocumentRuntime {
	root: string
	interpreter: string
	runtimeVersion: string
	pythonVersion: string
	packageCount: number
	source: 'bundled' | 'home'
}

/** `<resources>/runtime/python`. */
export function bundledRuntimeRoot(resourcesPath: string): string {
	return join(resourcesPath, RUNTIME_FOLDER, RUNTIME_SUBFOLDER)
}

export function platformArch(platform: NodeJS.Platform, arch: string): string {
	return `${platform}-${arch}`
}

const isRegularFile = (path: string): boolean => {
	try {
		return lstatSync(path).isFile()
	} catch {
		return false
	}
}

/**
 * A runtime folder, read from its `runtime.json`. Valid only when the file parses, names this
 * machine's platform, and its interpreter is a regular file inside the folder.
 */
export function readRuntime(
	root: string,
	source: 'bundled' | 'home',
	platform: NodeJS.Platform = process.platform,
	arch: string = process.arch,
): DocumentRuntime | { failure: DocumentRuntimeFailure; detail: string } {
	let raw: unknown
	try {
		raw = JSON.parse(readFileSync(join(root, 'runtime.json'), 'utf8'))
	} catch {
		return { failure: 'missing', detail: 'runtime.json is not there or cannot be read' }
	}
	const info = raw as {
		schema?: unknown
		runtimeVersion?: unknown
		pythonVersion?: unknown
		platform?: unknown
		interpreter?: unknown
		packages?: unknown
	}
	if (
		info?.schema !== 1 ||
		typeof info.runtimeVersion !== 'string' ||
		typeof info.pythonVersion !== 'string' ||
		typeof info.interpreter !== 'string'
	)
		return { failure: 'missing', detail: 'runtime.json is not in the expected shape' }
	if (info.platform !== platformArch(platform, arch))
		return { failure: 'missing', detail: `the runtime is built for ${String(info.platform)}` }
	const parts = info.interpreter.split('/')
	if (parts.some((part) => part === '' || part === '..' || part === '.'))
		return { failure: 'missing', detail: 'the interpreter path is not inside the runtime' }
	const interpreter = join(root, ...parts)
	if (!isRegularFile(interpreter))
		return { failure: 'missing', detail: 'the Python program is not there' }
	return {
		root,
		interpreter,
		runtimeVersion: info.runtimeVersion,
		pythonVersion: info.pythonVersion,
		packageCount: Array.isArray(info.packages) ? info.packages.length : 0,
		source,
	}
}

function compareVersions(a: string, b: string): number {
	const left = a.split('.').map(Number)
	const right = b.split('.').map(Number)
	for (let i = 0; i < Math.max(left.length, right.length); i++) {
		const difference = (left[i] ?? 0) - (right[i] ?? 0)
		if (difference !== 0) return difference
	}
	return 0
}

export interface FindOptions {
	resourcesPath: string | undefined
	/** A folder named by `NAMZU_PYTHON_RUNTIME` in the app's own environment is looked at first. */
	env?: NodeJS.ProcessEnv
	home?: string
	platform?: NodeJS.Platform
	arch?: string
	/** The folder in the app's data that holds the libraries added with `pip install`. */
	envDir?: string
}

/** The app's own runtime first, then the newest one `namzu runtime setup` put in the home folder. */
export function findDocumentRuntime(
	options: FindOptions,
): DocumentRuntime | { failure: DocumentRuntimeFailure; detail: string } {
	const platform = options.platform ?? process.platform
	const arch = options.arch ?? process.arch
	let first: { failure: DocumentRuntimeFailure; detail: string } | undefined
	const named = options.env?.NAMZU_PYTHON_RUNTIME?.trim()
	if (named) {
		const found = readRuntime(named, 'home', platform, arch)
		if (!('failure' in found)) return found
		first = found
	}
	if (options.resourcesPath) {
		const bundled = readRuntime(
			bundledRuntimeRoot(options.resourcesPath),
			'bundled',
			platform,
			arch,
		)
		if (!('failure' in bundled)) return bundled
		first = bundled
	}
	const base = join(options.home ?? homedir(), '.namzu', 'runtimes', 'python')
	let names: string[] = []
	try {
		names = readdirSync(base)
	} catch {
		/* Nothing downloaded. */
	}
	for (const name of names
		.filter((entry) => /^\d+(\.\d+)*$/.test(entry))
		.sort((a, b) => compareVersions(b, a))) {
		const found = readRuntime(join(base, name), 'home', platform, arch)
		if (!('failure' in found)) return found
	}
	return first ?? { failure: 'missing', detail: 'Python is not installed' }
}

export interface RunResult {
	code: number | null
	stdout: string
	stderr: string
	timedOut: boolean
	/** The program could not be started at all. */
	startError?: string
}

export type RunPython = (
	interpreter: string,
	args: string[],
	env: NodeJS.ProcessEnv,
	timeoutMs: number,
) => Promise<RunResult>

/** A real run, capped at the given limit, in a clean environment. */
export const runPython: RunPython = (interpreter, args, env, timeoutMs) =>
	new Promise((resolve) => {
		execFile(
			interpreter,
			args,
			{ env, timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 },
			(error, stdout, stderr) => {
				if (!error) return resolve({ code: 0, stdout, stderr, timedOut: false })
				const failure = error as NodeJS.ErrnoException & { killed?: boolean; code?: unknown }
				if (failure.killed) return resolve({ code: null, stdout, stderr, timedOut: true })
				if (typeof failure.code === 'number')
					return resolve({ code: failure.code, stdout, stderr, timedOut: false })
				resolve({ code: null, stdout, stderr, timedOut: false, startError: failure.message })
			},
		)
	})

/** What a check runs with: nothing from the person's own Python setup. */
export function cleanEnv(platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {
		PYTHONUTF8: '1',
		PYTHONIOENCODING: 'utf-8',
		PYTHONNOUSERSITE: '1',
		PYTHONDONTWRITEBYTECODE: '1',
	}
	if (platform === 'win32' && process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
	return env
}

const lastLine = (text: string): string =>
	text.trim().split(/\r?\n/).filter(Boolean).at(-1)?.slice(0, 300) ?? ''

/** The check the person asks for: start Python and import every library that comes with it. */
export async function checkDocumentRuntime(
	runtime: DocumentRuntime,
	run: RunPython = runPython,
	platform: NodeJS.Platform = process.platform,
): Promise<{ ok: true } | { ok: false; reason: DocumentRuntimeFailure; detail: string }> {
	const result = await run(
		runtime.interpreter,
		['-I', '-B', '-c', IMPORT_LINE],
		cleanEnv(platform),
		CHECK_TIMEOUT_MS,
	)
	if (result.startError) return { ok: false, reason: 'start', detail: result.startError }
	if (result.timedOut)
		return {
			ok: false,
			reason: 'timeout',
			detail: `no answer within ${CHECK_TIMEOUT_MS / 1000} seconds`,
		}
	if (result.code === 0 && result.stdout.trim() === 'ok') return { ok: true }
	return { ok: false, reason: 'import', detail: lastLine(result.stderr) || `exit ${result.code}` }
}

export interface KeeperOptions extends FindOptions {
	run?: RunPython
	now?: () => Date
}

/**
 * Says what is installed, read from `runtime.json` and the added-packages list: files only, no
 * process is started and nothing is timed, so nothing about Python can read "Not working" on start.
 * `check()` is the one place Python is run, when the person presses Check, with a generous limit.
 */
export class DocumentRuntimeKeeper {
	private checking: Promise<DocumentRuntimeStatus> | undefined
	private lastCheck: { runtimeVersion: string; result: DocumentRuntimeCheck } | undefined

	constructor(private readonly options: KeeperOptions) {}

	/** Kept so the app's start-up call stays; there is nothing to start. */
	start(): void {}

	async status(): Promise<DocumentRuntimeStatus> {
		if (this.checking) return { state: 'checking' }
		return this.read()
	}

	/** Runs a real check now and answers with the installed facts plus the check's plain result. */
	recheck(): Promise<DocumentRuntimeStatus> {
		this.checking ??= this.runCheck().finally(() => {
			this.checking = undefined
		})
		return this.checking
	}

	private async runCheck(): Promise<DocumentRuntimeStatus> {
		const found = findDocumentRuntime(this.options)
		if ('failure' in found) return this.read()
		const result = await checkDocumentRuntime(
			found,
			this.options.run,
			this.options.platform ?? process.platform,
		)
		this.lastCheck = {
			runtimeVersion: found.runtimeVersion,
			result: {
				...(result.ok
					? { ok: true as const }
					: { ok: false as const, reason: result.reason, detail: result.detail }),
				at: (this.options.now?.() ?? new Date()).toISOString(),
			},
		}
		return this.read()
	}

	private async read(): Promise<DocumentRuntimeStatus> {
		const found = findDocumentRuntime(this.options)
		if ('failure' in found) return { state: 'missing', detail: found.detail }
		const added = await readAddedPackages({
			env: this.options.envDir
				? { [PYTHON_ENV_DIR_VARIABLE]: this.options.envDir }
				: (this.options.env ?? {}),
			...(this.options.home ? { home: this.options.home } : {}),
			platform: this.options.platform ?? process.platform,
		})
		return {
			state: 'installed',
			runtimeVersion: found.runtimeVersion,
			pythonVersion: found.pythonVersion,
			packageCount: found.packageCount,
			addedCount: added.length,
			root: found.root,
			source: found.source,
			...(this.lastCheck?.runtimeVersion === found.runtimeVersion
				? { check: this.lastCheck.result }
				: {}),
		}
	}
}

/**
 * The engine's environment with `NAMZU_PYTHON_RUNTIME` pointing at the app's own runtime folder. A
 * value already set (not blank) wins; with no packed runtime the environment is returned unchanged.
 * `envDir` (a folder in the app's data) is where libraries added with `pip install` live, so an
 * update of the app, which replaces the runtime folder, leaves them where they were.
 */
export function withDocumentRuntime(
	env: NodeJS.ProcessEnv,
	resourcesPath: string | undefined,
	platform: NodeJS.Platform = process.platform,
	arch: string = process.arch,
	envDir?: string,
): NodeJS.ProcessEnv {
	if (env.NAMZU_PYTHON_RUNTIME?.trim() || !resourcesPath) return env
	const root = bundledRuntimeRoot(resourcesPath)
	if (!existsSync(join(root, 'runtime.json'))) return env
	const found = readRuntime(root, 'bundled', platform, arch)
	if ('failure' in found) return env
	return {
		...env,
		NAMZU_PYTHON_RUNTIME: root,
		...(envDir && !env[PYTHON_ENV_DIR_VARIABLE]?.trim()
			? { [PYTHON_ENV_DIR_VARIABLE]: envDir }
			: {}),
	}
}
