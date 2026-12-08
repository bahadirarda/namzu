/**
 * Which PowerShell lines only read.
 *
 * A line is read-only when {@link lexPowerShellLine} read all of it and every
 * command on it is one of the vetted readers below, spelled in full, with only
 * the parameters the reader's entry lists, and with paths that are literal and
 * name a place on this computer's own file system. Anything else is not
 * read-only: it asks in the modes that ask and goes to the reviewer in Auto
 * mode.
 *
 * What is refused on purpose, and why:
 *
 * - A parameter abbreviation (`-Rec`, `-Wai`). PowerShell binds any unambiguous
 *   prefix, so accepting one could bind a parameter this list forbids.
 * - `-WhatIf` and `-Confirm` as a reason to trust a command: not every cmdlet
 *   honours them and a preference variable we cannot see can change them.
 * - A command name that is not in the alias table. A profile can define any
 *   alias; profiles are not loaded (`-NoProfile`), but the table stays fixed.
 * - `Get-Module`, `Get-Command`, `Get-Help`, `Get-Member`: they can load a module
 *   from the module path, which runs its code. So can the cmdlets that live in a
 *   module outside the core ones (`Get-NetAdapter`, `Get-NetIPAddress`,
 *   `Get-NetRoute`, `Get-DnsClient`): the first call imports it by name from
 *   `PSModulePath`, which a folder the session can write to may supply.
 * - UNC and device paths, provider paths (`HKLM:`, `Env:`), alternate data
 *   streams, drive-relative paths, `~user`, reserved device names, 8.3 short
 *   names, a trailing dot or space, and wildcards where the reader does not
 *   take them.
 */

import { readdirSync } from 'node:fs'

import {
	type LexedPowerShellCommand,
	type LexedWord,
	type PowerShellEdition,
	lexPowerShellLine,
} from './powershell-lexer.js'
import { isReadOnlyCommandLine } from './readonly-commands.js'

type PositionKind = 'path' | 'value'

interface Cmdlet {
	/** Parameters that take no value. */
	readonly switches: readonly string[]
	/** Parameters that take one value. */
	readonly valued: readonly string[]
	/** The valued parameters whose value is a path. */
	readonly pathParams?: readonly string[]
	/** What each positional word is, in order; later ones are `rest`. */
	readonly positional?: readonly PositionKind[]
	readonly rest?: PositionKind
	/** Whether wildcards are accepted in a path. */
	readonly glob?: boolean
}

const COMPARISONS = [
	'eq',
	'ne',
	'gt',
	'ge',
	'lt',
	'le',
	'like',
	'notlike',
	'match',
	'notmatch',
	'contains',
	'notcontains',
	'in',
	'notin',
	'is',
	'isnot',
	'ceq',
	'cne',
	'cgt',
	'cge',
	'clt',
	'cle',
	'clike',
	'cnotlike',
	'cmatch',
	'cnotmatch',
	'ccontains',
	'cnotcontains',
	'cin',
	'cnotin',
	'ieq',
	'ine',
	'igt',
	'ige',
	'ilt',
	'ile',
	'ilike',
	'inotlike',
	'imatch',
	'inotmatch',
	'icontains',
	'inotcontains',
	'iin',
	'inotin',
]

