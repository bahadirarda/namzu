/**
 * File rules read against a shell command line.
 *
 * A rule written under `read` or `edit` names a path. The file tools meet it
 * through their `path` argument; a shell line carries its paths inside one
 * string, so `sed -i ... secret.txt` and `cat .env` reached files the rules
 * were written to protect without ever being compared with them. This reads the
 * paths the line names (the SDK's reading of it, the one the gate itself uses),
 * and meets each with the rule the same way a file call is met:
 *
 * - a write to a path an `edit` or `write` rule names, or a read of a path a
 *   `read` rule names, is what the rule says (denied, or sent for review);
 * - a line whose paths cannot be read before it runs (a variable, a command
 *   substitution, a `cd` to somewhere the reading cannot follow, a glob that
 *   cannot be walked, code passed inline to an interpreter, a pipe of file names
 *   into `xargs`) and that could therefore reach such a path is sent for review,
 *   even when the rule says deny: a person can answer that; the rule cannot;
 * - a recursive search, copy or removal that starts above a named path is the
 *   same question, because it reaches the file without naming it.
 *
 * An allow rule says nothing here: allowing `edit(src/**)` does not allow a
 * shell line, which keeps its own rules. A line is only ever held back by this,
 * never let through, and with no `read` or `edit` rule nothing here runs.
 */

import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, resolve } from 'node:path'
import {
	type AuthorizationRule,
	type ShellPathUse,
	type ShellWord,
	effectiveBashWorkingDirectory,
	lexShellCommandLine,
	readShellLine,
	shellPathAccess,
} from '@namzu/sdk'
import { Minimatch, minimatch } from 'minimatch'
import {
	type PathRuleContext,
	WINDOWS,
	candidatesOf,
	covers,
	expandHome,
	globsOf,
	slashed,
} from './path-rules.js'
import type { PermissionEffect } from './rules.js'

type Verdict = 'hit' | 'maybe'

type DirectoryReading = NonNullable<ShellPathUse['directory']>

/** One path the line names, with how and from where. */
interface Reach {
	readonly path: string
	readonly access: 'read' | 'write'
	readonly via: string
	readonly unresolved: boolean
	readonly directory?: DirectoryReading
	/** A `find` root list the path stands for (`{}`), or `xargs` input. */
	readonly stands?: readonly string[] | 'unknown'
	/** The use reaches everything below `path`, not only `path`. */
	readonly recursive?: boolean
}

/** The shell reading a rule is held against. */
interface LineReading {
	readonly reaches: readonly Reach[]
	/** Why the line cannot be read, when it cannot. */
	readonly opaque: boolean
	/** Folders a link made on this line points into, spelled as written. */
	readonly links: readonly string[]
	/** The folders the line's own `cd`s name, in order, when every one is a plain word. */
	readonly moves: readonly string[]
	/** A `cd` the reading cannot follow (a variable, `-`, `pushd`, `popd`). */
	readonly lostTrack: boolean
}

