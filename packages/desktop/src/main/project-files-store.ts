import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import {
	copyFile,
	lstat,
	mkdir,
	readdir,
	realpath,
	rename,
	statfs,
	writeFile,
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import {
	PROJECT_COPY_FILES_MAX,
	PROJECT_FILES_LIST_MAX,
	PROJECT_FILE_LARGE_BYTES,
	type ProjectFileEntry,
	type ProjectFilesAddResult,
	type ProjectFilesRefusal,
	type ProjectFilesView,
	type ProjectStorageView,
} from '../shared/project-files-protocol.js'
import { PROJECT_INSTRUCTIONS_FILE } from './project-instructions.js'

/**
 * The files of a project made without a folder, as the Context tab works with them. One module
 * does every file operation so one set of rules holds: a name never escapes the files folder (no
 * `..`, no separators, no absolute path, no link that points out), nothing is overwritten (a name
 * that exists is said plainly), links are never followed or copied, and a copy is refused or asked
 * about before it starts, never half done for a reason known in advance.
 */

const NAME_MAX = 255
const DEPTH_MAX = 16
/** The longest the storage walk may run. */
export const STORAGE_WALK_BUDGET_MS = 1500
const STORAGE_WALK_MAX_ENTRIES = 200_000

export type StatFs = (path: string) => Promise<{ bavail: number; bsize: number }>
export type Clock = () => number

/** Names the list does not show: the instructions file (it has its own card) and hidden entries. */
export function isHiddenName(name: string, atRoot: boolean): boolean {
	return name.startsWith('.') || (atRoot && name === PROJECT_INSTRUCTIONS_FILE)
}

const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i

/**
 * Whether Windows would treat `name` as something other than a plain file name: a device name
 * (`CON`, `NUL.txt`), a stream (`a:b`), a reserved character, or a trailing dot or space. These
 * are refused where Windows is the host, and by `checkName` when `windows` says so.
 */
export function windowsNameProblem(name: string): boolean {
	return (
		/[<>:"|?*]/.test(name) ||
		Array.from(name).some((ch) => (ch.codePointAt(0) as number) < 32) ||
		/[. ]$/.test(name) ||
		WINDOWS_DEVICE.test(name)
	)
}

const onWindows = () => process.platform === 'win32'

/** Throws in words when `name` cannot be one name inside the files folder. */
export function checkName(name: unknown, windows: boolean = onWindows()): string {
	if (typeof name !== 'string') throw new ExpectedHostAnswer('That name cannot be used.')
	const trimmed = name.trim()
	if (trimmed === '') throw new ExpectedHostAnswer('Give it a name first.')
	if (trimmed === '.' || trimmed === '..' || /[\\/\0]/.test(trimmed))
		throw new ExpectedHostAnswer('A name cannot hold slashes or be “.” or “..”.')
	if (Array.from(trimmed).length > NAME_MAX) throw new ExpectedHostAnswer('That name is too long.')
	if (windows && windowsNameProblem(trimmed))
		throw new ExpectedHostAnswer('Windows cannot use that name. Try another.')
	return trimmed
}

function insideRoot(root: string, target: string): boolean {
	return target === root || target.startsWith(root.endsWith(sep) ? root : root + sep)
}

/**
 * The absolute path of a relative `/` path inside `root`, checked: every part is a plain name,
 * and the folder it sits in really is inside the files folder (a link in the middle that points
 * out is refused). `''` is the files folder itself.
 */
export async function resolveInside(
	root: string,
	relative: unknown,
	windows: boolean = onWindows(),
): Promise<string> {
	if (typeof relative !== 'string' || relative.includes('\0') || isAbsolute(relative))
		throw new ExpectedHostAnswer('That place is not in this project.')
	const parts = relative === '' ? [] : relative.split('/')
	for (const part of parts) {
		if (
			part === '' ||
			part === '.' ||
			part === '..' ||
			part.includes('\\') ||
			(windows && windowsNameProblem(part))
		)
			throw new ExpectedHostAnswer('That place is not in this project.')
	}
	const target = join(root, ...parts)
	const realRoot = await realpath(root)
	let parent = parts.length > 0 ? dirname(target) : target
	// The nearest folder that exists decides: a missing tail cannot be a link.
	for (;;) {
		try {
			const real = await realpath(parent)
			if (!insideRoot(realRoot, real))
				throw new ExpectedHostAnswer('That place is not in this project.')
			break
		} catch (error) {
			if (error instanceof ExpectedHostAnswer) throw error
			const up = dirname(parent)
			if (up === parent) throw new ExpectedHostAnswer('That place is not in this project.')
			parent = up
		}
	}
	return target
}

const byName = (a: ProjectFileEntry, b: ProjectFileEntry) =>
	a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })

