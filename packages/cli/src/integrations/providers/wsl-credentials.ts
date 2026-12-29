/**
 * Claude Code and Codex sign-ins that live inside a WSL distribution, found from Windows.
 *
 * A person may sign in to Claude Code inside Ubuntu on WSL while Namzu runs on Windows. When the
 * Windows account has no usable sign-in of its own, Namzu looks in the distributions that are
 * already running:
 *
 *  - the installed distributions come from the registry (`HKCU\...\Lxss`, one key per
 *    distribution with `DistributionName` and `DefaultUid`);
 *  - only distributions `wsl.exe --list --running` names are read. A stopped distribution is
 *    never started to look inside it; it is reported as a hint instead;
 *  - the default user's home comes from the distribution's `/etc/passwd` (the line whose uid is
 *    `DefaultUid`), read through `\\wsl.localhost\<distro>`.
 *
 * The files are read where they are and written back where they are (see `oauth.ts`): a WSL
 * credential is never copied into Windows files or Namzu's own store. `CLAUDE_CONFIG_DIR` and
 * `CODEX_HOME` are environment of the process that owns the files; they cannot be seen across
 * the boundary, so only the default `.claude` and `.codex` folders of that user are read.
 *
 * Nothing here throws, and every external step has a short time limit. `wsl.exe` is asked only
 * when the registry names a distribution that could hold a person's files.
 */

import { spawn } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const STEP_TIMEOUT_MS = 2_000
const MAX_OUTPUT_BYTES = 64 * 1024
const MAX_PASSWD_BYTES = 256 * 1024
const CACHE_MS = 30_000
const LXSS_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss'

export interface WslDistro {
	readonly name: string
	readonly defaultUid: number
}

export interface WslHome {
	readonly distro: string
	/** The default user's home, as a path this process can open. */
	readonly home: string
}

export interface WslLookup {
	/** Homes of running distributions, in registry order. */
	readonly homes: readonly WslHome[]
	/** Installed distributions that were not running: their files were not looked at. */
	readonly stopped: readonly string[]
}

export interface WslDeps {
	readonly platform?: NodeJS.Platform
	/** The installed distributions, from the registry. */
	readonly listDistros?: () => Promise<readonly WslDistro[]>
	/** The names `wsl.exe --list --running` gives, or null when it could not be asked. */
	readonly listRunning?: () => Promise<readonly string[] | null>
	/** The root of a distribution's files as a path this process can open. */
	readonly rootOf?: (distro: string) => string
	/** The text of a small file, or null. */
	readonly readText?: (path: string) => string | null
	readonly now?: () => number
}

const NONE: WslLookup = { homes: [], stopped: [] }

/**
 * What the last look said about each distribution (lower-cased name). Touching a distribution's
 * files from Windows starts it, so a file read for a distribution known to be stopped is refused.
 */
const knownRunning = new Map<string, boolean>()

/** The Windows helpers by absolute path: a bare name is searched in the working folder first. */
function system32(name: string): string {
	return `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\${name}`
}

function run(command: string, args: readonly string[]): Promise<Buffer | null> {
	return new Promise((resolve) => {
		const controller = new AbortController()
		const timer = setTimeout(() => controller.abort(), STEP_TIMEOUT_MS)
		const chunks: Buffer[] = []
		let size = 0
		try {
			const child = spawn(command, [...args], {
				signal: controller.signal,
				killSignal: 'SIGKILL',
				windowsHide: true,
				stdio: ['ignore', 'pipe', 'ignore'],
			})
			child.stdout.on('data', (chunk: Buffer) => {
				if (size < MAX_OUTPUT_BYTES) {
					chunks.push(chunk)
					size += chunk.length
				}
			})
			child.on('error', () => {
				clearTimeout(timer)
				resolve(null)
			})
			child.on('close', () => {
				clearTimeout(timer)
				resolve(Buffer.concat(chunks))
			})
		} catch {
			clearTimeout(timer)
			resolve(null)
		}
	})
}

/** `wsl.exe` writes UTF-16LE to a pipe; `reg.exe` writes the console code page. */
function decode(buffer: Buffer): string {
	return buffer.includes(0) ? buffer.toString('utf16le') : buffer.toString('utf8')
}

/** Read the distributions out of `reg query ... /s` text. */
export function parseLxssRegistry(text: string): WslDistro[] {
	const distros: WslDistro[] = []
	let name: string | undefined
	let uid = 0
	const flush = () => {
		if (name) distros.push({ name, defaultUid: uid })
		name = undefined
		uid = 0
	}
	for (const raw of text.replace(/^﻿/u, '').split(/\r?\n/u)) {
		const line = raw.trim()
		if (/^HKEY_/iu.test(line)) {
			flush()
			continue
		}
		const value = /^(\w+)\s+REG_(?:SZ|DWORD)\s+(.*)$/u.exec(line)
		if (!value?.[1]) continue
		if (value[1] === 'DistributionName') name = value[2]?.trim()
		else if (value[1] === 'DefaultUid') {
			const parsed = Number(value[2]?.trim())
			uid = Number.isInteger(parsed) && parsed >= 0 ? parsed : 0
		}
	}
	flush()
	return distros
}

async function registryDistros(): Promise<readonly WslDistro[]> {
	const out = await run(system32('reg.exe'), ['query', LXSS_KEY, '/s'])
	return out ? parseLxssRegistry(decode(out)) : []
}

