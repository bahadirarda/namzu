import { stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { walkFilesLocally } from '../../sandbox/file-walk.js'
import type {
	SandboxFileEntry,
	SandboxWalkFilesOptions,
	SandboxWalkSummary,
} from '../../types/sandbox/index.js'
import type { ToolContext } from '../../types/tool/index.js'
import { subscribeToAbort } from '../../utils/abort.js'
import { defineTool } from '../defineTool.js'
import {
	canonicalize,
	resolveWithin,
	resolveWithinAny,
	resolveWithinAnyReal,
	resolveWithinReal,
	toolRoots,
} from '../paths.js'
import { refuseSandboxHomePath, relativePosix, resolveWithinPosix } from '../posix-path.js'
import { searchSample } from '../search-sample.js'
import {
	CAN_REFUSE_LINKS,
	REFUSE_LINK_FLAG,
	readBoundedChunks,
	readBoundedFile,
	readBoundedFileSync,
} from './bounded-file-read.js'
import { findsWhenIgnoredToo, ripgrepMatchingFiles, withWalkFallback } from './ripgrep-search.js'
import {
	RIPGREP_CAPPED_NOTICE,
	RipgrepUnavailableError,
	bundledRipgrep,
	ripgrepFallbackNotice,
} from './ripgrep.js'
import {
	MAX_FILES_SEARCHED,
	SEARCH_BUDGET_MS,
	SEARCH_TOOL_TIMEOUT_MS,
	hostDisplayPath,
	ignoredHint,
	ignoredMatchHint,
	isEntryLimit,
	isReadDenied,
	missingSearchRoot,
	openSearchBudget,
	plural,
	readAhead,
	stoppedNotice,
} from './search-support.js'

/** A remote read has no signal parameter; stop consuming it when the turn ends. */
async function readWithSignal(read: () => Promise<Buffer>, signal?: AbortSignal): Promise<Buffer> {
	signal?.throwIfAborted()
	if (!signal) return await read()
	let dispose: (() => void) | undefined
	try {
		const cancelled = new Promise<never>((_, reject) => {
			dispose = subscribeToAbort(signal, () => reject(signal.reason))
		})
		// Promise.race observes any late rejection. A late buffer is never searched.
		return await Promise.race([
			Promise.resolve().then(() => {
				signal.throwIfAborted()
				return read()
			}),
			cancelled,
		])
	} finally {
		dispose?.()
	}
}

/** Longest the local read loop holds the event loop before it yields. */
const READ_SLICE_MS = 8

/**
 * Largest file the local reader reads synchronously, by the size on the open
 * handle. One synchronous read of a file is one uninterrupted block, which on a
 * slow mount can last tens of milliseconds; a larger file is read through the
 * asynchronous bounded read instead, which lets the event loop run between
 * chunks.
 */
export const LOCAL_SYNC_READ_MAX_BYTES = 64 * 1024

/**
 * Reads files of a local search root. Each directory is resolved to its real
 * path once and checked against the real root once; a file is then one open
 * (links refused at the last component), fstat, read and close, all
 * synchronous, with a yield to the event loop every few milliseconds. That is
 * the same containment decision as resolving every file, because the walk
 * lists only regular files in real directories and the open refuses a file
 * that has become a link. Not used for a sandbox, nor where the platform cannot
 * refuse links.
 */
function createLocalReader(root: string, signal: AbortSignal | undefined) {
	const scratch = Buffer.allocUnsafe(64 * 1024)
	const rootRealPromise = canonicalize(resolve(root))
	const directories = new Map<string, Promise<string>>()
	let sliceStart = performance.now()
	const realDirectory = (directory: string): Promise<string> => {
		let known = directories.get(directory)
		if (!known) {
			known = canonicalize(directory)
			directories.set(directory, known)
		}
		return known
	}
	let rootReal: string | undefined
	return {
		async read(
			filePath: string,
			cap: number = MAX_FILE_SIZE,
		): Promise<{ buffer: Buffer | 'too-large' | 'gone'; contained: string }> {
			if (performance.now() - sliceStart > READ_SLICE_MS) {
				await new Promise<void>((done) => setImmediate(done))
				sliceStart = performance.now()
			}
			signal?.throwIfAborted()
			const directory = dirname(filePath)
			const real = await realDirectory(directory)
			rootReal ??= await rootRealPromise
			const contained =
				real === directory ? filePath : join(real, filePath.slice(directory.length + 1))
			if (!(contained.startsWith(rootReal + sep) || contained === rootReal)) {
				const rel = relative(rootReal, contained)
				if (rel.startsWith('..') || isAbsolute(rel)) {
					throw new Error('Path escapes the working directory through a link.')
				}
			}
			signal?.throwIfAborted()
			try {
				const read = readBoundedFileSync(contained, cap, scratch, LOCAL_SYNC_READ_MAX_BYTES)
				if (read !== 'large') return { buffer: read, contained }
				// The handle that measured the file is closed; the asynchronous read opens it
				// again with the same flags (links refused) and repeats every check.
				const large = await readBoundedFile(contained, cap, signal, undefined, REFUSE_LINK_FLAG)
				sliceStart = performance.now()
				return { buffer: large, contained }
			} catch (error) {
				// Gone since the walk listed it: absent, as a walk that ran later would find it.
				const code = (error as NodeJS.ErrnoException).code
				if (code === 'ENOENT' || code === 'ENOTDIR') return { buffer: 'gone', contained }
				throw error
			}
		},
	}
}

/** A walked path that is already inside `root` in normal form, or null when it needs the full check. */
const PLAIN_TAIL = /(^|\/)\.{1,2}(\/|$)|\/\/|\/$/

/**
 * The fast form of what `resolveWithin` and the display path compute for the
 * walk's own entries on a POSIX host: a path the walk built under `root` is
 * already normal, so it is returned as it is and its display name is a
 * prefix plus the tail. Anything else, and every other platform, takes the
 * full computation.
 */
function createWalkedPaths(root: string, lexicalRoot: string, workingDirectory: string) {
	if (sep !== '/') return undefined
	const prefix = root === '/' ? '/' : `${root}/`
	const rootRel = relative(workingDirectory, lexicalRoot)
	const display = rootRel.startsWith('..') || isAbsolute(rootRel) ? undefined : rootRel
	return {
		within(path: string): string {
			if (path.startsWith(prefix) && path.length > prefix.length) {
				if (!PLAIN_TAIL.test(path.slice(prefix.length))) return path
			}
			return resolveWithin(root, path)
		},
		displayName(path: string): string | undefined {
			if (display === undefined || !path.startsWith(prefix) || path.length === prefix.length) {
				return undefined
			}
			const tail = path.slice(prefix.length)
			if (PLAIN_TAIL.test(tail)) return undefined
			return display === '' ? tail : `${display}/${tail}`
		},
	}
}

function relativeInclude(include: string, root: string, sandboxed: boolean): string {
	let pattern = sandboxed ? include : include.split(sep).join('/')
	if (pattern.split('/').includes('..'))
		throw new Error('Include pattern escapes the search directory')
	if (sandboxed ? pattern.startsWith('/') : isAbsolute(include)) {
		const absolute = sandboxed ? resolveWithinPosix(root, pattern) : resolveWithin(root, include)
		pattern = sandboxed
			? relativePosix(root, absolute)
			: relative(root, absolute).split(sep).join('/')
	}
	while (pattern.startsWith('./')) pattern = pattern.slice(2)
	// Grep's existing unqualified include is recursive: *.ts means **/*.ts.
	return pattern.includes('/') ? pattern : `**/${pattern}`
}

/**
 * The glob after a leading `!`. `/src` there names `src` at the top of the search, as in
 * ripgrep, unless it is a path under the search root itself.
 */
function relativeExclude(glob: string, root: string, sandboxed: boolean): string {
	return glob.startsWith('/') && !`${glob}/`.startsWith(`${root}/`)
		? glob.replace(/^\/+/, '')
		: relativeInclude(glob, root, sandboxed)
}

/** Entries returned when `head_limit` is not given. */
export const DEFAULT_HEAD_LIMIT = 250

/** A matching or context line longer than this is replaced by a notice, not printed. */
export const MAX_LINE_COLUMNS = 500

/** File kinds for the `type` argument: extensions (without the dot) and exact file names. */
const FILE_TYPES: Record<string, { ext: string[]; names?: string[] }> = {
	js: { ext: ['js', 'jsx', 'mjs', 'cjs'] },
	ts: { ext: ['ts', 'tsx', 'mts', 'cts'] },
	py: { ext: ['py', 'pyi'] },
	rust: { ext: ['rs'] },
	go: { ext: ['go'] },
	java: { ext: ['java'] },
	kotlin: { ext: ['kt', 'kts'] },
	swift: { ext: ['swift'] },
	c: { ext: ['c', 'h'] },
	cpp: { ext: ['cc', 'cpp', 'cxx', 'hpp', 'hh', 'hxx', 'h'] },
	cs: { ext: ['cs'] },
	rb: { ext: ['rb', 'rake', 'gemspec'] },
	php: { ext: ['php'] },
	sh: { ext: ['sh', 'bash', 'zsh'] },
	md: { ext: ['md', 'markdown', 'mdx'] },
	json: { ext: ['json', 'jsonc'] },
	yaml: { ext: ['yml', 'yaml'] },
	toml: { ext: ['toml'] },
	html: { ext: ['html', 'htm'] },
	css: { ext: ['css', 'scss', 'sass', 'less'] },
	sql: { ext: ['sql'] },
	xml: { ext: ['xml'] },
	make: { ext: ['mk', 'mak'], names: ['Makefile', 'makefile', 'GNUmakefile'] },
	docker: { ext: [], names: ['Dockerfile'] },
}
FILE_TYPES.javascript = FILE_TYPES.js as { ext: string[] }
FILE_TYPES.typescript = FILE_TYPES.ts as { ext: string[] }
FILE_TYPES.python = FILE_TYPES.py as { ext: string[] }
FILE_TYPES.rs = FILE_TYPES.rust as { ext: string[] }
FILE_TYPES.markdown = FILE_TYPES.md as { ext: string[] }

function matchesType(path: string, kind: { ext: string[]; names?: string[] }): boolean {
	const name = path.slice(path.lastIndexOf('/') + 1)
	if (kind.names?.includes(name)) return true
	const dot = name.lastIndexOf('.')
	return dot > 0 && kind.ext.includes(name.slice(dot + 1))
}

const inputSchema = z.object({
	pattern: z.string().describe('Regular expression pattern to search for in file contents'),
	path: z
		.string()
		.optional()
		.describe('File or directory to search in. Defaults to the working directory.'),
	include: z
		.string()
		.optional()
		.describe('Glob to filter files: "*.ts", "{src,lib}/**", or "!**/dist/**" to leave out'),
	case_sensitive: z.boolean().default(true).describe('Whether the search is case-sensitive'),
	context_lines: z.coerce
		.number()
		.int()
		.min(0)
		.default(0)
		.describe('Number of lines to show before and after each match'),
	before_context: z.coerce
		.number()
		.int()
		.min(0)
		.optional()
		.describe('Lines before each content match; overrides context_lines for this side.'),
	after_context: z.coerce
		.number()
		.int()
		.min(0)
		.optional()
		.describe('Lines after each content match; overrides context_lines for this side.'),
	only_matching: z
		.boolean()
		.optional()
		.describe(
			'In content mode, print each matched substring instead of the whole line. Ignores context.',
		),
	output_mode: z
		.enum(['files_with_matches', 'content', 'count'])
		.default('files_with_matches')
		.describe(
			'What to return. "files_with_matches" (default): the paths of files that match, newest first. "content": matching lines with file and line number (supports context_lines). "count": the number of matching lines per file.',
		),
	head_limit: z.coerce
		.number()
		.int()
		.min(0)
		.optional()
		.describe(
			`Return at most this many entries (file paths, output lines, or count rows depending on output_mode). Defaults to ${DEFAULT_HEAD_LIMIT}. Pass 0 for no limit; use that sparingly, a large result wastes context.`,
		),
	offset: z.coerce
		.number()
		.int()
		.min(0)
		.default(0)
		.describe('Skip this many entries before applying head_limit, to page through results.'),
	multiline: z
		.boolean()
		.optional()
		.describe(
			'Let a pattern span lines: "." also matches a newline, and "^" and "$" match at line starts and ends. Content mode prints every line a match covers.',
		),
	type: z
		.string()
		.optional()
		.describe(
			'Only search files of this kind, e.g. "js", "ts", "py", "rust", "go", "java", "md". Narrows what include selects.',
		),
	include_hidden: z
		.boolean()
		.optional()
		.describe(
			'Search hidden files and directories (names starting with a dot). Default: true. Version-control directories are always skipped.',
		),
	include_ignored: z
		.boolean()
		.optional()
		.describe(
			'Also search files that .gitignore and .ignore rules exclude, such as build output and dependencies. Default: false.',
		),
	max_results: z.coerce
		.number()
		.int()
		.min(1)
		.optional()
		.describe('Deprecated: use head_limit. Used as head_limit when head_limit is not given.'),
})

/** What the in-process walk reads of a file, and a sandbox: the walk reads every file it meets. */
const MAX_FILE_SIZE = 5 * 1024 * 1024
/**
 * What the reader takes of a host file that was named, or that ripgrep already said holds a match:
 * only the files that matter are read, so a match in a large log or a bundled script is found and
 * shown (long lines are clipped as always).
 */
const LARGE_FILE_SIZE = 64 * 1024 * 1024
const BINARY_CHECK_BYTES = 512

function isBinaryContent(buffer: Buffer): boolean {
	return buffer.subarray(0, BINARY_CHECK_BYTES).includes(0)
}

export const GrepTool = defineTool({
	name: 'grep',
	description: `Searches file contents using a regular expression. By default returns the paths of matching files, newest first; output_mode "content" returns matching lines with file paths, line numbers and optional context lines, and "count" returns the number of matching lines per file. Set multiline for a pattern that spans lines and type (js, py, rust, ...) to search one kind of file. Content and count rows are ordered by file path. Results are paged: head_limit (default 250, 0 for none) and offset. A line over 500 characters is replaced by a notice. Searches hidden files unless include_hidden is false. Skips files that .gitignore and .ignore rules exclude unless include_ignored is set, and files the read rules of the session deny. Says when a result is limited or a search stopped early. Skips symlinks, binary files and files over ${LARGE_FILE_SIZE / 1024 / 1024} MB (${MAX_FILE_SIZE / 1024 / 1024} MB in a sandbox, or in folders without ripgrep), and says which were too large. Choose the narrowest relevant directory. To find files by name, use glob.`,
	inputSchema,
	category: 'analysis',
	// Declared so a path outside the turn's roots can be reviewed before the
	// call runs, rather than refused after. See `ToolDefinition.pathArgument`.
	pathArgument: 'path',
	permissions: ['file_read'],
	readOnly: true,
	destructive: false,
	concurrencySafe: true,

	presentCall(input) {
		if (typeof input.pattern !== 'string') return undefined
		return {
			kind: 'generic',
			label: `Search ${input.pattern} in ${input.path ?? '.'}`,
			presentation: 'activity',
			activity: 'exploration',
			facts: {
				kind: 'search',
				pattern: input.pattern,
				...(input.path !== undefined ? { path: input.path } : {}),
			},
		}
	},
	timeoutMs: SEARCH_TOOL_TIMEOUT_MS,

	async execute(input, context) {
		context.abortSignal?.throwIfAborted()
		const multiline = input.multiline === true
		const flags = `${(input.case_sensitive ?? true) ? 'g' : 'gi'}${multiline ? 'ms' : ''}`
		const fileType = input.type
			? FILE_TYPES[input.type.toLowerCase().replace(/^\./, '')]
			: undefined
		if (input.type && !fileType) {
			return {
				success: false,
				output: '',
				error: `Unknown file type "${input.type}". Known types: ${Object.keys(FILE_TYPES).sort().join(', ')}. Use include for another pattern.`,
			}
		}
		let regex: RegExp
		try {
			regex = new RegExp(input.pattern, flags)
		} catch (err) {
			return {
				success: false,
				output: '',
				error: `Invalid regex pattern: ${err instanceof Error ? err.message : String(err)}. Patterns are JavaScript regular expressions with no inline flags such as (?i); for a case-insensitive search set \`case_sensitive: false\`.`,
			}
		}

		const sandbox = context.sandbox
		if (sandbox) refuseSandboxHomePath(input.path)
		const lexicalRoot = sandbox
			? resolveWithinPosix(sandbox.rootDir, input.path)
			: resolveWithinAny(toolRoots(context), input.path)
		const root = sandbox ? lexicalRoot : await resolveWithinAnyReal(toolRoots(context), input.path)
		if (!sandbox && (await missingSearchRoot(root))) {
			return { success: false, output: '', error: `search path does not exist: ${lexicalRoot}` }
		}
		// A leading `!` leaves files out, as in ripgrep: every file is listed and those are passed over.
		const negated = input.include?.startsWith('!') ? input.include.slice(1) : undefined
		const filePattern = relativeInclude(
			negated === undefined ? (input.include ?? '**/*') : '**/*',
			lexicalRoot,
			sandbox !== undefined,
		)
		const excluded =
			negated === undefined
				? undefined
				: (await import('./search-extras.js')).excludedBy(
						relativeExclude(negated.replace(/\/+$/, ''), lexicalRoot, sandbox !== undefined),
						negated.endsWith('/'),
					)
		const underRoot = (path: string): string =>
			sandbox ? relativePosix(root, path) : relative(root, path).split(sep).join('/')
		const walkSandbox = sandbox?.walkFiles?.bind(sandbox)
		if (sandbox && !walkSandbox) {
			return {
				success: false,
				output: '',
				error:
					'This sandbox does not support bounded file discovery (Sandbox.walkFiles). Update its adapter before searching file contents.',
			}
		}
		const budget = openSearchBudget(context.abortSignal)
		const signal = budget.signal
		let walkEnd: SandboxWalkSummary | undefined
		const options: SandboxWalkFilesOptions = {
			pattern: filePattern,
			signal,
			maxEntries: MAX_FILES_SEARCHED + 1,
			includeHidden: input.include_hidden ?? true,
			respectIgnore: input.include_ignored !== true,
			onSummary: (value) => {
				walkEnd = value
			},
		}
		// A local walk is read ahead so its directory reads overlap with matching; a
		// sandbox's walk is left as the adapter produces it.
		const localWalk = () =>
			readAhead(walkFilesLocally(root, { ...options, withoutSizes: CAN_REFUSE_LINKS }))
		// On the host the bundled ripgrep finds the files that hold a match, and only those are
		// read below; the walk stays for a sandbox and for a machine without the binary.
		const search = {
			pattern: filePattern,
			includeHidden: input.include_hidden ?? true,
			includeIgnored: input.include_ignored === true,
			regexp: input.pattern,
			caseSensitive: input.case_sensitive ?? true,
			multiline,
		}
		let fallbackNotice: string | undefined
		let rgOutputCapped = false
		const noteRipgrepEnd = (end: { outputCapped: boolean }) => {
			if (end.outputCapped) rgOutputCapped = true
		}
		let rgBinary: string | undefined
		let entries: AsyncIterable<SandboxFileEntry>
		const namedFile = !sandbox && !(await isSearchDirectory(root))
		if (walkSandbox) {
			entries = walkSandbox(root, options)
		} else {
			const lookup = bundledRipgrep()
			if (!lookup.found) {
				if (!lookup.disabled) fallbackNotice = ripgrepFallbackNotice(lookup.reason)
			} else if (!namedFile) rgBinary = lookup.path
			entries =
				rgBinary === undefined
					? localWalk()
					: withWalkFallback(
							ripgrepMatchingFiles(search, {
								binary: rgBinary,
								root,
								signal,
								onEnd: noteRipgrepEnd,
							}),
							localWalk,
							(error) => {
								rgBinary = undefined
								// A pattern ripgrep cannot read is searched in process without comment.
								if (error instanceof RipgrepUnavailableError)
									fallbackNotice = ripgrepFallbackNotice(error.message)
							},
						)
		}

		// `execute` is reachable without the schema's defaults.
		const mode = input.output_mode ?? 'files_with_matches'
		// `max_results` predates `head_limit`; it keeps meaning "at most this many".
		const headLimit = input.head_limit ?? input.max_results ?? DEFAULT_HEAD_LIMIT
		const offset = input.offset ?? 0
		const beforeContext = input.before_context ?? input.context_lines ?? 0
		const afterContext = input.after_context ?? input.context_lines ?? 0
		// Content lines in output order. Only content mode uses them as the
		// result; the other modes build from `matchedFiles`.
		let results: string[] = []
		const contentFiles: { relPath: string; lines: string[] }[] = []
		const matchedFiles: { relPath: string; host?: string; count: number }[] = []
		const sample = searchSample()
		// What only some searches do is loaded by the first that does it; see `search-extras.ts`.
		const spans = multiline || input.only_matching ? await import('./search-extras.js') : undefined
		let totalMatches = 0
		let filesSearched = 0
		let filesMatched = 0

		let pageHasMore = false
		let failure: string | undefined
		let unreadableFiles = 0
		let timedOut = false
		let legacyEntryLimit = false
		let fileLimit = false
		let ignoredMatch = false
		const oversized: string[] = []
		// Set when the path given is itself a file that was not read, and why.
		let rootUnread: 'size' | 'binary' | undefined
		const sizeCap = (): number =>
			!sandbox && (namedFile || rgBinary !== undefined) ? LARGE_FILE_SIZE : MAX_FILE_SIZE
		const displayName = (filePath: string): string =>
			sandbox
				? relativePosix(sandbox.rootDir, filePath)
				: (walked?.displayName(filePath) ??
					hostDisplayPath(context.workingDirectory, join(lexicalRoot, relative(root, filePath))))
		const tooLarge = (filePath: string): void => {
			oversized.push(displayName(filePath))
			if (filePath === root) rootUnread = 'size'
		}
		// A file list is ordered newest first and content and count rows by path,
		// so the walk cannot stop at the first page: it reads a generous multiple
		// of it, then sorts and pages.
		// The count includes the offset, so every page the model is told to ask
		// for can be served.
		const filesToCollect =
			headLimit > 0 ? offset + Math.max(headLimit * 4, 1000) : Number.POSITIVE_INFINITY
		let enough = false
		const walked = sandbox
			? undefined
			: createWalkedPaths(root, lexicalRoot, context.workingDirectory)
		const localReader = !sandbox && CAN_REFUSE_LINKS ? createLocalReader(root, signal) : undefined
		try {
			for await (const entry of entries) {
				signal?.throwIfAborted()
				const filePath = sandbox
					? resolveWithinPosix(root, entry.path)
					: (walked?.within(entry.path) ?? resolveWithin(root, entry.path))
				// What the caller left out is never read, so it counts toward neither the limit nor the total.
				if (fileType && !matchesType(entry.path, fileType)) continue
				if (excluded?.(underRoot(filePath))) continue
				if (filesSearched >= MAX_FILES_SEARCHED) {
					fileLimit = true
					break
				}
				filesSearched++
				// Before the size: a file the read rules deny is not named either.
				if (isReadDenied(context, filePath, sandbox?.rootDir)) continue
				const readCap = sizeCap()
				if (entry.size > readCap) {
					tooLarge(filePath)
					continue
				}

				let content: string
				let contained: string | undefined
				try {
					let buffer: Buffer
					if (localReader) {
						const read = await localReader.read(filePath, readCap)
						contained = read.contained
						// Over the cap by the size on the open handle: skipped, not unreadable.
						if (read.buffer === 'too-large') {
							tooLarge(filePath)
							continue
						}
						// Gone since the walk listed it: as if the walk had not listed it.
						if (read.buffer === 'gone') {
							filesSearched--
							continue
						}
						buffer = read.buffer
					} else
						buffer = await readWithSignal(
							() =>
								sandbox
									? readBoundedChunks(
											(offset, length) =>
												sandbox.readFile(filePath, { offset, length, signal: signal }),
											readCap,
											signal,
										)
									: resolveWithinReal(root, filePath).then((path) => {
											contained = path
											return readBoundedFile(path, readCap, signal)
										}),
							signal,
						)
					signal?.throwIfAborted()
					if (buffer.length > readCap) {
						tooLarge(filePath)
						continue
					}
					if (isBinaryContent(buffer)) {
						if (filePath === root) rootUnread = 'binary'
						continue
					}
					content = buffer.toString('utf-8')
				} catch (error) {
					if (signal?.aborted) throw error
					unreadableFiles++
					continue
				}

				const lines = content.split('\n')
				let fileMatches = 0
				const relPath = displayName(filePath)

				results = []
				if (mode === 'content' && input.only_matching && spans) {
					for (const fragment of spans.matchingFragments(content, regex, multiline)) {
						signal?.throwIfAborted()
						if (fileMatches++ === 0) filesMatched++
						totalMatches++
						if (!sandbox) sample.add(relPath, fragment.line, fragment.text)
						results.push(`${relPath}:${fragment.line}:${clipLine(fragment.text, 'matching')}`)
						if (headLimit > 0 && results.length >= offset + headLimit) {
							pageHasMore = true
							break
						}
					}
					if (results.length > 0) contentFiles.push({ relPath, lines: results })
					if (contentFiles.length >= filesToCollect) {
						enough = true
						break
					}
					continue
				}

				// Each hit is the first and last line (0-based) a match covers.
				const hits =
					multiline && spans ? spans.multilineHits(content, regex) : lineHits(lines, regex, context)
				// Count mode reports matching lines, so a line covered twice counts once.
				const countedLines = new Set<number>()
				for (const [first, last] of hits) {
					signal?.throwIfAborted()
					if (fileMatches === 0) filesMatched++
					fileMatches++
					totalMatches++
					if (!sandbox) sample.add(relPath, first + 1, lines[first]?.replace(/\r$/, ''))
					// A file list only needs to know that the file matches.
					if (mode === 'files_with_matches') break
					if (mode === 'count') {
						for (let j = first; j <= last; j++) countedLines.add(j)
						continue
					}

					const before = Math.max(0, first - beforeContext)
					const after = Math.min(lines.length - 1, last + afterContext)
					if ((beforeContext > 0 || afterContext > 0) && results.length > 0) results.push('--')
					for (let j = before; j <= after; j++) {
						if (headLimit > 0 && results.length >= offset + headLimit) break
						const hit = j >= first && j <= last
						const prefix = hit ? ':' : '-'
						results.push(
							`${relPath}${prefix}${j + 1}${prefix}${clipLine(lines[j] ?? '', hit ? 'matching' : 'context')}`,
						)
					}

					// A full page ends the search: another file is not read just to
					// prove there is more, so a page that is exactly full is reported
					// as possibly continuing.
					if (headLimit > 0 && results.length >= offset + headLimit) {
						pageHasMore = true
						break
					}
				}
				if (mode === 'count' && fileMatches > 0) fileMatches = countedLines.size

				if (fileMatches > 0 && mode !== 'content') {
					matchedFiles.push({
						relPath,
						...(contained !== undefined ? { host: contained } : {}),
						count: fileMatches,
					})
				}
				if (mode === 'content' && results.length > 0) {
					contentFiles.push({ relPath, lines: results })
					if (contentFiles.length >= filesToCollect) {
						enough = true
						break
					}
				}
				if (mode === 'files_with_matches' && matchedFiles.length >= filesToCollect) {
					enough = true
					break
				}
			}
			// Nothing found: say so when the rules that skip files are what hid a match.
			if (rgBinary !== undefined && totalMatches === 0 && !search.includeIgnored && offset === 0) {
				// A match in a file the search would not read anyway was not hidden by an ignore rule.
				const { searchable } = await import('./search-extras.js')
				ignoredMatch = await findsWhenIgnoredToo(
					ripgrepMatchingFiles(
						{ ...search, includeIgnored: true },
						{ binary: rgBinary, root, signal },
					),
					signal,
					async (entry) =>
						!(fileType && !matchesType(entry.path, fileType)) &&
						!excluded?.(underRoot(entry.path)) &&
						!isReadDenied(context, entry.path, undefined) &&
						(await searchable(entry.path, LARGE_FILE_SIZE, BINARY_CHECK_BYTES)),
				)
			}
		} catch (error) {
			// A caller's cancellation is reported with the matches already found:
			// grep-search-scope.test.ts pins that, so a cancelled search keeps what it read.
			if (budget.expired()) timedOut = true
			else if (isEntryLimit(error)) legacyEntryLimit = true
			else
				failure = (error instanceof Error ? error.message : String(error)) || 'File search failed.'
		} finally {
			budget.close()
		}
		const endState = walkEnd as SandboxWalkSummary | undefined
		const entryLimit = endState?.stopped === 'entry-limit' || legacyEntryLimit
		const stoppedEarly = timedOut || entryLimit || fileLimit
		if (timedOut && totalMatches === 0 && failure === undefined) {
			return {
				success: false,
				output: '',
				error: `Search timed out after ${SEARCH_BUDGET_MS / 1000} seconds with no matches. Try a more specific path or pattern.`,
			}
		}
		const truncated = stoppedEarly || pageHasMore || enough || failure !== undefined

		// Entries as the model will page through them.
		let entriesOut: string[]
		if (mode === 'content') {
			// By file path, so a page asked for later is the same on every run:
			// the walk's own order is whatever the file system lists.
			entriesOut = []
			for (const file of [...contentFiles].sort((a, b) => byPath(a.relPath, b.relPath))) {
				if ((beforeContext > 0 || afterContext > 0) && entriesOut.length > 0) entriesOut.push('--')
				entriesOut.push(...file.lines)
			}
		} else if (mode === 'count') {
			entriesOut = [...matchedFiles]
				.sort((a, b) => byPath(a.relPath, b.relPath))
				.map((f) => `${f.relPath}:${f.count}`)
		} else {
			entriesOut = (await sortByNewest(matchedFiles)).map((f) => f.relPath)
		}
		const total = entriesOut.length
		const page =
			headLimit === 0 ? entriesOut.slice(offset) : entriesOut.slice(offset, offset + headLimit)
		// Reported only when it did something, like a `| head`: a limit that cut
		// nothing off is not news.
		const moreRemain = headLimit > 0 && (pageHasMore || enough || total - offset > headLimit)
		const paging = [
			...(moreRemain ? [`limit: ${headLimit}`] : []),
			...(offset > 0 ? [`offset: ${offset}`] : []),
		].join(', ')

		let body: string
		let summary: string | undefined
		if (page.length === 0 && rootUnread === undefined) {
			body = ''
			summary =
				offset > 0 && total > 0
					? 'No entries at this offset.'
					: stoppedEarly || failure !== undefined || unreadableFiles > 0 || oversized.length > 0
						? `No matches found in the files searched for pattern "${input.pattern}"`
						: `No matches found for pattern "${input.pattern}"`
			if ((endState?.ignoredDirectories ?? 0) > 0 && offset === 0) {
				summary = `${summary}\n${ignoredHint(endState?.ignoredDirectories ?? 0)}`
			} else if (ignoredMatch) {
				summary = `${summary}\n${ignoredMatchHint()}`
			}
			// An empty result a line break in the pattern forced is not evidence that
			// the text is absent, so the pattern is named rather than left to read so.
			const breakHint =
				totalMatches === 0
					? (await import('./search-extras.js')).lineBreakHint(input.pattern, multiline)
					: undefined
			if (breakHint !== undefined) summary = `${summary}\n${breakHint}`
		} else if (page.length === 0) {
			body = ''
		} else if (mode === 'files_with_matches') {
			body = `Found ${page.length} ${page.length === 1 ? 'file' : 'files'}${paging ? ` (${paging})` : ''}\n${page.join('\n')}`
		} else if (mode === 'count') {
			body = page.join('\n')
			summary = `Found ${totalMatches} total ${totalMatches === 1 ? 'match' : 'matches'} across ${filesMatched} ${filesMatched === 1 ? 'file' : 'files'}${paging ? ` (${paging})` : ''}. ${filesSearched} files searched.`
		} else {
			body = page.join('\n')
			summary = `Found ${totalMatches} match(es) in ${filesMatched} file(s) (${filesSearched} files searched)${offset > 0 ? ` from offset ${offset}` : ''}`
		}
		const notices = [
			...(moreRemain
				? [
						`[More results are available: pass offset: ${offset + headLimit} to continue, or narrow the path or pattern.${enough ? ` Files are ordered ${mode === 'files_with_matches' ? 'newest first' : 'by path'} among the first ${filesToCollect.toLocaleString('en-US')} that matched.` : ''}]`,
					]
				: []),
			...(stoppedEarly
				? [stoppedNotice(timedOut ? 'time' : entryLimit ? 'entries' : 'files', endState?.visited)]
				: []),
			...(unreadableFiles > 0
				? [
						`(${plural(unreadableFiles, 'file')} could not be read and ${unreadableFiles === 1 ? 'was' : 'were'} skipped.)`,
					]
				: []),
			...(oversized.length > 0
				? [(await import('./search-extras.js')).oversizedNotice(oversized, sizeCap())]
				: []),
			...(rootUnread === 'binary' ? ['(Not searched: it is a binary file.)'] : []),
			...(failure ? [`[Search incomplete: ${failure}]`] : []),
			...(fallbackNotice ? [fallbackNotice] : []),
			...(rgOutputCapped ? [RIPGREP_CAPPED_NOTICE] : []),
		]
		return {
			success: failure === undefined,
			output: [body, summary, ...notices].filter(Boolean).join('\n\n'),
			data: {
				totalMatches,
				filesSearched,
				filesMatched,
				truncated,
				...(stoppedEarly ? { incomplete: true } : {}),
				mode,
				...(moreRemain ? { appliedLimit: headLimit } : {}),
				...(offset > 0 ? { appliedOffset: offset } : {}),
			},
			facts: {
				kind: 'search',
				pattern: input.pattern,
				...(input.path !== undefined ? { path: input.path } : {}),
				matches: totalMatches,
				...(sample.entries.length ? { sample: sample.entries } : {}),
				filesMatched,
				filesSearched,
				truncated,
				...(moreRemain ? { limited: true } : {}),
				...(stoppedEarly ? { incomplete: true } : {}),
			},
			...(failure ? { error: failure } : {}),
		}
	},
})

/** Whether ripgrep can search this root: a folder, which is what its walk and ignore rules are written for. */
async function isSearchDirectory(root: string): Promise<boolean> {
	try {
		return (await stat(root)).isDirectory()
	} catch {
		return false
	}
}

/** A line past the column cap is not printed: one minified bundle would be the whole result. */
function clipLine(line: string, kind: 'matching' | 'context'): string {
	return line.length > MAX_LINE_COLUMNS ? `[Omitted long ${kind} line]` : line
}

/** Code-unit order, the same on every machine and locale. */
function byPath(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Newest modification first; ties by path. A file that cannot be stat'ed, and
 * every file in a sandbox (which reports no modification time), sorts as
 * oldest, so a sandbox listing is in path order.
 */
async function sortByNewest<T extends { relPath: string; host?: string }>(
	files: readonly T[],
): Promise<T[]> {
	const stamped = await Promise.all(
		files.map(async (file) => {
			if (file.host === undefined) return { file, mtime: 0 }
			try {
				return { file, mtime: (await stat(file.host)).mtimeMs }
			} catch {
				return { file, mtime: 0 }
			}
		}),
	)
	return stamped
		.sort((a, b) => b.mtime - a.mtime || a.file.relPath.localeCompare(b.file.relPath))
		.map((entry) => entry.file)
}

/** One hit per matching line. */
function lineHits(
	lines: readonly string[],
	regex: RegExp,
	context: ToolContext,
): [number, number][] {
	const hits: [number, number][] = []
	for (let i = 0; i < lines.length; i++) {
		// A cancellation is seen within a few hundred lines; per line it cost more than the match.
		if ((i & 255) === 0) context.abortSignal?.throwIfAborted()
		regex.lastIndex = 0
		if (regex.test(lines[i] ?? '')) hits.push([i, i])
	}
	return hits
}