/** The readers, by canonical lower-case name. */
const CMDLETS: Readonly<Record<string, Cmdlet>> = {
	'get-childitem': {
		switches: ['recurse', 'force', 'file', 'directory', 'hidden', 'readonly', 'system', 'name'],
		valued: ['path', 'literalpath', 'filter', 'include', 'exclude', 'depth', 'attributes'],
		pathParams: ['path', 'literalpath'],
		positional: ['path'],
		glob: true,
	},
	'get-content': {
		switches: ['raw'],
		valued: ['path', 'literalpath', 'totalcount', 'head', 'tail', 'encoding'],
		pathParams: ['path', 'literalpath'],
		positional: ['path'],
	},
	'get-item': {
		switches: ['force'],
		valued: ['path', 'literalpath', 'filter', 'include', 'exclude'],
		pathParams: ['path', 'literalpath'],
		positional: ['path'],
		glob: true,
	},
	'get-itemproperty': {
		switches: [],
		valued: ['path', 'literalpath', 'name'],
		pathParams: ['path', 'literalpath'],
		positional: ['path', 'value'],
	},
	'get-location': { switches: [], valued: [] },
	'set-location': {
		switches: ['passthru'],
		valued: ['path', 'literalpath'],
		pathParams: ['path', 'literalpath'],
		positional: ['path'],
	},
	'test-path': {
		switches: [],
		valued: [
			'path',
			'literalpath',
			'pathtype',
			'filter',
			'include',
			'exclude',
			'olderthan',
			'newerthan',
		],
		pathParams: ['path', 'literalpath'],
		positional: ['path'],
		glob: true,
	},
	'resolve-path': {
		switches: ['relative'],
		valued: ['path', 'literalpath'],
		pathParams: ['path', 'literalpath'],
		positional: ['path'],
		glob: true,
	},
	'convert-path': {
		switches: [],
		valued: ['path', 'literalpath'],
		pathParams: ['path', 'literalpath'],
		positional: ['path'],
	},
	'split-path': {
		switches: [
			'parent',
			'leaf',
			'leafbase',
			'extension',
			'qualifier',
			'noqualifier',
			'isabsolute',
			'resolve',
		],
		valued: ['path', 'literalpath'],
		pathParams: ['path', 'literalpath'],
		positional: ['path'],
	},
	'join-path': {
		switches: ['resolve'],
		valued: ['path', 'childpath', 'additionalchildpath'],
		pathParams: ['path'],
		positional: ['path', 'value'],
		rest: 'value',
	},
	'get-filehash': {
		switches: [],
		valued: ['path', 'literalpath', 'algorithm'],
		pathParams: ['path', 'literalpath'],
		positional: ['path'],
	},
	'select-string': {
		switches: ['simplematch', 'casesensitive', 'list', 'quiet', 'notmatch', 'allmatches'],
		valued: ['pattern', 'path', 'literalpath', 'context', 'encoding', 'include', 'exclude'],
		pathParams: ['path', 'literalpath'],
		positional: ['value', 'path'],
		rest: 'path',
		glob: true,
	},
	'measure-object': {
		switches: [
			'sum',
			'average',
			'maximum',
			'minimum',
			'line',
			'word',
			'character',
			'ignorewhitespace',
			'allstats',
			'standarddeviation',
		],
		valued: ['property'],
		positional: ['value'],
	},
	'select-object': {
		switches: ['unique'],
		valued: ['property', 'first', 'last', 'skip', 'skiplast', 'index', 'expandproperty'],
		positional: ['value'],
	},
	'sort-object': {
		switches: ['descending', 'unique', 'casesensitive'],
		valued: ['property'],
		positional: ['value'],
	},
	'group-object': {
		switches: ['noelement', 'casesensitive'],
		valued: ['property'],
		positional: ['value'],
	},
	'compare-object': {
		switches: ['includeequal', 'excludedifferent', 'passthru', 'casesensitive'],
		valued: ['referenceobject', 'differenceobject', 'property', 'syncwindow'],
		positional: ['value', 'value'],
	},
	'where-object': {
		switches: ['not'],
		valued: ['property', 'value', ...COMPARISONS],
		positional: ['value', 'value'],
	},
	'format-table': {
		switches: ['autosize', 'wrap', 'hidetableheaders'],
		valued: ['property', 'groupby'],
		positional: ['value'],
	},
	'format-list': {
		switches: [],
		valued: ['property', 'groupby'],
		positional: ['value'],
	},
	'format-wide': {
		switches: ['autosize'],
		valued: ['property', 'column', 'groupby'],
		positional: ['value'],
	},
	'out-string': { switches: ['stream'], valued: ['width'] },
	'out-null': { switches: [], valued: [] },
	'convertto-json': { switches: ['compress', 'asarray', 'enumsasstrings'], valued: ['depth'] },
	'convertto-csv': {
		switches: ['notypeinformation'],
		valued: ['delimiter', 'property'],
		positional: ['value'],
	},
	'convertto-html': {
		switches: ['fragment'],
		valued: ['property', 'title', 'as'],
		positional: ['value'],
	},
	'convertto-xml': { switches: ['notypeinformation'], valued: ['depth', 'as'] },
	'convertfrom-json': { switches: ['noenumerate'], valued: ['depth'] },
	'get-date': {
		switches: ['asutc'],
		valued: [
			'date',
			'year',
			'month',
			'day',
			'hour',
			'minute',
			'second',
			'millisecond',
			'format',
			'uformat',
			'displayhint',
		],
		positional: ['value'],
	},
	'get-random': {
		switches: [],
		valued: ['maximum', 'minimum', 'count'],
		positional: ['value'],
	},
	'get-host': { switches: [], valued: [] },
	'get-culture': { switches: [], valued: [] },
	'get-uiculture': { switches: [], valued: [] },
	'get-timezone': {
		switches: ['listavailable'],
		valued: ['name', 'id'],
		positional: ['value'],
	},
	'get-uptime': { switches: ['since'], valued: [] },
	'get-computerinfo': { switches: [], valued: ['property'], positional: ['value'] },
	'get-psdrive': {
		switches: [],
		valued: ['name', 'psprovider', 'scope'],
		positional: ['value'],
	},
	'get-alias': {
		switches: [],
		valued: ['name', 'exclude', 'definition'],
		positional: ['value'],
	},
	'get-process': {
		switches: [],
		valued: ['name', 'id'],
		positional: ['value'],
	},
	'get-service': {
		switches: ['dependentservices', 'requiredservices'],
		valued: ['name', 'displayname', 'include', 'exclude'],
		positional: ['value'],
	},
	'get-history': { switches: [], valued: ['id', 'count'], positional: ['value'] },
	'write-output': { switches: ['noenumerate'], valued: ['inputobject'], rest: 'value' },
	'write-host': {
		switches: ['nonewline'],
		valued: ['object', 'separator', 'foregroundcolor', 'backgroundcolor'],
		rest: 'value',
	},
	'start-sleep': {
		switches: [],
		// `-Duration` is left out: PowerShell 7 reads `-Duration 5` as five days.
		valued: ['seconds', 'milliseconds'],
		positional: ['value'],
	},
}