const EXTRA_READERS = new Set([
	'less',
	'more',
	'bat',
	'batcat',
	'xxd',
	'zcat',
	'gzcat',
	'zless',
	'bzcat',
	'xzcat',
	'view',
	'source',
	'.',
	'tac',
	'nl',
	'readlink',
	'realpath',
	'gzip',
	'bzip2',
	'xz',
	'zstd',
	'shuf',
	'split',
	'csplit',
	'look',
	'join',
	'sum',
	'cksum',
	'b2sum',
	'sha224sum',
	'sha384sum',
	'sha512sum',
	'base32',
])
/** Programs that change every operand (`chmod` and the like take a mode or an owner first). */
const WRITES_OPERANDS = new Set(['unlink', 'shred', 'fallocate', 'sponge', 'mkfifo'])
const WRITES_AFTER_FIRST = new Set(['chmod', 'chown', 'chgrp', 'setfacl', 'chattr'])
/** Programs whose output folder may hold a file the line only names by its folder. */
const FILLS_FOLDER = new Set(['tar', 'unzip', 'rsync', 'curl', 'wget'])
const GIT_TOUCHES_FILES = new Set([
	'checkout',
	'restore',
	'rm',
	'mv',
	'apply',
	'add',
	'stash',
	'clean',
	'reset',
	'switch',
	'pull',
	'merge',
	'rebase',
	'cherry-pick',
	'revert',
	'am',
])
const EDITORS = new Set(['vi', 'vim', 'nvim', 'nano', 'emacs', 'ed', 'ex', 'pico', 'micro', 'code'])
const INTERPRETERS = new Set([
	'python',
	'python3',
	'node',
	'nodejs',
	'deno',
	'bun',
	'perl',
	'ruby',
	'php',
	'lua',
	'Rscript',
	'bash',
	'sh',
	'zsh',
	'dash',
	'ksh',
	'tsx',
	'ts-node',
])
const INLINE_CODE_FLAGS: Readonly<Record<string, RegExp>> = {
	python: /^-[A-Za-z]*c/,
	python3: /^-[A-Za-z]*c/,
	node: /^(?:-[A-Za-z]*[ep]|--eval|--print)$/,
	nodejs: /^(?:-[A-Za-z]*[ep]|--eval|--print)$/,
	deno: /^eval$/,
	bun: /^(?:-e|--eval|-p|--print)$/,
	perl: /^-[A-Za-z]*[eE]/,
	ruby: /^-[A-Za-z]*e/,
	php: /^-[A-Za-z]*r/,
	lua: /^-[A-Za-z]*e/,
	Rscript: /^-e$/,
	tsx: /^(?:-e|--eval|-p|--print)$/,
}
const RECURSIVE_READERS = new Set(['rg', 'ag', 'ack', 'ugrep', 'ug'])
const GREP_FAMILY = new Set(['grep', 'egrep', 'fgrep'])
const RECURSIVE_WRITERS = new Set(['rm', 'mv', 'cp', 'rsync', 'chmod', 'chown', 'chgrp', 'unzip'])
const GLOB_CAP = 20_000
/** The session's scratch folder, which a line may name by this variable. */
const SCRATCH_WORD_START = /^\$(?:\{NAMZU_SCRATCH\}|NAMZU_SCRATCH)(?:\/|$)/
/** A path below the scratch folder by its plain name: no `..`, no other expansion, nothing that climbs out. */
const SCRATCH_WORD = {
	test(value: string): boolean {
		const match = SCRATCH_WORD_START.exec(value)
		if (match === null) return false
		const rest = value.slice(match[0].length)
		return !/[$`*?[{~\\]/.test(rest) && !rest.split('/').includes('..')
	},
}

function word(value: string): ShellWord {
	return { text: value, value, expands: true, quoted: false, substitutes: true }
}

function isFlag(value: string): boolean {
	return value.startsWith('-') && value !== '-'
}

function hasFlag(args: readonly ShellWord[], short: string, long: readonly string[]): boolean {
	return args.some((arg) => {
		const text = arg.value
		if (text === '--') return false
		if (text.startsWith('--'))
			return long.some((name) => text === name || text.startsWith(`${name}=`))
		return text.startsWith('-') && new RegExp(`^-[A-Za-z]*[${short}]`).test(text)
	})
}

function plainOperands(args: readonly ShellWord[]): ShellWord[] {
	const out: ShellWord[] = []
	let afterDashes = false
	for (const arg of args) {
		if (!afterDashes && arg.value === '--') {
			afterDashes = true
			continue
		}
		if (afterDashes || !isFlag(arg.value)) out.push(arg)
	}
	return out
}

const XARGS_VALUED = new Set(['-I', '-n', '-P', '-d', '-E', '-L', '-s', '-a', '-l', '-i', '-e'])

/** The command an `xargs` line runs on what it reads, with that command's arguments. */
function xargsCommand(args: readonly ShellWord[]): ShellWord[] | undefined {
	for (let i = 0; i < args.length; i += 1) {
		const text = (args[i] as ShellWord).value
		if (!isFlag(text)) return args.slice(i) as ShellWord[]
		if (XARGS_VALUED.has(text)) i += 1
	}
	return undefined
}

function inlineCode(program: string, args: readonly ShellWord[]): boolean {
	if (program === 'awk' || program === 'gawk' || program === 'mawk' || program === 'nawk') {
		return args.some((arg) => /getline|system\s*\(|\|\s*["']|\bclose\s*\(/.test(arg.value))
	}
	if (program === 'sed') {
		return args.some(
			(arg) =>
				!isFlag(arg.value) &&
				(/(?:^|[;{}\n\s\d$/])[rRwWe]\s+\S/.test(arg.value) ||
					/\/[gpiIm0-9]*[wWe]\b/.test(arg.value)),
		)
	}
	const flag = INLINE_CODE_FLAGS[program]
	return flag !== undefined && args.some((arg) => flag.test(arg.value))
}

function readLine(line: string, dialect: string): LineReading {
	if (dialect === 'cmd') return { reaches: [], opaque: true, links: [], moves: [], lostTrack: true }
	const reading = readShellLine(line, dialect === 'bash' ? 'bash' : 'sh')
	const access = shellPathAccess(reading)
	const reaches: Reach[] = access.uses.map((use) => ({
		path: use.path,
		access: use.access,
		via: use.via,
		unresolved: use.unresolved,
		...(use.access === 'write' && FILLS_FOLDER.has(use.via) ? { recursive: true } : {}),
		...(use.directory !== undefined ? { directory: use.directory } : {}),
	}))
	let opaque = !reading.complete
	// A command the reading could not name (`$CMD .env`, a wrapper it cannot unwrap) is a line unread.
	const lexed = lexShellCommandLine(line, { dialect: dialect === 'bash' ? 'bash' : 'sh' })
	const named = lexed.commands.filter((command) => command.words.length > command.assignments)
	if (named.some((command) => (command.words[command.assignments] as ShellWord).expands))
		opaque = true
	if (reading.invocations.length < named.length) opaque = true
	const links: string[] = []
	const moves: string[] = []
	let lostTrack = false
	const moved: { readonly directory?: DirectoryReading } = access.changesDirectory
		? { directory: { unknown: true } }
		: {}
	const findRoots = reading.invocations
		.filter((invocation) => invocation.program === 'find')
		.flatMap((invocation) => {
			const roots: string[] = []
			for (const arg of invocation.args) {
				if (isFlag(arg.value) && !/^-[LHP]+$/.test(arg.value)) break
				if (arg.value === '!' || arg.value === '(') break
				if (!isFlag(arg.value)) roots.push(arg.value)
			}
			return roots.length > 0 ? roots : ['.']
		})
	for (const invocation of reading.invocations) {
		const { program, args } = invocation
		if (program === 'eval') opaque = true
		if (program === 'pushd' || program === 'popd' || program === 'chdir') lostTrack = true
		if (program === 'cd') {
			const targets = args.filter((arg) => !/^-[LPe@]+$/.test(arg.value) && arg.value !== '--')
			const [target, ...more] = targets
			if (
				target === undefined ||
				more.length > 0 ||
				target.value === '-' ||
				(target.expands && /[$`*?[{]/.test(target.value) && !SCRATCH_WORD.test(target.value))
			) {
				lostTrack = true
			} else if (!SCRATCH_WORD.test(target.value)) moves.push(target.value)
		}
		if (program === 'ln') {
			for (const arg of args) if (!isFlag(arg.value) && arg.value !== '') links.push(arg.value)
		}
		if (inlineCode(program, args)) opaque = true
		if (INTERPRETERS.has(program)) {
			const [script] = plainOperands(args)
			const code = INLINE_CODE_FLAGS[program]
			const inline = code !== undefined && args.some((arg) => code.test(arg.value))
			// Code read from the input (`bash <<EOF`, `echo cmd | sh`, `python -`) is a line unread.
			if (!inline && (script === undefined || script.value === '-' || hasFlag(args, 's', []))) {
				opaque = true
			}
			if (!inline && script !== undefined && !/^(?:-c|-)$/.test(script.value)) {
				reaches.push({
					path: script.value,
					access: 'read',
					via: program,
					unresolved: script.expands,
					...moved,
				})
			}
		}
		if (program === 'xargs' || program === 'parallel') {
			const nested = xargsCommand(args)
			if (nested === undefined) continue
			const [head, ...rest] = nested
			const name = (head as ShellWord).value.split('/').pop() ?? ''
			if (INTERPRETERS.has(name) || name === 'env' || name === 'eval') {
				opaque = true
				continue
			}
			const sub = shellPathAccess({
				invocations: [{ program: name, args: [...rest, word('$XARGS')] }],
				redirections: [],
				complete: true,
			})
			for (const use of sub.uses) {
				reaches.push({
					path: use.path,
					access: use.access,
					via: `xargs ${use.via}`,
					unresolved: true,
					stands: use.path === '$XARGS' && findRoots.length > 0 ? findRoots : 'unknown',
				})
			}
			const extra = extraReaches(name, [...rest, word('$XARGS')], moved)
			for (const reach of extra) reaches.push({ ...reach, unresolved: true, stands: 'unknown' })
			continue
		}
		for (const reach of extraReaches(program, args, moved)) reaches.push(reach)
		recursiveReaches(program, args, moved, reaches)
	}
	// `find … -exec CMD {} …` and `-delete`: the command names `{}`, which is each
	// file the search finds, below the search roots.
	for (const reach of reaches) {
		if (reach.path === '{}' || reach.path.endsWith('/{}')) {
			;(reach as { stands?: readonly string[] | 'unknown' }).stands =
				findRoots.length > 0 ? findRoots : 'unknown'
		}
	}
	for (const invocation of reading.invocations) {
		if (invocation.program === 'find' && invocation.args.some((arg) => arg.value === '-delete')) {
			for (const root of findRoots) {
				reaches.push({
					path: root,
					access: 'write',
					via: 'find -delete',
					unresolved: false,
					recursive: true,
					...moved,
				})
			}
		}
	}
	return { reaches, opaque, links, moves, lostTrack }
}

