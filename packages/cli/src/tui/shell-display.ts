/**
 * A shell command as a person reads it on screen.
 *
 * The model often starts a command with `cd <the working folder> && `, which says nothing the
 * screen has not said: every command already runs there. Leaving it out of the rows and the
 * permission prompt keeps the command itself in view. A `cd` anywhere else is kept, since it
 * changes what the rest of the line does.
 */

import { resolve } from 'node:path'

const LEADING_CD = /^\s*cd\s+(?:--\s+)?("(?:[^"\\]|\\.)*"|'[^']*'|[^\s&;|<>()]+)\s*(?:&&|;)\s*/u

function unquote(word: string): string {
	if (word.startsWith('"') && word.endsWith('"')) return word.slice(1, -1).replace(/\\(.)/gu, '$1')
	if (word.startsWith("'") && word.endsWith("'")) return word.slice(1, -1)
	return word
}

/**
 * `command` without a leading `cd <cwd> &&` (or `;`) when that folder is `cwd` itself. The rest of
 * the line comes back as written; a command that is nothing but the `cd`, or that goes elsewhere,
 * is returned unchanged.
 */
export function withoutCdToCwd(command: string, cwd: string | undefined): string {
	if (cwd === undefined) return command
	const match = LEADING_CD.exec(command)
	if (!match) return command
	const rest = command.slice(match[0].length)
	if (rest.trim().length === 0) return command
	const target = unquote(match[1] as string)
	// `~` and variables are the shell's to expand: only a path that can be read as written is compared.
	if (target.startsWith('~') || target.includes('$') || target.includes('`')) return command
	const folder = resolve(cwd)
	return resolve(folder, target) === folder ? rest : command
}

/** Where each top-level word of a command starts and ends: quotes and escapes keep a word whole. */
function words(command: string): Array<{ readonly start: number; readonly end: number }> {
	const out: Array<{ start: number; end: number }> = []
	let start = -1
	let quote: '"' | "'" | null = null
	for (let i = 0; i < command.length; i++) {
		const char = command[i] as string
		if (quote) {
			if (char === '\\' && quote === '"') i++
			else if (char === quote) quote = null
			continue
		}
		if (char === ' ') {
			if (start >= 0) out.push({ start, end: i })
			start = -1
			continue
		}
		if (start < 0) start = i
		if (char === '"' || char === "'") quote = char
		else if (char === '\\') i++
	}
	if (start >= 0) out.push({ start, end: command.length })
	return out
}

const OPERATORS = new Set(['&&', '||', '|', ';', '&'])

/**
 * A one-line command cut to `limit` characters at a word of the command, never inside a quoted
 * string, and never leaving the start of a step it does not show. A command that fits comes back whole;
 * one that does not ends with ` …`, after the last whole word that fits. Only a first word longer
 * than the room is cut inside.
 */
export function fitCommand(command: string, limit: number): string {
	if (command.length <= limit) return command
	const room = Math.max(1, limit - 2)
	const fitting = words(command).filter((word) => word.end <= room)
	// Prefer whole steps: with an operator among the words that fit, the line ends before the last
	// one, so it never shows the start of a step it cuts.
	let operator = fitting.length - 1
	while (
		operator >= 0 &&
		!OPERATORS.has(command.slice(fitting[operator]?.start, fitting[operator]?.end))
	)
		operator--
	if (operator > 0) fitting.length = operator
	const last = fitting.at(-1)
	if (!last) return `${command.slice(0, Math.max(1, limit - 1))}…`
	return `${command.slice(0, last.end)} …`
}

// ---------------------------------------------------------------------------------------------
// A move into another folder, said beside the command instead of in front of it.
// ---------------------------------------------------------------------------------------------

/**
 * `cd <folder> &&`, `cd <folder>;` and the PowerShell `Set-Location <folder>;` at the very start of
 * a line. The folder is one word, quoted or not.
 */
const LEADING_MOVE =
	/^\s*(?:cd|chdir|Set-Location|sl)\s+(?:(?:--|\/d|-Path|-LiteralPath)\s+)?("(?:[^"\\]|\\.)*"|'[^']*'|[^\s&;|<>()]+)\s*(?:&&|;)\s*/iu

/** A command split into the move at its start and what the move is for. */
export interface LeadingMove {
	/** The line without the move, as written. */
	readonly rest: string
	/** Where the move goes, in a form a person reads; absent when the move goes to the folder the call runs in anyway. */
	readonly folder?: string
}

interface Place {
	readonly root: string
	readonly segs: readonly string[]
	readonly fold: boolean
}

