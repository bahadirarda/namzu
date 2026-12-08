/**
 * A `sed -i` that a person is asked about, shown as the change it would make.
 *
 * Everything here is a reading and a calculation, never a run: the command is
 * read with the same shell lexer the gate uses, its script is read by a parser
 * that knows only plain substitutions, and the result is worked out in
 * JavaScript from the text the file holds now. Nothing starts `sed` or any
 * other program, and nothing here decides whether the command may run: what
 * runs, and what is asked, is unchanged.
 *
 * ## What counts as understood
 *
 * One `sed` command, alone on the line, editing in place, whose operands are
 * literal file names and whose script is one or more `s` commands joined by
 * `;` or a newline, each with an ordinary delimiter and the flags `g`, `I`
 * (and `i` for GNU) and a number. Every other shape (addresses, other
 * commands, `-n`, `-f`, `-s` with a count, a glob, a variable, a pipe, a
 * redirection, a `w`, `e` or `p` flag) is declined, and the caller keeps
 * showing the command line alone.
 *
 * A regular expression is translated only where the translation is exact: the
 * POSIX rule "longest match wins" and the JavaScript rule "first match that
 * works wins" agree when an expression has one repeating part, or is
 * anchored at both ends. Alternation, back-references in the pattern, groups
 * that repeat, the GNU word and case-conversion escapes, and a `.` or a
 * bracket over text that is not ASCII (where the answer depends on the
 * locale) are declined.
 *
 * ## BSD and GNU
 *
 * The two disagree about `-i`: GNU takes an optional suffix glued to the flag
 * (`-i.bak`), BSD (macOS) takes the next word as the suffix, empty or not
 * (`-i ''`). The same words therefore mean different things, so the reader
 * follows the dialect of the machine the command runs on; the caller may pass
 * one. A preview that depends on a guess is no preview, so a command that is
 * only valid in the other dialect is simply not understood.
 */

import type { AcpSedEditPreview, AcpSedEditRow } from '../types/acp/index.js'
import { lexShellCommandLine } from './shell-lexer.js'

export type SedDialect = 'gnu' | 'bsd'

/** One `s/…/…/flags` command, with its pattern already translated. */
interface SedSubstitution {
	readonly regex: RegExp
	readonly replacement: readonly (string | number)[]
	readonly global: boolean
	readonly nth: number
	/** The pattern or flags give a different answer on non-ASCII text, depending on the locale. */
	readonly asciiOnly: boolean
}

export interface SedEditPlan {
	/** The files, as the command names them. */
	readonly files: readonly string[]
	readonly commands: readonly SedSubstitution[]
	/** The backup suffix, when the command keeps a copy (`-i.bak`). */
	readonly backupSuffix?: string
	readonly dialect: SedDialect
}

/** The most files one preview covers. */
export const SED_PREVIEW_MAX_FILES = 8
/** The largest file a preview reads. */
export const SED_PREVIEW_MAX_BYTES = 1024 * 1024
/** The most changed lines shown per file; the rest are counted. */
export const SED_PREVIEW_MAX_LINES = 10
/** The longest line a preview works on; a longer one declines it, so a pattern's search cannot stall the host. */
export const SED_PREVIEW_MAX_LINE_CHARS = 10_000
/** The most characters of one line shown. */
const ROW_MAX_CHARS = 240

export function defaultSedDialect(): SedDialect {
	const platform = typeof process === 'undefined' ? 'linux' : process.platform
	return platform === 'darwin' || /bsd$/.test(platform) ? 'bsd' : 'gnu'
}

/** A readable-ASCII script; anything else (a control character, a multibyte letter) is declined. */
const SCRIPT_CHARS = /^[\t\n\x20-\x7e]*$/
/** Delimiters that are not special in either kind of expression and not a word character. */
const DELIMITERS = new Set(['/', ',', '#', ':', '@', '%', '!', '~', '_'])
const SUFFIX = /^[A-Za-z0-9._~-]{1,16}$/
const MAX_REPEAT = 1000

