/**
 * The files a new worktree gets beyond what Git checks out, and what a removal
 * may therefore clear without losing anything.
 *
 * Two kinds are copied. The local files a project needs to run: what
 * `.worktreeinclude` names (gitignore syntax) among the files Git does not
 * track, plus the untracked connector and instruction files at the top of the
 * main checkout. And, for a worktree that starts from the commit the person is
 * on, their uncommitted changes. The source is never written to.
 *
 * What was copied is recorded with a digest of each file and where it came
 * from, beside the worktree's own Git files. A removal counts a copied file as
 * nothing lost only while it still reads exactly as copied and the file it came
 * from still holds the same.
 */

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
	copyFile,
	lstat,
	mkdir,
	readFile,
	readdir,
	readlink,
	realpath,
	rm,
	rmdir,
	symlink,
	writeFile,
} from 'node:fs/promises'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { hostGitEnv } from '@namzu/sdk'

const run = promisify(execFile)

/** The file, at the top of the main checkout, that names local files a new worktree gets. */
export const WORKTREE_INCLUDE_FILE = '.worktreeinclude'

/** Untracked files at the top of the main checkout a new worktree gets without being named. */
const ALWAYS_COPIED = ['.mcp.json', 'AGENTS.md', 'AGENTS.local.md', 'CLAUDE.md', 'CLAUDE.local.md']

/**
 * How the project's development servers are started. A project that keeps it out of Git still
 * expects a worktree to run them, a sparse one included.
 */
const LAUNCH_FILE = '.namzu/launch.json'

/** The record's name inside the worktree's own Git folder: it never shows in the worktree. */
const RECORD_FILE = 'namzu-copied.json'

/** One creation copies at most this many files and this many bytes; the rest is reported. */
const MAX_FILES = 5_000
const MAX_BYTES = 512 * 1024 * 1024
const MAX_INCLUDE_BYTES = 1024 * 1024
/** Files looked at inside one ignored folder before it is taken to hold something of its own. */
const MAX_WALKED = 5_000
/** Entries looked through inside one ignored folder for a repository of its own. */
const MAX_SEARCHED = 50_000
const NAMED = 5

interface CopiedFile {
	/** `local`: a file Git does not carry. `change`: an uncommitted change. */
	readonly kind: 'local' | 'change'
	readonly hash: string
	/** The file it was copied from. */
	readonly from: string
}

interface CopyRecord {
	readonly version: 1
	/** The checkout the uncommitted changes came from. */
	readonly source: string
	readonly files: Record<string, CopiedFile>
	/** Tracked files deleted in the source and so in the worktree. */
	readonly deleted: string[]
}

export interface CopyOutcome {
	/** Uncommitted files now in the worktree, deletions included. */
	readonly changes: number
	/** Local files now in the worktree. */
	readonly local: number
	/** Sentences for the person: what was not copied, and why. */
	readonly notes: readonly string[]
}

async function git(cwd: string, ...args: string[]): Promise<string> {
	const { stdout } = await run('git', ['-C', cwd, ...args], {
		env: hostGitEnv(),
		maxBuffer: 256 * 1024 * 1024,
	})
	return stdout
}

const entries = (text: string): string[] => text.split('\0').filter((entry) => entry !== '')

async function kindOf(path: string) {
	try {
		return await lstat(path)
	} catch (cause) {
		const code = (cause as NodeJS.ErrnoException).code
		if (code === 'ENOENT' || code === 'ENOTDIR') return undefined
		throw cause
	}
}

/** A digest of a file's content and whether it runs, or of where a link points. */
async function digest(path: string): Promise<string | undefined> {
	const found = await kindOf(path)
	if (found?.isSymbolicLink()) return `link:${await readlink(path)}`
	if (!found?.isFile()) return undefined
	const hash = createHash('sha256')
		.update(await readFile(path))
		.digest('hex')
	return (found.mode & 0o111) === 0 ? hash : `x:${hash}`
}

/** Whether every folder above `name` under `root` is a folder, not a link to one. */
async function plainParents(root: string, name: string): Promise<boolean> {
	let at = root
	for (const part of name.split('/').slice(0, -1)) {
		at = join(at, part)
		if (!(await kindOf(at))?.isDirectory()) return false
	}
	return true
}