function extraReaches(
	program: string,
	args: readonly ShellWord[],
	moved: { readonly directory?: DirectoryReading },
): Reach[] {
	const out: Reach[] = []
	const push = (target: ShellWord, access: 'read' | 'write', via = program) =>
		out.push({
			path: target.value,
			access,
			via,
			unresolved: target.expands && /[$`]/.test(target.value),
			...moved,
		})
	if (EXTRA_READERS.has(program)) for (const arg of plainOperands(args)) push(arg, 'read')
	if (WRITES_OPERANDS.has(program)) for (const arg of plainOperands(args)) push(arg, 'write')
	if (WRITES_AFTER_FIRST.has(program)) {
		for (const arg of plainOperands(args).slice(1)) push(arg, 'write')
	}
	if (program === 'openssl') {
		args.forEach((arg, i) => {
			const next = args[i + 1]
			if (
				(arg.value === '-in' || arg.value === '-infile' || arg.value === '-inkey') &&
				next !== undefined
			) {
				push(next, 'read')
			}
		})
	}
	if (program === 'xargs') {
		args.forEach((arg, i) => {
			const next = args[i + 1]
			if (arg.value === '-a' && next !== undefined) push(next, 'read')
			if (arg.value.startsWith('--arg-file='))
				push({ ...arg, value: arg.value.slice(11), text: arg.value.slice(11) }, 'read')
		})
	}
	if (GREP_FAMILY.has(program) || program === 'rg') {
		args.forEach((arg, i) => {
			const next = args[i + 1]
			if ((arg.value === '-f' || arg.value === '--file') && next !== undefined) push(next, 'read')
			if (arg.value.startsWith('--file='))
				push({ ...arg, value: arg.value.slice(7), text: arg.value.slice(7) }, 'read')
		})
	}
	if (program === 'git') {
		const sub = plainOperands(args)[0]?.value ?? ''
		const rest = plainOperands(args).slice(1)
		if (GIT_TOUCHES_FILES.has(sub)) {
			const wholeTree =
				rest.length === 0 ||
				[
					'stash',
					'clean',
					'reset',
					'pull',
					'merge',
					'rebase',
					'cherry-pick',
					'revert',
					'am',
					'switch',
				].includes(sub)
			// What the subcommand names it changes; a tree-wide one changes whatever is tracked.
			for (const arg of rest) push(arg, sub === 'add' ? 'read' : 'write')
			if (wholeTree && sub !== 'add' && sub !== 'rm' && sub !== 'mv') {
				out.push({
					path: '.',
					access: 'write',
					via: `git ${sub}`,
					unresolved: false,
					recursive: true,
					...moved,
				})
			}
			if (sub === 'checkout' || sub === 'restore') {
				for (const arg of rest) {
					if (arg.value === '.' || arg.value === ':/') {
						out.push({
							path: '.',
							access: 'write',
							via: `git ${sub}`,
							unresolved: false,
							recursive: true,
							...moved,
						})
					}
				}
			}
		}
	}
	if (EDITORS.has(program)) {
		for (const arg of plainOperands(args)) {
			push(arg, 'write')
			push(arg, 'read')
		}
	}
	if (program === 'dd') {
		for (const arg of args)
			if (arg.value.startsWith('if=')) {
				push({ ...arg, value: arg.value.slice(3), text: arg.value.slice(3) }, 'read')
			}
	}
	if (program === 'awk' || program === 'gawk') {
		const inPlace = args.some(
			(arg, i) =>
				arg.value === '--in-place' ||
				arg.value.startsWith('--in-place=') ||
				(arg.value === '-i' && args[i + 1]?.value.startsWith('inplace') === true) ||
				arg.value === '-iinplace',
		)
		if (inPlace) {
			const files = plainOperands(args).slice(1)
			for (const arg of files) push(arg, 'write')
		}
	}
	if (program === 'tar') {
		const first = args[0]?.value ?? ''
		const old = !first.startsWith('-') && /^[A-Za-z]+$/.test(first) ? first : ''
		const makes =
			old.includes('c') ||
			old.includes('r') ||
			old.includes('u') ||
			hasFlag(args, 'cru', ['--create', '--append', '--update'])
		if (makes) {
			const named = plainOperands(old === '' ? args : args.slice(1))
			for (const arg of named.slice(1)) push(arg, 'read')
		}
	}
	if (program === 'zip') {
		for (const arg of plainOperands(args).slice(1)) push(arg, 'read')
	}
	if (program === 'rsync' || program === 'scp') {
		const operands = plainOperands(args)
		for (const arg of operands.slice(0, -1)) push(arg, 'read')
	}
	if (program === 'curl') {
		args.forEach((arg, i) => {
			const next = args[i + 1]
			if ((arg.value === '-T' || arg.value === '--upload-file') && next !== undefined)
				push(next, 'read')
			const data = /^(?:-d|--data(?:-[a-z]+)?|--json|-F|--form)$/.test(arg.value)
				? next?.value
				: undefined
			const attached = /@([^;]+)/.exec(data ?? '')
			if (next !== undefined && data !== undefined && attached?.[1] !== undefined) {
				push({ ...next, value: attached[1], text: attached[1] }, 'read')
			}
			const glued = /^(?:-d|--data(?:-[a-z]+)?=)(@.+)$/.exec(arg.value)
			if (glued?.[1] !== undefined)
				push({ ...arg, value: glued[1].slice(1), text: glued[1].slice(1) }, 'read')
		})
	}
	if (program === 'sed' || program === 'perl' || program === 'ruby') {
		if (program === 'perl' && !hasFlag(args, 'i', ['--in-place'])) {
			// `perl -ne` / `-pe` read the files they are given.
			if (hasFlag(args, 'np', [])) for (const arg of plainOperands(args).slice(1)) push(arg, 'read')
		}
	}
	return out
}

/** Reaches that cover everything below the folder they name. */
function recursiveReaches(
	program: string,
	args: readonly ShellWord[],
	moved: { readonly directory?: DirectoryReading },
	reaches: Reach[],
): void {
	const operands = plainOperands(args)
	const recursive = (access: 'read' | 'write', targets: readonly ShellWord[]) => {
		for (const target of targets) {
			reaches.push({
				path: target.value,
				access,
				via: `${program} (recursive)`,
				unresolved: target.expands && /[$`]/.test(target.value),
				recursive: true,
				...moved,
			})
		}
	}
	if (GREP_FAMILY.has(program)) {
		if (hasFlag(args, 'rR', ['--recursive', '--dereference-recursive'])) {
			// The first operand is the pattern unless `-e`/`-f` gave it.
			const given = args.some(
				(arg) =>
					/^-[A-Za-z]*[ef]/.test(arg.value) ||
					arg.value.startsWith('--regexp') ||
					arg.value.startsWith('--file'),
			)
			recursive('read', given ? operands : operands.slice(1))
			if ((given ? operands : operands.slice(1)).length === 0) {
				reaches.push({
					path: '.',
					access: 'read',
					via: `${program} (recursive)`,
					unresolved: false,
					recursive: true,
					...moved,
				})
			}
		}
	} else if (RECURSIVE_READERS.has(program)) {
		const files = operands.slice(1)
		if (files.length === 0) {
			reaches.push({
				path: '.',
				access: 'read',
				via: `${program} (recursive)`,
				unresolved: false,
				recursive: true,
				...moved,
			})
		} else recursive('read', files)
	} else if (program === 'diff' && hasFlag(args, 'rR', ['--recursive'])) {
		recursive('read', operands)
	} else if (program === 'ls' && hasFlag(args, 'R', ['--recursive'])) {
		recursive('read', operands.length > 0 ? operands : [word('.')])
	} else if (program === 'tar' || program === 'zip' || program === 'rsync' || program === 'scp') {
		recursive('read', operands)
	} else if (program === 'cp' && hasFlag(args, 'rRa', ['--recursive', '--archive'])) {
		recursive('read', operands.slice(0, -1))
		recursive('write', operands.slice(-1))
	}
	if (program === 'rm' && hasFlag(args, 'rR', ['--recursive'])) recursive('write', operands)
	else if (program === 'mv') recursive('write', operands)
	else if (
		(program === 'chmod' || program === 'chown' || program === 'chgrp') &&
		hasFlag(args, 'R', ['--recursive'])
	) {
		recursive('write', operands.slice(1))
	} else if (program === 'rsync' || program === 'unzip') recursive('write', operands.slice(-1))
	else if (RECURSIVE_WRITERS.has(program) && program === 'cp') {
		// handled above
	}
}

