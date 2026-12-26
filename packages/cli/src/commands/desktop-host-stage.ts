/**
 * The staged and unstaged halves of the Desktop Changes review, and the writes it offers on them:
 * stage, unstage and revert, for one file or one block, and the way back from a revert.
 *
 * Every write names what it touches and carries the fingerprint of what the person was shown, taken
 * over all three versions (the last commit, the index, the working file), so a change made since,
 * here or by anything else, refuses the write. A block is applied by git itself from git's own diff,
 * with the person's whitespace settings held off so nothing is rewritten on the way. Nothing is
 * forced, and a write reaches the one path it names: never what lies under it or around it. A
 * reverted file's bytes are first stored as a git object, which is what Undo writes back; a new file
 * git does not track is never deleted here but handed back to be moved to the trash.
 */
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
	chmod,
	lstat,
	mkdir,
	open,
	readFile,
	readlink,
	realpath,
	rename,
	symlink,
	unlink,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { hostGitEnv, withSafeGitConfig } from '@namzu/sdk'
import {
	CHANGES_MAX_FILES,
	CHANGES_UNTRACKED_COUNTED,
	DIFF_TEXT_MAX_BYTES,
	type ProjectChangeFile,
	type ProjectChangeStatus,
	type ProjectDiff,
	countLines,
	decodeText,
	parseNumstat,
	projectPathSegments,
	readWorkingPicture,
} from './desktop-host-changes.js'
import { PICTURE_MAX_BYTES, isPicturePath, pictureDiff } from './desktop-host-picture.js'

export const INDEX_CHANGES_METHOD = 'namzu/project/index-changes'
export const INDEX_DIFF_METHOD = 'namzu/project/index-diff'
export const CHANGE_METHOD = 'namzu/project/change'

export type ChangeScope = 'unstaged' | 'staged'

export interface IndexChangeFile extends ProjectChangeFile {
	/** The three versions of the file as listed; sent back with a write. */
	fingerprint: string
	/** A repository inside this one: its own checkout is never changed from here. */
	submodule?: true
	/** Left unmerged: it is resolved where the conflict is, not staged or reverted here. */
	conflicted?: true
}

export interface IndexChanges {
	files: IndexChangeFile[]
	truncated: boolean
}

/** Where one block of the diff ends, for the buttons drawn under it. */
export interface ChangeHunk {
	side: 'old' | 'new'
	line: number
}

export interface IndexDiff extends ProjectDiff {
	fingerprint: string
	/** git's own blocks, in order; empty where only the whole file can be taken. */
	hunks: ChangeHunk[]
}

/** What Undo needs to put a reverted file back: its bytes as a git object, and what must still be there. */
export interface UndoToken {
	path: string
	/** Null when the file did not exist before the revert. */
	blob: string | null
	kind: 'file' | 'executable' | 'link'
	/** The working file as the revert left it; Undo refuses when it is something else. */
	expect: string
}

export interface ChangeRequest {
	action: 'stage' | 'unstage' | 'revert' | 'undo'
	path?: string
	fingerprint?: string
	/** One block of the file, counted from 0 as the diff listed them. */
	hunk?: number
	undo?: UndoToken
}

export type ChangeOutcome =
	| {
			ok: true
			undo?: UndoToken
			/** A new file git does not track: the caller moves it to the system trash. */
			trash?: true
	  }
	| { ok: false; reason: string }

class Refused extends Error {}

const OUTPUT_CAP = 8 * 1024 * 1024
const READ_TIMEOUT_MS = 10_000
const WRITE_TIMEOUT_MS = 60_000

interface RunResult {
	data: Buffer
	truncated: boolean
}

