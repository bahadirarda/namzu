import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, statSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { resolveNamzuHome } from '../session/home.js'
import { FileLockError, runLocked } from './file-lock.js'

const execFileAsync = promisify(execFile)

/**
 * Programs a person never has to install by hand: when Namzu needs one the machine lacks, it fetches the
 * pinned build into its own folder (`<NAMZU_HOME>/toolchain/<name>/<version>`), checks the SHA-256, unpacks
 * it beside and swaps it in, and only then uses it. Nothing is added to the system PATH, nothing asks a
 * question, and a second process that needs the same program waits for the first rather than fetching it
 * again. Desktop carries its own copy of what it needs (scripts/bundled-programs.mjs); this is the CLI's
 * way to the same result.
 */

/** One pinned download. A change to any value is a change to what Namzu runs: review it like code. */
export interface ToolPin {
	/** The folder name under `toolchain/`: `git`. */
	readonly name: string
	readonly version: string
	readonly url: string
	/** Hex SHA-256 of the archive, from the publisher's release page. */
	readonly sha256: string
	/** Bytes, for the progress line and as a first sanity check. */
	readonly size: number
	/** What the archive is. Only a zip is unpacked. */
	readonly format: 'zip'
	/** A file inside the unpacked folder that proves it is whole, relative to it. */
	readonly entry: string
	/** The folder inside the unpacked tree to put on PATH, relative to it. */
	readonly binDir: string
	/** The licence line shown with the progress, when the program has one that asks for it. */
	readonly notice?: string
}

const MINGIT_RELEASE = 'v2.56.1.windows.2'

/**
 * MinGit, the minimal Git for Windows. The same build and hashes as `MINGIT` in
 * packages/desktop/scripts/stage-toolchain.mjs; scripts/check-toolchain-pins.mjs holds the two to one
 * another. GPL-2.0: it is only ever a separate download, with its source named in the notice.
 */
export const MINGIT_PINS = {
	x64: {
		name: 'git',
		version: '2.56.1.2',
		url: `https://github.com/git-for-windows/git/releases/download/${MINGIT_RELEASE}/MinGit-2.56.1.2-64-bit.zip`,
		sha256: 'e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28',
		size: 52_700_000,
		format: 'zip',
		entry: 'cmd/git.exe',
		binDir: 'cmd',
		notice: `Git for Windows (MinGit 2.56.1.2) is under the GNU General Public License version 2; its source is at https://github.com/git-for-windows/git/releases/tag/${MINGIT_RELEASE}.`,
	},
	arm64: {
		name: 'git',
		version: '2.56.1.2',
		url: `https://github.com/git-for-windows/git/releases/download/${MINGIT_RELEASE}/MinGit-2.56.1.2-arm64.zip`,
		sha256: '84ae1d8b39131a6ad363004a3681cc9fa7490ce8eb82bc4f956fa047a2701caf',
		size: 50_000_000,
		format: 'zip',
		entry: 'cmd/git.exe',
		binDir: 'cmd',
		notice: `Git for Windows (MinGit 2.56.1.2) is under the GNU General Public License version 2; its source is at https://github.com/git-for-windows/git/releases/tag/${MINGIT_RELEASE}.`,
	},
} as const satisfies Record<string, ToolPin>

export type ProvisionState =
	| 'preparing'
	| 'downloading'
	| 'verifying'
	| 'unpacking'
	| 'ready'
	| 'failed'

/** What a person (or Settings) can be shown while a program is being made ready. */
export interface ProvisionEvent {
	readonly name: string
	readonly version: string
	readonly state: ProvisionState
	readonly received?: number
	readonly total?: number
	/** Plain words, always present on `failed`. */
	readonly message?: string
}

export class ToolchainUnavailableError extends Error {
	override readonly name = 'ToolchainUnavailableError'
}

export interface ProvisionOptions {
	readonly env?: NodeJS.ProcessEnv
	/** OS home override for tests. */
	readonly home?: string
	/** Use a copy already on disk; never fetch. */
	readonly download?: boolean
	readonly fetch?: typeof fetch
	/** Unpack `archive` into `into`. Default: the system `tar` (bsdtar reads a zip). */
	readonly extract?: (archive: string, into: string) => Promise<void>
	readonly onEvent?: (event: ProvisionEvent) => void
	/** Waits between looks at a lock another process holds. Injected so a test never depends on the clock. */
	readonly wait?: (attempt: number) => Promise<void>
}

export interface ProvisionedTool {
	/** `<NAMZU_HOME>/toolchain/<name>/<version>`. */
	readonly root: string
	/** The folder to put on PATH. */
	readonly binDir: string
	readonly source: 'cache' | 'download'
}

/** `<NAMZU_HOME>/toolchain/<name>`. */
export function toolchainFolder(
	name: string,
	options: Pick<ProvisionOptions, 'env' | 'home'> = {},
): string {
	const home = resolveNamzuHome({
		...(options.env ? { env: options.env } : {}),
		...(options.home ? { home: options.home } : {}),
	})
	return join(home, 'toolchain', name)
}