// ---------------------------------------------------------------------------
// meeting a reach with a rule
// ---------------------------------------------------------------------------

function braces(value: string): string[] {
	const open = value.indexOf('{')
	if (open === -1) return [value]
	let depth = 0
	let close = -1
	const commas: number[] = []
	for (let i = open; i < value.length; i += 1) {
		const ch = value[i]
		if (ch === '{') depth += 1
		else if (ch === '}') {
			depth -= 1
			if (depth === 0) {
				close = i
				break
			}
		} else if (ch === ',' && depth === 1) commas.push(i)
	}
	if (close === -1 || commas.length === 0) return [value]
	const parts: string[] = []
	let from = open + 1
	for (const comma of [...commas, close]) {
		parts.push(value.slice(from, comma))
		from = comma + 1
	}
	const head = value.slice(0, open)
	const tail = value.slice(close + 1)
	return parts.flatMap((part) => braces(`${head}${part}${tail}`)).slice(0, 256)
}

function hasMagic(value: string): boolean {
	return /[*?[]/.test(value)
}

function magical(segment: string): boolean {
	return new Minimatch(segment, { dot: true, nonegate: true, nocomment: true }).hasMagic()
}

function unescaped(segment: string): string {
	return segment.replace(/\\(.)/g, '$1')
}

function staticPrefix(glob: string): string {
	const fixed: string[] = []
	for (const segment of glob.split('/')) {
		if (magical(segment) || segment.includes('{')) break
		fixed.push(unescaped(segment))
	}
	return fixed.join('/') || '/'
}

/** Files a glob matches on disk, and whether the walk stopped short. */
function walkGlob(glob: string, dot = false): { found: string[]; truncated: boolean } {
	const prefix = staticPrefix(glob)
	const found: string[] = []
	const deep = glob.includes('**')
	const depth = glob.slice(prefix.length).split('/').filter(Boolean).length
	let seen = 0
	let truncated = false
	const visit = (dir: string, level: number): void => {
		if (truncated) return
		let entries: import('node:fs').Dirent[]
		try {
			entries = readdirSync(dir, { withFileTypes: true })
		} catch {
			return
		}
		for (const entry of entries) {
			seen += 1
			if (seen > GLOB_CAP) {
				truncated = true
				return
			}
			const full = posix.join(dir, entry.name)
			if (minimatch(full, glob, { dot, nonegate: true, nocomment: true, nocase: WINDOWS })) {
				found.push(full)
			}
			if (entry.isDirectory() && (deep || level < depth)) visit(full, level + 1)
		}
	}
	visit(prefix, 1)
	return { found, truncated }
}

interface Scope {
	readonly reads: boolean
	readonly writes: boolean
	/** Programs whose reads count, when the rule names a search tool only. */
	readonly via?: ReadonlySet<string>
}

function scopeOf(tool: string, effect: PermissionEffect): Scope | undefined {
	switch (tool) {
		case 'read':
			return { reads: true, writes: effect === 'deny' }
		case 'edit':
		case 'write':
			return { reads: false, writes: true }
		case 'grep':
			return {
				reads: true,
				writes: false,
				via: new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'ugrep', 'ug']),
			}
		case 'glob':
			return { reads: true, writes: false, via: new Set(['find']) }
		case 'ls':
			return { reads: true, writes: false, via: new Set(['ls']) }
		default:
			return undefined
	}
}

