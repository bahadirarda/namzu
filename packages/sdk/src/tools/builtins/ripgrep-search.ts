import { lstat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { type GlobFilter, createGlobFilter } from '../../sandbox/file-walk.js'
import { VCS_NAMES } from '../../sandbox/ignore-matcher.js'
import type { SandboxFileEntry } from '../../types/sandbox/index.js'
import {
	RipgrepRejectedError,
	type RipgrepRunEnd,
	RipgrepUnavailableError,
	type SpawnLike,
	ripgrepRecords,
} from './ripgrep.js'

/** Largest file a search reads, as ripgrep spells it (1024-based, like the tools' own cap). */
const MAX_FILE_SIZE_FLAG = '--max-filesize=5M'

/** Flags every run carries: no config file, no colour, NUL-terminated paths, quiet on unreadable files. */
const COMMON_FLAGS = ['--no-config', '--color=never', '--null', '--no-messages'] as const

export interface SearchScope {
	/** Glob relative to the search root, with `/` separators. */
	readonly pattern: string
	readonly includeHidden: boolean
	readonly includeIgnored: boolean
}

/**
 * A file-name glob that can narrow what ripgrep reads, or undefined when the
 * pattern says more than a name. It goes in as a file type, not as `--glob`:
 * a glob whitelists what it matches even where .gitignore says no, and a type
 * only filters what the ignore rules let through. It is a first cut: every path
 * ripgrep returns is tested again with the exact rule, so one that is too wide
 * costs time and never results.
 */
export function ripgrepNameGlobFor(remainder: string): string | undefined {
	let name = remainder
	while (name.startsWith('**/')) name = name.slice(3)
	if (name === '' || name === '*' || name === '**' || name.includes('/')) return undefined
	if (name.includes('\\') || name.includes(':')) return undefined
	return name
}

/** A pattern that names a dot-entry itself, so hidden entries must be listed for it to match. */
function namesDotEntry(pattern: string): boolean {
	return /(^|[/{,])\./.test(pattern)
}

/** The pattern's literal leading folders, and the rest. */
function splitPattern(pattern: string, filter: GlobFilter): { prefix: string; rest: string } {
	const prefix = filter.prefix.join('/')
	const trimmed = pattern.replace(/^(\.\/)+/, '')
	return { prefix, rest: prefix === '' ? trimmed : trimmed.slice(prefix.length + 1) }
}

function scopeFlags(scope: SearchScope, nameGlob: string | undefined): string[] {
	const flags: string[] = []
	if (scope.includeHidden || namesDotEntry(scope.pattern)) flags.push('--hidden')
	if (scope.includeIgnored) flags.push('--no-ignore')
	if (nameGlob !== undefined)
		flags.push('--type-add', `${NAME_TYPE}:${nameGlob}`, '--type', NAME_TYPE)
	// Version-control folders are never searched. A negated glob only removes, so the ignore rules still apply.
	for (const name of VCS_NAMES) flags.push('--glob', `!${name}`)
	return flags
}

const NAME_TYPE = 'namzu'

export interface ContentSearch extends SearchScope {
	readonly regexp: string
	readonly caseSensitive: boolean
	readonly multiline: boolean
}

/** Arguments that list the files holding a match. The JavaScript pattern is handed over as written; a form ripgrep rejects falls back to the in-process search. */
export function contentSearchArgs(
	search: ContentSearch,
	target = '.',
	nameGlob?: string,
): string[] {
	return [
		...COMMON_FLAGS,
		'--files-with-matches',
		// The default engine, then PCRE2 for look-around and back-references.
		'--engine=auto',
		MAX_FILE_SIZE_FLAG,
		// The reader decides what is binary (a NUL in the first 512 bytes), as it always has; ripgrep's own rule is wider.
		'--text',
		search.caseSensitive ? '--case-sensitive' : '--ignore-case',
		// JavaScript's `m` and `s` flags: `.` crosses lines and `^` `$` bound a line.
		...(search.multiline ? ['--multiline', '--multiline-dotall'] : []),
		...scopeFlags(search, nameGlob),
		'-e',
		search.multiline ? `(?m)${search.regexp}` : search.regexp,
		'--',
		target,
	]
}

/** Arguments that list every file below a folder that the scope lets through. */
export function listArgs(
	scope: SearchScope,
	maxDepth: number | null,
	target = '.',
	nameGlob?: string,
): string[] {
	return [
		...COMMON_FLAGS,
		'--files',
		...(maxDepth !== null ? ['--max-depth', String(maxDepth)] : []),
		...scopeFlags(scope, nameGlob),
		'--',
		target,
	]
}

export interface RipgrepEntryOptions {
	readonly binary: string
	/** Absolute, real search root. */
	readonly root: string
	readonly signal?: AbortSignal
	readonly spawn?: SpawnLike
	readonly onEnd?: (end: RipgrepRunEnd) => void
}

/** The part of a path that ripgrep printed below its search target, with `/` separators and no `./`. */
function toRelative(record: string): string {
	let relative = sep === '\\' ? record.replaceAll('\\', '/') : record
	while (relative.startsWith('./')) relative = relative.slice(2)
	return relative
}

/**
 * Host files that hold a match, as the walk's own entries: absolute paths,
 * sizes unknown (the reader checks the size on the open handle). The exact
 * glob rule is applied here, whatever ripgrep's own glob let through.
 */
export async function* ripgrepMatchingFiles(
	search: ContentSearch,
	options: RipgrepEntryOptions,
): AsyncGenerator<SandboxFileEntry> {
	const filter = createGlobFilter(search.pattern, search.includeHidden)
	const { prefix, rest } = splitPattern(search.pattern, filter)
	if (!(await prefixIsDirectory(options.root, prefix))) return
	for await (const record of ripgrepRecords({
		binary: options.binary,
		cwd: options.root,
		args: contentSearchArgs(search, prefix === '' ? '.' : prefix, ripgrepNameGlobFor(rest)),
		...(options.signal ? { signal: options.signal } : {}),
		...(options.spawn ? { spawn: options.spawn } : {}),
		...(options.onEnd ? { onEnd: options.onEnd } : {}),
	})) {
		const relative = toRelative(record)
		if (relative === '' || !filter.matches(relative)) continue
		yield { path: join(options.root, relative), size: 0 }
	}
}

/** Whether the pattern's literal folders exist as real directories; the walk does not follow a link to reach them either. */
async function prefixIsDirectory(root: string, prefix: string): Promise<boolean> {
	if (prefix === '') return true
	try {
		return (await lstat(join(root, prefix))).isDirectory()
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code
		if (code === 'ENOENT' || code === 'ENOTDIR') return false
		throw error
	}
}

/**
 * Host files a glob matches, as the walk's own entries. The search starts in
 * the pattern's literal leading folders and goes no deeper than the pattern can
 * match, like the walk does.
 */
export async function* ripgrepListedFiles(
	scope: SearchScope,
	options: RipgrepEntryOptions,
): AsyncGenerator<SandboxFileEntry> {
	const filter = createGlobFilter(scope.pattern, scope.includeHidden)
	const { prefix, rest } = splitPattern(scope.pattern, filter)
	if (!(await prefixIsDirectory(options.root, prefix))) return
	const depth = filter.maxDepth === null ? null : filter.maxDepth - filter.prefix.length
	if (depth !== null && depth < 1) return
	for await (const record of ripgrepRecords({
		binary: options.binary,
		cwd: options.root,
		args: listArgs(scope, depth, prefix === '' ? '.' : prefix, ripgrepNameGlobFor(rest)),
		...(options.signal ? { signal: options.signal } : {}),
		...(options.spawn ? { spawn: options.spawn } : {}),
		...(options.onEnd ? { onEnd: options.onEnd } : {}),
	})) {
		const relative = toRelative(record)
		if (relative === '' || !filter.matches(relative)) continue
		yield { path: join(options.root, relative), size: 0 }
	}
}

/**
 * Passes the entries of a ripgrep search through, and if ripgrep cannot run
 * before it has produced anything (it refuses the pattern, or will not start),
 * continues with the in-process walk. `onFallback` hears why.
 */
export async function* withWalkFallback(
	preferred: AsyncIterable<SandboxFileEntry>,
	walk: () => AsyncIterable<SandboxFileEntry>,
	onFallback: (error: RipgrepRejectedError | RipgrepUnavailableError) => void,
): AsyncGenerator<SandboxFileEntry> {
	let produced = 0
	try {
		for await (const entry of preferred) {
			produced += 1
			yield entry
		}
		return
	} catch (error) {
		if (
			produced > 0 ||
			!(error instanceof RipgrepRejectedError || error instanceof RipgrepUnavailableError)
		)
			throw error
		onFallback(error)
	}
	yield* walk()
}

/** Most entries looked at when asking whether a search with the ignore rules off finds something. */
const IGNORED_LOOKAHEAD = 1000

/**
 * Whether a search with the ignore rules switched off finds an entry the caller
 * wants: the rerun that makes an empty result honest about what the rules hid.
 * Stops at the first one. A failure of the rerun is "no", a cancellation is thrown.
 */
export async function findsWhenIgnoredToo(
	entries: AsyncIterable<SandboxFileEntry>,
	signal: AbortSignal,
	wanted: (entry: SandboxFileEntry) => boolean,
): Promise<boolean> {
	let seen = 0
	try {
		for await (const entry of entries) {
			if (wanted(entry)) return true
			if (++seen >= IGNORED_LOOKAHEAD) break
		}
	} catch (error) {
		if (signal.aborted) throw error
	}
	return false
}