async function exists(path: string): Promise<boolean> {
	try {
		await stat(path)
		return true
	} catch {
		return false
	}
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function sha256Of(path: string): Promise<string> {
	const hash = createHash('sha256')
	for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
	return hash.digest('hex')
}

/** Windows 10 and later carry bsdtar as `tar.exe`, which reads a zip; elsewhere `tar` is on PATH. */
async function defaultExtract(archive: string, into: string): Promise<void> {
	const root = process.env.SystemRoot ?? process.env.windir
	const program = process.platform === 'win32' && root ? join(root, 'System32', 'tar.exe') : 'tar'
	await mkdir(into, { recursive: true })
	await execFileAsync(program, ['-xf', archive, '-C', into], {
		windowsHide: true,
		timeout: 600_000,
	})
}

/** A cached folder counts only with its proof file and the marker written after the swap. */
async function cached(root: string, pin: ToolPin): Promise<boolean> {
	return (await exists(join(root, '.namzu-ready'))) && (await exists(join(root, pin.entry)))
}

async function download(
	pin: ToolPin,
	target: string,
	fetcher: typeof fetch,
	emit: (state: ProvisionState, extra?: Partial<ProvisionEvent>) => void,
): Promise<void> {
	let have = 0
	try {
		have = (await stat(target)).size
	} catch {
		have = 0
	}
	let response: Response
	try {
		response = await fetcher(pin.url, {
			redirect: 'follow',
			headers: have > 0 ? { range: `bytes=${have}-` } : {},
		})
	} catch (error) {
		throw new ToolchainUnavailableError(
			`Could not reach ${new URL(pin.url).host} to fetch ${pin.name} (${error instanceof Error ? error.message : String(error)}). Check the internet connection and try again.`,
		)
	}
	if (response.status === 416) {
		// The partial file is already everything, or no longer matches: start over.
		await rm(target, { force: true })
		return download(pin, target, fetcher, emit)
	}
	if (!response.ok || !response.body) {
		throw new ToolchainUnavailableError(
			`Fetching ${pin.name} failed: ${new URL(pin.url).host} answered ${response.status}.`,
		)
	}
	const resumed = response.status === 206 && have > 0
	if (!resumed) have = 0
	const total = resumed
		? have + Number(response.headers.get('content-length') ?? 0)
		: Number(response.headers.get('content-length') ?? pin.size)
	let received = have
	const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream)
	body.on('data', (chunk: Buffer) => {
		received += chunk.length
		emit('downloading', { received, total })
	})
	try {
		await pipeline(body, createWriteStream(target, { flags: resumed ? 'a' : 'w' }))
	} catch (error) {
		// What arrived stays for the next try to resume from.
		throw new ToolchainUnavailableError(
			`The download of ${pin.name} stopped (${error instanceof Error ? error.message : String(error)}). It continues from where it stopped next time.`,
		)
	}
}

/**
 * Make `pin` ready under Namzu's home and return where. Cached: no network. Otherwise fetched with resume,
 * hash-checked, unpacked beside and swapped in under a lock shared with other processes. Throws
 * {@link ToolchainUnavailableError} with a sentence a person can act on.
 */
export async function provisionTool(
	pin: ToolPin,
	options: ProvisionOptions = {},
): Promise<ProvisionedTool> {
	const folder = toolchainFolder(pin.name, options)
	const root = join(folder, pin.version)
	const binDir = join(root, pin.binDir)
	if (await cached(root, pin)) return { root, binDir, source: 'cache' }
	if (options.download === false) {
		throw new ToolchainUnavailableError(
			`${pin.name} ${pin.version} is not in ${folder} and fetching it is turned off.`,
		)
	}
	await mkdir(folder, { recursive: true })
	let written: Promise<unknown> = Promise.resolve()
	const emit = (state: ProvisionState, extra: Partial<ProvisionEvent> = {}): void => {
		const event: ProvisionEvent = { name: pin.name, version: pin.version, state, ...extra }
		options.onEvent?.(event)
		// Settings reads this to show Preparing / Ready / Not working; a write that fails changes nothing.
		written = written.then(() =>
			writeFile(
				join(folder, 'status.json'),
				`${JSON.stringify({ ...event, at: new Date().toISOString() })}\n`,
			).catch(() => undefined),
		)
	}
	const wait = options.wait ?? ((attempt: number) => sleep(Math.min(2000, 100 * (attempt + 1))))
	try {
		return await runLocked(
			join(folder, `${pin.version}.lock`),
			async () => {
				// Another process may have finished while this one waited.
				if (await cached(root, pin)) return { root, binDir, source: 'cache' as const }
				emit('preparing', { total: pin.size, message: pin.notice })
				const staging = join(folder, `${pin.version}.staging`)
				const archive = join(folder, `${pin.version}.${pin.format}.partial`)
				try {
					await download(pin, archive, options.fetch ?? fetch, emit)
					emit('verifying')
					const actual = await sha256Of(archive)
					if (actual !== pin.sha256) {
						await rm(archive, { force: true })
						throw new ToolchainUnavailableError(
							`${pin.name} did not match its pinned SHA-256 (${actual.slice(0, 12)}…); nothing was installed.`,
						)
					}
					emit('unpacking')
					await rm(staging, { recursive: true, force: true })
					await (options.extract ?? defaultExtract)(archive, staging)
					if (!(await exists(join(staging, pin.entry)))) {
						throw new ToolchainUnavailableError(
							`${pin.name} unpacked without ${pin.entry}; nothing was installed.`,
						)
					}
					await writeFile(join(staging, '.namzu-ready'), `${pin.version}\n${pin.sha256}\n`)
					await rm(root, { recursive: true, force: true })
					await rename(staging, root)
				} catch (error) {
					await rm(staging, { recursive: true, force: true }).catch(() => undefined)
					throw error
				}
				await rm(archive, { force: true }).catch(() => undefined)
				emit('ready')
				await written
				return { root, binDir, source: 'download' as const }
			},
			{ attempts: Number.MAX_SAFE_INTEGER, wait },
			(lockPath) => new FileLockError(lockPath, `another process is preparing ${pin.name}`),
		)
	} catch (error) {
		if (error instanceof ToolchainUnavailableError) {
			emit('failed', { message: error.message })
			await written
			throw error
		}
		const message = `${pin.name} could not be prepared: ${error instanceof Error ? error.message : String(error)}`
		emit('failed', { message })
		await written
		throw new ToolchainUnavailableError(message)
	}
}

