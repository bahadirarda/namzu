/**
 * What `/diff` shows, read from git.
 *
 * Every changed file is listed, and every new file git does not track yet has
 * its contents read. The patch is read as a stream and each file keeps a
 * bounded part of it, so one huge file costs what a bounded one does and never
 * hides the others. A read that failed or was cut is said, by name: nothing
 * here turns "could not tell" into "nothing changed".
 */

import { spawn } from 'node:child_process'
import { constants, existsSync } from 'node:fs'
import { lstat, open, readdir, readlink, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { setImmediate } from 'node:timers/promises'
import { hostGitEnv } from '@namzu/sdk'

import type { ToolDiffHunk } from '@namzu/sdk'

import { type DiffInfo, WORKSPACE_PREVIEW_ROWS, plainDiffRows } from './diff-view.js'
import { terminalDisplayText } from './terminal-display.js'

/** Long enough for a large repository, short enough not to hang a keystroke. */
const DIFF_TIMEOUT_MS = 10_000
/** Bytes of one file's change that are kept. The rest is counted, not held. */
export const DIFF_FILE_BYTES = 4 * 1024 * 1024
/** Bytes of change kept over all files of one `/diff`. */
export const DIFF_TOTAL_BYTES = 32 * 1024 * 1024
/** New files named before the list itself is cut. */
const UNTRACKED_MAX = 20_000
/** A single line past this is cut while it is read, and the cut is said on it. */
const LINE_MAX_CHARS = DIFF_FILE_BYTES
/**
 * A line this long that does not fit is cut to the room left; a shorter one ends the part of the
 * file that is kept.
 */
const LONG_LINE_BYTES = 64 * 1024
/** Bytes of the patch printed where there is no screen to scroll: a command the model ran. */
const PRINTED_PATCH_BYTES = 24_000
/** Files named in such a printed answer. */
const PRINTED_FILES = 200
/** Repositories looked for inside a start folder that is not one itself. */
const CHILD_REPOSITORIES_MAX = 50

export interface ChangedFile {
	/** Relative to the top of the repository or the project folder, safe to print. */
	readonly path: string
	/** A file git does not track yet. */
	readonly untracked?: true
	/** Absent when the lines were not counted. */
	readonly added?: number
	readonly removed?: number
	/** What is special about the change: `new`, `deleted`, `renamed from …`, `binary`. */
	readonly tags: readonly string[]
	readonly hunks: readonly ToolDiffHunk[]
	/** Said under the heading when the lines are not, or not all, here. */
	readonly notice?: string
}

export type ChangeSet =
	| {
			readonly kind: 'changes'
			readonly files: readonly ChangedFile[]
			/** Reads that failed or were cut. While there is one, nothing is "clean". */
			readonly problems: readonly string[]
			/** A read failed, so files or lines may be missing that an earlier answer had. */
			readonly partial?: true
			/** What the set covers and what it cannot. */
			readonly notes: readonly string[]
			/** What to say when there is no file and no problem. */
			readonly empty: string
	  }
	| { readonly kind: 'unavailable'; readonly reason: string }

/** The room one `/diff` has left for bodies; shared by everything it reads. */
export interface ByteBudget {
	left: number
}

interface GitRead {
	/** Undefined when git ran to a clean end. */
	readonly failure?: string
	/** What git complained of although it ran to the end: its read may be incomplete. */
	readonly warning?: string
}

/** Takes one record, and how many characters past the line bound were let go of it. */
type OnRecord = (record: string, dropped: number) => void

/** Splits a stream into records without ever holding more than one of them. */
function records(
	delimiter: string,
	onRecord: OnRecord,
): { push(chunk: Buffer): void; end(): void } {
	const decoder = new StringDecoder('utf8')
	let pending = ''
	let dropped = 0
	const take = (text: string) => {
		let start = 0
		for (;;) {
			const at = text.indexOf(delimiter, start)
			const piece = text.slice(start, at < 0 ? undefined : at)
			const room = LINE_MAX_CHARS - pending.length
			pending += piece.slice(0, room)
			dropped += Math.max(0, piece.length - room)
			if (at < 0) return
			onRecord(pending, dropped)
			pending = ''
			dropped = 0
			start = at + delimiter.length
		}
	}
	return {
		push: (chunk) => take(decoder.write(chunk)),
		end: () => {
			take(decoder.end())
			if (pending.length > 0) onRecord(pending, dropped)
			pending = ''
			dropped = 0
		},
	}
}

function git(
	cwd: string,
	args: readonly string[],
	onRecord: OnRecord,
	{ delimiter = '\n', signal }: { readonly delimiter?: string; readonly signal?: AbortSignal } = {},
): Promise<GitRead> {
	// Nobody waits for the answer any more: git is not started, and a running one is ended.
	if (signal?.aborted) return Promise.resolve({ failure: 'git was stopped.' })
	return new Promise((resolve) => {
		const splitter = records(delimiter, onRecord)
		let stderr = ''
		let timedOut = false
		// The side pane reads by itself while a reply works. Left to itself `git diff` writes the index
		// when a file was touched, and takes the lock the reply's own `git add` or commit needs.
		const settings = ['-c', 'core.quotepath=false', '-c', 'diff.autoRefreshIndex=false']
		const child = spawn('git', [...settings, ...args], {
			cwd,
			env: hostGitEnv(),
			stdio: ['pipe', 'pipe', 'pipe'],
			windowsHide: true,
			...(signal ? { signal } : {}),
		})
		const timer = setTimeout(() => {
			timedOut = true
			child.kill()
		}, DIFF_TIMEOUT_MS)
		child.stdout.on('data', (chunk: Buffer) => splitter.push(chunk))
		child.stderr.on('data', (chunk: Buffer) => {
			if (stderr.length < 2000) stderr += chunk.toString('utf8')
		})
		child.stdin.on('error', () => undefined)
		child.stdin.end()
		child.on('error', (error: NodeJS.ErrnoException) => {
			clearTimeout(timer)
			resolve({
				failure:
					error.code === 'ENOENT'
						? 'git was not found on this computer.'
						: `git could not be started (${error.code ?? error.message}).`,
			})
		})
		child.on('close', (code) => {
			clearTimeout(timer)
			splitter.end()
			if (timedOut) {
				resolve({ failure: `git did not finish within ${DIFF_TIMEOUT_MS / 1000} seconds.` })
			} else {
				const first = stderr.trim().split('\n')[0]
				if (code === 0) resolve(first ? { warning: `git: ${first}` } : {})
				else resolve({ failure: first ? `git: ${first}` : `git ended with code ${code}.` })
			}
		})
	})
}

async function gitText(
	cwd: string,
	args: readonly string[],
	signal?: AbortSignal,
): Promise<GitRead & { text: string }> {
	const lines: string[] = []
	const read = await git(cwd, args, (line) => lines.push(line), signal ? { signal } : {})
	return { ...read, text: lines.join('\n').trim() }
}

interface FileDiff {
	path: string
	readonly hunks: ToolDiffHunk[]
	binary: boolean
	added: number
	removed: number
	/** Patch lines that did not fit and were not kept. */
	leftOut: number
	/** Added and removed lines that ended in a carriage return and a line break. */
	addedReturns: number
	removedReturns: number
	/** Added and removed lines with no line break at all: they say nothing of how lines end. */
	addedUnended: number
	removedUnended: number
	created?: true
	deleted?: true
	renamedFrom?: string
	mode?: true
}

const GIT_PATH_ESCAPES: Readonly<Record<string, string>> = {
	a: '\x07',
	b: '\b',
	t: '\t',
	n: '\n',
	v: '\v',
	f: '\f',
	r: '\r',
	'"': '"',
	'\\': '\\',
}

function patchPath(header: string): string | undefined {
	// Spaces are legal in an unquoted path, including the delimiter itself.
	const samePath = /^a\/(.*) b\/\1$/.exec(header)
	if (samePath) return samePath[1]

	const paths = /^(?:"a\/(?:[^"\\]|\\.)*"|a\/.*?) (?:"b\/((?:[^"\\]|\\.)*)"|b\/(.*))$/.exec(header)
	const quoted = paths?.[1]
	if (quoted === undefined) return paths?.[2]

	// Git quotes UTF-8 by byte, so decode consecutive octal escapes together.
	return quoted.replace(/(?:\\[0-7]{3})+|\\(.)/g, (escaped, character: string | undefined) => {
		if (character !== undefined) return GIT_PATH_ESCAPES[character] ?? escaped
		const bytes = escaped
			.slice(1)
			.split('\\')
			.map((octal) => Number.parseInt(octal, 8))
		return Buffer.from(bytes).toString('utf8')
	})
}

/** A kept line, and how many of its characters are not in it. */
const cutNote = (text: string, dropped: number): string =>
	dropped > 0 ? `${text} … [+${dropped.toLocaleString('en-US')} chars not read]` : text

/** The start of a line in at most `bytes` bytes, never part of a character. */
const headOf = (text: string, bytes: number): string =>
	new StringDecoder('utf8').write(Buffer.from(text).subarray(0, Math.max(0, bytes)))

/** A patch taken one line at a time, keeping at most what the two bounds allow. */
function patchReader(fileBytes: number, budget: ByteBudget) {
	const files: FileDiff[] = []
	let file: FileDiff | undefined
	let hunk: { header: ToolDiffHunk; lines: string[] } | undefined
	let kept = 0
	/** The long line kept last of this file, which gives up room to what follows it. */
	let long:
		| { lines: string[]; at: number; text: string; bytes: number; dropped: number; least: number }
		| undefined
	/** The patch line before, which a `\ No newline at end of file` speaks of. */
	let before = ''
	const close = () => {
		if (file && hunk && hunk.lines.length > 0) {
			file.hunks.push({ ...hunk.header, lines: hunk.lines })
		}
		hunk = undefined
	}
	return {
		line(line: string, dropped = 0): void {
			if (line.startsWith('diff --git ')) {
				close()
				kept = 0
				long = undefined
				const path = patchPath(line.slice('diff --git '.length))
				file =
					path === undefined
						? undefined
						: {
								path,
								hunks: [],
								binary: false,
								added: 0,
								removed: 0,
								leftOut: 0,
								addedReturns: 0,
								removedReturns: 0,
								addedUnended: 0,
								removedUnended: 0,
							}
				if (file) files.push(file)
				return
			}
			if (!file) return
			const at = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
			if (at) {
				close()
				hunk = {
					header: {
						oldStart: Number(at[1]),
						oldLines: at[2] === undefined ? 1 : Number(at[2]),
						newStart: Number(at[3]),
						newLines: at[4] === undefined ? 1 : Number(at[4]),
						lines: [],
					},
					lines: [],
				}
				return
			}
			if (!hunk) {
				if (/^Binary files .* differ$/.test(line) || line.startsWith('GIT binary patch')) {
					file.binary = true
				} else if (line.startsWith('new file mode')) file.created = true
				else if (line.startsWith('deleted file mode')) file.deleted = true
				else if (line.startsWith('new mode')) file.mode = true
				else if (line.startsWith('rename from ')) {
					file.renamedFrom = line.slice('rename from '.length)
				}
				return
			}
			const marker = line[0]
			// `\ No newline at end of file` is kept: it is all a change of the last newline shows.
			if (marker !== '+' && marker !== '-' && marker !== ' ' && marker !== '\\') return
			const returned = line.endsWith('\r')
			if (marker === '\\') {
				const carried = before.endsWith('\r') ? 1 : 0
				if (before.startsWith('+')) {
					file.addedUnended += 1
					file.addedReturns -= carried
				} else if (before.startsWith('-')) {
					file.removedUnended += 1
					file.removedReturns -= carried
				}
			}
			before = line
			if (marker === '+') {
				file.added += 1
				if (returned) file.addedReturns += 1
			} else if (marker === '-') {
				file.removed += 1
				if (returned) file.removedReturns += 1
			}
			let text = returned ? line.slice(0, -1) : line
			// Bytes, with the line ending.
			let size = Buffer.byteLength(text) + 1
			let lost = dropped
			let room = Math.min(fileBytes - kept, budget.left)
			if (file.leftOut === 0 && size > room && long) {
				// The old and the new form of a long line both show: the one kept goes down as far
				// as the next needs, to no less than an even share and never under half of itself.
				const to = Math.max(
					long.least,
					long.bytes + room - size,
					Math.floor((long.bytes + room) / 2),
				)
				if (to < long.bytes) {
					const head = headOf(long.text, to - 1)
					const freed = long.bytes - Buffer.byteLength(head) - 1
					long.dropped += long.text.length - head.length
					long.lines[long.at] = cutNote(head, long.dropped)
					long.text = head
					long.bytes -= freed
					kept -= freed
					budget.left += freed
					room += freed
				}
			}
			if (file.leftOut === 0 && size > room && size > LONG_LINE_BYTES) {
				const head = headOf(text, room - 1)
				lost += text.length - head.length
				text = head
				size = Buffer.byteLength(text) + 1
			}
			if (file.leftOut > 0 || size > room || text === '') {
				file.leftOut += 1
				return
			}
			kept += size
			budget.left -= size
			if (size > LONG_LINE_BYTES) {
				const at = hunk.lines.length
				const least = Math.floor(size / 2)
				long = { lines: hunk.lines, at, text, bytes: size, dropped: lost, least }
			}
			hunk.lines.push(cutNote(text, lost))
		},
		end(): FileDiff[] {
			close()
			return files
		},
	}
}

/**
 * A unified patch as one entry per file with its hunks, so the body can be
 * drawn the way an edit is (a line-number gutter, context, a gap between
 * hunks). A patch cut off mid-hunk ends in a shorter hunk, which is shown
 * as far as it goes; counts are taken from the rows that are there.
 */
export function parsePatch(patch: string): FileDiff[] {
	const reader = patchReader(Number.POSITIVE_INFINITY, { left: Number.POSITIVE_INFINITY })
	for (const line of patch.split('\n')) reader.line(line)
	return reader.end()
}

/** A path as one printable line. */
export function printablePath(path: string): string {
	return terminalDisplayText(path).replace(/\n/g, '\\n')
}

/** The lines of a change are numbered as the file reads now; a removal keeps its old numbers. */
export function renumbered(hunk: ToolDiffHunk): ToolDiffHunk {
	return { ...hunk, oldStart: hunk.newLines === 0 ? hunk.oldStart : hunk.newStart }
}

export function fileTooLargeNotice(leftOut: number, command: string): string {
	return `${leftOut.toLocaleString('en-US')} more lines of this file are not shown here. ${command}`
}

/** Said in place of the lines of a file the person's rules keep from being read. */
export const REFUSED_NOTICE = 'A permission rule keeps this session from reading it.'

export const BUDGET_NOTICE = 'Not read: one /diff had already read as much as it can hold.'

interface Counts {
	readonly added?: number
	readonly removed?: number
	readonly from?: string
}

/** `git diff --numstat -z`: every changed path, whatever becomes of its patch. */
function numstatReader() {
	const files = new Map<string, Counts>()
	let renamed: { added: string; removed: string; from?: string } | undefined
	const counts = (added: string, removed: string): Counts =>
		added === '-' ? {} : { added: Number(added), removed: Number(removed) }
	return {
		record(record: string): void {
			if (renamed) {
				if (renamed.from === undefined) renamed.from = record
				else {
					files.set(record, { ...counts(renamed.added, renamed.removed), from: renamed.from })
					renamed = undefined
				}
				return
			}
			const [added, removed, ...rest] = record.split('\t')
			if (added === undefined || removed === undefined || rest.length === 0) return
			const path = rest.join('\t')
			if (path === '') renamed = { added, removed }
			else files.set(path, counts(added, removed))
		},
		files,
	}
}

/** The heading's words for lines that changed how they end. */
export function lineEndingsTag(toReturns: boolean): string {
	return toReturns ? 'line endings LF to CRLF' : 'line endings CRLF to LF'
}

/** Set when every removed line ended one way and every added line the other. */
function endingsOf(patch: FileDiff): string | undefined {
	const { addedReturns, removedReturns } = patch
	const added = patch.added - patch.addedUnended
	const removed = patch.removed - patch.removedUnended
	if (added === 0 || removed === 0) return undefined
	if (removedReturns === removed && addedReturns === 0) return lineEndingsTag(false)
	if (addedReturns === added && removedReturns === 0) return lineEndingsTag(true)
	return undefined
}

function trackedFile(path: string, counts: Counts, patch: FileDiff | undefined): ChangedFile {
	const binary = patch?.binary === true || counts.added === undefined
	const endings = patch ? endingsOf(patch) : undefined
	const tags = [
		...(endings ? [endings] : []),
		...(patch?.created ? ['new'] : []),
		...(patch?.deleted ? ['deleted'] : []),
		...(counts.from !== undefined ? [`renamed from ${printablePath(counts.from)}`] : []),
		...(binary ? ['binary'] : []),
		...(patch?.mode ? ['file mode changed'] : []),
	]
	const notice = !patch
		? 'Its lines were not read.'
		: patch.leftOut > 0
			? fileTooLargeNotice(patch.leftOut, 'Run git diff on it to read them.')
			: undefined
	return {
		path: printablePath(path),
		...(binary ? {} : { added: counts.added, removed: counts.removed }),
		tags,
		hunks: binary ? [] : (patch?.hunks ?? []).map(renumbered),
		...(notice ? { notice } : {}),
	}
}

/** Whether a body is text: a NUL byte near the start says it is not, as git decides it. */
export function isBinary(body: Uint8Array): boolean {
	return body.subarray(0, 8000).includes(0)
}

function newFile(name: string): ChangedFile {
	return { path: printablePath(name), untracked: true, tags: ['new, not tracked'], hunks: [] }
}

/** The lines of a new file, as one hunk that adds them all. */
async function untrackedFile(top: string, name: string, budget: ByteBudget): Promise<ChangedFile> {
	const base = newFile(name)
	if (name.endsWith('/')) {
		return { ...base, notice: 'A folder with its own git repository; its files are not listed.' }
	}
	const full = join(top, name)
	try {
		const info = await lstat(full)
		if (info.isSymbolicLink()) {
			return { ...base, notice: `A link to ${printablePath(await readlink(full))}.` }
		}
		if (!info.isFile()) return { ...base, notice: 'Not a regular file; it was not opened.' }
		if (budget.left <= 0) return { ...base, notice: BUDGET_NOTICE }
		const want = Math.min(info.size, DIFF_FILE_BYTES, budget.left)
		const body = Buffer.alloc(want)
		const handle = await open(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
		let read = 0
		try {
			while (read < want) {
				const { bytesRead } = await handle.read(body, read, want - read, read)
				if (bytesRead === 0) break
				read += bytesRead
			}
		} finally {
			await handle.close()
		}
		const held = body.subarray(0, read)
		if (isBinary(held)) {
			return {
				...base,
				tags: [...base.tags, 'binary'],
				notice: `${info.size.toLocaleString('en-US')} bytes.`,
			}
		}
		budget.left -= read
		const cut = info.size > want
		const lines = held.toString('utf8').split('\n')
		// The last piece is the empty text after a final newline, or half a line when cut.
		if (lines[lines.length - 1] === '' || (cut && lines.length > 1)) lines.pop()
		const hunk = lines.map((line) => `+${line.endsWith('\r') ? line.slice(0, -1) : line}`)
		return {
			...base,
			...(cut ? {} : { added: hunk.length, removed: 0 }),
			hunks:
				hunk.length === 0
					? []
					: [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: hunk.length, lines: hunk }],
			...(cut
				? {
						notice: `Only the first ${want.toLocaleString('en-US')} of ${info.size.toLocaleString('en-US')} bytes are shown. Open the file to read the rest.`,
					}
				: {}),
		}
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code
		return { ...base, notice: `Could not be read (${code ?? 'unknown error'}).` }
	}
}

/** One repository a session works in. */
export interface SessionRepository {
	/** The top of its working tree. */
	readonly root: string
	/** Its folder's name, with enough of the path to tell two of the same name apart. */
	readonly name: string
	/** The working folder is inside this one. */
	readonly holdsWorkingFolder?: true
}

/** The top of the working tree `folder` is in; undefined when it is in none. */
async function repositoryOf(folder: string): Promise<string | undefined> {
	const top = await gitText(folder, ['rev-parse', '--show-toplevel'])
	return top.failure === undefined && top.text !== '' ? top.text : undefined
}

/** The repositories directly inside a folder that is not in one. */
async function childRepositories(folder: string): Promise<string[]> {
	const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
	const found: string[] = []
	for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
		const child = join(folder, entry.name)
		if (!entry.isDirectory() || !existsSync(join(child, '.git'))) continue
		const top = await repositoryOf(child)
		if (top !== undefined) found.push(top)
		if (found.length >= CHILD_REPOSITORIES_MAX) break
	}
	return found
}

/** A name per root, longer only where two roots would read the same. */
function repositoryNames(roots: readonly string[]): readonly string[] {
	const parts = roots.map((root) => root.split(/[/\\]/u).filter((part) => part !== ''))
	return roots.map((root, index) => {
		const own = parts[index] ?? []
		for (let depth = 1; depth <= own.length; depth++) {
			const name = own.slice(-depth).join('/')
			const shared = parts.some(
				(other, at) => at !== index && other.slice(-depth).join('/') === name,
			)
			if (!shared) return name
		}
		return root
	})
}

/**
 * Every repository of a session: the one the working folder is in (or, when it
 * is in none, the ones directly inside it), then the ones of the added folders.
 */
export async function sessionRepositories(
	cwd: string,
	addedDirs: readonly string[],
): Promise<readonly SessionRepository[]> {
	const here = await repositoryOf(cwd)
	const candidates = here !== undefined ? [here] : await childRepositories(cwd)
	for (const folder of addedDirs) {
		const top = await repositoryOf(folder)
		// An added folder that is not a repository may hold several, as the start folder may.
		if (top !== undefined) candidates.push(top)
		else candidates.push(...(await childRepositories(folder)))
	}
	const roots: string[] = []
	const seen = new Set<string>()
	for (const root of candidates) {
		const real = await realpath(root).catch(() => root)
		if (seen.has(real)) continue
		seen.add(real)
		roots.push(root)
	}
	const names = repositoryNames(roots)
	return roots.map((root, index) => ({
		root,
		name: names[index] as string,
		...(here !== undefined && index === 0 ? { holdsWorkingFolder: true as const } : {}),
	}))
}

/** Whether a `/diff` screen has something to scroll: a changed file, or a read that failed. */
export function hasSomethingToRead(set: ChangeSet): boolean {
	return set.kind === 'changes' && (set.files.length > 0 || set.problems.length > 0)
}

/** The changes of several repositories as one list, each path under its repository's name. */
export function mergeRepositoryChanges(
	sets: readonly { readonly name: string; readonly set: ChangeSet }[],
): ChangeSet {
	const files: ChangedFile[] = []
	const problems: string[] = []
	const notes: string[] = []
	for (const { name, set } of sets) {
		if (set.kind === 'unavailable') {
			problems.push(`${name}: ${set.reason}`)
			continue
		}
		files.push(...set.files.map((file) => ({ ...file, path: `${name}/${file.path}` })))
		problems.push(...set.problems.map((problem) => `${name}: ${problem}`))
		for (const note of set.notes) if (!notes.includes(note)) notes.push(note)
	}
	const first = sets.find(({ set }) => set.kind === 'changes')?.set
	return {
		kind: 'changes',
		files,
		problems,
		notes,
		empty: first?.kind === 'changes' ? first.empty : '',
	}
}

/**
 * What is uncommitted in this working tree.
 *
 * **Not "what this session changed", and the command says so.** The tool events
 * carry a human-readable summary rather than a path, so the tree alone cannot
 * tell the agent's edits from the operator's. `/diff turn` answers that from
 * the saved file history instead.
 *
 * With `bodies: false` only the files are listed, for a caller that reads them
 * itself. A file `mayRead` has a reason against is named, and none of its lines
 * are kept. `signal` ends git when nobody waits for the answer any more.
 */
export async function workspaceDiff(
	cwd: string,
	{
		bodies = true,
		mayRead,
		signal,
	}: {
		readonly bodies?: boolean
		readonly mayRead?: (path: string) => string | null
		readonly signal?: AbortSignal
	} = {},
): Promise<ChangeSet> {
	const inside = await gitText(cwd, ['rev-parse', '--is-inside-work-tree'], signal)
	if (inside.failure !== undefined || inside.text !== 'true') {
		return {
			kind: 'unavailable',
			reason: `Cannot read a diff here. ${inside.failure ?? 'This folder is not inside a git working tree.'}`,
		}
	}

	// An unborn branch still has an index and working tree. Ask Git for the
	// empty tree ID so the comparison works with either object format.
	let base = await gitText(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD'], signal)
	if (base.failure !== undefined || base.text === '') {
		base = await gitText(cwd, ['hash-object', '-t', 'tree', '--stdin'], signal)
	}
	const top = await gitText(cwd, ['rev-parse', '--show-toplevel'], signal)
	const unread = base.failure ?? top.failure
	if (unread !== undefined)
		return { kind: 'unavailable', reason: `Cannot read a diff here. ${unread}` }

	const diffArgs = [
		'diff',
		'--no-relative',
		'--no-color',
		'--no-ext-diff',
		'--no-textconv',
		'--src-prefix=a/',
		'--dst-prefix=b/',
	]
	const problems: string[] = []
	const budget: ByteBudget = { left: DIFF_TOTAL_BYTES }
	const ending = signal ? { signal } : {}
	const refused = (name: string) => bodies && !!mayRead?.(join(top.text, name))

	const numstat = numstatReader()
	const listed = await git(cwd, [...diffArgs, '--numstat', '-z', base.text, '--'], numstat.record, {
		delimiter: '\0',
		...ending,
	})
	if (listed.failure !== undefined) {
		problems.push(`Changes to tracked files could not be listed. ${listed.failure}`)
	}

	// With the index left as it is, the list holds a binary file that was only touched: git says of it
	// that it is binary, and not that it is the same. The patch has nothing of such a file.
	const unsure = ({ added, from }: Counts) => added === undefined && from === undefined
	const reader = bodies ? patchReader(DIFF_FILE_BYTES, budget) : patchReader(0, { left: 0 })
	const patched: GitRead =
		bodies || [...numstat.files.values()].some(unsure)
			? await git(cwd, [...diffArgs, '--patch', base.text, '--'], reader.line, ending)
			: {}
	if (bodies && patched.failure !== undefined) {
		problems.push(`The changed lines of tracked files were not all read. ${patched.failure}`)
	}
	const patches = new Map(reader.end().map((file) => [file.path, file]))
	if (patched.failure === undefined) {
		for (const [path, counts] of numstat.files) {
			if (unsure(counts) && !patches.has(path)) numstat.files.delete(path)
		}
	}
	// A list that failed still leaves the files whose patch did arrive.
	for (const file of patches.values()) {
		if (!numstat.files.has(file.path)) {
			numstat.files.set(file.path, { added: file.added, removed: file.removed })
		}
	}
	const files: ChangedFile[] = []
	for (const [path, counts] of numstat.files) {
		if (signal?.aborted) break
		const file = trackedFile(path, counts, bodies ? patches.get(path) : undefined)
		// A file moved out of a refused place still holds what was refused there.
		const kept = refused(path) || (counts.from !== undefined && refused(counts.from))
		files.push(kept ? { ...file, hunks: [], notice: REFUSED_NOTICE } : file)
		// Many rules take milliseconds for each file: a key pressed meanwhile is not held up.
		if (bodies && mayRead) await setImmediate()
	}

	const names: string[] = []
	let more = 0
	const others = await git(
		cwd,
		['ls-files', '--others', '--exclude-standard', '--full-name', '-z', '--', ':/'],
		(name) => {
			if (name === '') return
			if (names.length < UNTRACKED_MAX) names.push(name)
			else more += 1
		},
		{ delimiter: '\0', ...ending },
	)
	// A folder git cannot open is only a warning to it, and its new files are not in the list.
	const unlisted = others.failure ?? others.warning
	if (unlisted !== undefined) {
		problems.push(`New files could not all be listed, so some may be missing. ${unlisted}`)
	}
	if (more > 0) {
		problems.push(`${more.toLocaleString('en-US')} more new files are not listed here.`)
	}
	const deadline = Date.now() + DIFF_TIMEOUT_MS
	for (const name of names) {
		if (signal?.aborted) break
		files.push(
			!bodies
				? newFile(name)
				: refused(name)
					? { ...newFile(name), notice: REFUSED_NOTICE }
					: Date.now() > deadline
						? { ...newFile(name), notice: 'Not read: reading the new files took too long.' }
						: await untrackedFile(top.text, name, budget),
		)
		if (bodies && mayRead) await setImmediate()
	}

	return {
		kind: 'changes',
		files,
		problems,
		...([listed, patched, others].some((read) => read.failure !== undefined)
			? { partial: true as const }
			: {}),
		notes: ['This is the whole working tree, not only what the agent changed.'],
		empty: 'Working tree clean — nothing uncommitted.',
	}
}

/** `+2 −1`; a side with nothing is left out. */
function counts(added: number, removed: number): string {
	return [
		added ? `+${added.toLocaleString('en-US')}` : '',
		removed ? `−${removed.toLocaleString('en-US')}` : '',
	]
		.filter(Boolean)
		.join(' ')
}

/** `src/a.ts +2 −1 · new`. */
export function fileHeading(file: ChangedFile): string {
	const stats = counts(file.added ?? 0, file.removed ?? 0)
	return [stats ? `${file.path} ${stats}` : file.path, ...file.tags].join(' · ')
}

/** `3 files changed +10 −2`. */
export function changeTotals(files: readonly ChangedFile[]): string {
	const sum = (pick: (file: ChangedFile) => number | undefined) =>
		files.reduce((total, file) => total + (pick(file) ?? 0), 0)
	const stats = counts(
		sum((f) => f.added),
		sum((f) => f.removed),
	)
	const noun = files.length === 1 ? 'file' : 'files'
	return `${files.length.toLocaleString('en-US')} ${noun} changed${stats ? ` ${stats}` : ''}`
}

/**
 * The change as transcript lines, for a command the model ran: what it printed
 * is all the model reads, so the files are named in the summary and the patch
 * sits underneath as a bounded, collapsed body.
 */
export function renderChanges(set: ChangeSet): {
	summary: string
	detail: readonly string[]
	/** `detail` is the patch, drawn as an edit is (see `diff-view.ts`). */
	diff?: DiffInfo
} {
	if (set.kind === 'unavailable') return { summary: set.reason, detail: [] }
	if (set.files.length === 0 && set.problems.length === 0) {
		return { summary: set.empty, detail: [] }
	}

	const parts = [...set.problems]
	if (set.files.length > 0) {
		parts.push(changeTotals(set.files))
		for (const file of set.files.slice(0, PRINTED_FILES)) parts.push(`  ${fileHeading(file)}`)
		if (set.files.length > PRINTED_FILES) {
			parts.push(`  … and ${(set.files.length - PRINTED_FILES).toLocaleString('en-US')} more`)
		}
	}
	parts.push('', ...set.notes)

	let room = PRINTED_PATCH_BYTES
	let cut = false
	const bodies: { heading: string; path: string; hunks: ToolDiffHunk[] }[] = []
	for (const file of set.files.slice(0, PRINTED_FILES)) {
		const hunks: ToolDiffHunk[] = []
		for (const hunk of file.hunks) {
			const lines: string[] = []
			for (const line of hunk.lines) {
				if (line.length + 1 > room) {
					cut = true
					break
				}
				room -= line.length + 1
				lines.push(line)
			}
			if (lines.length > 0) hunks.push({ ...hunk, lines })
		}
		if (file.notice) cut = true
		if (hunks.length > 0) bodies.push({ heading: fileHeading(file), path: file.path, hunks })
	}
	const footer = cut ? ['', '… not all of the change is printed here.'] : []
	const info: DiffInfo | undefined =
		bodies.length > 0
			? { mode: 'hunks', hunks: [], preview: WORKSPACE_PREVIEW_ROWS, files: bodies, footer }
			: undefined
	return {
		summary: parts.join('\n'),
		detail: info ? plainDiffRows(info) : [],
		...(info ? { diff: info } : {}),
	}
}
