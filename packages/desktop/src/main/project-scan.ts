import type { Dirent } from 'node:fs'
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, posix, resolve, win32 } from 'node:path'
import { SCAN_LIMITS, type ScanResult, type ScannedFolder } from '../shared/first-run-protocol.js'

/**
 * Finds the folders a person worked in, from the session history other coding tools keep in the
 * person's home. It reads the working-folder field of the first records of each history file and
 * the `origin` remote of the folder's git config, and nothing else: message text is never parsed,
 * kept or returned, and an address leaves this file only as `owner/name`. The result is held by
 * the caller in memory for the life of the page; nothing is written, logged or sent anywhere.
 */

export interface ScanEnvironment {
	platform: NodeJS.Platform
	home: string
	env: Record<string, string | undefined>
	/** Namzu's own folders: never offered back as a project. */
	own: readonly string[]
	tmp: readonly string[]
	now: () => number
	/** Milliseconds the whole search may take. */
	budgetMs?: number
}

interface Sighting {
	path: string
	lastUsedAt: number
	count: number
}

interface HistoryFile {
	file: string
	used: number
	/** Sessions of history this file stands for. */
	count: number
}

class OutOfTime extends Error {}

const GIT_FILE_BYTES = 4096

/** The working folder a history file names, or undefined. Reads only the start of the file. */
export async function firstWorkingFolder(file: string): Promise<string | undefined> {
	let handle: Awaited<ReturnType<typeof open>> | undefined
	try {
		handle = await open(file, 'r')
		const buffer = Buffer.alloc(SCAN_LIMITS.fileBytes)
		const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
		const text = buffer.subarray(0, bytesRead).toString('utf8')
		const lines = text.split('\n')
		// A full read ends mid-record: the last piece is not a whole line and is not parsed.
		if (bytesRead === buffer.length) lines.pop()
		return workingFolderOf(lines)
	} catch {
		return undefined
	} finally {
		await handle?.close().catch(() => undefined)
	}
}

/** Pure part of {@link firstWorkingFolder}: the first `cwd` among the first records. */
export function workingFolderOf(lines: readonly string[]): string | undefined {
	let seen = 0
	for (const line of lines) {
		if (seen >= SCAN_LIMITS.fileRecords) return undefined
		if (!line.trim()) continue
		seen++
		// Cheap test first: a record without the field is never parsed.
		if (!line.includes('"cwd"')) continue
		let record: unknown
		try {
			record = JSON.parse(line)
		} catch {
			continue
		}
		const found = cwdOf(record)
		if (found) return found
	}
	return undefined
}

function cwdOf(record: unknown): string | undefined {
	if (!record || typeof record !== 'object' || Array.isArray(record)) return undefined
	const top = (record as Record<string, unknown>).cwd
	if (typeof top === 'string') return top
	const payload = (record as Record<string, unknown>).payload
	if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
		const nested = (payload as Record<string, unknown>).cwd
		if (typeof nested === 'string') return nested
	}
	return undefined
}

/**
 * A path from another tool's history as this computer writes it. A Windows drive path read on
 * Linux or WSL becomes its `/mnt/<drive>` form, and `/mnt/<drive>` read on Windows becomes the
 * drive path. A relative path, one with a control character, or one that cannot be mapped is dropped.
 */
export function normalizeHistoryPath(raw: string, platform: NodeJS.Platform): string | undefined {
	if (raw.length === 0 || raw.length > SCAN_LIMITS.pathChars) return undefined
	for (let index = 0; index < raw.length; index++) if (raw.charCodeAt(index) < 32) return undefined
	const drive = /^([A-Za-z]):[\\/](.*)$/.exec(raw)
	if (platform === 'win32') {
		if (drive) return win32.normalize(`${drive[1]?.toUpperCase()}:\\${drive[2]}`)
		// Only this computer's own Linux folders over the WSL share. Any other `\\host\share` would make
		// Windows sign in to whatever machine a history file names, and `\\?\` / `\\.\` name devices.
		if (/^\\\\wsl(?:\$|\.localhost)\\[^\\]+\\/i.test(raw)) return win32.normalize(raw)
		if (/^[\\/]{2}/.test(raw)) return undefined
		const mount = /^\/mnt\/([a-z])(?:\/(.*))?$/.exec(raw)
		if (mount) return win32.normalize(`${mount[1]?.toUpperCase()}:\\${mount[2] ?? ''}`)
		return undefined
	}
	if (drive) {
		const rest = (drive[2] ?? '').replace(/\\/g, '/')
		return posix.normalize(`/mnt/${drive[1]?.toLowerCase()}/${rest}`)
	}
	if (raw.startsWith('/')) return posix.normalize(raw)
	return undefined
}