/**
 * Where `name` is written in the worktree: its parents are made as plain folders
 * and none may be a link, so nothing is ever written outside the worktree.
 */
async function placeFor(root: string, name: string): Promise<string | undefined> {
	const parts = name.split('/')
	if (parts.some((part) => part === '' || part === '.' || part === '..' || part === '.git'))
		return undefined
	let at = root
	for (const part of parts.slice(0, -1)) {
		at = join(at, part)
		const found = await kindOf(at)
		if (found === undefined) await mkdir(at)
		else if (!found.isDirectory()) return undefined
	}
	return join(at, parts.at(-1) as string)
}

/** Takes away the folders above `name` that are now empty: a file may come in their place. */
async function dropEmptyFolders(root: string, name: string): Promise<void> {
	const parts = name.split('/').slice(0, -1)
	while (parts.length > 0) {
		try {
			await rmdir(join(root, ...parts))
		} catch {
			return
		}
		parts.pop()
	}
}

class Budget {
	private files = 0
	private bytes = 0
	take(size: number): boolean {
		if (this.files + 1 > MAX_FILES || this.bytes + size > MAX_BYTES) return false
		this.files += 1
		this.bytes += size
		return true
	}
}

/** What was left out, gathered by reason so a long list is one sentence. */
class Skipped {
	private readonly by = new Map<string, string[]>()
	add(reason: string, name: string): void {
		const names = this.by.get(reason)
		if (names) names.push(name)
		else this.by.set(reason, [name])
	}
	sentences(): string[] {
		return [...this.by].map(([reason, names]) => {
			const more = names.length - NAMED
			const list = `${names.slice(0, NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}`
			return `Not copied into the worktree (${reason}): ${list}.`
		})
	}
}

const OVER_LIMIT = `over ${MAX_FILES} files or ${MAX_BYTES / 1024 / 1024} MB`
const UNSAFE_PLACE = 'its folder in the worktree is a link or a file'

/** Whether a sparse worktree holds the path `name`: its top files, the chosen folders and above. */
function inCone(name: string, folders: readonly string[]): boolean {
	if (folders.length === 0) return true
	const cut = name.lastIndexOf('/')
	if (cut < 0) return true
	const parent = name.slice(0, cut)
	return folders.some(
		(folder) =>
			name.startsWith(`${folder}/`) || folder === parent || folder.startsWith(`${parent}/`),
	)
}

interface Change {
	readonly name: string
	readonly deleted: boolean
	readonly untracked: boolean
}

/** The uncommitted changes of `source`: tracked ones against HEAD, then untracked not ignored. */
async function changesOf(source: string, skipped: Skipped): Promise<Change[]> {
	const found: Change[] = []
	const raw = (
		await git(
			source,
			'diff',
			'--raw',
			'-z',
			'--no-renames',
			'--ignore-submodules=none',
			'HEAD',
			'--',
		)
	).split('\0')
	for (let at = 0; at + 1 < raw.length; at += 2) {
		const header = (raw[at] as string).split(' ')
		const name = raw[at + 1] as string
		const status = header[4] ?? ''
		if (header[0] === ':160000' || header[1] === '160000') {
			skipped.add('a submodule', name)
			continue
		}
		if (status.startsWith('U')) {
			skipped.add('it has an unresolved conflict', name)
			continue
		}
		found.push({ name, deleted: status.startsWith('D'), untracked: false })
	}
	for (const name of entries(
		await git(source, 'ls-files', '-z', '--others', '--exclude-standard'),
	)) {
		if (name.endsWith('/')) skipped.add('a repository of its own', name)
		else found.push({ name, deleted: false, untracked: true })
	}
	return found
}

