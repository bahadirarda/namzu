/**
 * Fetch Python when this computer has none: download the pinned archive into a staging folder,
 * check its size and SHA-256, unpack it, check the unpacked folder, and rename it to
 * `~/.namzu/runtimes/python/<version>`, where the engine already looks; when a runtime of another
 * platform is there (an x64 process on an arm64 computer), to `python/<platform>-<arch>/<version>`
 * beside it. One process installs at a time; a lock left by a process that was killed is taken
 * over. Nothing is asked, nothing is added to the system, and a failed install leaves no runtime
 * behind.
 */

import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { link, lstat, mkdir, open, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
	clearPythonRuntimeCache,
	findPythonRuntime,
	presentPythonRuntime,
	resetPythonRuntimeState,
	startPythonRuntimeCheck,
	withFileLock,
} from '@namzu/sdk'

import { temporaryNameFor } from '../temp-name.js'
import { type ArchiveFiles, unpackTarGz } from './python-archive.js'
import { PYTHON_ASSETS, type PythonAsset, type PythonAssets } from './python-assets.js'
import {
	type PythonInstallProgress,
	type PythonInstallReason,
	type PythonInstallState,
	isFromBeforeThisStart,
	processIsAlive,
	pythonInstallStatePath,
	pythonRuntimesFolder,
	readPythonInstallState,
} from './python-install-state.js'

export interface PythonInstallFiles extends ArchiveFiles {
	readonly rm: typeof rm
	readonly rename: typeof rename
	readonly writeFile: typeof writeFile
	readonly readdir: typeof readdir
	/** The bytes of a file on disk. */
	readonly read: (path: string) => AsyncIterable<Buffer>
}

const NODE_FILES: PythonInstallFiles = {
	mkdir,
	open,
	lstat,
	symlink,
	link,
	rm,
	rename,
	writeFile,
	readdir,
	read: (path) => createReadStream(path),
}

export interface EnsurePythonOptions {
	readonly assets?: PythonAssets
	readonly fetch?: typeof fetch
	readonly files?: PythonInstallFiles
	/** OS home. */
	readonly home?: string
	/** Read for `NAMZU_PYTHON_RUNTIME` and, on Windows, `LOCALAPPDATA`. */
	readonly env?: NodeJS.ProcessEnv
	readonly platform?: NodeJS.Platform
	readonly arch?: string
	/** Whether this process runs under an app that ships its own runtime. */
	readonly carriesOwnRuntime?: () => boolean
	readonly onProgress?: (progress: PythonInstallProgress) => void
	/** Nothing waits for this install: its timers do not hold the process open. */
	readonly background?: boolean
	/** Waits between looks at a lock another process holds. */
	readonly wait?: (attempt: number) => Promise<void>
	/** How long a download may go without a byte before it counts as failed. */
	readonly stallMs?: number
}

export type PythonInstallResult =
	/** A runtime was already there. */
	| { readonly status: 'present'; readonly root: string }
	| { readonly status: 'installed'; readonly root: string }
	/** The app this engine runs under has its own. */
	| { readonly status: 'bundled' }
	/** There is no download to ask for, or this is a test run that was given no `fetch`. */
	| { readonly status: 'not-published' }
	| { readonly status: 'failed'; readonly reason: PythonInstallReason }

const STALL_MS = 120_000

const DISK_CODES = new Set([
	'ENOSPC',
	'EDQUOT',
	'EACCES',
	'EPERM',
	'EROFS',
	'EIO',
	'EMFILE',
	'ENFILE',
	'EBUSY',
])

class InstallFailure extends Error {
	override readonly name = 'InstallFailure'
	constructor(readonly reason: PythonInstallReason) {
		super(`Python install failed: ${reason}`)
	}
}

/**
 * What marks the resources of an app that ships a runtime: the runtime's folder, or the facts file
 * of the engine packed beside it, which is still there when the folder has been deleted.
 */
const SHIPS_PYTHON = [
	['runtime', 'python'],
	['cli', 'kernel.json'],
]