const WINDOWS_ALIASES: Readonly<Record<string, string>> = {
	ls: 'get-childitem',
	dir: 'get-childitem',
	gci: 'get-childitem',
	cat: 'get-content',
	type: 'get-content',
	gc: 'get-content',
	pwd: 'get-location',
	gl: 'get-location',
	cd: 'set-location',
	chdir: 'set-location',
	sl: 'set-location',
	sls: 'select-string',
	gi: 'get-item',
	gp: 'get-itemproperty',
	measure: 'measure-object',
	select: 'select-object',
	sort: 'sort-object',
	group: 'group-object',
	where: 'where-object',
	'?': 'where-object',
	ft: 'format-table',
	fl: 'format-list',
	fw: 'format-wide',
	echo: 'write-output',
	write: 'write-output',
	sleep: 'start-sleep',
	ps: 'get-process',
	gps: 'get-process',
	gsv: 'get-service',
	gdr: 'get-psdrive',
	gal: 'get-alias',
	h: 'get-history',
	history: 'get-history',
	diff: 'compare-object',
	rvpa: 'resolve-path',
}

/** Cmdlets that pass the objects they get on without making new paths out of them. */
const PIPE_FILTERS = new Set(['where-object', 'sort-object', 'select-object'])

/** Programs read through the same list `bash` uses, with their arguments written as bash words. */
const SHARED_PROGRAMS = new Set(['git', 'gh', 'rg'])

/** Windows programs that only report, with the one argument form each may take. */
const WINDOWS_PROGRAMS: Readonly<Record<string, (args: readonly string[]) => boolean>> = {
	hostname: (args) => args.length === 0,
	whoami: (args) => args.length === 0,
	ipconfig: (args) => args.length === 0 || (args.length === 1 && args[0]?.toLowerCase() === '/all'),
	systeminfo: (args) => args.length === 0,
	tasklist: (args) => args.length === 0,
	arp: (args) => args.length === 1 && args[0]?.toLowerCase() === '-a',
	where: (args) => args.length === 1 && /^[A-Za-z0-9_.*-]+$/u.test(args[0] ?? ''),
}

