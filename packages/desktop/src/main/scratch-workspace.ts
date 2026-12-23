import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

/** Where each chat without a project gets its own temporary folder, under the app's data folder. */
export const SCRATCH_DIRECTORY = 'scratch'
export const SCRATCH_MARKER_FILE = '.desktop-scratch.json'
const NAME = /^\d{4}-\d{2}-\d{2}-[0-9a-f]{6}$/
const MARKER_LIMIT = 4096

export interface ScratchMarker {
	version: 1
	kind: 'namzu-desktop-scratch'
	id: string
	createdAt: string
	/** Set once the person has been told that this folder holds files nobody has claimed. */
	noticedAt?: string
}

const samePath = (a: string, b: string) =>
	process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b

/** `2026-12-06-a1b2c3`: the day it was made (the person's own calendar day) and six characters nobody else shares. */
export function scratchFolderName(now: Date, random: () => Buffer = () => randomBytes(3)): string {
	const two = (value: number) => String(value).padStart(2, '0')
	const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
	return `${day}-${random().toString('hex').slice(0, 6)}`
}

export function isScratchFolderName(name: string): boolean {
	return NAME.test(name)
}

function parseMarker(text: string, folderName: string): ScratchMarker | undefined {
	let value: unknown
	try {
		value = JSON.parse(text)
	} catch {
		return undefined
	}
	if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
	const item = value as Record<string, unknown>
	if (
		item.version !== 1 ||
		item.kind !== 'namzu-desktop-scratch' ||
		item.id !== folderName ||
		typeof item.createdAt !== 'string' ||
		!Number.isFinite(Date.parse(item.createdAt)) ||
		(item.noticedAt !== undefined &&
			(typeof item.noticedAt !== 'string' || !Number.isFinite(Date.parse(item.noticedAt))))
	)
		return undefined
	return {
		version: 1,
		kind: 'namzu-desktop-scratch',
		id: item.id,
		createdAt: item.createdAt,
		...(typeof item.noticedAt === 'string' ? { noticedAt: item.noticedAt } : {}),
	}
}

/**
 * The marker of a folder this app made, or undefined for anything else: a link, a folder
 * somebody else put there, or a marker that does not say this folder's own name.
 */
export async function readScratchMarker(directory: string): Promise<ScratchMarker | undefined> {
	try {
		const name = basename(directory)
		if (!NAME.test(name)) return undefined
		const entry = await lstat(directory)
		if (
			!entry.isDirectory() ||
			entry.isSymbolicLink() ||
			!samePath(await realpath(directory), directory)
		)
			return undefined
		const marker = join(directory, SCRATCH_MARKER_FILE)
		const file = await lstat(marker)
		if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || file.size > MARKER_LIMIT)
			return undefined
		return parseMarker(await readFile(marker, 'utf8'), name)
	} catch {
		return undefined
	}
}

export async function scratchRoot(userData: string): Promise<string> {
	return join(await realpath(userData), SCRATCH_DIRECTORY)
}

/** A new folder for one chat, made when the chat is opened, private to the person. */
export async function createScratchWorkspace(
	userData: string,
	now: Date = new Date(),
	random?: () => Buffer,
): Promise<string> {
	await mkdir(userData, { recursive: true, mode: 0o700 })
	const root = await scratchRoot(userData)
	await mkdir(root, { recursive: true, mode: 0o700 })
	for (let attempt = 0; attempt < 8; attempt++) {
		const name = scratchFolderName(now, random)
		const directory = join(root, name)
		try {
			await mkdir(directory, { mode: 0o700 })
		} catch (error) {
			if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') continue
			throw error
		}
		const marker: ScratchMarker = {
			version: 1,
			kind: 'namzu-desktop-scratch',
			id: name,
			createdAt: now.toISOString(),
		}
		await writeFile(join(directory, SCRATCH_MARKER_FILE), `${JSON.stringify(marker)}\n`, {
			flag: 'wx',
			mode: 0o600,
		})
		return directory
	}
	throw new Error('Namzu could not make a folder for this conversation. Try again.')
}

/**
 * Makes a chat's own folder again after it went, so its conversation, which is kept elsewhere,
 * opens. Only ever a folder this app names; anything already there is left as it is.
 */
export function remakeScratchWorkspace(path: string, userData: string, now = new Date()): void {
	if (!isScratchPath(path, userData) || existsSync(path)) return
	mkdirSync(path, { recursive: true, mode: 0o700 })
	const marker: ScratchMarker = {
		version: 1,
		kind: 'namzu-desktop-scratch',
		id: basename(path),
		createdAt: now.toISOString(),
	}
	writeFileSync(join(path, SCRATCH_MARKER_FILE), `${JSON.stringify(marker)}\n`, {
		flag: 'wx',
		mode: 0o600,
	})
}

/** Only a direct child of the scratch folder that carries a valid marker earns implicit trust. */
export async function isScratchWorkspace(path: string, userData?: string): Promise<boolean> {
	if (!userData) return false
	try {
		if (!samePath(dirname(path), await scratchRoot(userData))) return false
		return (await readScratchMarker(path)) !== undefined
	} catch {
		return false
	}
}

/** The scratch folder under each data folder's real path. */
const resolvedRoots = new Map<string, string>()

/**
 * Whether a saved path is shaped like one of this app's chat folders: a direct child of the
 * scratch folder under the app's data folder, named as `scratchFolderName` names them. It reads
 * no file, so it can classify a saved path before its folder has been looked at (the first
 * frame of the sidebar); `isScratchWorkspace` still decides what earns trust.
 */
export function isScratchPath(path: string, userData?: string): boolean {
	if (!userData || !NAME.test(basename(path))) return false
	const parent = dirname(path)
	let resolved = resolvedRoots.get(userData)
	if (resolved === undefined)
		try {
			resolved = join(realpathSync(userData), SCRATCH_DIRECTORY)
			// A start asks this once for every saved chat: the answer is read from disk once.
			resolvedRoots.set(userData, resolved)
		} catch {
			// The data folder is not there yet: only its own spelling counts.
		}
	return [join(userData, SCRATCH_DIRECTORY), resolved].some(
		(root) => root !== undefined && samePath(parent, root),
	)
}