/**
 * Reads a command line as one in-place substitution, or says it is not one.
 * Never throws.
 */
export function parseSedEdit(
	command: string,
	options: { readonly dialect?: SedDialect } = {},
): SedEditPlan | undefined {
	try {
		return read(command, options.dialect ?? defaultSedDialect())
	} catch {
		return undefined
	}
}

function read(command: string, dialect: SedDialect): SedEditPlan | undefined {
	const lexed = lexShellCommandLine(command)
	if (lexed.opaque || !lexed.complete) return undefined
	if (lexed.commands.length !== 1 || lexed.redirections.length > 0) return undefined
	if (lexed.compoundWords.length > 0) return undefined
	const [simple] = lexed.commands
	if (!simple || simple.origin !== 'line' || simple.depth !== 0) return undefined
	if (simple.assignments !== 0 || simple.redirections.length > 0) return undefined
	const [program, ...args] = simple.words
	if (program?.value !== 'sed' || program.expands) return undefined

	let inPlace = false
	let extended = false
	let suffix: string | undefined
	const scripts: string[] = []
	const operands: string[] = []
	let optionsDone = false
	for (let index = 0; index < args.length; index++) {
		const word = args[index]
		if (!word || word.expands) return undefined
		const text = word.value
		if (optionsDone || text === '-' || !text.startsWith('-')) {
			operands.push(text)
			continue
		}
		if (text === '--') {
			optionsDone = true
			continue
		}
		if (text.startsWith('--')) {
			if (dialect !== 'gnu') return undefined
			if (text === '--in-place' || text.startsWith('--in-place=')) {
				inPlace = true
				if (text.length > '--in-place'.length) suffix = text.slice('--in-place='.length)
			} else if (text === '--regexp-extended') extended = true
			else if (text.startsWith('--expression=')) scripts.push(text.slice('--expression='.length))
			else return undefined
			continue
		}
		// A cluster of short flags: `-Ei`, `-i.bak`, `-e`, `-ne` (declined).
		for (let at = 1; at < text.length; at++) {
			const flag = text[at]
			if (flag === 'E' || (flag === 'r' && dialect === 'gnu')) extended = true
			else if (flag === 's' && dialect === 'gnu') {
				// With -i every file is its own stream already.
			} else if (flag === 'i') {
				inPlace = true
				const glued = text.slice(at + 1)
				if (glued !== '') suffix = glued
				else if (dialect === 'bsd') {
					// BSD takes the next word as the suffix, empty or not.
					const next = args[index + 1]
					if (!next || next.expands) return undefined
					suffix = next.value
					index++
				}
				at = text.length
			} else if (flag === 'e') {
				const glued = text.slice(at + 1)
				if (glued !== '') scripts.push(glued)
				else {
					const next = args[index + 1]
					if (!next || next.expands) return undefined
					scripts.push(next.value)
					index++
				}
				at = text.length
			} else return undefined
		}
	}
	if (!inPlace) return undefined
	if (suffix !== undefined && suffix !== '' && !SUFFIX.test(suffix)) return undefined
	if (scripts.length === 0) {
		const script = operands.shift()
		if (script === undefined) return undefined
		scripts.push(script)
	}
	const files = operands
	if (files.length === 0 || files.length > SED_PREVIEW_MAX_FILES) return undefined
	if (files.some((file) => file === '' || file.includes('\0'))) return undefined

	const commands = parseScript(scripts.join('\n'), extended, dialect)
	if (!commands || commands.length === 0) return undefined
	return {
		files,
		commands,
		...(suffix ? { backupSuffix: suffix } : {}),
		dialect,
	}
}