/** A program name that stands for a file in the working folder first on Windows PowerShell 5.1. */
const CWD_FIRST_EXTENSIONS = ['.exe', '.cmd', '.bat', '.com', '.ps1']

/** The longest wait a read-only line may hold, all its `Start-Sleep` commands together, in milliseconds. */
const MAX_READ_ONLY_SLEEP_MS = 10_000

const RESERVED_DEVICE =
	/^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])$/iu

export interface PowerShellReadOptions {
	readonly edition: PowerShellEdition
	/** The folder the line starts in; needed to vouch for a program name or `git`. */
	readonly directory?: string
	/** Whether this host's aliases (`ls`, `cat`) are PowerShell's. Default: the host is Windows. */
	readonly windows?: boolean
	/** The names of the files in a folder, for the Windows PowerShell 5.1 working-folder-first check. */
	readonly listDirectory?: (directory: string) => readonly string[]
	/** Whether a plugin supplies a program of this name, which then is not the plain program. */
	readonly isPluginProgram?: (name: string) => boolean
}

/** What a path operand may not be, or `undefined`. */
export function powershellPathProblem(raw: string, glob: boolean): string | undefined {
	if (raw === '') return 'an empty path'
	// Either slash starts a network or device path when it is doubled: `\\`, `//`, `/\`, `\/`, and the NT
	// spellings `\??\` and `\\?\`.
	if (/^[\\/][\\/?]/u.test(raw)) return 'a network or device path'
	if (/^~[^\\/]/u.test(raw)) return 'a path in another account'
	if (/^[A-Za-z][A-Za-z0-9_.]+:/u.test(raw)) return 'a provider path'
	if (/^[A-Za-z]:(?![\\/])/u.test(raw)) return 'a drive-relative path'
	const rest = raw.replace(/^[A-Za-z]:/u, '')
	if (rest.includes(':')) return 'an alternate data stream'
	const segments = raw.split(/[\\/]/u)
	for (const segment of segments) {
		if (segment === '' || segment === '.' || segment === '..') continue
		const stem = segment.replace(/^[A-Za-z]:/u, '')
		if (RESERVED_DEVICE.test(stem.replace(/\..*$/u, ''))) return 'a reserved device name'
		if (/~\d/u.test(stem)) return 'a short 8.3 name'
	}
	// Windows drops a trailing dot or space from a name, and a name of dots only (`...`) is no folder:
	// a segment spelled so may stand for another one than the text says, anywhere in the path.
	for (const segment of segments) {
		if (segment !== '.' && segment !== '..' && segment !== '' && /[. ]$/u.test(segment))
			return 'a name that ends with a dot or a space'
	}
	if (!glob && /[*?[\]]/u.test(raw)) return 'a wildcard where this reader takes none'
	return undefined
}

/** The canonical cmdlet a command name stands for, or undefined. */
export function resolveCmdlet(
	name: LexedWord,
	options: Pick<PowerShellReadOptions, 'windows'>,
): string | undefined {
	if (name.kind !== 'bare') return undefined
	if (/[\\/.:]/u.test(name.value)) return undefined
	const lower = name.value.toLowerCase()
	if (CMDLETS[lower] !== undefined) return lower
	const aliased =
		(options.windows ?? process.platform === 'win32') ? WINDOWS_ALIASES[lower] : undefined
	return aliased
}

interface Operands {
	readonly ok: boolean
	readonly paths: readonly { readonly path: string; readonly glob: boolean }[]
	readonly values: readonly string[]
}