/** Every file and folder under `root`, hidden names and links left out, capped. */
export async function listProjectFiles(root: string): Promise<ProjectFilesView> {
	const entries: ProjectFileEntry[] = []
	let truncated = false
	const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
		let names: string[]
		try {
			names = await readdir(dir)
		} catch {
			return
		}
		const here: ProjectFileEntry[] = []
		for (const name of names) {
			if (isHiddenName(name, prefix === '')) continue
			let info: Awaited<ReturnType<typeof lstat>>
			try {
				info = await lstat(join(dir, name))
			} catch {
				continue
			}
			if (info.isSymbolicLink()) continue
			if (info.isDirectory())
				here.push({ path: prefix + name, name, kind: 'folder', size: 0, modified: info.mtimeMs })
			else if (info.isFile())
				here.push({
					path: prefix + name,
					name,
					kind: 'file',
					size: info.size,
					modified: info.mtimeMs,
				})
		}
		here.sort(byName)
		for (const entry of here) {
			if (entries.length >= PROJECT_FILES_LIST_MAX) {
				truncated = true
				return
			}
			entries.push(entry)
			if (entry.kind === 'folder' && depth < DEPTH_MAX)
				await walk(join(dir, entry.name), `${entry.path}/`, depth + 1)
			if (truncated) return
		}
	}
	await walk(root, '', 0)
	return { entries, truncated }
}

/**
 * The bytes the files folder uses (its own walk, links not followed, stopped at `budgetMs`) and
 * the free bytes on its volume. A walk that ran out of time says so: the number is a floor.
 */
export async function projectStorage(
	root: string,
	deps: { statfs?: StatFs; now?: Clock; budgetMs?: number } = {},
): Promise<ProjectStorageView> {
	const now = deps.now ?? Date.now
	const budget = deps.budgetMs ?? STORAGE_WALK_BUDGET_MS
	const started = now()
	let used = 0
	let seen = 0
	let capped = false
	const stack = [root]
	while (stack.length > 0) {
		if (now() - started > budget || seen > STORAGE_WALK_MAX_ENTRIES) {
			capped = true
			break
		}
		const dir = stack.pop() as string
		let names: string[]
		try {
			names = await readdir(dir)
		} catch {
			continue
		}
		for (const name of names) {
			seen++
			try {
				const info = await lstat(join(dir, name))
				if (info.isSymbolicLink()) continue
				if (info.isDirectory()) stack.push(join(dir, name))
				else if (info.isFile()) used += info.size
			} catch {
				// Gone while walking.
			}
		}
	}
	let freeBytes: number | undefined
	try {
		const answer = await (deps.statfs ?? statfs)(root)
		const free = Number(answer.bavail) * Number(answer.bsize)
		if (Number.isFinite(free) && free >= 0) freeBytes = free
	} catch {
		freeBytes = undefined
	}
	return { usedBytes: used, capped, ...(freeBytes === undefined ? {} : { freeBytes }) }
}

interface CopyItem {
	name: string
	source: string
	kind: 'file' | 'folder'
}

interface CopyPlan {
	items: CopyItem[]
	refused: ProjectFilesRefusal[]
	large: { name: string; bytes: number }[]
	files: number
}

const exists = (path: string) =>
	lstat(path).then(
		() => true,
		() => false,
	)

