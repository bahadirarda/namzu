import { execFile } from 'node:child_process'
import {
	closeSync,
	mkdirSync,
	openSync,
	readFileSync,
	readSync,
	realpathSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'
import {
	type RegistryAnswer,
	parseVersion,
	versionFromOutput,
} from '../shared/engine-update-protocol.js'
import { CHECKED_IDS, type EngineUpdateCache, emptyCache } from './engine-updates.js'

const VERSION_TIMEOUT_MS = 8_000
const REGISTRY_TIMEOUT_MS = 8_000
/** Waits before the second and third attempt at one package. */
const REGISTRY_RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000]
const MAX_REGISTRY_BYTES = 1024 * 1024
const DEFAULT_REGISTRY = 'https://registry.npmjs.org'

/** Characters Command Prompt reads as syntax inside a `/c` line. */
const CMD_SYNTAX = /[&|<>^%"!`\r\n\0]/u

export type ExecFileLike = (
	file: string,
	args: readonly string[],
	options: {
		timeout: number
		windowsHide: boolean
		windowsVerbatimArguments?: boolean
		env: NodeJS.ProcessEnv
		maxBuffer: number
	},
	callback: (error: Error | null, stdout: string, stderr: string) => void,
) => unknown

/**
 * Runs `<program> --version` directly, with no shell of ours and no PowerShell: a `.cmd` shim goes
 * through Command Prompt on one fixed line, because Node refuses to start it any other way.
 */
export function versionRunner(options: {
	platform: NodeJS.Platform
	commandPrompt?: string
	env?: NodeJS.ProcessEnv
	run?: ExecFileLike
}): (program: { path: string; shim: boolean }) => Promise<string | undefined> {
	const run = options.run ?? (execFile as unknown as ExecFileLike)
	return (program) =>
		new Promise((resolve) => {
			const env = { ...(options.env ?? process.env) }
			// The app may itself run as Node; a program it starts must not inherit that.
			env.ELECTRON_RUN_AS_NODE = undefined
			const common = { timeout: VERSION_TIMEOUT_MS, windowsHide: true, env, maxBuffer: 64 * 1024 }
			const done = (error: Error | null, stdout: string, stderr: string) => {
				// A nonzero exit can still have printed the version, but a program that failed is not trusted.
				resolve(error ? undefined : versionFromOutput(`${stdout}\n${stderr}`))
			}
			try {
				if (options.platform === 'win32' && program.shim) {
					if (CMD_SYNTAX.test(program.path)) return resolve(undefined)
					run(
						options.commandPrompt ?? 'cmd.exe',
						['/d', '/s', '/c', `"${program.path}" --version`],
						{ ...common, windowsVerbatimArguments: true },
						done,
					)
				} else run(program.path, ['--version'], common, done)
			} catch {
				resolve(undefined)
			}
		})
}

/**
 * The registry base. An installed app takes an override only on this machine, as the update feed
 * does, so a poisoned environment cannot point the check at another host.
 */
export function registryBase(
	env: Record<string, string | undefined>,
	options: { packaged: boolean },
): string {
	const raw = env.NAMZU_ENGINE_REGISTRY
	if (!raw) return DEFAULT_REGISTRY
	try {
		const url = new URL(raw)
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return DEFAULT_REGISTRY
		if (options.packaged && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
			return DEFAULT_REGISTRY
		return url.href.replace(/\/+$/u, '')
	} catch {
		return DEFAULT_REGISTRY
	}
}

export type FetchLike = (
	url: string,
	init: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<{ ok: boolean; status?: number; text(): Promise<string> }>

/** One attempt: the answer, or the kind of failure. Never throws. */
async function registryAttempt(
	base: string,
	pkg: string,
	fetcher: FetchLike,
): Promise<RegistryAnswer> {
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), REGISTRY_TIMEOUT_MS)
	try {
		const response = await fetcher(`${base}/${pkg}/latest`, {
			signal: controller.signal,
			headers: { accept: 'application/json' },
		})
		if (!response.ok) return { ok: false, kind: 'http', status: response.status }
		const text = await response.text()
		if (text.length > MAX_REGISTRY_BYTES) return { ok: false, kind: 'invalid' }
		const parsed: unknown = JSON.parse(text)
		if (!parsed || typeof parsed !== 'object') return { ok: false, kind: 'invalid' }
		const version = (parsed as { version?: unknown }).version
		// `latest` is a release; an alpha in its place is not an update to offer.
		return typeof version === 'string' && /^\d+\.\d+\.\d+$/u.test(version) && parseVersion(version)
			? { ok: true, version }
			: { ok: false, kind: 'invalid' }
	} catch (error) {
		// Bad JSON is the server's answer; an abort, a DNS failure or a reset is the network's.
		return error instanceof SyntaxError
			? { ok: false, kind: 'invalid' }
			: { ok: false, kind: 'network' }
	} finally {
		clearTimeout(timer)
	}
}

/** Worth asking again: the network or a busy server, not a 404 or a bad payload. */
function transient(answer: RegistryAnswer): boolean {
	if (answer.ok) return false
	if (answer.kind === 'network') return true
	return answer.kind === 'http' && (answer.status === 429 || (answer.status ?? 0) >= 500)
}

/**
 * `GET <registry>/<package>/latest`, and only its `version` is read. A failure says which kind it
 * was; the network and a 429 or 5xx answer are tried again after about 1 s and 3 s.
 */
export function registryLatest(options: {
	base: string
	fetch: FetchLike
	/** Waits between attempts; a test passes its own. */
	sleep?: (ms: number) => Promise<void>
}): (pkg: string) => Promise<RegistryAnswer> {
	const sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
	return async (pkg) => {
		let answer = await registryAttempt(options.base, pkg, options.fetch)
		for (const delay of REGISTRY_RETRY_DELAYS_MS) {
			if (!transient(answer)) break
			await sleep(delay)
			answer = await registryAttempt(options.base, pkg, options.fetch)
		}
		return answer
	}
}

/** The first bytes of a small script file, for reading which package an npm shim starts. */
export function shimTextOf(path: string): string | undefined {
	try {
		const fd = openSync(path, 'r')
		try {
			const buffer = Buffer.alloc(4096)
			const read = readSync(fd, buffer, 0, buffer.length, 0)
			return buffer.subarray(0, read).toString('utf8')
		} finally {
			closeSync(fd)
		}
	} catch {
		return undefined
	}
}

export function realPathOf(path: string): string | undefined {
	try {
		return realpathSync(path)
	} catch {
		return undefined
	}
}

/** The last registry answers and announced versions, in the app's own folder. */
export function engineUpdateCacheFile(file: string, onError?: (error: unknown) => void) {
	return {
		read(): EngineUpdateCache {
			try {
				const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
				if (!parsed || typeof parsed !== 'object') return emptyCache()
				const value = parsed as { version?: unknown; latest?: unknown; announced?: unknown }
				if (value.version !== 1) return emptyCache()
				const cache = emptyCache()
				const ids = CHECKED_IDS
				const latest = (value.latest ?? {}) as Record<string, unknown>
				const announced = (value.announced ?? {}) as Record<string, unknown>
				for (const id of ids) {
					const entry = latest[id] as { version?: unknown; checkedAt?: unknown } | undefined
					if (
						entry &&
						typeof entry.version === 'string' &&
						parseVersion(entry.version) &&
						typeof entry.checkedAt === 'number' &&
						Number.isFinite(entry.checkedAt)
					)
						cache.latest[id] = { version: entry.version, checkedAt: entry.checkedAt }
					const seen = announced[id]
					if (id !== 'namzu-engine' && typeof seen === 'string' && parseVersion(seen))
						cache.announced[id] = seen
				}
				return cache
			} catch {
				// Missing or foreign: the next check writes a fresh one.
				return emptyCache()
			}
		},
		write(cache: EngineUpdateCache): void {
			const temporary = temporaryPathFor(file)
			try {
				mkdirSync(dirname(file), { recursive: true })
				writeFileSync(temporary, JSON.stringify({ version: 1, ...cache }), { mode: 0o600 })
				renameResilientSync(temporary, file, { cleanup: true })
			} catch (error) {
				try {
					unlinkSync(temporary)
				} catch {
					/* Nothing was written. */
				}
				onError?.(error)
			}
		},
	}
}

const QUIET_UPDATE_TIMEOUT_MS = 10 * 60_000
const QUIET_TAIL_CHARS = 2000

/**
 * Runs an update Namzu itself shaped (program and arguments fixed by Namzu, never by a model or a
 * window) with no terminal and no project, and keeps the end of its output to explain a failure.
 */
export function quietRunner(options: {
	env?: NodeJS.ProcessEnv
	run?: ExecFileLike
	timeoutMs?: number
}): (launch: {
	command: string
	args: string[]
	/** Replaces the runner's environment for this one run (a PATH with the right Node first). */
	env?: NodeJS.ProcessEnv
}) => Promise<{ exitCode?: number; tail?: string }> {
	const run = options.run ?? (execFile as unknown as ExecFileLike)
	return (launch) =>
		new Promise((resolve) => {
			const env = { ...(launch.env ?? options.env ?? process.env) }
			env.ELECTRON_RUN_AS_NODE = undefined
			const done = (error: (Error & { code?: unknown }) | null, stdout: string, stderr: string) => {
				const tail = `${stdout}\n${stderr}`.trim().slice(-QUIET_TAIL_CHARS)
				if (!error) return resolve({ exitCode: 0, tail })
				resolve({
					exitCode: typeof error.code === 'number' ? error.code : 1,
					tail: `${tail}\n${error.message}`.trim().slice(-QUIET_TAIL_CHARS),
				})
			}
			try {
				run(
					launch.command,
					launch.args,
					{
						timeout: options.timeoutMs ?? QUIET_UPDATE_TIMEOUT_MS,
						windowsHide: true,
						env,
						maxBuffer: 1024 * 1024,
					},
					done as never,
				)
			} catch (error) {
				resolve({ exitCode: 1, tail: error instanceof Error ? error.message : String(error) })
			}
		})
}