/** Split a cmdlet's words into the paths it names and the rest; not ok on any parameter the entry lacks. */
function operandsOf(spec: Cmdlet, words: readonly LexedWord[]): Operands {
	const switches = new Set(spec.switches)
	const valued = new Set(spec.valued)
	const pathParams = new Set(spec.pathParams ?? [])
	const paths: { path: string; glob: boolean }[] = []
	const values: string[] = []
	// Unnamed words fill the parameters that were not named, in order. `Select-String` is the one
	// reader whose first positional is not a path: with `-Pattern` named, its first unnamed word is
	// a file, so a word is read as a path whenever the pattern did not take the first place.
	const named = new Set(
		words.flatMap((word) => (word.kind === 'parameter' ? [word.value.slice(1).toLowerCase()] : [])),
	)
	const positional: readonly PositionKind[] =
		spec.positional?.[0] === 'value' && spec.rest === 'path' && named.has('pattern')
			? []
			: (spec.positional ?? [])
	let position = 0
	for (let i = 1; i < words.length; i++) {
		const word = words[i] as LexedWord
		// `--` ends the parameters: what follows binds by position, which this table does not model.
		if (word.kind === 'bare' && word.value === '--') return { ok: false, paths, values }
		if (word.kind === 'parameter') {
			const name = word.value.slice(1).toLowerCase()
			if (switches.has(name)) continue
			if (!valued.has(name)) return { ok: false, paths, values }
			const next = words[i + 1]
			if (next === undefined || next.kind === 'parameter') return { ok: false, paths, values }
			i++
			if (pathParams.has(name)) paths.push({ path: next.value, glob: spec.glob === true })
			else values.push(next.value)
			continue
		}
		const kind = positional[position] ?? spec.rest ?? undefined
		if (kind === undefined) return { ok: false, paths, values }
		position++
		if (kind === 'path') paths.push({ path: word.value, glob: spec.glob === true })
		else values.push(word.value)
	}
	return { ok: true, paths, values }
}

function sleepMilliseconds(
	name: string,
	values: readonly string[],
	words: readonly LexedWord[],
): number | undefined {
	void name
	// A `-Milliseconds` value counts as milliseconds, anything else as seconds.
	const asMilliseconds = words.some(
		(word) => word.kind === 'parameter' && word.value.toLowerCase() === '-milliseconds',
	)
	const raw = values[0]
	// One value only: a second one (`-Seconds 1 -Milliseconds 99999`) is a parameter-set error or a longer wait.
	if (values.length !== 1 || raw === undefined || !/^\d+$/u.test(raw)) return undefined
	return asMilliseconds ? Number(raw) : Number(raw) * 1000
}

