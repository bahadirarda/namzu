/**
 * The adapter to the Windows helper that protects a stored secret with Windows data protection.
 *
 * `namzu-native.exe` (built from `crates/namzu-native`) answers `protect` and `unprotect` over the
 * `namzu-native/1` line protocol: current-user scope, a fixed secondary value (`DPAPI_ENTROPY`) that
 * is Namzu's alone, and no prompt ever. A request is one short run of the helper: `hello`, the op,
 * `quit`, written to its input at once; the secret travels over that pipe as base64, never in a
 * command line. `conformance/namzu-native/dpapi.json` is the list of lines both sides are held to.
 *
 * Where the helper is found: the path `NAMZU_NATIVE_HELPER` names (Namzu Desktop sets it to the copy
 * it packs, `<resources>/native/namzu-native.exe`; `NAMZU_WIN_HELPER` is the older name, read when the
 * new one is blank). This package does not ship the helper and does not download one for this. With
 * no helper the adapter says so plainly and protects nothing.
 *
 * Nothing here holds a secret beyond the call that was handed one.
 */

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

/** The value Namzu passes as DPAPI's secondary entropy on every call. A blob made without it does not open. */
export const DPAPI_ENTROPY = 'namzu-credential-vault/1'

export const DPAPI_PROTOCOL = 'namzu-native/1'

const NATIVE_HELPER_ENV = 'NAMZU_NATIVE_HELPER'
const LEGACY_NATIVE_HELPER_ENV = 'NAMZU_WIN_HELPER'

/** How long one run of the helper may take before it is given up on. A real subprocess, so not short. */
export const DPAPI_HELPER_TIMEOUT_MS = 20_000

/**
 * Why a protect or unprotect did not happen, as a fixed code.
 *  - `helper-missing`: no helper to ask (not Windows, none found, or the variable turns it off)
 *  - `helper-unusable`: it is there but did not answer as needed (cannot start, too old, timed out, bad line)
 *  - `protect-failed`: Windows would not protect the data
 *  - `unprotect-failed`: Windows would not open the blob (another account or machine, or damaged)
 */
export type DpapiFailureReason =
	| 'helper-missing'
	| 'helper-unusable'
	| 'protect-failed'
	| 'unprotect-failed'

/** Thrown when the helper could not do what was asked. Never carries a secret or a blob. */
export class DpapiError extends Error {
	override readonly name = 'DpapiError'
	readonly reason: DpapiFailureReason
	constructor(message: string, reason: DpapiFailureReason) {
		super(message)
		this.reason = reason
	}
}

export const HELPER_MISSING_MESSAGE =
	'the Windows helper (namzu-native.exe) that protects sign-ins is missing, so nothing was stored. Namzu Desktop installs it. To keep sign-ins without it, set NAMZU_CREDENTIAL_STORE=file for a plain file only your account can open.'

export const NOT_WINDOWS_MESSAGE =
	'Windows credential protection is only available on Windows, so nothing was stored.'

/** The result of one run of the helper, as far as the adapter reads it. */
export interface HelperRun {
	readonly stdout: string
	readonly failed?: string
}

export interface DpapiHelperDeps {
	readonly env?: NodeJS.ProcessEnv
	readonly platform?: NodeJS.Platform
	readonly exists?: (path: string) => boolean
	/** Run the helper at `path`, write `input` to it, and read what it wrote until it ends. */
	readonly run?: (path: string, input: string) => HelperRun
}

export interface DpapiHelper {
	/** The helper path found, or `undefined`. Does not start it. */
	readonly path: () => string | undefined
	/** Protect `data` for this Windows user. Throws `DpapiError`. */
	protect(data: Uint8Array): Buffer
	/** Open a blob `protect` made, for this Windows user. Throws `DpapiError`. */
	unprotect(blob: Uint8Array): Buffer
}

function runHelper(path: string, input: string): HelperRun {
	const result = spawnSync(path, [], {
		input,
		encoding: 'utf8',
		timeout: DPAPI_HELPER_TIMEOUT_MS,
		windowsHide: true,
		maxBuffer: 64 * 1024 * 1024,
	})
	if (result.error) return { stdout: '', failed: result.error.message }
	if (result.status !== 0 && result.stdout.length === 0) {
		return { stdout: '', failed: `it ended with code ${result.status ?? 'none'}` }
	}
	return { stdout: result.stdout }
}