/**
 * True under an app that ships its own runtime: the app gives its engine that copy, so a process of
 * the same app that was not told of it must not download another, and a damaged copy is repaired by
 * reinstalling the app.
 */
export function appCarriesPythonRuntime(
	executable: string = process.execPath,
	resources: string | undefined = (process as { resourcesPath?: string }).resourcesPath,
	platform: NodeJS.Platform = process.platform,
): boolean {
	const beside =
		platform === 'darwin'
			? join(dirname(executable), '..', 'Resources')
			: join(dirname(executable), 'resources')
	// Working or not: Settings in the app reads the same two marks.
	return [resources, beside].some(
		(folder) =>
			folder !== undefined && SHIPS_PYTHON.some((mark) => existsSync(join(folder, ...mark))),
	)
}

/** Make the shell tool of this process see a runtime that appeared, moved or went since it looked. */
export async function adoptPythonRuntime(): Promise<void> {
	await startPythonRuntimeCheck()
	const now = await findPythonRuntime({ fresh: true })
	const held = presentPythonRuntime()
	const same = (
		['root', 'interpreter', 'binDir', 'runtimeVersion', 'pythonVersion'] as const
	).every((fact) => held?.[fact] === now?.[fact])
	if (same) return
	clearPythonRuntimeCache()
	resetPythonRuntimeState()
	await startPythonRuntimeCheck()
}

/** Writes each change of the install's state, once per phase, reason or whole percent. */
function stateWriter(
	home: string,
	runtimeVersion: string,
	files: PythonInstallFiles,
	onProgress: EnsurePythonOptions['onProgress'],
) {
	const path = pythonInstallStatePath(home)
	let said = ''
	let written: Promise<void> = Promise.resolve()
	return (progress: PythonInstallProgress): Promise<void> => {
		const key = JSON.stringify(progress)
		if (key === said) return written
		said = key
		onProgress?.(progress)
		const state: PythonInstallState = {
			schema: 1,
			runtimeVersion,
			...progress,
			pid: process.pid,
			updatedAt: new Date().toISOString(),
		}
		written = written.then(async () => {
			const temporary = temporaryNameFor(path)
			try {
				await files.mkdir(dirname(path), { recursive: true })
				await files.writeFile(temporary, `${JSON.stringify(state)}\n`)
				await files.rename(temporary, path)
			} catch {
				// The state is only a report; the install does not depend on it.
				await files.rm(temporary, { force: true }).catch(() => undefined)
				// A full disk must not leave "downloading" behind for an install that has ended.
				if (progress.phase === 'failed')
					await files.rm(path, { force: true }).catch(() => undefined)
			}
		})
		return written
	}
}

async function download(
	url: string,
	asset: PythonAsset,
	target: string,
	options: EnsurePythonOptions,
	files: PythonInstallFiles,
	onPercent: (percent: number) => void,
): Promise<void> {
	const controller = new AbortController()
	let timer: NodeJS.Timeout | undefined
	const beat = (): void => {
		clearTimeout(timer)
		timer = setTimeout(() => controller.abort(), options.stallMs ?? STALL_MS)
		if (options.background) timer.unref?.()
	}
	try {
		beat()
		const response = await (options.fetch ?? fetch)(url, {
			redirect: 'follow',
			signal: controller.signal,
		})
		if (!response.ok || !response.body) throw new InstallFailure('network')
		const hash = createHash('sha256')
		let received = 0
		const handle = await files.open(target, 'w')
		try {
			for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
				beat()
				received += chunk.byteLength
				if (received > asset.bytes) throw new InstallFailure('checksum')
				hash.update(chunk)
				await handle.writeFile(chunk)
				onPercent(Math.floor((received / asset.bytes) * 100))
			}
		} finally {
			await handle.close()
		}
		if (received < asset.bytes) throw new InstallFailure('network')
		if (hash.digest('hex') !== asset.sha256) throw new InstallFailure('checksum')
	} finally {
		clearTimeout(timer)
		// Stops a response that is not going to be read to its end.
		controller.abort()
	}
}