/** git with an argument list and no shell; `write` calls keep the person's hooks and may take locks. */
export function git(
	args: readonly string[],
	cwd: string,
	options: { write?: boolean; input?: Buffer; maxBytes?: number } = {},
): Promise<RunResult> {
	return new Promise((resolveRun, reject) => {
		const child = execFile(
			'git',
			['-c', 'core.fsmonitor=false', ...(options.write ? [] : ['--no-optional-locks']), ...args],
			{
				cwd,
				timeout: options.write ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS,
				maxBuffer: options.maxBytes ?? OUTPUT_CAP,
				encoding: 'buffer',
				env: options.write
					? withSafeGitConfig({ ...process.env })
					: hostGitEnv({ ...process.env, GIT_OPTIONAL_LOCKS: '0' }),
				windowsHide: true,
			},
			(error, stdout, stderr) => {
				if (!error) return resolveRun({ data: stdout, truncated: false })
				if ((error as { code?: unknown }).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
					return resolveRun({ data: stdout, truncated: true })
				const failure = new Error(error.message) as Error & { output?: string; code?: unknown }
				failure.output = stderr.toString('utf8').trim()
				failure.code = (error as { code?: unknown }).code
				reject(failure)
			},
		)
		if (options.input) child.stdin?.end(options.input)
	})
}

const textOf = async (args: readonly string[], cwd: string): Promise<string> =>
	(await git(args, cwd)).data.toString('utf8')

/** git's reason in its own words, for the person. */
export function reasonOf(failure: unknown, fallback: string): string {
	const output = (failure as { output?: string }).output
	if (!output) return fallback
	if (/index\.lock/.test(output))
		return 'Another Git operation is running in this repository. Try again in a moment.'
	return output.slice(-1500)
}

/** A file name as git takes it: that name and nothing a pattern would match. */
const literal = (path: string): string => `:(literal)${path}`

interface RawEntry {
	path: string
	oldPath?: string
	oldMode: string
	newMode: string
	oldSha: string
	newSha: string
	letter: string
}

/** `git diff --raw -z --no-abbrev`, keyed by the current path. Unmerged records give way to others. */
export function parseRaw(data: Buffer): Map<string, RawEntry> {
	const tokens = data.toString('utf8').split('\0')
	const out = new Map<string, RawEntry>()
	for (let index = 0; index < tokens.length; ) {
		const head = tokens[index] as string
		const match = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])\d*$/.exec(head)
		if (!match) {
			index += 1
			continue
		}
		const [, oldMode, newMode, oldSha, newSha, letter] = match as unknown as string[]
		const renamed = letter === 'R' || letter === 'C'
		const oldPath = renamed ? tokens[index + 1] : undefined
		const path = tokens[index + (renamed ? 2 : 1)]
		index += renamed ? 3 : 2
		if (path === undefined) break
		if (letter !== 'U' || !out.has(path))
			out.set(path, {
				path,
				...(oldPath !== undefined ? { oldPath } : {}),
				oldMode: oldMode as string,
				newMode: newMode as string,
				oldSha: oldSha as string,
				newSha: newSha as string,
				letter: letter as string,
			})
	}
	return out
}

const diffBase = [
	'--no-ext-diff',
	'--no-textconv',
	'--no-color',
	'--ignore-submodules=none',
	'--submodule=short',
]
/** Unstaged changes list renames as they stand in the folder: one gone, one new. */
const renamesOf = (scope: ChangeScope) => (scope === 'staged' ? '--find-renames' : '--no-renames')
const scopeArgs = (scope: ChangeScope) => ['diff', ...(scope === 'staged' ? ['--cached'] : [])]

interface Snapshot {
	top: string
	/** The project folder inside the repository, ending in `/`, or empty. */
	prefix: string
	/** Both keyed by repository path. */
	staged: Map<string, RawEntry>
	unstaged: Map<string, RawEntry>
	untracked: Set<string>
	conflicted: Set<string>
}

async function snapshot(cwd: string): Promise<Snapshot | null> {
	let top: string
	let prefix: string
	try {
		top = (await textOf(['rev-parse', '--show-toplevel'], cwd)).replace(/\r?\n$/u, '')
		prefix = (await textOf(['rev-parse', '--show-prefix'], cwd)).replace(/\r?\n$/u, '')
	} catch {
		return null
	}
	if (!top) return null
	const raw = async (scope: ChangeScope) =>
		parseRaw(
			(
				await git(
					[...scopeArgs(scope), '--raw', '-z', '--no-abbrev', renamesOf(scope), ...diffBase, '--'],
					top,
				)
			).data,
		)
	const names = async (args: string[]) =>
		new Set((await textOf(args, top)).split('\0').filter(Boolean))
	const [staged, unstaged, untracked, unmerged] = await Promise.all([
		raw('staged'),
		raw('unstaged'),
		names(['ls-files', '--others', '--exclude-standard', '-z']),
		names(['ls-files', '-u', '-z']),
	])
	const conflicted = new Set([...unmerged].map((line) => line.slice(line.indexOf('\t') + 1)))
	return { top, prefix, staged, unstaged, untracked, conflicted }
}