/** Looks over what would be copied: what is refused and why, what is large. Copies nothing. */
async function planCopy(
	root: string,
	destination: string,
	sources: string[],
	largeBytes: number,
): Promise<CopyPlan> {
	const plan: CopyPlan = { items: [], refused: [], large: [], files: 0 }
	const realRoot = await realpath(root)
	const taken = new Set<string>()
	for (const source of sources) {
		if (typeof source !== 'string' || !isAbsolute(source) || source.includes('\0')) {
			plan.refused.push({ name: 'That item', reason: 'That path cannot be used.' })
			continue
		}
		const name = basename(source)
		let info: Awaited<ReturnType<typeof lstat>>
		try {
			info = await lstat(source)
		} catch {
			plan.refused.push({ name, reason: `“${name}” could not be read.` })
			continue
		}
		if (info.isSymbolicLink()) {
			plan.refused.push({ name, reason: `“${name}” is a link, so it was not copied.` })
			continue
		}
		if (!info.isFile() && !info.isDirectory()) {
			plan.refused.push({ name, reason: `“${name}” is not a file or a folder.` })
			continue
		}
		if (name.startsWith('.')) {
			plan.refused.push({ name, reason: `“${name}” is a hidden item, so it was not copied.` })
			continue
		}
		if (taken.has(name) || (await exists(join(destination, name)))) {
			plan.refused.push({ name, reason: `“${name}” already exists here.` })
			continue
		}
		if (info.isDirectory()) {
			const realSource = await realpath(source).catch(() => source)
			if (insideRoot(realSource, realRoot)) {
				plan.refused.push({ name, reason: 'That folder holds the project’s own files.' })
				continue
			}
			let count = 0
			let tooMany = false
			let tooDeep = false
			const stack: { path: string; depth: number }[] = [{ path: source, depth: 0 }]
			while (stack.length > 0 && !tooMany && !tooDeep) {
				const { path: dir, depth } = stack.pop() as { path: string; depth: number }
				let names: string[]
				try {
					names = await readdir(dir)
				} catch {
					continue
				}
				for (const child of names) {
					const childInfo = await lstat(join(dir, child)).catch(() => undefined)
					if (!childInfo || childInfo.isSymbolicLink()) continue
					if (childInfo.isDirectory()) {
						if (depth + 1 > DEPTH_MAX) {
							tooDeep = true
							break
						}
						stack.push({ path: join(dir, child), depth: depth + 1 })
					} else if (childInfo.isFile()) {
						count++
						if (childInfo.size > largeBytes)
							plan.large.push({ name: join(name, child), bytes: childInfo.size })
						if (count > PROJECT_COPY_FILES_MAX) {
							tooMany = true
							break
						}
					}
				}
			}
			if (tooDeep) {
				plan.refused.push({
					name,
					reason: `“${name}” has folders nested more than ${DEPTH_MAX} deep. Copy a shallower folder.`,
				})
				continue
			}
			if (tooMany) {
				plan.refused.push({
					name,
					reason: `“${name}” holds more than ${PROJECT_COPY_FILES_MAX.toLocaleString('en-US')} files. Copy smaller folders.`,
				})
				continue
			}
			plan.files += count
			taken.add(name)
			plan.items.push({ name, source, kind: 'folder' })
		} else {
			if (info.size > largeBytes) plan.large.push({ name, bytes: info.size })
			plan.files += 1
			taken.add(name)
			plan.items.push({ name, source, kind: 'file' })
		}
	}
	return plan
}

async function copyTree(source: string, target: string): Promise<number> {
	await mkdir(target, { recursive: false })
	let copied = 0
	for (const child of await readdir(source)) {
		const from = join(source, child)
		const to = join(target, child)
		const info = await lstat(from).catch(() => undefined)
		if (!info || info.isSymbolicLink()) continue
		if (info.isDirectory()) copied += await copyTree(from, to)
		else if (info.isFile()) {
			await copyFile(from, to, constants.COPYFILE_EXCL)
			copied++
		}
	}
	return copied
}

export interface CopyInOptions {
	root: string
	/** Relative folder inside the files folder the items go to; `''` is the top. */
	into: string
	paths: string[]
	blobs?: { name: string; data: Uint8Array }[]
	/** True once the person agreed to copy the large files. */
	allowLarge: boolean
	/** The size above which a file asks first; the shared limit unless a test says otherwise. */
	largeBytes?: number
}

/**
 * Copies files and folders into the project. Names that exist, links, and anything that would
 * leave the files folder are refused one by one in words. Large files stop the whole copy before
 * it starts until `allowLarge`; the answer then carries what to ask.
 */
