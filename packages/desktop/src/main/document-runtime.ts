import { execFile } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir, uptime } from 'node:os'
import { isAbsolute, join, posix, relative, resolve, win32 } from 'node:path'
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
	PythonInstallFailure,
} from '../shared/document-runtime-protocol.js'
import { processIsDead } from './engine-state-file.js'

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
	source: RuntimeSource
}

/** The app's own folder, the home folder or a named one, or another installed copy of the app. */
type RuntimeSource = 'bundled' | 'home' | 'desktop'

/** `<resources>/runtime/python`. */
export function bundledRuntimeRoot(resourcesPath: string): string {
	return join(resourcesPath, RUNTIME_FOLDER, RUNTIME_SUBFOLDER)
}

export function platformArch(platform: NodeJS.Platform, arch: string): string {
	return `${platform}-${arch}`
}

/**
 * A regular file, or a link that ends at one inside the runtime folder: a POSIX interpreter is often
 * a link to the versioned program. The same rule as the engine's.
 */
const isInterpreter = (root: string, path: string): boolean => {
	try {
		const entry = lstatSync(path)
		if (!entry.isSymbolicLink()) return entry.isFile()
		const end = realpathSync(path)
		const inside = relative(realpathSync(root), end)
		if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) return false
		return lstatSync(end).isFile()
	} catch {
		return false
	}
}

/**
 * A runtime folder, read from its `runtime.json`. Valid only when the file parses, names this
 * machine's platform, and its interpreter is a regular file inside the folder, or a link to one.
 */