/** `owner/name` from a remote address, with any credential dropped; undefined when it is not one. */
export function remoteName(address: string): string | undefined {
	const text = address.trim()
	if (!text || text.length > 2048) return undefined
	let path: string | undefined
	const scp = /^(?:[^@/\s]+@)?[^:/\s]+:(?!\/\/)(.+)$/.exec(text)
	if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(text)) {
		try {
			path = new URL(text).pathname
		} catch {
			return undefined
		}
	} else if (scp?.[1]) path = scp[1]
	if (!path) return undefined
	const parts = path
		.replace(/\\/g, '/')
		.split('/')
		.filter((part) => part && part !== '.' && part !== '..')
	if (parts.length < 2) return undefined
	const name = (parts.at(-1) ?? '').replace(/\.git$/i, '')
	const owner = parts.at(-2) ?? ''
	if (!name || !owner) return undefined
	const clean = (value: string) => value.replace(/[^\w .@+-]/g, '')
	const safe = `${clean(owner)}/${clean(name)}`
	return safe.length > 2 && !safe.startsWith('/') && !safe.endsWith('/') ? safe : undefined
}

/** The `url` of `[remote "origin"]` in the text of a git config. */
export function originAddress(config: string): string | undefined {
	let inOrigin = false
	for (const raw of config.split(/\r?\n/)) {
		const line = raw.trim()
		if (line.startsWith('[')) {
			inOrigin = /^\[\s*remote\s+"origin"\s*\]/i.test(line)
			continue
		}
		if (!inOrigin) continue
		const match = /^url\s*=\s*(.+)$/i.exec(line)
		if (match?.[1]) return match[1].trim()
	}
	return undefined
}

async function readSmall(file: string, limit: number): Promise<string | undefined> {
	let handle: Awaited<ReturnType<typeof open>> | undefined
	try {
		handle = await open(file, 'r')
		const buffer = Buffer.alloc(limit)
		const { bytesRead } = await handle.read(buffer, 0, limit, 0)
		return buffer.subarray(0, bytesRead).toString('utf8')
	} catch {
		return undefined
	} finally {
		await handle?.close().catch(() => undefined)
	}
}

/**
 * What git says about a folder: its remote, and the main checkout when the folder is a linked
 * worktree. Reads `.git`, the pointer file of a worktree and the shared config, never the
 * working files.
 */
export async function gitFacts(folder: string): Promise<{ remote?: string; main?: string }> {
	const dot = join(folder, '.git')
	let info: Awaited<ReturnType<typeof lstat>>
	try {
		info = await lstat(dot)
	} catch {
		return {}
	}
	let gitDir: string | undefined
	let main: string | undefined
	if (info.isDirectory()) gitDir = dot
	else if (info.isFile()) {
		const pointer = await readSmall(dot, GIT_FILE_BYTES)
		const target = pointer && /^gitdir:\s*(.+?)\s*$/m.exec(pointer)?.[1]
		if (!target) return {}
		const own = isAbsolute(target) ? target : resolve(folder, target)
		// Only a real linked worktree: its folder sits in `<checkout>/.git/worktrees/<name>`. A pointer
		// to anywhere else is not followed, so a crafted file cannot borrow another folder's name or remote.
		if (basename(dirname(own)) !== 'worktrees') return {}
		const common = (await readSmall(join(own, 'commondir'), GIT_FILE_BYTES))?.trim()
		gitDir = common ? resolve(own, common) : resolve(own, '..', '..')
		if (resolve(dirname(own), '..') !== gitDir) return {}
		if (basename(gitDir) === '.git') main = dirname(gitDir)
	}
	if (!gitDir) return {}
	const config = await readSmall(join(gitDir, 'config'), SCAN_LIMITS.configBytes)
	const address = config ? originAddress(config) : undefined
	const remote = address ? remoteName(address) : undefined
	return { ...(remote ? { remote } : {}), ...(main ? { main } : {}) }
}