function viaMatches(scope: Scope, via: string): boolean {
	if (scope.via === undefined) return true
	return scope.via.has(via.replace(/^xargs /, '').replace(/ \(recursive\)$/, ''))
}

interface Meeting {
	readonly cwd: string
	readonly home: string
	readonly starts: readonly string[]
	readonly ruleBase: { cwd: string; home: string }
	readonly pattern: string
	readonly links: readonly string[]
	readonly moves: readonly string[]
	readonly lostTrack: boolean
	/** The line leaves `$NAMZU_SCRATCH` alone, so it names the scratch folder, never a file a rule names. */
	readonly scratchHeld: boolean
}

function exposes(globs: readonly string[], root: string): boolean {
	return globs.some(
		(glob) =>
			!covers(glob, root) &&
			minimatch(root, glob, {
				dot: true,
				nocase: WINDOWS,
				nonegate: true,
				nocomment: true,
				partial: true,
			}),
	)
}

/** Whether something a rule names exists below `root` (or the search is too big to tell). */
function namedBelow(globs: readonly string[], root: string): boolean {
	const below = (path: string) => path === root || path.startsWith(root === '/' ? '/' : `${root}/`)
	return globs.some((glob) => {
		if (!magical(glob) && !glob.includes('{')) {
			const path = unescaped(glob)
			return below(path) && existsSync(path)
		}
		const walked = walkGlob(glob, true)
		return walked.truncated || walked.found.some(below)
	})
}