async function copyChanges(
	source: string,
	target: string,
	folders: readonly string[],
	record: CopyRecord,
	budget: Budget,
	skipped: Skipped,
): Promise<number> {
	// Anything listed `S` is outside what a sparse worktree holds.
	const absent = new Set(
		entries(await git(target, 'ls-files', '-t', '-z'))
			.filter((entry) => entry.startsWith('S '))
			.map((entry) => entry.slice(2)),
	)
	let copied = 0
	// What something else, a checkout hook for one, has already written in the new checkout.
	const written = new Set(
		entries(await git(target, 'status', '--porcelain=v1', '-z', '--no-renames')).map((entry) =>
			entry.slice(3),
		),
	)
	// Deletions first: a file that became a folder, or changed only its letters' case, is then
	// written after what stood in its place has gone.
	const changes = (await changesOf(source, skipped)).sort(
		(a, b) => Number(b.deleted) - Number(a.deleted),
	)
	for (const change of changes) {
		const { name } = change
		if (written.has(name)) {
			skipped.add('the worktree already changed it', name)
			continue
		}
		if (absent.has(name) || (change.untracked && !inCone(name, folders))) {
			skipped.add('outside the folders this worktree holds', name)
			continue
		}
		try {
			const from = join(source, name)
			const to = await placeFor(target, name)
			if (to === undefined) {
				skipped.add(UNSAFE_PLACE, name)
				continue
			}
			if (change.deleted) {
				await rm(to, { force: true })
				await dropEmptyFolders(target, name)
				record.deleted.push(name)
				copied += 1
				continue
			}
			if (!(await plainParents(source, name))) {
				skipped.add('its folder is a link', name)
				continue
			}
			const found = await kindOf(from)
			if (!found || !(found.isFile() || found.isSymbolicLink())) {
				skipped.add('not a file', name)
				continue
			}
			if (!budget.take(found.size)) {
				skipped.add(OVER_LIMIT, name)
				continue
			}
			const link = found.isSymbolicLink() ? await readlink(from) : undefined
			// Written through, it would change the checkout it came from, by any of its names.
			if (
				link !== undefined &&
				isAbsolute(link) &&
				`${await realpath(from).catch(() => resolve(link))}${sep}`.startsWith(`${source}${sep}`)
			) {
				skipped.add('it is a link back into the project', name)
				continue
			}
			// An untracked file never takes the place of one the new checkout already has.
			if (change.untracked && (await kindOf(to))) {
				skipped.add('the worktree already has it', name)
				continue
			}
			await rm(to, { force: true })
			if (link !== undefined) await symlink(link, to)
			else await copyFile(from, to)
			const hash = await digest(to)
			if (hash !== undefined) record.files[name] = { kind: 'change', hash, from }
			// Deleted and then made again, as one taken out of Git but kept on disk is.
			const gone = record.deleted.indexOf(name)
			if (gone >= 0) record.deleted.splice(gone, 1)
			else copied += 1
		} catch (cause) {
			skipped.add(cause instanceof Error ? cause.message : String(cause), name)
		}
	}
	return copied
}

/** The names `.worktreeinclude` picks among the untracked files, and the files copied unnamed. */
async function localFiles(main: string, skipped: Skipped): Promise<string[]> {
	const names = new Set<string>()
	const include = join(main, WORKTREE_INCLUDE_FILE)
	const found = await kindOf(include)
	if (found) {
		const real = await realpath(include).catch(() => undefined)
		if (!real?.startsWith(`${await realpath(main)}${sep}`))
			skipped.add('it is a link out of the project', WORKTREE_INCLUDE_FILE)
		else if (found.size > MAX_INCLUDE_BYTES) skipped.add('too large', WORKTREE_INCLUDE_FILE)
		else
			for (const name of entries(
				await git(main, 'ls-files', '-z', '--others', '--ignored', `--exclude-from=${real}`),
			))
				if (!name.endsWith('/')) names.add(name)
	}
	for (const name of ALWAYS_COPIED) {
		if (!(await kindOf(join(main, name)))) continue
		if ((await git(main, 'ls-files', '-z', '--', name)) === '') names.add(name)
	}
	if ((await kindOf(join(main, LAUNCH_FILE))) && (await isIgnored(main, LAUNCH_FILE)))
		names.add(LAUNCH_FILE)
	return [...names]
}

/**
 * Whether Git ignores the file: a tracked one never counts, and `check-ignore` says so itself. Where
 * Git cannot say (a folder of the path is a link), the file is not copied, and the others still are.
 */
async function isIgnored(cwd: string, name: string): Promise<boolean> {
	try {
		await git(cwd, 'check-ignore', '-q', '--', name)
		return true
	} catch {
		return false
	}
}