function insideOrSame(path: string, parent: string, windows: boolean): boolean {
	const fold = (value: string) => (windows ? value.toLowerCase() : value)
	const a = fold(path)
	const b = fold(parent)
	if (a === b) return true
	const separator = windows ? '\\' : '/'
	return a.startsWith(b.endsWith(separator) ? b : b + separator)
}

function isRoot(path: string, platform: NodeJS.Platform): boolean {
	return platform === 'win32'
		? win32.parse(path).root.toLowerCase() === path.toLowerCase().replace(/[\\/]+$/, '\\') ||
				/^[A-Za-z]:\\?$/.test(path)
		: path === '/' || /^\/mnt\/[a-z]\/?$/.test(path)
}

/** Whether a folder is never offered: the home folder, a root, a temp or downloads folder, or Namzu's own. */
export function excluded(path: string, env: ScanEnvironment): boolean {
	const windows = env.platform === 'win32'
	if (isRoot(path, env.platform)) return true
	const fold = (value: string) => (windows ? value.toLowerCase() : value)
	if (fold(path.replace(/[\\/]+$/, '')) === fold(env.home.replace(/[\\/]+$/, ''))) return true
	if (insideOrSame(path, (windows ? win32 : posix).join(env.home, 'Downloads'), windows))
		return true
	// A temp folder is where scratch work lives, unless the home folder itself is in one (a throwaway profile).
	for (const tmp of env.tmp)
		if (tmp && !insideOrSame(env.home, tmp, windows) && insideOrSame(path, tmp, windows))
			return true
	for (const own of env.own) if (own && insideOrSame(path, own, windows)) return true
	return false
}

async function sources(env: ScanEnvironment): Promise<HistoryFile[][]> {
	const folderTool = env.env.CLAUDE_CONFIG_DIR || join(env.home, '.claude')
	const dayTool = env.env.CODEX_HOME || join(env.home, '.codex')
	return [
		await perFolderFiles(join(folderTool, 'projects'), env),
		await perDayFiles(join(dayTool, 'sessions'), env),
	]
}

function checkTime(env: ScanEnvironment, started: number): void {
	if (env.now() - started > (env.budgetMs ?? SCAN_LIMITS.budgetMs)) throw new OutOfTime()
}

async function entries(dir: string): Promise<Dirent[]> {
	try {
		return await readdir(dir, { withFileTypes: true })
	} catch {
		return []
	}
}

/** The newest history file of each folder history, so one folder is read once however long its history. */
async function perFolderFiles(root: string, env: ScanEnvironment): Promise<HistoryFile[]> {
	const started = env.now()
	const found: HistoryFile[] = []
	let files = 0
	for (const dir of await entries(root)) {
		// A link is never followed out of the history folder.
		if (!dir.isDirectory() || dir.isSymbolicLink()) continue
		checkTime(env, started)
		const inside = join(root, dir.name)
		let newest: { file: string; used: number } | undefined
		let count = 0
		for (const item of await entries(inside)) {
			if (!item.isFile() || item.isSymbolicLink() || !item.name.endsWith('.jsonl')) continue
			if (++files > SCAN_LIMITS.filesPerSource) break
			const file = join(inside, item.name)
			const used = await stat(file).then(
				(info) => info.mtimeMs,
				() => 0,
			)
			count++
			if (!newest || used > newest.used) newest = { file, used }
		}
		if (newest) found.push({ ...newest, count })
		if (files > SCAN_LIMITS.filesPerSource) break
	}
	return found.sort((a, b) => b.used - a.used)
}