const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

/** The working file as it is: absent, a link, a file with its contents, or a repository. */
export async function workingState(absolute: string): Promise<string> {
	let stats: Awaited<ReturnType<typeof lstat>>
	try {
		stats = await lstat(absolute)
	} catch {
		return 'absent'
	}
	if (stats.isSymbolicLink()) return `link:${sha256(await readlink(absolute))}`
	if (stats.isDirectory()) {
		const head = await textOf(['rev-parse', '-q', '--verify', 'HEAD'], absolute).catch(() => '')
		return `dir:${head.trim()}`
	}
	if (!stats.isFile()) return 'other'
	const hash = createHash('sha256')
	for await (const chunk of createReadStream(absolute)) hash.update(chunk as Buffer)
	const executable = process.platform !== 'win32' && (Number(stats.mode) & 0o111) !== 0
	return `file:${executable ? 'x' : '-'}:${hash.digest('hex')}`
}

const entryLine = (entry: RawEntry | undefined) =>
	entry
		? `${entry.oldMode} ${entry.newMode} ${entry.oldSha} ${entry.newSha} ${entry.letter} ${entry.oldPath ?? ''}`
		: ''

/** All three versions of one path (and of the name it was renamed from) as one value. */
async function fingerprintOf(state: Snapshot, path: string): Promise<string> {
	const oldPath = state.staged.get(path)?.oldPath
	return sha256(
		JSON.stringify([
			entryLine(state.staged.get(path)),
			entryLine(state.unstaged.get(path)),
			state.untracked.has(path),
			await workingState(join(state.top, path)),
			oldPath ? await workingState(join(state.top, oldPath)) : '',
			oldPath ? entryLine(state.unstaged.get(oldPath)) : '',
		]),
	)
}

/** A repository path as the project names it, or null when it is outside the project or unusable. */
function insideProject(state: Snapshot, path: string): string | null {
	if (!path.startsWith(state.prefix)) return null
	const rest = path.slice(state.prefix.length)
	return projectPathSegments(rest) ? rest : null
}

const isSubmodule = (entry: RawEntry | undefined) =>
	entry?.oldMode === '160000' || entry?.newMode === '160000'

export async function indexChanges(cwd: string, scope: ChangeScope): Promise<IndexChanges | null> {
	const state = await snapshot(cwd)
	if (!state) return null
	const entries = scope === 'staged' ? state.staged : state.unstaged
	const numstat = await git(
		[...scopeArgs(scope), '--numstat', '-z', renamesOf(scope), ...diffBase, '--'],
		state.top,
	)
	const counts = new Map(
		parseNumstat(numstat.data, numstat.truncated).map((row) => [row.path, row]),
	)
	const files: IndexChangeFile[] = []
	let truncated = numstat.truncated
	for (const entry of entries.values()) {
		const path = insideProject(state, entry.path)
		if (path === null) continue
		if (files.length >= CHANGES_MAX_FILES) {
			truncated = true
			break
		}
		const row = counts.get(entry.path)
		const oldPath = entry.oldPath ? insideProject(state, entry.oldPath) : null
		const conflicted = state.conflicted.has(entry.path)
		const status: ProjectChangeStatus =
			entry.letter === 'R'
				? 'renamed'
				: row?.binary && !isPicturePath(path)
					? 'binary'
					: entry.letter === 'A'
						? 'added'
						: entry.letter === 'D'
							? 'deleted'
							: 'modified'
		files.push({
			path,
			status,
			added: row?.added ?? 0,
			removed: row?.removed ?? 0,
			...(entry.letter === 'R' && row?.binary ? { binary: true as const } : {}),
			...(oldPath !== null ? { oldPath } : {}),
			...(isSubmodule(entry) ? { submodule: true as const } : {}),
			...(conflicted ? { conflicted: true as const } : {}),
			fingerprint: await fingerprintOf(state, entry.path),
		})
	}
	if (scope === 'unstaged') {
		let counted = 0
		for (const repoPath of state.untracked) {
			const path = insideProject(state, repoPath)
			if (path === null) continue
			if (files.length >= CHANGES_MAX_FILES) {
				truncated = true
				break
			}
			const file: IndexChangeFile = {
				path,
				status: 'untracked',
				added: 0,
				removed: 0,
				fingerprint: await fingerprintOf(state, repoPath),
			}
			if (counted < CHANGES_UNTRACKED_COUNTED) {
				counted += 1
				const read = await readWorking(join(state.top, repoPath)).catch(() => null)
				if (read?.bytes) {
					const decoded = decodeText(read.bytes)
					if ('binary' in decoded) file.binary = true
					else file.added = countLines(decoded.text)
				}
			}
			files.push(file)
		}
	}
	files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
	return { files, truncated }
}