async function copyLocal(
	main: string,
	target: string,
	folders: readonly string[],
	record: CopyRecord,
	budget: Budget,
	skipped: Skipped,
): Promise<number> {
	const mainReal = await realpath(main)
	let copied = 0
	for (const name of await localFiles(main, skipped)) {
		if (!inCone(name, folders) && name !== LAUNCH_FILE) continue
		try {
			// Followed only where it stays inside the project: a link out of it is never read.
			const real = await realpath(join(mainReal, name)).catch(() => undefined)
			if (
				!real?.startsWith(`${mainReal}${sep}`) ||
				real.slice(mainReal.length + 1).split(sep)[0] === '.git'
			) {
				skipped.add('it is a link out of the project', name)
				continue
			}
			const found = await lstat(real)
			if (!found.isFile()) {
				skipped.add('not a file', name)
				continue
			}
			const to = await placeFor(target, name)
			if (to === undefined) {
				skipped.add(UNSAFE_PLACE, name)
				continue
			}
			// Git checked it out, or it came with the uncommitted changes.
			if (await kindOf(to)) continue
			if (!budget.take(found.size)) {
				skipped.add(OVER_LIMIT, name)
				continue
			}
			await copyFile(real, to)
			const hash = await digest(to)
			if (hash !== undefined) record.files[name] = { kind: 'local', hash, from: real }
			copied += 1
		} catch (cause) {
			skipped.add(cause instanceof Error ? cause.message : String(cause), name)
		}
	}
	return copied
}

async function recordPath(worktree: string): Promise<string> {
	return join(
		(await git(worktree, 'rev-parse', '--absolute-git-dir')).replace(/\r?\n$/u, ''),
		RECORD_FILE,
	)
}

async function readRecord(worktree: string): Promise<CopyRecord | undefined> {
	try {
		const found = JSON.parse(await readFile(await recordPath(worktree), 'utf8')) as CopyRecord
		if (found.version !== 1 || typeof found.files !== 'object' || !Array.isArray(found.deleted))
			return undefined
		return found
	} catch {
		// No record, or one that cannot be read: every file there counts as the worktree's own.
		return undefined
	}
}

export interface CopyRequest {
	/** The checkout the worktree was asked from. */
	readonly source: string
	/** The repository's main checkout, where the local files are. */
	readonly main: string
	readonly target: string
	/** The commit whose uncommitted changes come along; absent, they stay where they are. */
	readonly changesAt?: string
	/** The folders a sparse worktree holds; empty for a full one. */
	readonly folders: readonly string[]
}

export async function copyIntoWorktree(request: CopyRequest): Promise<CopyOutcome> {
	const source = await realpath(request.source)
	const target = await realpath(request.target)
	const skipped = new Skipped()
	const notes: string[] = []
	const budget = new Budget()
	const record: CopyRecord = { version: 1, source, files: {}, deleted: [] }
	let changes = 0
	let local = 0
	if (request.changesAt !== undefined) {
		try {
			const head = (await git(source, 'rev-parse', 'HEAD')).trim()
			if (head !== request.changesAt)
				notes.push(
					'The checkout moved while the worktree was made, so its uncommitted changes were not copied.',
				)
			else changes = await copyChanges(source, target, request.folders, record, budget, skipped)
		} catch (cause) {
			notes.push(
				`The uncommitted changes were not copied: ${cause instanceof Error ? cause.message.split('\n')[0] : String(cause)}`,
			)
		}
	}
	try {
		local = await copyLocal(
			await realpath(request.main),
			target,
			request.folders,
			record,
			budget,
			skipped,
		)
	} catch (cause) {
		notes.push(
			`The local files were not copied: ${cause instanceof Error ? cause.message.split('\n')[0] : String(cause)}`,
		)
	}
	if (Object.keys(record.files).length > 0 || record.deleted.length > 0) {
		try {
			await writeFile(await recordPath(target), `${JSON.stringify(record)}\n`, {
				mode: 0o600,
			})
		} catch {
			// Without it the copies count as the worktree's own, so removal keeps it.
		}
	}
	return { changes, local, notes: [...notes, ...skipped.sentences()] }
}