async function perDayFiles(root: string, env: ScanEnvironment): Promise<HistoryFile[]> {
	const started = env.now()
	const found: HistoryFile[] = []
	const newestFirst = (items: Dirent[]) =>
		items.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0))
	for (const year of newestFirst(await entries(root))) {
		if (!year.isDirectory() || year.isSymbolicLink()) continue
		for (const month of newestFirst(await entries(join(root, year.name)))) {
			if (!month.isDirectory() || month.isSymbolicLink()) continue
			for (const day of newestFirst(await entries(join(root, year.name, month.name)))) {
				if (!day.isDirectory() || day.isSymbolicLink()) continue
				checkTime(env, started)
				const inside = join(root, year.name, month.name, day.name)
				for (const item of await entries(inside)) {
					if (!item.isFile() || item.isSymbolicLink() || !item.name.endsWith('.jsonl')) continue
					if (found.length >= SCAN_LIMITS.filesPerSource) return found
					const file = join(inside, item.name)
					const used = await stat(file).then(
						(info) => info.mtimeMs,
						() => 0,
					)
					found.push({ file, used, count: 1 })
				}
			}
		}
	}
	return found
}

/** Searches the history of other tools. Never throws: what could not be read is left out. */
export async function scanProjects(env: ScanEnvironment): Promise<ScanResult> {
	const started = env.now()
	let truncated = false
	const seen = new Map<string, Sighting>()
	const windows = env.platform === 'win32'
	const key = (path: string) => (windows ? path.toLowerCase() : path)
	try {
		for (const list of await sources(env)) {
			let files = 0
			for (const { file, used, count } of list) {
				checkTime(env, started)
				if (++files > SCAN_LIMITS.filesPerSource) {
					truncated = true
					break
				}
				const raw = await firstWorkingFolder(file)
				const path = raw ? normalizeHistoryPath(raw, env.platform) : undefined
				if (!path) continue
				const known = seen.get(key(path))
				if (known) {
					known.count += count
					known.lastUsedAt = Math.max(known.lastUsedAt, used)
				} else if (seen.size < SCAN_LIMITS.folders * 4) {
					seen.set(key(path), { path, lastUsedAt: used, count })
				} else truncated = true
			}
		}
	} catch (failure) {
		if (!(failure instanceof OutOfTime)) throw failure
		truncated = true
	}
	// Each candidate is resolved, checked and merged, within what is left of the time.
	const merged = new Map<string, ScannedFolder>()
	try {
		for (const item of [...seen.values()].sort((a, b) => b.lastUsedAt - a.lastUsedAt)) {
			checkTime(env, started)
			const info = await stat(item.path).catch(() => undefined)
			if (!info?.isDirectory()) continue
			const real = await realpath(item.path).catch(() => item.path)
			if (excluded(real, env) || excluded(item.path, env)) continue
			const facts = await gitFacts(item.path)
			// A linked worktree is listed as the checkout it belongs to.
			let path = item.path
			if (facts.main && facts.main !== item.path) {
				const mainInfo = await stat(facts.main).catch(() => undefined)
				if (mainInfo?.isDirectory() && !excluded(facts.main, env)) path = facts.main
			}
			const id = key(await realpath(path).catch(() => path))
			const existing = merged.get(id)
			if (existing) {
				existing.count += item.count
				existing.lastUsedAt = Math.max(existing.lastUsedAt, item.lastUsedAt)
				if (!existing.remote && facts.remote) existing.remote = facts.remote
				continue
			}
			const own = path === item.path ? facts : await gitFacts(path)
			merged.set(id, {
				path,
				display: displayPath(path, env),
				name: basename(path) || path,
				...(own.remote ? { remote: own.remote } : {}),
				lastUsedAt: item.lastUsedAt,
				count: item.count,
			})
			if (merged.size >= SCAN_LIMITS.folders) {
				truncated = true
				break
			}
		}
	} catch (failure) {
		if (!(failure instanceof OutOfTime)) throw failure
		truncated = true
	}
	const folders = [...merged.values()].sort((a, b) => b.lastUsedAt - a.lastUsedAt)
	return { folders, truncated }
}

/** The path with the home folder written as `~`. */
export function displayPath(path: string, env: Pick<ScanEnvironment, 'platform' | 'home'>): string {
	const windows = env.platform === 'win32'
	const home = env.home.replace(/[\\/]+$/, '')
	if (home && insideOrSame(path, home, windows) && path.length > home.length)
		return `~${path.slice(home.length).replace(/\\/g, '/')}`
	return path
}
