import { type ChildProcess, type SpawnOptions, execFile, spawn } from 'node:child_process'
import { constants, accessSync, chmodSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute } from 'node:path'
import { subscribeToAbort } from '../../utils/abort.js'

/**
 * The ripgrep that ships with Namzu.
 *
 * grep and glob search with it on the host. It is found by where the package
 * put it, never by looking through PATH: a `rg` the person installed (or a
 * Windows `rg.exe` a WSL shell can reach) is a different program with its own
 * configuration, and the search tools promise one behaviour on every machine.
 * `@vscode/ripgrep` (1.18 and later) has no install script and no download: the
 * binary is the contents of a per-platform optional package.
 */

/** The package that depends on every platform's binary package. */
export const RIPGREP_PACKAGE = '@vscode/ripgrep'

/** Names an absolute path to use instead of the packaged binary (tests, a deliberate override). */
export const RIPGREP_PATH_ENV = 'NAMZU_RG_PATH'

/** Set to `1` to search in process only, as a build without the binary does. */
export const RIPGREP_DISABLE_ENV = 'NAMZU_NO_BUNDLED_RG'

/** Platforms the package publishes a binary for. */
export const RIPGREP_PLATFORMS: readonly string[] = [
	'darwin-arm64',
	'darwin-x64',
	'linux-arm',
	'linux-arm64',
	'linux-ia32',
	'linux-ppc64',
	'linux-riscv64',
	'linux-s390x',
	'linux-x64',
	'win32-arm64',
	'win32-ia32',
	'win32-x64',
]

export function ripgrepBinaryName(platform: string): string {
	return platform === 'win32' ? 'rg.exe' : 'rg'
}

/** The optional package that carries one platform's binary. */
export function ripgrepPlatformPackage(platform: string, arch: string): string {
	return `${RIPGREP_PACKAGE}-${platform}-${arch}`
}

export type RipgrepLookup =
	| { readonly found: true; readonly path: string; readonly source: 'override' | 'package' }
	| { readonly found: false; readonly reason: string; readonly disabled?: true }

export interface RipgrepLookupOptions {
	readonly env?: Readonly<Record<string, string | undefined>>
	readonly platform?: string
	readonly arch?: string
	/** Module resolution, from `from` (a file path or URL) or from this module when omitted. Throws when absent. */
	readonly resolve?: (specifier: string, from?: string) => string
	/** Whether a path is a usable executable file. Defaults to a file system check. */
	readonly isExecutable?: (path: string, platform: string) => boolean
	/** Tries to give a file its execute bit. Defaults to chmod; returns whether it worked. */
	readonly makeExecutable?: (path: string) => boolean
}

function defaultResolve(specifier: string, from?: string): string {
	return createRequire(from ?? import.meta.url).resolve(specifier)
}

function defaultIsExecutable(path: string, platform: string): boolean {
	try {
		if (!statSync(path).isFile()) return false
		if (platform !== 'win32') accessSync(path, constants.X_OK)
		return true
	} catch {
		return false
	}
}

/**
 * A binary that arrived without its execute bit (an archive that stores every file as 0644, as the
 * kernel feed does) is given it once, where the person owns the file. A failure leaves it as it was.
 */
function defaultMakeExecutable(path: string): boolean {
	try {
		chmodSync(path, 0o755)
		return true
	} catch {
		return false
	}
}

/**
 * Finds the packaged binary for a platform. The package's own entry is resolved
 * first and the platform package from beside it, which is how a strict layout
 * (pnpm) reaches a dependency of a dependency.
 */
export function lookupRipgrep(options: RipgrepLookupOptions = {}): RipgrepLookup {
	const env = options.env ?? process.env
	const platform = options.platform ?? process.platform
	const arch = options.arch ?? process.arch
	const resolve = options.resolve ?? defaultResolve
	const isExecutable = options.isExecutable ?? defaultIsExecutable

	if (env[RIPGREP_DISABLE_ENV] === '1') {
		return {
			found: false,
			reason: `${RIPGREP_DISABLE_ENV}=1 turns the bundled ripgrep off.`,
			disabled: true,
		}
	}
	const override = env[RIPGREP_PATH_ENV]
	if (override !== undefined && override !== '') {
		if (!isAbsolute(override) || !isExecutable(override, platform)) {
			return {
				found: false,
				reason: `${RIPGREP_PATH_ENV} is "${override}", which is not an absolute path to an executable file.`,
			}
		}
		return { found: true, path: override, source: 'override' }
	}

	if (!RIPGREP_PLATFORMS.includes(`${platform}-${arch}`)) {
		return {
			found: false,
			reason: `No ripgrep binary is published for ${platform}-${arch}.`,
		}
	}
	const platformPackage = ripgrepPlatformPackage(platform, arch)
	const specifier = `${platformPackage}/bin/${ripgrepBinaryName(platform)}`
	let entry: string
	try {
		entry = resolve(RIPGREP_PACKAGE)
	} catch {
		return {
			found: false,
			reason: `The package ${RIPGREP_PACKAGE} is not installed next to Namzu.`,
		}
	}
	let path: string
	try {
		path = resolve(specifier, entry)
	} catch {
		return {
			found: false,
			reason: `The package ${platformPackage} is not installed (an install with optional dependencies left out skips it).`,
		}
	}
	if (!isExecutable(path, platform)) {
		const repaired = platform !== 'win32' && (options.makeExecutable ?? defaultMakeExecutable)(path)
		if (!repaired || !isExecutable(path, platform)) {
			return { found: false, reason: `${path} is not an executable file.` }
		}
	}
	return { found: true, path, source: 'package' }
}