async function runningDistros(): Promise<readonly string[] | null> {
	const out = await run(system32('wsl.exe'), ['--list', '--running', '--quiet'])
	if (!out) return null
	return decode(out)
		.split(/\r?\n/u)
		.map((line) => line.replace(/\0/gu, '').trim())
		.filter((line) => line.length > 0)
}

/** A distribution name that is safe to put in a path: no separators, no dots at the start. */
export function safeDistroName(name: string): boolean {
	// Windows drops trailing dots and spaces from a name, so such a name would name another folder.
	return /^[\p{L}\p{N}_][\p{L}\p{N}_. -]{0,62}[\p{L}\p{N}_]$|^[\p{L}\p{N}_]$/u.test(name)
}

/** Distributions that hold no person's files. */
function isServiceDistro(name: string): boolean {
	return /^docker-desktop(-data)?$/iu.test(name)
}

function defaultRootOf(distro: string): string {
	return `\\\\wsl.localhost\\${distro}`
}

function defaultReadText(path: string): string | null {
	try {
		const stat = statSync(path)
		if (!stat.isFile() || stat.size > MAX_PASSWD_BYTES) return null
		return readFileSync(path, 'utf8')
	} catch {
		return null
	}
}

/** The home directory (`/home/name`) of the passwd line whose uid is `uid`, or null. */
export function passwdHome(passwd: string, uid: number): string | null {
	for (const line of passwd.split('\n')) {
		const fields = line.split(':')
		if (fields.length < 7 || Number(fields[2]) !== uid) continue
		const home = fields[5] ?? ''
		// Backslashes and colons would be read as Windows separators and drive letters once the
		// home is joined onto the distribution's root, and could leave it.
		// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are the point.
		if (!home.startsWith('/') || /[\\:\u0000-\u001f]/u.test(home)) return null
		if (home.split('/').includes('..')) return null
		return home
	}
	return null
}

export async function findWslHomes(deps: WslDeps = {}): Promise<WslLookup> {
	if ((deps.platform ?? process.platform) !== 'win32') return NONE
	try {
		const distros = (await (deps.listDistros ?? registryDistros)()).filter(
			(distro) => safeDistroName(distro.name) && !isServiceDistro(distro.name),
		)
		// The registry answers first: a machine with no distribution of its own starts no wsl.exe.
		if (distros.length === 0) return NONE
		const running = await (deps.listRunning ?? runningDistros)()
		// Unknown is not "running": a distribution is only read when it was named as running.
		if (running === null) return NONE
		const live = new Set(running.map((name) => name.toLowerCase()))
		for (const distro of distros)
			knownRunning.set(distro.name.toLowerCase(), live.has(distro.name.toLowerCase()))
		const rootOf = deps.rootOf ?? defaultRootOf
		const readText = deps.readText ?? defaultReadText
		const homes: WslHome[] = []
		const stopped: string[] = []
		for (const distro of distros) {
			if (!live.has(distro.name.toLowerCase())) {
				stopped.push(distro.name)
				continue
			}
			const root = rootOf(distro.name)
			const passwd = readText(join(root, 'etc', 'passwd'))
			const home = passwd === null ? null : passwdHome(passwd, distro.defaultUid)
			if (home) homes.push({ distro: distro.name, home: join(root, ...home.split('/')) })
		}
		return { homes, stopped }
	} catch {
		return NONE
	}
}

let cached: { readonly at: number; readonly value: Promise<WslLookup> } | undefined

/** One lookup shared by discovery and the status list for a short while. */
export function sharedWslHomes(deps: WslDeps = {}): Promise<WslLookup> {
	const now = (deps.now ?? Date.now)()
	if (deps.platform === undefined && cached && now - cached.at < CACHE_MS) return cached.value
	const value = findWslHomes(deps)
	if (deps.platform === undefined) cached = { at: now, value }
	return value
}

const notedPaths = new Map<string, string>()

/** Remember that a credential file path lies inside a distribution (discovery calls this). */
export function noteWslPath(path: string, distro: string): void {
	notedPaths.set(path, distro)
}

/** The distribution a credential file path lies in, or undefined for an ordinary path. */
export function wslDistroOfPath(path: string): string | undefined {
	const noted = notedPaths.get(path)
	if (noted) return noted
	const match = /^\\\\(?:wsl\.localhost|wsl\$)\\([^\\]+)\\/iu.exec(path)
	return match?.[1]
}

/** True when the last look found this distribution stopped: its files must not be touched. */
export function wslDistroKnownStopped(distro: string): boolean {
	return knownRunning.get(distro.toLowerCase()) === false
}

/**
 * Ask again, without the shared answer, whether a distribution is still running. Used before a
 * file inside it is read or a rotating grant is spent. When the list cannot be asked, the answer
 * is no: unknown is not running.
 */
export async function wslDistroStillRunning(
	distro: string,
	deps: Pick<WslDeps, 'platform' | 'listRunning'> = {},
): Promise<boolean> {
	if ((deps.platform ?? process.platform) !== 'win32') return true
	let running: readonly string[] | null = null
	try {
		running = await (deps.listRunning ?? runningDistros)()
	} catch {
		running = null
	}
	const alive = running?.some((name) => name.toLowerCase() === distro.toLowerCase()) ?? false
	knownRunning.set(distro.toLowerCase(), alive)
	return alive
}

/** Test seam: forget the shared answer. */
export function resetSharedWslHomes(): void {
	cached = undefined
	knownRunning.clear()
}