function posixQuote(text: string): string {
	return `'${text.replace(/'/gu, `'\\''`)}'`
}

function directoryHasProgram(
	directory: string,
	name: string,
	list: (directory: string) => readonly string[],
): boolean {
	let entries: readonly string[]
	try {
		entries = list(directory)
	} catch {
		// A folder that cannot be read cannot be vouched for.
		return true
	}
	const lower = name.toLowerCase()
	const stems = new Set(CWD_FIRST_EXTENSIONS.map((extension) => `${lower}${extension}`))
	return entries.some((entry) => stems.has(entry.toLowerCase()))
}

function commandIsReadOnly(
	command: LexedPowerShellCommand,
	options: PowerShellReadOptions,
): {
	readonly readOnly: boolean
	readonly program?: string
	readonly cmdlet?: string
	readonly sleepMs?: number
} {
	const first = command.words[0]
	if (first === undefined) return { readOnly: true }
	const cmdlet = resolveCmdlet(first, options)
	if (cmdlet !== undefined) {
		const spec = CMDLETS[cmdlet] as Cmdlet
		const found = operandsOf(spec, command.words)
		if (!found.ok) return { readOnly: false, cmdlet }
		for (const operand of found.paths) {
			if (powershellPathProblem(operand.path, operand.glob) !== undefined)
				return { readOnly: false, cmdlet }
		}
		if (cmdlet === 'start-sleep') {
			const ms = sleepMilliseconds(cmdlet, found.values, command.words)
			if (ms === undefined || ms > MAX_READ_ONLY_SLEEP_MS) return { readOnly: false, cmdlet }
			return { readOnly: true, cmdlet, sleepMs: ms }
		}
		return { readOnly: true, cmdlet }
	}
	// A program: a bare name, no path, with or without `.exe`.
	if (first.kind !== 'bare' || /[\\/:]/u.test(first.value)) return { readOnly: false }
	const program = first.value.toLowerCase().replace(/\.exe$/u, '')
	const known = SHARED_PROGRAMS.has(program) || WINDOWS_PROGRAMS[program] !== undefined
	if (!known) return { readOnly: false }
	if (options.isPluginProgram?.(program) === true) return { readOnly: false, program }
	// Windows PowerShell 5.1 looks in the working folder before PATH: a file of the same
	// stem there would run in place of the program.
	if (options.edition === '5.1') {
		if (options.directory === undefined) return { readOnly: false, program }
		const list = options.listDirectory ?? ((directory: string) => readdirSync(directory))
		if (directoryHasProgram(options.directory, program, list)) return { readOnly: false, program }
	}
	const args = command.words.slice(1)
	// Windows PowerShell 5.1 (and 7 before 7.3) hands a program an argument with a double quote
	// in it unescaped, so one word can split into several, flags included; and a trailing
	// backslash before the closing quote swallows the next argument.
	if (args.some((word) => word.value.includes('"') || /\\$/u.test(word.value)))
		return { readOnly: false, program }
	if (args.some((word) => word.kind === 'parameter' && word.text.includes(':')))
		return { readOnly: false, program }
	// Windows PowerShell 5.1 (and 7 before 7.3) drops an empty argument, so `git log '' x` is not the
	// command the reader checked.
	if (args.some((word) => word.value === '')) return { readOnly: false, program }
	for (const word of args) {
		// A program's own path arguments get the same refusal as a cmdlet's, quoted or not.
		if (/^[\\/][\\/?]/u.test(word.value) || /^-[^=]*=[\\/][\\/?]/u.test(word.value))
			return { readOnly: false, program }
	}
	const check = WINDOWS_PROGRAMS[program]
	if (check !== undefined) {
		return { readOnly: check(args.map((word) => word.value)), program }
	}
	const line = [program, ...args.map((word) => posixQuote(word.value))].join(' ')
	return {
		readOnly: isReadOnlyCommandLine(
			line,
			'bash',
			options.directory === undefined ? {} : { directory: options.directory },
		),
		program,
	}
}

/**
 * Whether `line` only reads. False for anything not read in full, and for any
 * command, parameter or path this module does not vouch for.
 */
export function isReadOnlyPowerShellLine(line: string, options: PowerShellReadOptions): boolean {
	if (line.trim() === '') return false
	const lexed = lexPowerShellLine(line, { edition: options.edition })
	if (!lexed.complete || lexed.opaque || lexed.commands.length === 0) return false
	let runsCd = false
	let runsGit = false
	let runsProgram = false
	let sleptMs = 0
	// Whether everything piped into the command at hand came from a lister of this computer's
	// own files (and filters of it): only then may a path cmdlet take its path from the pipeline.
	let pipeIsClean = true
	let lastPipeline = -1
	for (const command of lexed.commands) {
		if (command.pipeline !== lastPipeline) {
			lastPipeline = command.pipeline
			pipeIsClean = true
		}
		const verdict = commandIsReadOnly(command, options)
		if (!verdict.readOnly) return false
		const spec = verdict.cmdlet === undefined ? undefined : CMDLETS[verdict.cmdlet]
		// `'\\\\server\\share' | Get-Content` names a path through the pipeline, past the path check.
		if (
			command.position > 0 &&
			spec?.pathParams !== undefined &&
			verdict.cmdlet !== 'select-string' &&
			!pipeIsClean
		)
			return false
		if (command.position === 0) {
			pipeIsClean = verdict.cmdlet === 'get-childitem' || verdict.cmdlet === 'get-item'
		} else if (!(verdict.cmdlet !== undefined && PIPE_FILTERS.has(verdict.cmdlet))) {
			pipeIsClean = false
		}
		// `-ExpandProperty` turns an object into one of its properties (`LinkTarget`, `Target`): a string
		// that can name any path, handed on to the next reader.
		if (
			verdict.cmdlet === 'select-object' &&
			command.words.some(
				(word) => word.kind === 'parameter' && word.value.toLowerCase() === '-expandproperty',
			)
		)
			pipeIsClean = false
		sleptMs += verdict.sleepMs ?? 0
		if (sleptMs > MAX_READ_ONLY_SLEEP_MS) return false
		if (verdict.program !== undefined) runsProgram = true
		if (verdict.cmdlet === 'set-location') runsCd = true
		if (verdict.program === 'git' || verdict.program === 'gh') runsGit = true
	}
	// A folder change and git on one line: the folder may be a planted repository.
	if (runsCd && runsGit) return false
	// Windows PowerShell 5.1 looks in the working folder before PATH, and the folder a `cd` moved to
	// was not listed.
	if (runsCd && runsProgram && options.edition === '5.1') return false
	return true
}

/**
 * The path operands of the commands a line holds that are in this module's
 * table, as written, for the checks that compare them with the session's
 * folders. Best effort and one-sided: an operand it does not recognise is not
 * listed, and a line it cannot read yields none.
 */
export function powershellPathOperands(
	line: string,
	options: Pick<PowerShellReadOptions, 'edition' | 'windows'>,
): readonly string[] {
	const lexed = lexPowerShellLine(line, { edition: options.edition })
	const found: string[] = []
	// A line the lexer did not read in full (a variable, a group, a script block) is read word by word
	// as well: a path named in it is as much a path as one on a line that was read.
	if (!lexed.complete || lexed.opaque) found.push(...looseSpelledPaths(line))
	for (const command of lexed.commands) {
		const first = command.words[0]
		if (first === undefined) continue
		const cmdlet = resolveCmdlet(first, options)
		if (cmdlet !== undefined) {
			const operands = operandsOf(CMDLETS[cmdlet] as Cmdlet, command.words)
			for (const operand of operands.paths) found.push(operand.path)
			continue
		}
		// A program, or a command the table does not hold: every word that is spelled like a path, the
		// program's own name included (`..\..\tool.exe`), and the value of `--git-dir=<path>`.
		for (const word of command.words) {
			if (word.kind === 'parameter') continue
			const value =
				word.kind === 'bare' && word.value.startsWith('-')
					? word.value.slice(word.value.indexOf('=') + 1)
					: word.value
			if (word.value.startsWith('-') && !word.value.includes('=')) continue
			if (spelledAsPath(value)) found.push(value)
		}
	}
	return found
}

const URL_LIKE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//u
const REVISION_LIKE = /^[\w.@^~-]{2,}:[^\\/]/u
const PATH_START = /^(?:[A-Za-z]:[\\/]|~|\.\.?(?:[\\/]|$)|[\\/])/u

/** Whether a program's argument names a place on disk, as opposed to a word, a revision or an address. */
function spelledAsPath(value: string): boolean {
	if (value === '' || URL_LIKE.test(value) || REVISION_LIKE.test(value)) return false
	if (/\s/u.test(value) && !PATH_START.test(value)) return false
	return (
		PATH_START.test(value) ||
		/[\\/]/u.test(value) ||
		/^[A-Za-z]:/u.test(value) ||
		value.split(/[\\/]/u).includes('..')
	)
}

/**
 * The words of a line that was not read in full that name a place: a word spelled like a path, and a
 * word that starts with a variable and carries on as a path (`$env:TEMP\x`, `"$HOME/.ssh/config"`), which
 * is kept with its `$` so the caller knows it cannot say where it leads. Quotes, a leading `-Name:` and
 * grouping characters are taken off.
 */
function looseSpelledPaths(line: string): string[] {
	const found: string[] = []
	for (const raw of line.split(/[\s;|(){}&,=]+/u)) {
		let word = raw.replace(/^["'@`]+|["'`]+$/gu, '')
		word = word.replace(/^-[A-Za-z]+:/u, '')
		if (word === '' || (word.startsWith('-') && !/^-[\\/]/u.test(word))) continue
		if (word.includes('$')) {
			const at = word.indexOf('$')
			if (at === 0) {
				if (/^\$\{?[A-Za-z_][\w:]*\}?[\\/]/u.test(word)) found.push(word)
			} else if (spelledAsPath(word.slice(0, at))) {
				// The part written out before the variable is a place; what the variable adds is not known.
				found.push(word.slice(0, at))
			}
			continue
		}
		if (spelledAsPath(word)) found.push(word)
	}
	return found
}
