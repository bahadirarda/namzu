/**
 * What the installer of Python says about itself, in `~/.namzu/runtimes/python-install.json`.
 * Settings in the app and other engine processes read it. It is written whole (a temporary file,
 * then a rename), removed when the install succeeds, and a damaged or missing file means that no
 * install is running.
 */

import { readFileSync } from 'node:fs'
import { homedir, uptime } from 'node:os'
import { join } from 'node:path'

export type PythonInstallReason = 'network' | 'checksum' | 'disk' | 'unpack' | 'unsupported'

export type PythonInstallProgress =
	| { readonly phase: 'downloading' | 'unpacking'; readonly percent?: number }
	| { readonly phase: 'failed'; readonly reason: PythonInstallReason }

export interface PythonInstallState {
	readonly schema: 1
	readonly runtimeVersion: string
	readonly phase: 'downloading' | 'unpacking' | 'failed'
	/** 0 to 100. */
	readonly percent?: number
	readonly reason?: PythonInstallReason
	readonly pid: number
	/** ISO time of the write. */
	readonly updatedAt: string
}

/** Each reason as the end of "... because ...". */
export const PYTHON_FAILURE_WORDS: Readonly<Record<PythonInstallReason, string>> = {
	network: 'the download could not be completed (check the internet connection)',
	checksum: 'the downloaded file was not the expected one',
	disk: 'it could not be written to disk (check the free space and the folder permissions)',
	unpack: 'the downloaded file could not be unpacked',
	unsupported: 'there is no download for this kind of computer',
}

/** `~/.namzu/runtimes`, in the OS home: where the engine looks for a runtime. */
export function pythonRuntimesFolder(home: string = homedir()): string {
	return join(home, '.namzu', 'runtimes')
}

export function pythonInstallStatePath(home: string = homedir()): string {
	return join(pythonRuntimesFolder(home), 'python-install.json')
}

export function processIsAlive(pid: number): boolean {
	try {
		process.kill(pid, 0)
		return true
	} catch (error) {
		// EPERM means the process exists but belongs to someone else.
		return (error as NodeJS.ErrnoException).code === 'EPERM'
	}
}

/** The clock may be set a little while the computer runs. */
const CLOCK_SLACK_MS = 60_000

/**
 * Whether a time (ms) is before this computer last started: what was written then has no living
 * writer, whatever process has its pid now.
 */
export function isFromBeforeThisStart(at: number): boolean {
	try {
		return at < Date.now() - uptime() * 1000 - CLOCK_SLACK_MS
	} catch {
		// Some confinements refuse the question; the pid alone then answers.
		return false
	}
}

/**
 * The state on disk, or undefined when there is none worth reading. A download or an unpacking
 * whose process is gone counts as none; a failure stays until the next try.
 */
export function readPythonInstallState(home: string = homedir()): PythonInstallState | undefined {
	let value: Partial<PythonInstallState>
	try {
		value = JSON.parse(
			readFileSync(pythonInstallStatePath(home), 'utf8'),
		) as Partial<PythonInstallState>
	} catch {
		return undefined
	}
	if (value?.schema !== 1 || typeof value.pid !== 'number') return undefined
	if (value.phase === 'failed') {
		return value.reason !== undefined && Object.hasOwn(PYTHON_FAILURE_WORDS, value.reason)
			? (value as PythonInstallState)
			: undefined
	}
	if (value.phase !== 'downloading' && value.phase !== 'unpacking') return undefined
	const gone =
		!processIsAlive(value.pid) || isFromBeforeThisStart(Date.parse(value.updatedAt ?? ''))
	return gone ? undefined : (value as PythonInstallState)
}