/** The `s` commands of a script, or `undefined` when anything else is in it. */
function parseScript(
	script: string,
	extended: boolean,
	dialect: SedDialect,
): SedSubstitution[] | undefined {
	if (!SCRIPT_CHARS.test(script) || script.length > 4000) return undefined
	const out: SedSubstitution[] = []
	let at = 0
	while (at < script.length) {
		const ch = script[at]
		if (ch === ' ' || ch === '\t' || ch === ';' || ch === '\n') {
			at++
			continue
		}
		if (ch !== 's') return undefined
		const delimiter = script[at + 1]
		if (delimiter === undefined || !DELIMITERS.has(delimiter)) return undefined
		const pattern = section(script, at + 2, delimiter)
		if (!pattern) return undefined
		const replacement = section(script, pattern.next, delimiter)
		if (!replacement) return undefined
		let next = replacement.next
		let flags = ''
		while (next < script.length && /[A-Za-z0-9]/.test(script[next] ?? '')) flags += script[next++]
		// What follows the flags must end the command.
		while (script[next] === ' ' || script[next] === '\t') next++
		if (next < script.length && script[next] !== ';' && script[next] !== '\n') return undefined
		const substitution = substitution_(pattern.text, replacement.text, flags, extended, dialect)
		if (!substitution) return undefined
		out.push(substitution)
		at = next
		if (out.length > 16) return undefined
	}
	return out
}

/** Text up to the next unescaped delimiter: `\<delimiter>` becomes the bare delimiter, other escapes stay. */
function section(
	script: string,
	from: number,
	delimiter: string,
): { text: string; next: number } | undefined {
	let text = ''
	for (let at = from; at < script.length; at++) {
		const ch = script[at] as string
		if (ch === '\n') return undefined
		if (ch === '\\') {
			const following = script[at + 1]
			if (following === undefined || following === '\n') return undefined
			text += following === delimiter ? delimiter : `\\${following}`
			at++
			continue
		}
		if (ch === delimiter) return { text, next: at + 1 }
		text += ch
	}
	return undefined
}

function substitution_(
	pattern: string,
	replacement: string,
	flags: string,
	extended: boolean,
	dialect: SedDialect,
): SedSubstitution | undefined {
	let global = false
	let ignoreCase = false
	let nth = 0
	let digits = ''
	for (const flag of flags) {
		if (flag === 'g' && !global) global = true
		else if (flag === 'I' || (flag === 'i' && dialect === 'gnu')) {
			if (ignoreCase) return undefined
			ignoreCase = true
		} else if (/[0-9]/.test(flag)) digits += flag
		else return undefined
	}
	if (digits !== '') {
		nth = Number(digits)
		if (!Number.isSafeInteger(nth) || nth < 1 || nth > 512 || digits.startsWith('0')) {
			return undefined
		}
	}
	const translated = translate(pattern, extended, dialect)
	if (!translated) return undefined
	const parts = parseReplacement(replacement, translated.groups)
	if (!parts) return undefined
	let regex: RegExp
	try {
		regex = new RegExp(translated.source, `g${ignoreCase ? 'i' : ''}`)
	} catch {
		return undefined
	}
	return {
		regex,
		replacement: parts,
		global,
		nth: nth === 0 ? 1 : nth,
		asciiOnly: translated.asciiOnly || ignoreCase,
	}
}

type Part = string | number

/** The replacement as literal text and group numbers; `0` is the whole match. */
function parseReplacement(text: string, groups: number): Part[] | undefined {
	const parts: Part[] = []
	let literal = ''
	const flush = () => {
		if (literal !== '') parts.push(literal)
		literal = ''
	}
	for (let at = 0; at < text.length; at++) {
		const ch = text[at] as string
		if (ch === '&') {
			flush()
			parts.push(0)
		} else if (ch === '\\') {
			const next = text[++at]
			if (next === undefined) return undefined
			if (/[1-9]/.test(next)) {
				if (Number(next) > groups) return undefined
				flush()
				parts.push(Number(next))
			} else if (/[A-Za-z0-9]/.test(next)) {
				// \n, \t, \U, \L and the rest depend on the dialect.
				return undefined
			} else literal += next
		} else literal += ch
	}
	flush()
	return parts
}

interface Translated {
	readonly source: string
	readonly groups: number
	readonly asciiOnly: boolean
}