export async function copyIntoProject(
	options: CopyInOptions,
	makeToken: () => string = randomUUID,
): Promise<ProjectFilesAddResult> {
	const destination = await resolveInside(options.root, options.into)
	await mkdir(destination, { recursive: true, mode: 0o700 })
	const plan = await planCopy(
		options.root,
		destination,
		options.paths,
		options.largeBytes ?? PROJECT_FILE_LARGE_BYTES,
	)
	const refused = [...plan.refused]
	if (plan.large.length > 0 && !options.allowLarge)
		return { added: [], copied: 0, refused, confirm: { token: makeToken(), large: plan.large } }
	const added: string[] = []
	let copied = 0
	for (const item of plan.items) {
		const target = join(destination, item.name)
		try {
			if (item.kind === 'folder') copied += await copyTree(item.source, target)
			else {
				await copyFile(item.source, target, constants.COPYFILE_EXCL)
				copied++
			}
			added.push(item.name)
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code
			refused.push({
				name: item.name,
				reason:
					code === 'EEXIST'
						? `“${item.name}” already exists here.`
						: code === 'ENOSPC'
							? `There is no room left to copy “${item.name}”.`
							: `“${item.name}” could not be copied.`,
			})
		}
	}
	for (const blob of options.blobs ?? []) {
		let name: string
		try {
			name = checkName(blob.name)
		} catch {
			refused.push({ name: blob.name || 'That item', reason: 'That name cannot be used.' })
			continue
		}
		try {
			await writeFile(join(destination, name), blob.data, { flag: 'wx', mode: 0o600 })
			added.push(name)
			copied++
		} catch (error) {
			refused.push({
				name,
				reason:
					(error as NodeJS.ErrnoException).code === 'EEXIST'
						? `“${name}” already exists here.`
						: `“${name}” could not be copied.`,
			})
		}
	}
	return { added, copied, refused }
}

export async function makeProjectFolder(
	root: string,
	parent: string,
	name: unknown,
): Promise<string> {
	const clean = checkName(name)
	const base = await resolveInside(root, parent)
	await mkdir(base, { recursive: true, mode: 0o700 })
	const target = join(base, clean)
	if (await exists(target)) throw new ExpectedHostAnswer(`“${clean}” already exists here.`)
	await mkdir(target, { mode: 0o700 })
	return parent === '' ? clean : `${parent}/${clean}`
}

/** An entry that is really there, is not a link, and is not one the list hides. */
async function entryOf(
	root: string,
	relative: unknown,
): Promise<{ path: string; relative: string; isFolder: boolean }> {
	if (typeof relative !== 'string' || relative === '')
		throw new ExpectedHostAnswer('That place is not in this project.')
	const path = await resolveInside(root, relative)
	const parts = relative.split('/')
	if (isHiddenName(parts[parts.length - 1] as string, parts.length === 1))
		throw new ExpectedHostAnswer('That item is not a file of the project.')
	const info = await lstat(path).catch(() => undefined)
	if (!info) throw new ExpectedHostAnswer('That file is no longer there.')
	if (info.isSymbolicLink())
		throw new ExpectedHostAnswer('That item is a link, so Namzu leaves it alone.')
	return { path, relative, isFolder: info.isDirectory() }
}

/** The absolute path of an entry the list shows, for opening or revealing. */
export async function existingEntry(root: string, relative: unknown): Promise<string> {
	return (await entryOf(root, relative)).path
}

export async function renameProjectEntry(
	root: string,
	relative: unknown,
	newName: unknown,
): Promise<string> {
	const clean = checkName(newName)
	const entry = await entryOf(root, relative)
	if (clean.startsWith('.')) throw new ExpectedHostAnswer('A name cannot start with a dot here.')
	const target = join(dirname(entry.path), clean)
	if (target === entry.path) return entry.relative
	if (await exists(target)) throw new ExpectedHostAnswer(`“${clean}” already exists here.`)
	await rename(entry.path, target)
	const parts = entry.relative.split('/')
	parts[parts.length - 1] = clean
	return parts.join('/')
}

/** Moves an entry to the system trash; the trash is `trash` so a test can stand in for it. */
export async function trashProjectEntry(
	root: string,
	relative: unknown,
	trash: (path: string) => Promise<void>,
): Promise<void> {
	const entry = await entryOf(root, relative)
	await trash(entry.path)
}