function placeOf(path: string, base?: Place): Place | undefined {
	const drive = /^([A-Za-z]:)(?:[\\/]|$)/u.exec(path)
	const unc = path.startsWith('\\\\')
	const absolute = path.startsWith('/') || drive !== null || unc
	let root: string
	let rest: string
	let fold = false
	if (drive) {
		root = (drive[1] as string).toLowerCase()
		rest = path.slice(2)
		fold = true
	} else if (unc) {
		root = '\\\\'
		rest = path.slice(2)
		fold = true
	} else if (path.startsWith('/')) {
		root = '/'
		rest = path
	} else {
		if (!base) return undefined
		root = base.root
		fold = base.fold
		rest = path
	}
	const out: string[] = absolute ? [] : [...(base?.segs ?? [])]
	for (const seg of rest.split(/[\\/]+/u)) {
		if (seg === '' || seg === '.') continue
		if (seg === '..') out.pop()
		else out.push(seg)
	}
	return { root, segs: out, fold }
}

function inside(place: Place, parent: Place): string[] | undefined {
	if (place.root !== parent.root || place.segs.length < parent.segs.length) return undefined
	const same = (a: string, b: string) =>
		parent.fold ? a.toLowerCase() === b.toLowerCase() : a === b
	for (let i = 0; i < parent.segs.length; i++)
		if (!same(place.segs[i] as string, parent.segs[i] as string)) return undefined
	return place.segs.slice(parent.segs.length)
}

function unquoteWord(word: string): string {
	// Inside double quotes only a backslash before a quote, `$`, a backtick or another backslash
	// escapes; in `"C:\Users\me"` the backslashes are the path's own.
	if (word.startsWith('"') && word.endsWith('"'))
		return word.slice(1, -1).replace(/\\(["$`])/gu, '$1')
	if (word.startsWith("'") && word.endsWith("'")) return word.slice(1, -1)
	return word
}

/** Where a folder is, in the fewest words that still say which one: relative to the project, `~`, or its last two names. */
function folderWords(
	target: string,
	where: { readonly cwd?: string | undefined; readonly home?: string | undefined },
): { readonly folder?: string } | undefined {
	let word = target
	const cwd = where.cwd ? placeOf(where.cwd) : undefined
	const home = where.home ? placeOf(where.home) : undefined
	if (word === '~' || word.startsWith('~/') || word.startsWith('~\\')) {
		if (!home) return { folder: word.replace(/\\/gu, '/').replace(/\/+$/u, '') || '~' }
		word = `${where.home}${word.slice(1)}`
	}
	const place = placeOf(word, cwd)
	if (!place) {
		const plain = word
			.replace(/\\/gu, '/')
			.replace(/^(?:\.\/)+/u, '')
			.replace(/\/+$/u, '')
		return plain === '' || plain === '.' ? {} : { folder: plain }
	}
	if (cwd) {
		const below = inside(place, cwd)
		if (below) return below.length === 0 ? {} : { folder: below.join('/') }
	}
	if (home) {
		const below = inside(place, home)
		if (below) return { folder: below.length === 0 ? '~' : `~/${below.join('/')}` }
	}
	const names = place.segs
	const drive = place.root === '/' ? '' : place.root.toUpperCase()
	if (names.length === 0) return { folder: `${drive}/` }
	if (names.length <= 2) return { folder: `${drive}/${names.join('/')}` }
	return { folder: `…/${names.slice(-2).join('/')}` }
}

/**
 * The move at the start of `command` (`cd packages/b && …`, `cd ../x; …`, `Set-Location X; …`) split
 * from the rest. Nothing else moves: a bare `cd`, `cd -`, a folder the shell has to work out
 * (`$HOME`, a backtick), a `cd` later in the line, or a line that is only the move comes back
 * `undefined`, and so the line is shown as written. `cwd` is the folder the call runs in and
 * `home` the person's home folder; with them the folder is told relative to the project, or as
 * `~/…`, and a path outside both shows its last two names.
 */
export function leadingMove(
	command: string,
	where: { readonly cwd?: string | undefined; readonly home?: string | undefined } = {},
): LeadingMove | undefined {
	const match = LEADING_MOVE.exec(command)
	if (!match) return undefined
	const rest = command.slice(match[0].length)
	if (rest.trim().length === 0) return undefined
	const target = unquoteWord(match[1] as string).trim()
	if (target === '' || target === '-' || target.includes('$') || target.includes('`'))
		return undefined
	// A name that carries control or direction characters, a line break or a command operator would
	// read as part of the command beside it: such a line is shown as written.
	if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}&;|<>·]/u.test(target)) return undefined
	const words = folderWords(target, where)
	if (!words) return undefined
	return words.folder === undefined ? { rest } : { rest, folder: words.folder }
}

/** The line a row shows: the command, then where it ran when that is not the project folder. */
export function withFolderBeside(rest: string, folder: string | undefined): string {
	return folder === undefined ? rest : `${rest} · in ${folder}`
}