const POSIX_CLASSES: Readonly<Record<string, string>> = {
	alpha: 'A-Za-z',
	digit: '0-9',
	alnum: 'A-Za-z0-9',
	upper: 'A-Z',
	lower: 'a-z',
	space: ' \\t\\n\\r\\f\\v',
	blank: ' \\t',
	punct: '!-\\/:-@\\[-`{-~',
	xdigit: '0-9A-Fa-f',
}

const escapeLiteral = (ch: string) => (/[A-Za-z0-9 _,:;<>=!@#%&~"'`-]/.test(ch) ? ch : `\\${ch}`)

/**
 * A POSIX expression as a JavaScript one, only where the two agree on every
 * input; `undefined` otherwise.
 */
function translate(
	pattern: string,
	extended: boolean,
	dialect: SedDialect,
): Translated | undefined {
	if (pattern === '') return undefined
	// One entry per token: its JavaScript, and whether a repeat may follow it.
	type Token = {
		js: string
		repeatable: boolean
		kind: 'char' | 'anchor' | 'open' | 'close' | 'repeat'
	}
	const tokens: Token[] = []
	let groups = 0
	let depth = 0
	let variable = 0
	let asciiOnly = false
	const repeat = (js: string, varies: boolean): boolean => {
		const last = tokens.at(-1)
		if (!last || !last.repeatable) return false
		last.repeatable = false
		tokens.push({ js, repeatable: false, kind: 'repeat' })
		if (varies) variable++
		return true
	}
	const interval = (body: string): boolean => {
		const m = /^(\d{1,4})(,(\d{0,4}))?$/.exec(body)
		if (!m) return false
		const low = Number(m[1])
		const high = m[2] === undefined ? low : m[3] === '' ? Number.POSITIVE_INFINITY : Number(m[3])
		if (
			low > MAX_REPEAT ||
			(high !== Number.POSITIVE_INFINITY && (high > MAX_REPEAT || high < low))
		) {
			return false
		}
		return repeat(`{${body}}`, high !== low)
	}
	for (let at = 0; at < pattern.length; at++) {
		const ch = pattern[at] as string
		const last = pattern.length - 1
		if (ch === '\\') {
			const next = pattern[++at]
			if (next === undefined) return undefined
			if (!extended && next === '(') {
				groups++
				depth++
				tokens.push({ js: '(', repeatable: false, kind: 'open' })
			} else if (!extended && next === ')') {
				if (depth === 0) return undefined
				depth--
				tokens.push({ js: ')', repeatable: false, kind: 'close' })
			} else if (!extended && next === '{') {
				const end = pattern.indexOf('\\}', at)
				if (end === -1 || !interval(pattern.slice(at + 1, end))) return undefined
				at = end + 1
			} else if (!extended && (next === '+' || next === '?')) {
				if (dialect !== 'gnu' || !repeat(next, true)) return undefined
			} else if (/[A-Za-z0-9|(){}]/.test(next) && !(extended && /[(){}|]/.test(next))) {
				// Back-references, word and case escapes, `\|` and the like.
				return undefined
			} else if (/[ -~]/.test(next)) {
				tokens.push({ js: escapeLiteral(next), repeatable: true, kind: 'char' })
			} else return undefined
		} else if (ch === '[') {
			const bracket = bracketExpression(pattern, at)
			if (!bracket) return undefined
			asciiOnly = true
			at = bracket.next - 1
			tokens.push({ js: bracket.js, repeatable: true, kind: 'char' })
		} else if (ch === '.') {
			asciiOnly = true
			tokens.push({ js: '[\\s\\S]', repeatable: true, kind: 'char' })
		} else if (ch === '*') {
			if (!repeat('*', true)) return undefined
		} else if (ch === '^') {
			if (extended || at === 0) tokens.push({ js: '^', repeatable: false, kind: 'anchor' })
			// After a group's opening an anchor in GNU and a letter in BSD: not worth guessing.
			else if (tokens.at(-1)?.kind === 'open') return undefined
			else tokens.push({ js: '\\^', repeatable: true, kind: 'char' })
		} else if (ch === '$') {
			if (extended || at === last) tokens.push({ js: '$', repeatable: false, kind: 'anchor' })
			else if (pattern.startsWith('\\)', at + 1)) return undefined
			else tokens.push({ js: '\\$', repeatable: true, kind: 'char' })
		} else if (extended && ch === '(') {
			groups++
			depth++
			tokens.push({ js: '(', repeatable: false, kind: 'open' })
		} else if (extended && ch === ')') {
			if (depth === 0) return undefined
			depth--
			tokens.push({ js: ')', repeatable: false, kind: 'close' })
		} else if (extended && ch === '{') {
			const end = pattern.indexOf('}', at)
			if (end === -1 || !interval(pattern.slice(at + 1, end))) return undefined
			at = end
		} else if (extended && (ch === '+' || ch === '?')) {
			if (!repeat(ch, true)) return undefined
		} else if (extended && (ch === '|' || ch === '}')) {
			return undefined
		} else {
			tokens.push({ js: escapeLiteral(ch), repeatable: true, kind: 'char' })
		}
	}
	if (depth !== 0 || tokens.length === 0) return undefined
	const anchoredBoth =
		tokens[0]?.kind === 'anchor' &&
		tokens[0].js === '^' &&
		tokens.at(-1)?.kind === 'anchor' &&
		tokens.at(-1)?.js === '$' &&
		tokens.length > 1
	if (variable > 1 && !anchoredBoth) return undefined
	// Anchors only at the two ends, and nowhere a repeat follows them.
	for (const [index, token] of tokens.entries()) {
		if (token.kind !== 'anchor') continue
		if (token.js === '^' && index !== 0) return undefined
		if (token.js === '$' && index !== tokens.length - 1) return undefined
	}
	return {
		source: tokens.map((token) => token.js).join(''),
		groups,
		asciiOnly,
	}
}

/** A bracket expression read from `from` (at the `[`): plain characters, ranges and `[:class:]` only. */
function bracketExpression(
	pattern: string,
	from: number,
): { js: string; next: number } | undefined {
	let at = from + 1
	let negate = false
	if (pattern[at] === '^') {
		negate = true
		at++
	}
	const items: string[] = []
	let first = true
	const single = (ch: string) => `\\x${ch.charCodeAt(0).toString(16).padStart(2, '0')}`
	while (at < pattern.length) {
		const ch = pattern[at] as string
		if (ch === ']' && !first) {
			if (items.length === 0) return undefined
			return { js: `[${negate ? '^' : ''}${items.join('')}]`, next: at + 1 }
		}
		first = false
		if (ch === '\\' || ch.charCodeAt(0) < 0x20) return undefined
		if (ch === '[') {
			const m = /^\[:([a-z]+):\]/.exec(pattern.slice(at))
			if (!m) return undefined
			const named = POSIX_CLASSES[m[1] as string]
			if (named === undefined) return undefined
			items.push(named)
			at += m[0].length
			continue
		}
		if (pattern[at + 1] === '-' && pattern[at + 2] !== undefined && pattern[at + 2] !== ']') {
			const end = pattern[at + 2] as string
			if (end === '[' || end === '\\' || end.charCodeAt(0) < ch.charCodeAt(0)) return undefined
			items.push(`${single(ch)}-${single(end)}`)
			at += 3
			continue
		}
		items.push(single(ch))
		at++
	}
	return undefined
}

/**
 * What the commands make of a file's text, or `undefined` when this text is
 * not one the translation is exact for (a NUL, a missing final newline under
 * BSD, non-ASCII text under a pattern whose meaning depends on the locale).
 */
export function applySedEdit(plan: SedEditPlan, text: string): string | undefined {
	// A NUL is binary; U+FFFD is what reading bytes that are not UTF-8 leaves behind, and the real edit keeps those bytes.
	if (text.includes('\0') || text.includes('\uFFFD')) return undefined
	if (text === '') return ''
	// biome-ignore lint/suspicious/noControlCharactersInRegex: the range is all of ASCII
	const ascii = !/[^\x00-\x7f]/.test(text)
	if (!ascii && plan.commands.some((command) => command.asciiOnly)) return undefined
	const endsWithNewline = text.endsWith('\n')
	// BSD adds the newline a last line lacks; GNU keeps the file as it is.
	if (!endsWithNewline && plan.dialect === 'bsd') return undefined
	const lines = text.split('\n')
	if (endsWithNewline) lines.pop()
	// A pattern's search can take time that grows with the square of a line's length; a minified file is not previewed.
	if (lines.some((line) => line.length > SED_PREVIEW_MAX_LINE_CHARS)) return undefined
	const changed = lines.map((line) => {
		let current = line
		for (const command of plan.commands) current = substitute(command, current)
		return current
	})
	return changed.join('\n') + (endsWithNewline ? '\n' : '')
}

function substitute(command: SedSubstitution, line: string): string {
	const { regex } = command
	let out = ''
	let position = 0
	let count = 0
	let previousEnd = -1
	while (position <= line.length) {
		regex.lastIndex = position
		const match = regex.exec(line)
		if (!match) break
		const start = match.index
		const end = start + match[0].length
		out += line.slice(position, start)
		if (end === start && start === previousEnd) {
			// A match of nothing right after a match is not a match (`s/a*/x/g` on `baaac` is `xbxcx`).
			if (start < line.length) out += line[start]
			position = start + 1
			continue
		}
		count++
		previousEnd = end
		const replaced = count >= command.nth && (command.global || count === command.nth)
		out += replaced ? expand(command.replacement, match) : match[0]
		// A match of nothing: step over one character so the next search moves on.
		if (end === start) {
			if (start < line.length) out += line[start]
			position = start + 1
		} else position = end
		if (replaced && !command.global) break
	}
	return position <= line.length ? out + line.slice(position) : out
}

function expand(parts: readonly Part[], match: RegExpExecArray): string {
	let out = ''
	for (const part of parts) out += typeof part === 'string' ? part : (match[part] ?? '')
	return out
}

const clip = (text: string) =>
	text.length > ROW_MAX_CHARS ? `${text.slice(0, ROW_MAX_CHARS - 1)}…` : text

/**
 * The per-file change a plan makes, from the files' present text.
 *
 * `read` gives a file's text as the command names it, or `undefined` for one
 * it cannot show (missing, a folder, binary, too large, outside the folders
 * the host allows). A single such file ends the whole preview: a partial
 * picture of an edit is worse than the command line alone.
 */
export function previewSedEdit(
	plan: SedEditPlan,
	read: (file: string) => string | undefined,
): AcpSedEditPreview | undefined {
	const files: AcpSedEditPreview['files'][number][] = []
	for (const file of plan.files) {
		let before: string | undefined
		try {
			before = read(file)
		} catch {
			return undefined
		}
		if (before === undefined || before.length > SED_PREVIEW_MAX_BYTES) return undefined
		const after = applySedEdit(plan, before)
		if (after === undefined) return undefined
		const old = before.split('\n')
		const next = after.split('\n')
		const rows: AcpSedEditRow[] = []
		let changed = 0
		for (const [index, line] of old.entries()) {
			const replaced = next[index]
			if (replaced === undefined || replaced === line) continue
			changed++
			if (changed <= SED_PREVIEW_MAX_LINES) {
				rows.push({ kind: 'remove', line: index + 1, text: clip(line) })
				rows.push({ kind: 'add', line: index + 1, text: clip(replaced) })
			}
		}
		files.push({
			path: file,
			changedLines: changed,
			rows,
			...(changed > SED_PREVIEW_MAX_LINES ? { moreLines: changed - SED_PREVIEW_MAX_LINES } : {}),
		})
	}
	return { files, ...(plan.backupSuffix ? { backupSuffix: plan.backupSuffix } : {}) }
}

/** `parseSedEdit` then `previewSedEdit`: the one call a host makes. */
export function sedEditPreview(
	command: string,
	read: (file: string) => string | undefined,
	options: { readonly dialect?: SedDialect } = {},
): AcpSedEditPreview | undefined {
	const plan = parseSedEdit(command, options)
	return plan ? previewSedEdit(plan, read) : undefined
}