/** What a worktree holds that a removal would lose, and the copies it may clear first. */
export interface WorktreeFiles {
	/** Changed and untracked files that are saved nowhere else. */
	readonly changed: readonly string[]
	/** What Git ignores there, a folder ending in `/`, that is not an untouched copy. */
	readonly ignored: readonly string[]
	/**
	 * Other Git repositories inside it, submodules included. Their own uncommitted files and
	 * commits cannot be listed, so a worktree that holds one is not removed.
	 */
	readonly repositories: readonly string[]
	/** Removes and restores the untouched copies, so Git's own removal goes through. */
	clearCopies(): Promise<void>
}

/** Every file under `dir`, or undefined past the limit. */
async function walk(root: string, dir: string, into: string[]): Promise<boolean> {
	for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
		const name = `${dir}${entry.name}`
		if (entry.isDirectory()) {
			if (!(await walk(root, `${name}/`, into))) return false
		} else into.push(name)
		if (into.length > MAX_WALKED) return false
	}
	return true
}

/**
 * A mark of how the named files and folders under `root` stand now: a file written again reads
 * differently. A folder past the limit is marked by what was walked of it.
 */
export async function stampOf(root: string, names: readonly string[]): Promise<string> {
	const hash = createHash('sha256')
	for (const listed of names) {
		const name = listed.replace(/\/$/, '')
		const inside: string[] = []
		if ((await kindOf(join(root, name)))?.isDirectory()) await walk(root, `${name}/`, inside)
		for (const file of [name, ...inside]) {
			const found = await kindOf(join(root, file))
			hash.update(JSON.stringify([file, found?.size, found?.mtimeMs, found?.mode]))
		}
	}
	return hash.digest('hex')
}

/** The local files the worktree at `path` was given that still read as given. */
export async function unchangedLocalFiles(path: string): Promise<ReadonlySet<string>> {
	const record = await readRecord(path)
	const found = new Set<string>()
	for (const [name, copied] of Object.entries(record?.files ?? {}))
		if (copied.kind === 'local' && (await digest(join(path, name))) === copied.hash) found.add(name)
	return found
}

/** Whether a repository lies anywhere under `dir`, the shallowest looked at first. */
async function holdsRepository(root: string, dir: string): Promise<boolean> {
	const waiting = [dir]
	let seen = 0
	for (let at = 0; at < waiting.length && seen <= MAX_SEARCHED; at += 1) {
		const folder = waiting[at] as string
		for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
			seen += 1
			if (entry.name === '.git') return true
			if (entry.isDirectory()) waiting.push(`${folder}${entry.name}/`)
		}
	}
	return false
}

/**
 * The local copies in the worktree that are now the only one of what they hold: written since
 * they were given, or their source has changed or gone.
 */
export async function onlyCopies(path: string): Promise<readonly string[]> {
	const record = await readRecord(path)
	const only: string[] = []
	for (const [name, copied] of Object.entries(record?.files ?? {})) {
		if (copied.kind !== 'local') continue
		const now = await digest(join(path, name))
		if (now === undefined) continue
		if (now !== copied.hash || (await digest(copied.from)) !== now) only.push(name)
	}
	return only
}

/**
 * The tracked files of `path` Git is told not to look at, and the submodules checked out in it.
 * A status says nothing about either.
 */
async function unseenBy(path: string): Promise<{ changed: string[]; repositories: string[] }> {
	const indexed = new Map<string, { mode: string; blob: string }>()
	const repositories: string[] = []
	for (const entry of entries(await git(path, 'ls-files', '-s', '-z'))) {
		const tab = entry.indexOf('\t')
		const [mode = '', blob = ''] = entry.slice(0, tab).split(' ')
		const name = entry.slice(tab + 1)
		indexed.set(name, { mode, blob })
		if (mode === '160000' && (await kindOf(join(path, name, '.git')))) repositories.push(`${name}/`)
	}
	const changed: string[] = []
	for (const entry of entries(await git(path, 'ls-files', '-v', '-z'))) {
		// A lower-case tag is "assume unchanged"; `S` is "skip worktree".
		const tag = entry[0] as string
		if (tag !== 'S' && tag === tag.toUpperCase()) continue
		const name = entry.slice(2)
		const known = indexed.get(name)
		if (!known || known.mode === '160000') continue
		const found = await kindOf(join(path, name))
		if (!found) continue
		const same = found.isSymbolicLink()
			? known.mode === '120000' &&
				(await git(path, 'cat-file', 'blob', known.blob)) === (await readlink(join(path, name)))
			: found.isFile() && (await git(path, 'hash-object', '--', name)).trim() === known.blob
		if (!same) changed.push(name)
	}
	return { changed, repositories }
}