/** The bytes of a working file (a link's are its target), or nothing where there is no file. */
async function readWorking(
	absolute: string,
	max = DIFF_TEXT_MAX_BYTES,
): Promise<{ bytes: Buffer | null; tooLarge: boolean }> {
	let stats: Awaited<ReturnType<typeof lstat>>
	try {
		stats = await lstat(absolute)
	} catch {
		return { bytes: null, tooLarge: false }
	}
	if (stats.isSymbolicLink())
		return { bytes: Buffer.from(await readlink(absolute)), tooLarge: false }
	if (!stats.isFile()) return { bytes: null, tooLarge: false }
	if (stats.size > max) return { bytes: null, tooLarge: true }
	const handle = await open(absolute, 'r')
	try {
		return { bytes: await handle.readFile(), tooLarge: false }
	} finally {
		await handle.close()
	}
}

/** A stored version as it would stand in the folder, so its line endings match the working file's. */
async function readStored(
	state: Snapshot,
	path: string,
	mode: string,
	sha: string,
	max = DIFF_TEXT_MAX_BYTES,
	/** As Git holds it: no filter runs, so nothing is fetched from where a filter keeps files. */
	raw = false,
): Promise<{ bytes: Buffer | null; tooLarge: boolean }> {
	if (mode === '000000') return { bytes: null, tooLarge: false }
	if (mode === '160000')
		return { bytes: Buffer.from(`Subproject commit ${sha}\n`), tooLarge: false }
	const read = await git(
		raw || mode === '120000'
			? ['cat-file', 'blob', sha]
			: ['cat-file', '--filters', `--path=${path}`, sha],
		state.top,
		{ maxBytes: max },
	)
	// A cut version is never compared; its first bytes still say what it is.
	return { bytes: read.data, tooLarge: read.truncated }
}

async function hasFilter(top: string, paths: readonly string[]): Promise<boolean> {
	const { data } = await git(['check-attr', '-z', 'filter', '--', ...paths], top, {
		maxBytes: 65_536,
	})
	// One path, attribute and value for each name asked about.
	const fields = data.toString('utf8').split('\0')
	return paths.some((_, index) => !['unspecified', 'unset'].includes(fields[index * 3 + 2] ?? ''))
}

interface Patch {
	/** The `---` and `+++` lines, both naming the file as it is now. */
	head: Buffer
	hunks: { bytes: Buffer; anchor: ChangeHunk }[]
}