let cached: { key: string; value: RipgrepLookup } | undefined

/** The bundled ripgrep for this machine, looked up once per environment setting and remembered. */
export function bundledRipgrep(): RipgrepLookup {
	const key = `${process.env[RIPGREP_PATH_ENV] ?? ''}|${process.env[RIPGREP_DISABLE_ENV] ?? ''}`
	if (cached?.key === key) return cached.value
	const value = lookupRipgrep()
	cached = { key, value }
	return value
}

/** Forgets the remembered lookup. For tests that change what the machine looks like. */
export function resetBundledRipgrep(): void {
	cached = undefined
}

/**
 * The folders to add to the end of a shell command's PATH so `rg` runs there
 * too. Last, so a `rg` the person installed wins. Empty when the binary is
 * absent.
 */
export function bundledToolDirectories(): string[] {
	const found = bundledRipgrep()
	return found.found ? [dirname(found.path)] : []
}

/** The sentence a search result carries when it ran in process because the binary is missing. */
export function ripgrepFallbackNotice(reason: string): string {
	return `(Searched in process: the bundled ripgrep is not available. ${reason} Results are the same; large searches are slower. Run \`namzu doctor\` for details.)`
}

export interface RipgrepStatus {
	readonly status: 'pass' | 'warn'
	readonly message: string
	readonly remediation?: string
}

export type VersionRunner = (
	file: string,
	args: readonly string[],
	callback: (error: Error | null, stdout: string) => void,
) => void

const defaultVersionRunner: VersionRunner = (file, args, callback) => {
	execFile(file, [...args], { windowsHide: true, timeout: 5000 }, (error, stdout) =>
		callback(error, String(stdout)),
	)
}

/** What `namzu doctor` says about the bundled ripgrep. */
export async function describeRipgrep(
	lookup: RipgrepLookup = bundledRipgrep(),
	run: VersionRunner = defaultVersionRunner,
): Promise<RipgrepStatus> {
	if (!lookup.found) {
		return {
			status: 'warn',
			message: `Bundled ripgrep is not available: ${lookup.reason} grep and glob search in process, which is slower on large folders.`,
			remediation: `Reinstall Namzu with optional dependencies enabled so ${RIPGREP_PACKAGE} can place its binary for this platform.`,
		}
	}
	const version = await new Promise<string | undefined>((done) => {
		run(lookup.path, ['--version'], (error, stdout) => {
			done(error ? undefined : (stdout.split('\n')[0]?.trim() ?? undefined))
		})
	})
	if (version === undefined) {
		return {
			status: 'warn',
			message: `Bundled ripgrep at ${lookup.path} did not run. grep and glob search in process instead.`,
			remediation: 'Reinstall Namzu; a security tool may have quarantined the binary.',
		}
	}
	return { status: 'pass', message: `Bundled ${version} at ${lookup.path}.` }
}

/** Most bytes of path output a search reads before it stops and reports the result incomplete. */
export const RIPGREP_MAX_OUTPUT_BYTES = 64 * 1024 * 1024

/** The line a result carries when ripgrep's output passed the cap and the search stopped. */
export const RIPGREP_CAPPED_NOTICE =
	"[Search incomplete: ripgrep's output passed its size limit and the search stopped there. Narrow the pattern or path.]"

/** How long a stopped ripgrep has to exit on SIGTERM before it is killed outright. */
export const RIPGREP_KILL_GRACE_MS = 5000

/** Most bytes of error text kept from one run. */
const MAX_STDERR_BYTES = 16 * 1024

/** The binary could not be started. The caller searches in process instead. */
export class RipgrepUnavailableError extends Error {
	constructor(message: string) {
		super(message)
		this.name = 'RipgrepUnavailableError'
	}
}

/** ripgrep refused the pattern or a flag. The caller searches in process instead. */
export class RipgrepRejectedError extends Error {
	constructor(message: string) {
		super(message)
		this.name = 'RipgrepRejectedError'
	}
}

export type SpawnLike = (
	command: string,
	args: readonly string[],
	options: SpawnOptions,
) => ChildLike

/** The part of a child process a run uses. */
export type ChildLike = Pick<ChildProcess, 'stdout' | 'stderr' | 'kill' | 'once'>