/** What `ensureGit` found. */
export type GitAvailability =
	| { readonly source: 'not-needed' }
	| { readonly source: 'system' }
	| { readonly source: 'provisioned'; readonly root: string }

export interface EnsureGitOptions extends ProvisionOptions {
	readonly platform?: NodeJS.Platform
	readonly arch?: string
	/** For tests: other pins than the real ones. */
	readonly pins?: { readonly x64: ToolPin; readonly arm64: ToolPin }
	/** For tests: is there a file at this path. */
	readonly isFile?: (path: string) => boolean
	/** The environment whose PATH is read and extended. Default `process.env`. */
	readonly target?: NodeJS.ProcessEnv
}

let gitReady: Promise<GitAvailability> | undefined

/** Forget the answer of this process (tests). */
export function resetEnsureGitForTesting(): void {
	gitReady = undefined
}

function pathHasGit(target: NodeJS.ProcessEnv, isFile: (path: string) => boolean): boolean {
	const key = Object.keys(target).find((name) => name.toLowerCase() === 'path') ?? 'PATH'
	return (target[key] ?? '')
		.split(delimiter)
		.some((folder) => folder !== '' && isFile(join(folder, 'git.exe')))
}

async function ensure(options: EnsureGitOptions): Promise<GitAvailability> {
	const platform = options.platform ?? process.platform
	if (platform !== 'win32') return { source: 'not-needed' }
	const target = options.target ?? process.env
	const isFile =
		options.isFile ??
		((path: string) => {
			try {
				return statSync(path).isFile()
			} catch {
				return false
			}
		})
	if (pathHasGit(target, isFile)) return { source: 'system' }
	const pins = options.pins ?? MINGIT_PINS
	const pin = (options.arch ?? process.arch) === 'arm64' ? pins.arm64 : pins.x64
	const tool = await provisionTool(pin, options)
	const key = Object.keys(target).find((name) => name.toLowerCase() === 'path') ?? 'PATH'
	target[key] = `${tool.binDir}${delimiter}${target[key] ?? ''}`
	return { source: 'provisioned', root: tool.root }
}

/**
 * On Windows, make sure a `git` can be started: the machine's own when it is on PATH, otherwise the pinned
 * MinGit under Namzu's home, fetched the first time (a progress event each step, no question) and put on
 * this process's PATH only. Elsewhere git is the system's and nothing happens. Asked once per process.
 */
export function ensureGit(options: EnsureGitOptions = {}): Promise<GitAvailability> {
	if (options.target || options.platform || options.isFile || options.pins) return ensure(options)
	gitReady ??= ensure(options).catch((error) => {
		gitReady = undefined
		throw error
	})
	return gitReady
}

/** The programs under `<NAMZU_HOME>/toolchain` that are ready, for diagnostics. */
export async function listProvisionedTools(
	options: Pick<ProvisionOptions, 'env' | 'home'> = {},
): Promise<string[]> {
	const base = join(toolchainFolder('x', options), '..')
	try {
		const names = await readdir(base)
		const found: string[] = []
		for (const name of names) {
			const versions = await readdir(join(base, name)).catch(() => [] as string[])
			for (const version of versions)
				if (await exists(join(base, name, version, '.namzu-ready')))
					found.push(`${name} ${version}`)
		}
		return found.sort()
	} catch {
		return []
	}
}

/** The last status a provision wrote, or undefined. */
export async function readProvisionStatus(
	name: string,
	options: Pick<ProvisionOptions, 'env' | 'home'> = {},
): Promise<ProvisionEvent | undefined> {
	try {
		return JSON.parse(
			await readFile(join(toolchainFolder(name, options), 'status.json'), 'utf8'),
		) as ProvisionEvent
	} catch {
		return undefined
	}
}