/**
 * Looks at the worktree at `path`. `isLinked` answers for a folder linked from
 * the main checkout, which is not the worktree's to lose.
 */
export async function worktreeFiles(
	path: string,
	isLinked: (name: string) => Promise<boolean>,
): Promise<WorktreeFiles> {
	const record = await readRecord(path)
	const untracked: string[] = []
	const restore: string[] = []
	const unseen = await unseenBy(path)
	const changed: string[] = [...unseen.changed]
	const ignored: string[] = []
	const repositories: string[] = [...unseen.repositories]

	/** Whether `name` still reads as it was copied, and so does the file it came from. */
	const untouched = async (name: string): Promise<boolean> => {
		const copied = record && Object.hasOwn(record.files, name) ? record.files[name] : undefined
		if (!copied) return false
		if ((await digest(join(path, name))) !== copied.hash) return false
		return (await digest(copied.from)) === copied.hash
	}
	/** Whether the checkout the changes came from still lacks `name`, as the worktree does. */
	const stillDeleted = async (name: string): Promise<boolean> => {
		if (!record?.deleted.includes(name)) return false
		return (await kindOf(join(resolve(record.source), name))) === undefined
	}

	const status = (...more: string[]) =>
		git(path, 'status', '--porcelain=v1', '-z', '--no-renames', '--ignore-submodules=none', ...more)

	for (const entry of entries(await status('--untracked-files=all'))) {
		const code = entry.slice(0, 2)
		const listed = entry.slice(3)
		const name = listed.replace(/\/$/, '')
		if (await isLinked(name)) continue
		if (repositories.includes(`${name}/`)) continue
		// Git names a folder, and not its files, only for a repository of its own.
		if (code === '??' && listed.endsWith('/')) repositories.push(listed)
		else if (code === '??' && (await untouched(name))) untracked.push(name)
		else if ((code === ' M' || code === ' T') && (await untouched(name))) restore.push(name)
		else if (code === ' D' && (await stillDeleted(name))) restore.push(name)
		else if (!changed.includes(name)) changed.push(name)
	}

	for (const entry of entries(await status('--untracked-files=normal', '--ignored=traditional'))) {
		if (!entry.startsWith('!! ')) continue
		const listed = entry.slice(3)
		const name = listed.replace(/\/$/, '')
		if (await isLinked(name)) continue
		if (listed.endsWith('/') && (await holdsRepository(path, listed))) {
			repositories.push(listed)
			continue
		}
		// A folder that holds no copy is the worktree's own, however large.
		if (
			listed.endsWith('/') &&
			!Object.keys(record?.files ?? {}).some((file) => file.startsWith(listed))
		) {
			ignored.push(listed)
			continue
		}
		const inside: string[] = []
		const whole = listed.endsWith('/') ? await walk(path, listed, inside) : true
		if (!listed.endsWith('/')) inside.push(name)
		let own = !whole || inside.length === 0
		for (const file of inside) {
			if (own) break
			if (!(await untouched(file))) own = true
		}
		if (own) ignored.push(listed)
		else untracked.push(...inside)
	}

	return {
		changed,
		ignored,
		repositories,
		async clearCopies() {
			// Looked at once more: nothing written since the list was made is taken away.
			for (const name of untracked)
				if (await untouched(name)) await rm(join(path, name), { force: true })
			const back: string[] = []
			for (const name of restore)
				if (
					(await untouched(name)) ||
					// A file made again in the worktree since is left for Git to refuse over.
					(!(await kindOf(join(path, name))) && (await stillDeleted(name)))
				)
					back.push(name)
			// The committed content comes back; what was copied is still in its source.
			for (let at = 0; at < back.length; at += 200)
				await git(path, 'checkout', '-q', 'HEAD', '--', ...back.slice(at, at + 200))
		},
	}
}