export interface RipgrepRunOptions {
	readonly binary: string
	readonly args: readonly string[]
	readonly cwd: string
	readonly signal?: AbortSignal
	readonly maxBytes?: number
	readonly spawn?: SpawnLike
	/** Called once when the run ends, with what happened. */
	readonly onEnd?: (end: RipgrepRunEnd) => void
}

export interface RipgrepRunEnd {
	/** The output passed the byte cap and the run stopped there. */
	readonly outputCapped: boolean
	/** ripgrep reported a resource error and the run was repeated on one thread. */
	readonly retriedOnOneThread: boolean
}

const RESOURCE_ERROR = /Resource temporarily unavailable|EAGAIN/i

/**
 * Runs ripgrep and yields each NUL-terminated record of its output (a path),
 * as the records arrive. Stopping the iteration kills the process; aborting
 * the signal asks it to stop (SIGTERM) and kills it after
 * `RIPGREP_KILL_GRACE_MS`. A run that fails with a resource error before any
 * output is repeated once with `-j 1`.
 *
 * Throws `RipgrepUnavailableError` when the binary cannot start,
 * `RipgrepRejectedError` when it rejects the pattern or a flag before any
 * output, and the signal's reason when aborted.
 */
export async function* ripgrepRecords(options: RipgrepRunOptions): AsyncGenerator<string> {
	const launch: SpawnLike =
		options.spawn ?? ((command, args, spawnOptions) => spawn(command, [...args], spawnOptions))
	const maxBytes = options.maxBytes ?? RIPGREP_MAX_OUTPUT_BYTES
	let yielded = 0
	let retried = false
	let outputCapped = false
	try {
		for (let attempt = 0; attempt < 2; attempt += 1) {
			options.signal?.throwIfAborted()
			const args = attempt === 0 ? options.args : ['-j', '1', ...options.args]
			const child = launch(options.binary, args, {
				cwd: options.cwd,
				stdio: ['ignore', 'pipe', 'pipe'],
				windowsHide: true,
			})
			let startFailure: Error | undefined
			const closed = new Promise<{ code: number | null }>((done) => {
				child.once('error', (error: Error) => {
					startFailure = error
					done({ code: null })
				})
				child.once('close', (code: number | null) => done({ code }))
			})
			const errorChunks: Buffer[] = []
			let errorBytes = 0
			child.stderr?.on('data', (chunk: Buffer | string) => {
				const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
				if (errorBytes < MAX_STDERR_BYTES) {
					errorChunks.push(buffer)
					errorBytes += buffer.length
				}
			})
			// An abort (the search budget, the user, the end of the turn) asks the process to stop and
			// forces it after a grace period; what it had already printed is still read.
			let forceKill: ReturnType<typeof setTimeout> | undefined
			void closed.then(() => clearTimeout(forceKill))
			const stopWatching = options.signal
				? subscribeToAbort(options.signal, () => {
						child.kill('SIGTERM')
						forceKill = setTimeout(() => child.kill('SIGKILL'), RIPGREP_KILL_GRACE_MS)
						forceKill.unref?.()
					})
				: undefined
			let pending = ''
			let received = 0
			let finished = false
			try {
				if (child.stdout) {
					for await (const chunk of child.stdout) {
						const text = typeof chunk === 'string' ? chunk : (chunk as Buffer).toString('utf8')
						received += Buffer.byteLength(text)
						pending += text
						let end = pending.indexOf('\0')
						while (end !== -1) {
							const record = pending.slice(0, end)
							pending = pending.slice(end + 1)
							if (record !== '') {
								yielded += 1
								yield record
							}
							end = pending.indexOf('\0')
						}
						if (received > maxBytes) {
							outputCapped = true
							child.kill('SIGKILL')
							break
						}
					}
				}
				finished = true
			} finally {
				stopWatching?.()
				// Stopping early (a consumer that has enough) must not leave the process running.
				if (!finished || outputCapped) child.kill('SIGKILL')
			}
			const { code } = await closed
			options.signal?.throwIfAborted()
			if (startFailure) {
				throw new RipgrepUnavailableError(
					`ripgrep could not start: ${startFailure.message || String(startFailure)}`,
				)
			}
			if (outputCapped || code === 0 || code === 1) return
			const stderr = Buffer.concat(errorChunks).toString('utf8').trim()
			if (code === 2 && yielded === 0) {
				if (attempt === 0 && RESOURCE_ERROR.test(stderr)) {
					retried = true
					continue
				}
				// File errors are silenced (--no-messages), so what is left is a refused pattern or flag.
				if (stderr !== '') throw new RipgrepRejectedError(stderr.split('\n')[0] ?? stderr)
				return
			}
			// Exit 2 after output is a search that met unreadable files: its results stand.
			if (code === 2) return
			throw new RipgrepUnavailableError(
				`ripgrep stopped with ${code === null ? 'a signal' : `exit code ${code}`}${stderr ? `: ${stderr.split('\n')[0]}` : ''}`,
			)
		}
	} finally {
		options.onEnd?.({ outputCapped, retriedOnOneThread: retried })
	}
}