function overlaps(globs: readonly string[], root: string): boolean {
	const base = slashed(resolve(root))
	return (
		exposes(globs, base) ||
		globs.some((glob) => covers(glob, base)) ||
		globs.some((glob) => {
			const prefix = staticPrefix(glob)
			return prefix === base || prefix.startsWith(`${base}/`) || base.startsWith(`${prefix}/`)
		})
	)
}

function meet(reach: Reach, meeting: Meeting): Verdict | undefined {
	const globs = globsOf(meeting.pattern, meeting.ruleBase)
	const { home } = meeting
	// A path that stands for what a search or a pipe hands over: it is the file the
	// rule names only if one of those lies below the roots that search starts from.
	if (reach.stands !== undefined) {
		if (reach.stands === 'unknown') return 'maybe'
		for (const root of reach.stands) {
			for (const start of meeting.starts) {
				const abs = slashed(resolve(start, expandHome(root, home)))
				if (overlaps(globs, abs)) return 'maybe'
			}
		}
		return undefined
	}
	const starts: string[] = [...meeting.starts]
	if (reach.directory !== undefined && 'relative' in reach.directory) {
		for (const start of meeting.starts) starts.push(resolve(start, reach.directory.relative))
	}
	// After a `cd` the reading could not carry into this path, the folders the
	// line's own `cd`s name are every place a relative path may start from.
	if (reach.directory !== undefined && 'unknown' in reach.directory && !meeting.lostTrack) {
		for (const start of meeting.starts) {
			let here = start
			for (const move of meeting.moves) {
				here = resolve(here, expandHome(move, home))
				starts.push(here)
			}
		}
	}
	const spelled = /^\$(?:\{HOME\}|HOME)(?=\/|$)/.test(reach.path)
		? reach.path.replace(/^\$(?:\{HOME\}|HOME)/, '~')
		: reach.path
	if (meeting.scratchHeld && SCRATCH_WORD.test(spelled)) return undefined
	// `~root`, `~+` and `~-` are other folders than the home; `/proc/self/...` is the program's own.
	if (/^~[^/]/.test(spelled) || /^\/proc\/(?:self|thread-self|\d+)\//.test(spelled)) return 'maybe'
	const unresolved = reach.unresolved && spelled === reach.path
	if (unresolved) return 'maybe'
	const relative =
		!spelled.startsWith('/') && !spelled.startsWith('~') && !/^[A-Za-z]:[\\/]/.test(spelled)
	let verdict: Verdict | undefined
	for (const form of braces(spelled)) {
		if (form === '') continue
		for (const start of starts) {
			const base = { cwd: start, home }
			if (hasMagic(form)) {
				const abs = slashed(resolve(start, expandHome(form, home)))
				const walked = walkGlob(abs)
				for (const file of walked.found) {
					const spellings = candidatesOf(file, base)
					if (spellings.some((c) => globs.some((g) => covers(g, c)))) return 'hit'
					if (reach.recursive && spellings.some((c) => exposes(globs, c) && namedBelow(globs, c))) {
						verdict ??= 'maybe'
					}
				}
				if (walked.truncated) verdict ??= 'maybe'
				// A name the rule spells out that the glob would match, whether or not it exists yet.
				for (const glob of globs) {
					if (!magical(glob) && minimatch(unescaped(glob), abs, { dot: false, nonegate: true })) {
						return 'hit'
					}
				}
				continue
			}
			const target = form
			for (const candidate of candidatesOf(target === '' ? '.' : target, base)) {
				if (meeting.links.length > 0 && madeHere(meeting.links, candidate, starts))
					verdict ??= 'maybe'
				if (globs.some((glob) => covers(glob, candidate))) return 'hit'
				if (reach.recursive && exposes(globs, candidate) && namedBelow(globs, candidate))
					verdict ??= 'maybe'
			}
		}
		if (
			relative &&
			reach.directory !== undefined &&
			'unknown' in reach.directory &&
			meeting.lostTrack
		) {
			verdict ??= 'maybe'
		}
	}
	return verdict
}

function madeHere(links: readonly string[], candidate: string, starts: readonly string[]): boolean {
	return links.some((link) =>
		starts.some((start) => {
			const made = slashed(resolve(start, link))
			return candidate === made || candidate.startsWith(`${made}/`)
		}),
	)
}

/** What a rule decides for one call of a shell tool. */
function judge(
	reading: LineReading,
	scope: Scope,
	meeting: Meeting,
): { verdict: Verdict; reach?: Reach } | undefined {
	let weakest: { verdict: Verdict; reach?: Reach } | undefined
	for (const reach of reading.reaches) {
		if (reach.access === 'read' && !scope.reads) continue
		if (reach.access === 'write' && !scope.writes) continue
		if (!viaMatches(scope, reach.via)) continue
		const verdict = meet(reach, meeting)
		if (verdict === 'hit') return { verdict, reach }
		if (verdict === 'maybe' && weakest === undefined) weakest = { verdict, reach }
	}
	if (weakest === undefined && reading.opaque) weakest = { verdict: 'maybe' }
	return weakest
}

export interface ShellPathRules {
	/** Decides `deny` for a line that certainly reaches a denied path. */
	readonly denial?: AuthorizationRule
	/** Decides `review` for a line that may reach a denied or asked path. */
	readonly review?: AuthorizationRule
}

/**
 * The rules that carry one `read`/`edit`/... path rule over to the shell tools.
 * `commandArguments` maps each shell tool to the argument that holds its line.
 */
export function shellPathRules(
	tool: string,
	pattern: string,
	effect: Exclude<PermissionEffect, 'allow'>,
	context: PathRuleContext | undefined,
	commandArguments: ReadonlyMap<string, string>,
): ShellPathRules {
	const scope = scopeOf(tool, effect)
	if (scope === undefined || commandArguments.size === 0) return {}
	const base = {
		cwd: resolve(context?.cwd ?? process.cwd()),
		home: context?.home ?? homedir(),
	}
	const ruleBase = { ...base, cwd: context?.ruleRoot ?? base.cwd }
	const verb = effect === 'deny' ? 'denied' : 'sent for review'

	const evaluate = (call: {
		toolName: string
		toolInput: unknown
		commandDialect?: string
		sessionId?: string
	}): { verdict: Verdict; reach?: Reach } | undefined => {
		const argument = commandArguments.get(call.toolName)
		if (argument === undefined) return undefined
		if (typeof call.toolInput !== 'object' || call.toolInput === null) return undefined
		const input = call.toolInput as Record<string, unknown>
		const line = input[argument]
		if (typeof line !== 'string' || line.trim() === '') return undefined
		const starts = new Set<string>([base.cwd])
		let carried = base.cwd
		try {
			carried = effectiveBashWorkingDirectory(call.sessionId, base.cwd)
		} catch {
			carried = base.cwd
		}
		starts.add(carried)
		if (typeof input.workdir === 'string' && input.workdir !== '') {
			// The call runs in that folder, relative to the session folder, not where the last call ended.
			starts.clear()
			starts.add(resolve(base.cwd, expandHome(input.workdir, base.home)))
		}
		const reading = readLine(line, call.commandDialect ?? 'sh')
		return judge(reading, scope, {
			...base,
			starts: [...starts],
			ruleBase,
			pattern,
			links: reading.links,
			moves: reading.moves,
			lostTrack: reading.lostTrack,
			// A line that makes a link may point one into the scratch folder at a file a rule names.
			scratchHeld:
				reading.links.length === 0 &&
				line.split('NAMZU_SCRATCH').length - 1 ===
					line.split('$NAMZU_SCRATCH').length - 1 + (line.split('${NAMZU_SCRATCH}').length - 1),
		})
	}
	const safely = (call: Parameters<typeof evaluate>[0]) => {
		try {
			return evaluate(call)
		} catch {
			// A line this could not read is a line nobody has checked.
			return commandArguments.has(call.toolName) ? ({ verdict: 'maybe' } as const) : undefined
		}
	}
	const names = [...commandArguments.keys()]
	const describeFor = (found: ReturnType<typeof evaluate>) => {
		if (found === undefined) return `${verb} by a path rule: ${pattern}`
		if (found.verdict === 'hit' && found.reach !== undefined) {
			const what = found.reach.access === 'write' ? 'changes' : 'reads'
			return `${verb}: this command ${what} ${found.reach.path} (through ${found.reach.via}), which the path rule ${tool}(${pattern}) names`
		}
		return `sent for review: this command line could reach a path the rule ${tool}(${pattern}) names, and what it touches cannot be read before it runs; split it into commands that name their files`
	}
	const make = (
		accept: (verdict: Verdict) => boolean,
		decision: 'deny' | 'review',
	): AuthorizationRule => ({
		type: 'predicate',
		description: `${verb} by a path rule for the shell: ${tool}(${pattern})`,
		decide: (call) => {
			if (!names.includes(call.toolName)) return null
			const found = safely(call)
			return found !== undefined && accept(found.verdict) ? decision : null
		},
		describe: (call) => describeFor(safely(call)),
	})
	if (effect === 'deny') {
		return {
			denial: make((verdict) => verdict === 'hit', 'deny'),
			review: make((verdict) => verdict === 'maybe', 'review'),
		}
	}
	return { review: make(() => true, 'review') }
}