/** One file's diff cut into its header and its blocks, byte for byte. */
export function parsePatch(data: Buffer): Patch | null {
	const lines: Buffer[] = []
	for (let from = 0; from < data.length; ) {
		const newline = data.indexOf(10, from)
		const to = newline === -1 ? data.length : newline + 1
		lines.push(data.subarray(from, to))
		from = to
	}
	const starts = (line: Buffer, text: string) => line.subarray(0, text.length).toString() === text
	const first = lines.findIndex((line) => starts(line, '@@ '))
	if (first < 1) return null
	const plus = lines[first - 1] as Buffer
	if (!starts(plus, '+++ ')) return null
	// Only the new name is used, so a block of a renamed file applies to the file as it is now.
	const name = plus.toString('utf8').slice(4)
	if (!/^"?b\//.test(name)) return null
	const head = Buffer.from(`--- ${name.replace(/^("?)b\//, '$1a/')}+++ ${name}`, 'utf8')
	const hunks: Patch['hunks'] = []
	for (let index = first; index < lines.length; ) {
		const range = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(
			(lines[index] as Buffer).toString('utf8'),
		)
		if (!range) return null
		let end = index + 1
		while (end < lines.length && !starts(lines[end] as Buffer, '@@ ')) end += 1
		let oldLine = Number(range[1])
		let newLine = Number(range[2])
		let added: number | undefined
		let removed: number | undefined
		for (let at = index + 1; at < end; at += 1) {
			const mark = (lines[at] as Buffer)[0]
			if (mark === 43) {
				added = newLine
				newLine += 1
			} else if (mark === 45) {
				removed = oldLine
				oldLine += 1
			} else if (mark !== 92) {
				oldLine += 1
				newLine += 1
			}
		}
		hunks.push({
			bytes: Buffer.concat(lines.slice(index, end)),
			anchor:
				added !== undefined ? { side: 'new', line: added } : { side: 'old', line: removed ?? 1 },
		})
		index = end
	}
	return { head, hunks }
}

/** Blocks can be taken one at a time only from a file that stays a file. */
const hasBlocks = (entry: RawEntry | undefined): boolean =>
	Boolean(
		entry &&
			(entry.letter === 'M' || entry.letter === 'R') &&
			entry.oldMode.startsWith('100') &&
			entry.newMode.startsWith('100'),
	)

async function patchOf(
	state: Snapshot,
	scope: ChangeScope,
	entry: RawEntry,
): Promise<Patch | null> {
	const read = await git(
		[
			...scopeArgs(scope),
			renamesOf(scope),
			...diffBase,
			'--unified=3',
			'--inter-hunk-context=0',
			'--src-prefix=a/',
			'--dst-prefix=b/',
			'--',
			literal(entry.path),
			...(entry.oldPath ? [literal(entry.oldPath)] : []),
		],
		state.top,
		{ maxBytes: DIFF_TEXT_MAX_BYTES * 2 },
	)
	return read.truncated ? null : parsePatch(read.data)
}

/** The repository path of a project path, or a refusal. */
function repoPath(state: Snapshot, path: unknown): string {
	const segments = projectPathSegments(path)
	if (!segments) throw new Refused('That path is not inside this project.')
	return state.prefix + segments.join('/')
}

export async function indexDiff(
	cwd: string,
	scope: ChangeScope,
	path: unknown,
): Promise<IndexDiff> {
	const state = await snapshot(cwd)
	if (!state) throw new Error('This folder is not a Git repository.')
	const target = repoPath(state, path)
	// Taken before the contents are read: a change in between makes a later write refuse.
	const fingerprint = await fingerprintOf(state, target)
	const entry = (scope === 'staged' ? state.staged : state.unstaged).get(target)
	const untracked = scope === 'unstaged' && state.untracked.has(target)
	if (!entry && !untracked) throw new Error('That file no longer has this change.')
	const none = { fingerprint, hunks: [] }
	const picture = !isSubmodule(entry) && isPicturePath(target)
	const max = picture ? PICTURE_MAX_BYTES : DIFF_TEXT_MAX_BYTES
	let before = !entry
		? { bytes: null, tooLarge: false }
		: await readStored(state, entry.oldPath ?? target, entry.oldMode, entry.oldSha, max, picture)
	let after =
		scope === 'staged' && entry
			? await readStored(state, target, entry.newMode, entry.newSha, max, picture)
			: isSubmodule(entry)
				? {
						bytes: Buffer.from(
							`Subproject commit ${(await workingState(join(state.top, target))).slice(4)}\n`,
						),
						tooLarge: false,
					}
				: picture
					? await readPicture(cwd, state, target)
					: await readWorking(join(state.top, target))
	if (picture) {
		const shown = pictureDiff(before, after)
		if (shown) return { ...shown, ...none }
		// Not a picture after all: compared as text, as the stored versions would stand in the folder.
		// Not where a filter is set for either name: running it could fetch the content from elsewhere.
		if (entry && !(await hasFilter(state.top, [entry.oldPath ?? target, target]))) {
			before = await readStored(state, entry.oldPath ?? target, entry.oldMode, entry.oldSha, max)
			if (scope === 'staged')
				after = await readStored(state, target, entry.newMode, entry.newSha, max)
		}
	}
	const over = (read: typeof before) =>
		read.tooLarge || (read.bytes?.length ?? 0) > DIFF_TEXT_MAX_BYTES
	if (over(before) || over(after))
		return { before: null, after: null, binary: false, truncated: true, ...none }
	const sides = [before.bytes, after.bytes].map((bytes) =>
		bytes === null ? null : decodeText(bytes),
	)
	if (sides.some((side) => side !== null && 'binary' in side))
		return { before: null, after: null, binary: true, truncated: false, ...none }
	const text = (side: (typeof sides)[number]) => (side && 'text' in side ? side.text : null)
	const patch =
		entry && hasBlocks(entry) && !state.conflicted.has(target)
			? await patchOf(state, scope, entry)
			: null
	return {
		before: text(sides[0] ?? null),
		after: text(sides[1] ?? null),
		binary: false,
		truncated: false,
		fingerprint,
		hunks: patch?.hunks.map((hunk) => hunk.anchor) ?? [],
	}
}

/**
 * A working picture's bytes: a link's are its target text, as for any file, and a regular file is
 * read only while it is still the one inside the project folder.
 */
async function readPicture(
	cwd: string,
	state: Snapshot,
	target: string,
): Promise<{ bytes: Buffer | null; tooLarge: boolean }> {
	const absolute = join(state.top, target)
	const stats = await lstat(absolute).catch(() => undefined)
	if (!stats?.isFile()) return readWorking(absolute, PICTURE_MAX_BYTES)
	return readWorkingPicture(cwd, target.slice(state.prefix.length), absolute)
}

async function applyBlock(
	state: Snapshot,
	patch: Patch,
	hunk: number,
	where: { cached: boolean; reverse: boolean },
): Promise<void> {
	const block = patch.hunks[hunk]
	if (!block) throw new Refused('That block changed since you looked. Look again.')
	await git(
		[
			'-c',
			'apply.whitespace=nowarn',
			'-c',
			'apply.ignoreWhitespace=no',
			'apply',
			'-p1',
			'--whitespace=nowarn',
			...(where.cached ? ['--cached'] : []),
			...(where.reverse ? ['--reverse'] : []),
			'-',
		],
		state.top,
		{ write: true, input: Buffer.concat([patch.head, block.bytes]) },
	)
}

/**
 * The path inside the project as it may be written: every folder on the way is a real folder, and
 * the path itself is not one. A file or a link now standing where a folder was, or a folder where the
 * file was, holds something of the person's that a write would remove, so it is refused.
 */
async function writable(cwd: string, path: unknown): Promise<string> {
	const segments = projectPathSegments(path)
	if (!segments || segments.some((part) => part.toLowerCase() === '.git'))
		throw new Refused('That path is not inside this project.')
	const root = await realpath(cwd)
	for (let count = 1; count <= segments.length; count += 1) {
		const stats = await lstat(join(root, ...segments.slice(0, count))).catch(
			(error: NodeJS.ErrnoException) => {
				if (error.code === 'ENOENT') return undefined
				throw error
			},
		)
		// The rest is not there yet, and the write makes it.
		if (!stats) break
		const last = count === segments.length
		if (last ? stats.isDirectory() : !stats.isDirectory())
			throw new Refused(
				`${segments.slice(0, count).join('/')} is now a ${last ? 'folder' : stats.isSymbolicLink() ? 'link' : 'file'}. Move it away first.`,
			)
	}
	return join(root, ...segments)
}

/** Keeps the working file's bytes as a git object before it is changed. */
async function keep(state: Snapshot, absolute: string): Promise<Pick<UndoToken, 'blob' | 'kind'>> {
	let stats: Awaited<ReturnType<typeof lstat>>
	try {
		stats = await lstat(absolute)
	} catch {
		return { blob: null, kind: 'file' }
	}
	const link = stats.isSymbolicLink()
	const stored = await git(
		['hash-object', '-w', '--no-filters', ...(link ? ['--stdin'] : ['--', absolute])],
		state.top,
		{ write: true, ...(link ? { input: Buffer.from(await readlink(absolute)) } : {}) },
	)
	return {
		blob: stored.data.toString('utf8').trim(),
		kind: link ? 'link' : (Number(stats.mode) & 0o111) !== 0 ? 'executable' : 'file',
	}
}

/** A stored object written whole into a new file: nothing of it is held in memory or cut short. */
async function readBlobInto(top: string, blob: string, file: string): Promise<void> {
	const handle = await open(file, 'wx')
	try {
		await new Promise<void>((resolveRead, reject) => {
			const child = spawn('git', ['-c', 'core.fsmonitor=false', 'cat-file', 'blob', blob], {
				cwd: top,
				stdio: ['ignore', handle.fd, 'ignore'],
				env: hostGitEnv({ ...process.env, GIT_OPTIONAL_LOCKS: '0' }),
				timeout: WRITE_TIMEOUT_MS,
				windowsHide: true,
			})
			child.on('error', reject)
			child.on('close', (code) =>
				code === 0 ? resolveRead() : reject(new Refused('Git no longer has the reverted change.')),
			)
		})
	} finally {
		await handle.close()
	}
}

async function undo(cwd: string, token: UndoToken): Promise<void> {
	if (
		!token ||
		typeof token !== 'object' ||
		typeof token.expect !== 'string' ||
		(token.blob !== null && !/^[0-9a-f]{40,64}$/.test(String(token.blob)))
	)
		throw new Refused('There is nothing to undo.')
	const absolute = await writable(cwd, token.path)
	if ((await workingState(absolute)) !== token.expect)
		throw new Refused(`${token.path} changed after the revert, so it was left as it is.`)
	if (token.blob === null) {
		await unlink(absolute)
		return
	}
	const top = (await textOf(['rev-parse', '--show-toplevel'], cwd)).replace(/\r?\n$/u, '')
	await mkdir(dirname(absolute), { recursive: true })
	// Made beside the file and moved over it only when complete, so a failure leaves the file alone.
	// Its own short name: the file's may already be as long as the disk takes.
	const made = join(dirname(absolute), `.namzu-undo-${randomUUID()}`)
	const link = `${made}-link`
	try {
		await readBlobInto(top, token.blob, made)
		if (token.kind === 'link') {
			await symlink(await readFile(made, 'utf8'), link)
			await rename(link, absolute)
		} else {
			if (process.platform !== 'win32')
				await chmod(made, token.kind === 'executable' ? 0o755 : 0o644)
			await rename(made, absolute)
		}
	} finally {
		await unlink(made).catch(() => undefined)
		await unlink(link).catch(() => undefined)
	}
}

/**
 * Sets index entries exactly, all of them in one write of the index or none; mode 000000 takes one
 * out. Nothing is added from the folder.
 */
async function setEntries(
	top: string,
	entries: readonly { path: string; mode: string; sha: string }[],
): Promise<void> {
	await git(['update-index', '-z', '--index-info'], top, {
		write: true,
		input: Buffer.from(entries.map(({ path, mode, sha }) => `${mode} ${sha}\t${path}\0`).join('')),
	})
}

/** Puts one staged change back as the last commit has it, a rename with both of its names. */
async function unstageFile(state: Snapshot, target: string): Promise<void> {
	const entry = state.staged.get(target)
	const from = entry?.oldPath
	if (from !== undefined && insideProject(state, from) === null)
		throw new Refused(
			`This file was renamed from ${from}, outside this folder. Open the repository’s own folder to unstage it.`,
		)
	const back = from ?? (entry && entry.oldMode !== '000000' ? target : undefined)
	if (back !== undefined) {
		// A folder staged where the file was, or a file where its folder was, would have to go.
		const inTheWay = [...state.staged.values()].find(
			(other) =>
				other.path !== target &&
				other.newMode !== '000000' &&
				(other.path.startsWith(`${back}/`) || back.startsWith(`${other.path}/`)),
		)
		if (inTheWay)
			throw new Refused(
				`${inTheWay.path.slice(state.prefix.length)} is staged where ${back.slice(state.prefix.length)} was. Unstage it first.`,
			)
	}
	if (!entry) return
	// The removal first: a rename that only changes the case of a name is one entry, not two.
	await setEntries(state.top, [
		...(back !== target
			? [{ path: target, mode: '000000', sha: '0'.repeat(entry.newSha.length) }]
			: []),
		...(back !== undefined ? [{ path: back, mode: entry.oldMode, sha: entry.oldSha }] : []),
	])
}

async function act(cwd: string, request: ChangeRequest): Promise<ChangeOutcome> {
	if (request.action === 'undo') {
		await undo(cwd, request.undo as UndoToken)
		return { ok: true }
	}
	const state = await snapshot(cwd)
	if (!state) throw new Refused('This folder is not a Git repository.')
	const target = repoPath(state, request.path)
	const name = target.slice(state.prefix.length)
	if ((await fingerprintOf(state, target)) !== request.fingerprint)
		throw new Refused(`${name} changed since you looked. Look again.`)
	if (state.conflicted.has(target)) throw new Refused(`${name} has conflicts. Resolve them first.`)
	const scope: ChangeScope = request.action === 'unstage' ? 'staged' : 'unstaged'
	const entry = (scope === 'staged' ? state.staged : state.unstaged).get(target)
	const untracked = scope === 'unstaged' && state.untracked.has(target)
	if (!entry && !untracked) throw new Refused(`${name} no longer has this change.`)
	if (target.endsWith('/'))
		throw new Refused(`${name} is a repository of its own. Work in it from its own folder.`)

	if (request.hunk !== undefined) {
		const patch = entry && hasBlocks(entry) ? await patchOf(state, scope, entry) : null
		if (!patch) throw new Refused(`${name} can only be taken as a whole file.`)
		if (request.action === 'stage') {
			await applyBlock(state, patch, request.hunk, { cached: true, reverse: false })
			return { ok: true }
		}
		if (request.action === 'unstage') {
			await applyBlock(state, patch, request.hunk, { cached: true, reverse: true })
			return { ok: true }
		}
		const absolute = await writable(cwd, name)
		const kept = await keep(state, absolute)
		await applyBlock(state, patch, request.hunk, { cached: false, reverse: true })
		return { ok: true, undo: { path: name, ...kept, expect: await workingState(absolute) } }
	}

	if (request.action === 'stage') {
		// A deletion takes out that entry alone: by name, git would also add a folder now standing there.
		if (entry?.letter === 'D') {
			await setEntries(state.top, [{ path: target, mode: '000000', sha: entry.newSha }])
			return { ok: true }
		}
		// Adding a file takes out what the index holds under its name, or a file where its folder is.
		const gone = [...state.unstaged.values()].find(
			(other) =>
				other.letter === 'D' &&
				(other.path.startsWith(`${target}/`) || target.startsWith(`${other.path}/`)),
		)
		if (gone)
			throw new Refused(
				`Staging ${name} would also take ${gone.path.slice(state.prefix.length)} out. Stage that deletion first.`,
			)
		await git(['add', '-A', '--', literal(target)], state.top, { write: true })
		return { ok: true }
	}
	if (request.action === 'unstage') {
		await unstageFile(state, target)
		return { ok: true }
	}
	// Revert. A file git does not track, or was only told to watch for, goes to the trash.
	if (untracked || entry?.letter === 'A') {
		if (entry) await unstageFile(state, target)
		return { ok: true, trash: true }
	}
	if (isSubmodule(entry))
		throw new Refused(
			`${name} is a repository inside this one. Its checkout is not changed from here.`,
		)
	const absolute = await writable(cwd, name)
	const kept = await keep(state, absolute)
	await git(['restore', '--worktree', '--', literal(target)], state.top, { write: true })
	return { ok: true, undo: { path: name, ...kept, expect: await workingState(absolute) } }
}

/** One write on the person's repository. A refusal comes back as an answer with its reason. */
export async function changeProjectFile(
	cwd: string,
	request: ChangeRequest,
): Promise<ChangeOutcome> {
	try {
		return await act(cwd, request)
	} catch (failure) {
		if (failure instanceof Refused) return { ok: false, reason: failure.message }
		return { ok: false, reason: reasonOf(failure, 'Git could not do that.') }
	}
}