/**
 * The platform a runtime folder says it was built for: undefined when there is no manifest to say it
 * (nothing that works is there), `unreadable` when there may be one and it cannot be read.
 */
async function platformOfRuntime(
	root: string,
	files: PythonInstallFiles,
): Promise<string | undefined> {
	try {
		const chunks: Buffer[] = []
		for await (const chunk of files.read(join(root, 'runtime.json'))) chunks.push(chunk)
		const manifest = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { platform?: unknown }
		return typeof manifest.platform === 'string' ? manifest.platform : undefined
	} catch (error) {
		const { code } = error as NodeJS.ErrnoException
		return code === undefined || code === 'ENOENT' || code === 'ENOTDIR' ? undefined : 'unreadable'
	}
}

/** A lock written before this computer last started is nobody's, whatever process has its pid now. */
async function dropLockFromBeforeThisStart(path: string, files: PythonInstallFiles): Promise<void> {
	try {
		const chunks: Buffer[] = []
		for await (const chunk of files.read(path)) chunks.push(chunk)
		// The lock's body is `<pid>:<epoch ms>:<hex>`.
		const at = Number(Buffer.concat(chunks).toString('utf8').split(':')[1])
		if (at > 0 && isFromBeforeThisStart(at)) await files.rm(path, { force: true })
	} catch {
		// No lock, or one the lock itself has to judge.
	}
}

/** Staging folders are named for who made them, so no attempt ever writes into another's. */
function stagingName(): string {
	return `python-staging-${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}`
}

/** Remove the staging folders of installs that can no longer be running. */
async function removeLeftStaging(runtimes: string, files: PythonInstallFiles): Promise<void> {
	const names = await files.readdir(runtimes).catch(() => [])
	for (const name of names) {
		// Only a name `stagingName` makes: anything else there is not this installer's to remove.
		const made = /^python-staging-(\d+)-(\d+)-[0-9a-f]{8}$/.exec(String(name))
		if (!made) continue
		if (processIsAlive(Number(made[1])) && !isFromBeforeThisStart(Number(made[2]))) continue
		await files
			.rm(join(runtimes, String(name)), { recursive: true, force: true })
			.catch(() => undefined)
	}
}

/**
 * Make a runtime ready when there is none. Never throws: a failure is in the result and in the
 * state file, and the next call tries again.
 */