export function readRuntime(
	root: string,
	source: RuntimeSource,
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
	if (!isInterpreter(root, interpreter))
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

/** Where an installed copy of the app keeps its runtime, as the engine looks for one. */
function installedAppRoots(
	platform: NodeJS.Platform,
	home: string,
	env: NodeJS.ProcessEnv,
): string[] {
	if (platform === 'win32') {
		const local = env.LOCALAPPDATA ?? win32.join(home, 'AppData', 'Local')
		return ['Namzu', 'namzu'].map((folder) =>
			win32.join(local, 'Programs', folder, 'resources', 'runtime', 'python'),
		)
	}
	if (platform === 'darwin') return ['/Applications/Namzu.app/Contents/Resources/runtime/python']
	return [
		'/opt/Namzu/resources/runtime/python',
		posix.join(home, '.local', 'share', 'namzu-desktop', 'resources', 'runtime', 'python'),
	]
}

/**
 * The app's own runtime first, then every other place the engine looks: the newest one in the home
 * folder, then an installed copy of the app.
 */
export function findDocumentRuntime(
	options: FindOptions,
): DocumentRuntime | { failure: DocumentRuntimeFailure; detail: string } {
	const platform = options.platform ?? process.platform
	const arch = options.arch ?? process.arch
	const home = options.home ?? homedir()
	let first: { failure: DocumentRuntimeFailure; detail: string } | undefined
	const named = options.env?.NAMZU_PYTHON_RUNTIME?.trim()
	if (named) {
		// The app's own folder stays the app's own when the environment happens to name it.
		const own =
			options.resourcesPath !== undefined &&
			resolve(named) === resolve(bundledRuntimeRoot(options.resourcesPath))
		const found = readRuntime(named, own ? 'bundled' : 'home', platform, arch)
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
	const base = join(home, '.namzu', 'runtimes', 'python')
	// The version folders, and those of this platform when another platform's runtime is beside them.
	const versions = [base, join(base, platformArch(platform, arch))].flatMap((folder) => {
		try {
			return readdirSync(folder)
				.filter((name) => /^\d+(\.\d+)*$/.test(name))
				.map((name) => ({ name, root: join(folder, name) }))
		} catch {
			return [] /* Nothing downloaded. */
		}
	})
	for (const { root } of versions.sort((a, b) => compareVersions(b.name, a.name))) {
		const found = readRuntime(root, 'home', platform, arch)
		if (!('failure' in found)) return found
	}
	for (const root of installedAppRoots(platform, home, options.env ?? {})) {
		const found = readRuntime(root, 'desktop', platform, arch)
		if (!('failure' in found)) return found
	}
	return first ?? { failure: 'missing', detail: 'Python is not installed' }
}

const INSTALL_FAILURES: readonly PythonInstallFailure[] = [
	'network',
	'checksum',
	'disk',
	'unpack',
	'unsupported',
]

/** When this computer last started (ms); 0 where the system refuses the question. */
function startedAt(): number {
	try {
		return Date.now() - uptime() * 1000
	} catch {
		return 0
	}
}

/**
 * The note the engine keeps at `~/.namzu/runtimes/python-install.json` while it fetches a runtime.
 * No file, or a damaged one, means no fetch is under way, and so does one that was left by a process
 * that is gone, or written before this computer last started. A failure stays until the next try.
 */
export function readPythonInstall(
	home: string,
	isDead: (pid: number) => boolean = processIsDead,
): Extract<DocumentRuntimeStatus, { state: 'installing' | 'failed' }> | undefined {
	let note: {
		schema?: unknown
		runtimeVersion?: unknown
		phase?: unknown
		percent?: unknown
		reason?: unknown
		pid?: unknown
		updatedAt?: unknown
	}
	try {
		note = JSON.parse(readFileSync(join(home, '.namzu', 'runtimes', 'python-install.json'), 'utf8'))
	} catch {
		return undefined
	}
	const { phase, percent, pid } = note ?? {}
	if (
		note?.schema !== 1 ||
		typeof note.runtimeVersion !== 'string' ||
		typeof note.updatedAt !== 'string' ||
		typeof pid !== 'number' ||
		!Number.isInteger(pid) ||
		pid <= 0
	)
		return undefined
	if (phase === 'failed') {
		const reason = INSTALL_FAILURES.find((known) => known === note.reason)
		return { state: 'failed', ...(reason ? { reason } : {}) }
	}
	if ((phase !== 'downloading' && phase !== 'unpacking') || isDead(pid)) return undefined
	// The pid may be another process's by now; the clock may be set a little while the computer runs.
	if (Date.parse(note.updatedAt) < startedAt() - 60_000) return undefined
	const whole =
		typeof percent === 'number' && Number.isInteger(percent) && percent >= 0 && percent <= 100
	return { state: 'installing', phase, ...(whole ? { percent } : {}) }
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

/** Tells one set of runtime files from another of the same version, or at the same place. */
function installationOf(runtime: DocumentRuntime): string {
	let file = ''
	try {
		const { ino, mtimeMs, size } = statSync(runtime.interpreter)
		file = `${ino}:${mtimeMs}:${size}`
	} catch {
		// Gone: unlike any installation that is there.
	}
	return [runtime.root, runtime.interpreter, runtime.runtimeVersion, file].join('\0')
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
	/** `installation` is what was checked: a result is shown only for the same files. */
	private lastCheck: { installation: string; result: DocumentRuntimeCheck } | undefined

	constructor(private readonly options: KeeperOptions) {}

	/** Kept so the app's start-up call stays; there is nothing to start. */
	start(): void {}

	async status(): Promise<DocumentRuntimeStatus> {
		if (this.checking)
			return { state: 'checking', ...(this.external() ? { external: true as const } : {}) }
		return this.read()
	}

	/**
	 * Whether this copy of the app ships a runtime of its own, working or not. The packed engine's
	 * facts file says so when the runtime folder itself has been deleted; the engine reads the same.
	 */
	private carries(): boolean {
		const { resourcesPath } = this.options
		return (
			resourcesPath !== undefined &&
			(existsSync(bundledRuntimeRoot(resourcesPath)) ||
				existsSync(join(resourcesPath, 'cli', 'kernel.json')))
		)
	}

	/** Whether the runtime shown is, or would be, one that did not come with this copy. */
	private external(): boolean {
		const found = findDocumentRuntime(this.options)
		return 'failure' in found ? !this.carries() : found.source !== 'bundled'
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
		// Taken before the run: files replaced meanwhile are not the ones it checked.
		const installation = installationOf(found)
		const result = await checkDocumentRuntime(
			found,
			this.options.run,
			this.options.platform ?? process.platform,
		)
		this.lastCheck = {
			installation,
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
		if ('failure' in found) {
			this.lastCheck = undefined
			if (this.carries()) return { state: 'missing', detail: found.detail }
			return (
				readPythonInstall(this.options.home ?? homedir()) ?? {
					state: 'missing',
					detail: found.detail,
					external: true,
				}
			)
		}
		const platform = this.options.platform ?? process.platform
		const added = await readAddedPackages({
			// The folder the engine installs into: the one it is handed when it starts.
			env: withDocumentRuntime(
				this.options.env ?? {},
				this.options.resourcesPath,
				platform,
				this.options.arch ?? process.arch,
				this.options.envDir,
			),
			...(this.options.home ? { home: this.options.home } : {}),
			platform,
		})
		return {
			state: 'installed',
			runtimeVersion: found.runtimeVersion,
			pythonVersion: found.pythonVersion,
			packageCount: found.packageCount,
			addedCount: added.length,
			root: found.root,
			source: found.source,
			...(this.lastCheck?.installation === installationOf(found)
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