/** The helper the environment names, or `undefined` for none or for `off`. */
export function dpapiHelperFromEnv(env: NodeJS.ProcessEnv): string | undefined {
	const named = env[NATIVE_HELPER_ENV]?.trim() || env[LEGACY_NATIVE_HELPER_ENV]?.trim()
	if (!named || /^(off|0|false|no|none)$/i.test(named)) return undefined
	return named
}

interface Line {
	readonly id?: number
	readonly ok?: boolean
	readonly code?: string
	readonly data?: unknown
	readonly caps?: unknown
}

function parseLines(stdout: string): Map<number, Line> {
	const lines = new Map<number, Line>()
	for (const text of stdout.split('\n')) {
		const trimmed = text.trim()
		if (trimmed === '') continue
		try {
			const value = JSON.parse(trimmed) as Line
			if (typeof value === 'object' && value !== null && typeof value.id === 'number') {
				lines.set(value.id, value)
			}
		} catch {
			// A line that is not JSON is not an answer; the missing id is reported below.
		}
	}
	return lines
}

const unusable = (why: string): DpapiError =>
	new DpapiError(`the Windows helper did not answer as needed (${why})`, 'helper-unusable')

export function createDpapiHelper(deps: DpapiHelperDeps = {}): DpapiHelper {
	const env = deps.env ?? process.env
	const platform = deps.platform ?? process.platform
	const exists = deps.exists ?? existsSync
	const run = deps.run ?? runHelper

	const path = (): string | undefined => {
		if (platform !== 'win32') return undefined
		const found = dpapiHelperFromEnv(env)
		return found !== undefined && exists(found) ? found : undefined
	}

	const call = (op: 'protect' | 'unprotect', data: Uint8Array): Buffer => {
		if (platform !== 'win32') throw new DpapiError(NOT_WINDOWS_MESSAGE, 'helper-missing')
		const helper = path()
		if (helper === undefined) throw new DpapiError(HELPER_MISSING_MESSAGE, 'helper-missing')
		const input = [
			{ id: 1, op: 'hello', protocol: DPAPI_PROTOCOL, cliVersion: 'namzu-cli' },
			{
				id: 2,
				op,
				data: Buffer.from(data).toString('base64'),
				entropy: Buffer.from(DPAPI_ENTROPY, 'utf8').toString('base64'),
			},
			{ id: 3, op: 'quit' },
		]
			.map((line) => JSON.stringify(line))
			.join('\n')
		const ran = run(helper, `${input}\n`)
		if (ran.failed !== undefined) throw unusable(ran.failed)
		const lines = parseLines(ran.stdout)
		const hello = lines.get(1)
		if (hello === undefined) throw unusable('no answer to hello')
		if (hello.ok !== true) throw unusable(`hello was refused: ${hello.code ?? 'no reason given'}`)
		if (!Array.isArray(hello.caps) || !hello.caps.includes('dpapi')) {
			throw unusable('this helper is too old to protect data; update Namzu Desktop')
		}
		const reply = lines.get(2)
		if (reply === undefined) throw unusable(`no answer to ${op}`)
		if (reply.ok !== true) {
			if (reply.code === 'unprotect_failed') {
				throw new DpapiError(
					'Windows could not open the stored sign-in: it was protected for another Windows account or machine, or it is damaged.',
					'unprotect-failed',
				)
			}
			if (reply.code === 'protect_failed') {
				throw new DpapiError(
					'Windows could not protect the sign-in, so nothing was stored.',
					'protect-failed',
				)
			}
			throw unusable(`${op} was refused: ${reply.code ?? 'no reason given'}`)
		}
		if (typeof reply.data !== 'string') throw unusable(`${op} answered without data`)
		return Buffer.from(reply.data, 'base64')
	}

	return {
		path,
		protect: (data) => call('protect', data),
		unprotect: (blob) => call('unprotect', blob),
	}
}