export async function ensurePythonRuntime(
	options: EnsurePythonOptions = {},
): Promise<PythonInstallResult> {
	const home = options.home ?? homedir()
	const env = options.env ?? process.env
	const platform = options.platform ?? process.platform
	const arch = options.arch ?? process.arch
	const files = options.files ?? NODE_FILES
	const assets = options.assets ?? PYTHON_ASSETS
	const find = () => findPythonRuntime({ env, home, platform, arch, fresh: true })
	const present = async (root: string): Promise<PythonInstallResult> => {
		await adoptPythonRuntime()
		return { status: 'present', root }
	}
	let report: ReturnType<typeof stateWriter> | undefined
	// What a failure without a reason of its own is put down to.
	let stage: PythonInstallReason = 'disk'
	try {
		const existing = await find()
		if (existing) return await present(existing.root)
		if ((options.carriesOwnRuntime ?? appCarriesPythonRuntime)()) return { status: 'bundled' }
		const { base, runtimeVersion } = assets
		// A test run requests nothing from the network unless it injects `fetch`.
		if (base === undefined || (!options.fetch && process.env.VITEST !== undefined))
			return { status: 'not-published' }
		report = stateWriter(home, runtimeVersion, files, options.onProgress)
		const say = report
		const runtimes = pythonRuntimesFolder(home)
		const lockPath = join(runtimes, 'python-install.lock')
		await files.mkdir(runtimes, { recursive: true })
		await dropLockFromBeforeThisStart(lockPath, files)
		const asset = assets.platforms[`${platform}-${arch}`]
		if (!asset) {
			// Said only while nobody installs: a process of another platform writes the same file.
			await withFileLock(lockPath, () => say({ phase: 'failed', reason: 'unsupported' })).catch(
				() => undefined,
			)
			return { status: 'failed', reason: 'unsupported' }
		}
		const statePath = pythonInstallStatePath(home)
		const wait =
			options.wait ??
			(() =>
				new Promise<void>((done) => {
					const timer = setTimeout(done, 1000)
					if (options.background) timer.unref?.()
				}))
		return await withFileLock(
			lockPath,
			async (): Promise<PythonInstallResult> => {
				// Another process may have finished while this one waited.
				const done = await find()
				if (done) {
					await files.rm(statePath, { force: true }).catch(() => undefined)
					return present(done.root)
				}
				await removeLeftStaging(runtimes, files)
				const staging = join(runtimes, stagingName())
				let root: string
				try {
					const staged = join(staging, 'root')
					await files.mkdir(staged, { recursive: true })
					const archive = join(staging, 'archive.tar.gz')

					stage = 'network'
					await say({ phase: 'downloading', percent: 0 })
					await download(
						`${base.replace(/\/+$/, '')}/${asset.file}`,
						asset,
						archive,
						options,
						files,
						(percent) => void say({ phase: 'downloading', percent }),
					)

					stage = 'unpack'
					await say({ phase: 'unpacking' })
					await unpackTarGz(files.read(archive), staged, files, platform)
					// The lookup falls through to other places, so the answer must be the staged folder.
					const unpacked = await findPythonRuntime({
						env: { NAMZU_PYTHON_RUNTIME: staged },
						home,
						platform,
						arch,
						fresh: true,
					})
					if (unpacked?.root !== resolve(staged) || unpacked.runtimeVersion !== runtimeVersion)
						throw new InstallFailure('unpack')

					stage = 'disk'
					const shared = join(runtimes, 'python', runtimeVersion)
					const theirs = await platformOfRuntime(shared, files)
					// A runtime of another platform serves the processes of that platform: it stays.
					root =
						theirs === undefined || theirs === `${platform}-${arch}`
							? shared
							: join(runtimes, 'python', `${platform}-${arch}`, runtimeVersion)
					await files.mkdir(dirname(root), { recursive: true })
					// A folder that is there and did not count as a runtime makes way for this one.
					const previous = join(staging, 'previous')
					const moved = await files.rename(root, previous).then(
						() => true,
						(error: NodeJS.ErrnoException) => {
							if (error.code === 'ENOENT') return false
							throw error
						},
					)
					try {
						await files.rename(staged, root)
					} catch (error) {
						if (moved) await files.rename(previous, root)
						throw error
					}
				} catch (error) {
					const reason =
						error instanceof InstallFailure
							? error.reason
							: DISK_CODES.has((error as NodeJS.ErrnoException).code ?? '')
								? 'disk'
								: stage
					// The space first, so that the report of a full disk can be written.
					await files.rm(staging, { recursive: true, force: true }).catch(() => undefined)
					await say({ phase: 'failed', reason })
					return { status: 'failed', reason }
				} finally {
					await files.rm(staging, { recursive: true, force: true }).catch(() => undefined)
				}
				// The rename was the install: nothing after it takes it back.
				await files.rm(statePath, { force: true }).catch(() => undefined)
				await adoptPythonRuntime().catch(() => undefined)
				return { status: 'installed', root }
			},
			{
				attempts: Number.MAX_SAFE_INTEGER,
				wait: async (attempt) => {
					const other = readPythonInstallState(home)
					if (other && other.phase !== 'failed')
						options.onProgress?.({
							phase: other.phase,
							...(other.percent === undefined ? {} : { percent: other.percent }),
						})
					await wait(attempt)
				},
			},
		)
	} catch {
		// Outside the lock: another process's running install keeps its report.
		const other = readPythonInstallState(home)
		if (!other || other.phase === 'failed' || other.pid === process.pid)
			await report?.({ phase: 'failed', reason: stage })
		return { status: 'failed', reason: stage }
	}
}
