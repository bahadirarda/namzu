// What in a reply is a formula and what stays text. A dollar sign is money, a shell variable or a
// cell of a sheet far more often than it opens mathematics, so a single-dollar span has to look
// like mathematics on every side before it is one. Nothing here reads words of one language.

/** A formula inside a line longer than this stays text. */
const INLINE_LIMIT = 200
/** A display formula written on one line longer than this stays text. */
const ONE_LINE_LIMIT = 1024
/** How far a display formula may run before its opener is read as plain text. */
export const DISPLAY_LIMIT = 20_000

export interface InlineSpan {
	/** Where the span ends in the source, delimiters included. */
	end: number
	/** The TeX between the delimiters. */
	value: string
	/** The closing delimiter has not arrived yet. */
	open: boolean
}

/** Addresses, code and marks of Markdown or HTML: what holds one of these is not TeX. */
function holdsMarkup(content: string): boolean {
	if (/`|:\/\/|www\.|\w@\w+\.\w|^__|<br ?\/?>|^<[\w ]+>./.test(content)) return true
	// Without a backslash or a caret before them these are bold, struck words and tags.
	if (/^[^\\^]*(?:\*\*|~~|.<\/?[a-z]+>)/.test(content)) return true
	return /\]\([ \t]*(?:[</%&]|[a-z]{3,}[:%&/]|[^()\s]{1,999}\.[a-z]{2})/i.test(content)
}

const ESCAPED_MARK = /\\[!-/:-@[-`{-~]/g

/** Shapes of shell, regular expressions and option flags. */
function codeLike(content: string): boolean {
	return (
		/[$`]|\\[(|.+*?\d]/.test(content) ||
		(/(?:^|\s)-{1,2}[A-Za-z]/.test(content) && !/\\[a-zA-Z]|\^/.test(content))
	)
}

/** What a single-dollar span may not hold besides: a half expression, code, or marks of Markdown. */
const NOT_IN_DOLLARS = [
	// It ends on an operator or an opening bracket, so it is cut out of something longer.
	/(?:(?:^|[^_^])[-+*]|[=<>/^_({[,:;\\])$/,
	/[=!]~|&&|[@#"]|\\\\|(?:^|[\s(=,])'|[\s'"(/[=,;]\^(?!\{)|(?:^|[\s({|&])!$|^[\s{]|\s$/,
	/\*\*|__|~~|\]\(|<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>|<[!?]/,
]

function unbalanced(content: string): boolean {
	let round = 0
	let curly = 0
	let bars = 0
	for (const char of content.replace(/\\./g, '')) {
		if (char === '(' || char === '[') round++
		else if (char === ')' || char === ']') round--
		else if (char === '{') curly++
		else if (char === '}') curly--
		else if (char === '|') bars++
		if (round < 0 || curly < 0) return true
	}
	return round + curly > 0 || (bars % 2 === 1 && content.endsWith('|'))
}

/** The content with what stands inside braces blanked: names there are not words of a sentence. */
function withoutBraced(content: string): string {
	let depth = 0
	let out = ''
	for (const char of content) {
		if (char === '{') depth++
		else if (char === '}' && depth > 0) depth--
		else if (depth === 0) {
			out += char
			continue
		}
		out += ' '
	}
	return out
}

/** Four letters in a row that are no command, two characters of a script without spaces, or a percent. */
const WORDS =
	/(?<![\\\p{L}])\p{L}{4}|[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}]{2}|(?<!\\)%/u

const TERM = String.raw`-?(?:\d+(?:[.,]\d+)*[a-z]{0,2}|[a-z])[!']*`
const JOIN = String.raw`(?: ?[-+*/:] ?|, )`
const GROUP = String.raw`(?:${TERM}|\(${TERM}(?:${JOIN}${TERM})*\))`
/** Arithmetic on numbers and single letters, such as `x`, `f(x)` or `a + b`. */
const ARITHMETIC = new RegExp(String.raw`^${GROUP}(?:(?:${JOIN}|(?=\())${GROUP})*$`, 'i')

function clearlyTex(content: string): boolean {
	return /\\[a-zA-Z]{2,}|[_^]\{/.test(content)
}

/** A span that starts with a digit is money unless it reads as arithmetic or TeX. */
function computes(content: string): boolean {
	if (/(?:(?<![_^])[-+*]|[=<>/^_({[,:\\])\s*$/.test(content)) return false
	// "5 to" and "5/month for" are a price and what follows it.
	if (/^\d[\d.,]*(?:[a-z]{1,2}|\/[a-z]+)?[*_~)\]:;]*\s+\p{L}/iu.test(content)) return false
	if (content.length <= 120 && ARITHMETIC.test(content)) return true
	return /[\\{}^_=<>]/.test(content) && !WORDS.test(withoutBraced(content))
}

const DOLLARS = /\$((?:[^$\\\n\r]|\\[^\n\r])+)\$(?!\d)/y

/** The formula a single dollar sign at `at` opens, if it opens one. */
export function dollarSpan(source: string, at: number): InlineSpan | undefined {
	if (source[at] !== '$' || source[at - 1] === '$' || source[at + 1] === '$') return undefined
	DOLLARS.lastIndex = at
	const content = DOLLARS.exec(source)?.[1]
	if (!content || content.length > INLINE_LIMIT) return undefined
	if (/^\s|\s$/.test(content) || holdsMarkup(content)) return undefined
	const end = at + content.length + 2
	// Before it: the start, a space or a letter of another script, or an opening bracket.
	const before = /(?:^|[^!-~])[*_~]*(["']?)$|[([][*_~]*$/.exec(
		source.slice(Math.max(0, at - 16), at),
	)
	if (!before) return undefined
	const quote = before[1] ?? ''
	const after = source.slice(end, end + 3)
	if (!after.startsWith(quote)) return undefined
	if (!/^(?:$|[^!-~]|[-.,;:!?)\]*_~|]|`[<]|\\(?:[\r\n]|$))/.test(after.slice(quote.length)))
		return undefined
	if (content.length <= quote.length) return undefined
	if (content.length > 60 && !clearlyTex(content)) return undefined
	if (codeLike(content) || NOT_IN_DOLLARS.some((shape) => shape.test(content))) return undefined
	if (unbalanced(content)) return undefined
	const math = { end, value: content, open: false }
	if (/^\d/.test(content)) {
		const next = source.charAt(end)
		if (/[a-z\d]/i.test(source.charAt(at - 1))) return undefined
		if (/[\p{Script=Latin}\p{Script=Greek}\p{N}$\\]/u.test(next) || !computes(content))
			return undefined
	} else if (ARITHMETIC.test(content)) return math
	const signs =
		/[\\^{}=<>|!+]/.test(content) || /\b(?:[a-z]_[A-Za-z\d]|[A-Z]_[a-z\d])\b/.test(content)
	if (!signs || !/[A-Za-z\d\\]/.test(content) || WORDS.test(withoutBraced(content)))
		return undefined
	if (content.startsWith('(') && !/\\[a-zA-Z]|\^/.test(content)) return undefined
	return math
}

const BRACKETS = /\\\(((?:[^\\\n\r]|\\[^()\n\r])*)(\\\))?/y

/**
 * The formula `\(` at `at` opens, if it opens one. With `streaming`, one whose closing `\)` has not
 * arrived is an `open` span: it is drawn as its source.
 */
export function bracketSpan(
	source: string,
	at: number,
	streaming: boolean,
): InlineSpan | undefined {
	BRACKETS.lastIndex = at
	const found = BRACKETS.exec(source)
	if (!found) return undefined
	const content = found[1] ?? ''
	const closed = found[2] !== undefined
	let end = at + found[0].length
	if (!closed) {
		// A line that ended, or a backslash that is not the start of `\)`, leaves it plain text.
		if (!streaming) return undefined
		if (source.slice(end) === '\\') end++
		else if (end !== source.length) return undefined
	}
	if (holdsMarkup(content)) return undefined
	if (!/(?:^|[ \t\n([])[*_~]*$/.test(source.slice(Math.max(0, at - 16), at))) return undefined
	if (!closed) return { end, value: content, open: true }
	if (!content || content.length > INLINE_LIMIT || codeLike(content)) return undefined
	const bare = content.replace(ESCAPED_MARK, ' ')
	if (!/[\\^{}=<>|!+]/.test(bare) && !/\b[A-Za-z]_\d\b/.test(bare)) return undefined
	return { end, value: content, open: false }
}

/** Whether what stands between two display delimiters on one line is a formula. */
export function oneLineDisplay(content: string): boolean {
	if (content.length > ONE_LINE_LIMIT || !/[^\s\u2013\u2014/-]/.test(content)) return false
	if (holdsMarkup(content) || codeLike(content)) return false
	return /[\\^{}=<>+*/()|!]/.test(content.replace(ESCAPED_MARK, ' '))
}

const HAS_TEX = /[\\{}^_=<>+|]/

/** A line no formula holds: a fence, a heading, or the line under the head of a table. */
const NOT_IN_DISPLAY = /^\s*(?:`{3}|~{3}|#{1,6}\s|\|?\s*:?-{3,}:?\s*\|)/
/** Four words in a row with nothing of TeX: a sentence. */
const SENTENCE = /^\s*\p{L}{2,}(?:[ ,]+\p{L}{2,}){3,}/u

/**
 * Whether a line inside a display formula shows that it was never one: a fence, heading or table,
 * or a sentence after an empty line.
 */
export function breaksDisplay(line: string, afterEmptyLine: boolean): boolean {
	if (NOT_IN_DISPLAY.test(line)) return true
	return afterEmptyLine && SENTENCE.test(line) && !HAS_TEX.test(line)
}

/** Whether an unclosed display formula, still arriving, reads as one and is shown as its source. */
export function mayBeDisplay(content: string): boolean {
	// The mark of a quote on a later line is no sign of TeX.
	const text = content.replace(/^[ \t]*>+/gm, '').trim()
	return !text || (HAS_TEX.test(text) && !text.includes('`'))
}

/** What the line of an opening `$$` or `\[` may go on with, when it does not close there. */
const OPENS_TEX = /[\\{}^_=<>]/

/** How many quote marks, and how far a list item indents, the line a display opens on stands in. */
function containerOf(source: string, at: number): { quotes: number; indent: number } {
	const prefix = source.slice(source.lastIndexOf('\n', at - 1) + 1, at)
	const listed = /(?:^|[> \t])(?:[-*+]|\d{1,9}[.)])[ \t]/.test(prefix)
	return {
		quotes: prefix.split('>').length - 1,
		indent: listed && !prefix.includes('>') ? prefix.length : 0,
	}
}

/** A following line without the marks of its container, or `undefined` when it has left it. */
function inside(
	line: string,
	{ quotes, indent }: ReturnType<typeof containerOf>,
): string | undefined {
	let rest = line
	for (let mark = 0; mark < quotes; mark++) {
		const quoted = /^[ \t]{0,3}> ?/.exec(rest)
		if (!quoted) return undefined
		rest = rest.slice(quoted[0].length)
	}
	if (indent && rest.trim() && rest.length - rest.trimStart().length < indent) return undefined
	return rest
}

/** How a display reads: closed where its closing line ends, or `open` with what it holds so far. */
export type Display = { end: number } | { open: string } | undefined

/**
 * Reads the display that opens with `$$` or `\[` at `at`, or `undefined` when these lines are no
 * formula. The parser and the block splitter both ask, so they never disagree.
 */
export function readDisplay(source: string, at: number, dollars: boolean): Display {
	const closer = dollars ? '$$' : '\\]'
	let end = source.indexOf('\n', at)
	const first = source.slice(at + 2, end < 0 ? source.length : end).trimEnd()
	const onLine = first.indexOf(closer)
	// On one line the closing mark ends it, so two formulas on a line are not read as one.
	if (onLine >= 0)
		return onLine === first.length - 2 && oneLineDisplay(first.slice(0, onLine))
			? { end: end < 0 ? source.length : end }
			: undefined
	if (first.trim() && !OPENS_TEX.test(first)) return undefined
	const container = containerOf(source, at)
	let content = first
	let emptyBefore = false
	while (end >= 0 && content.length <= DISPLAY_LIMIT) {
		const start = end + 1
		end = source.indexOf('\n', start)
		const line = inside(
			source.slice(start, end < 0 ? source.length : end).replace(/\r$/, ''),
			container,
		)?.trimEnd()
		if (line === undefined) break
		const closes = line.endsWith(closer)
		// The last line may hold half of the closing mark, still on its way.
		const half = end < 0 && dollars && !closes && /(?<![\\$])\$$/.test(line)
		const body = closes ? line.slice(0, -2) : half ? line.slice(0, -1) : line
		// A dollar display holds no bare dollar sign.
		if (dollars && /(?<!\\)\$/.test(body)) return undefined
		if (closes) return (content + body).trim() ? { end: end < 0 ? source.length : end } : undefined
		if (breaksDisplay(line, emptyBefore)) return undefined
		emptyBefore = !line.trim()
		content += `\n${line}`
	}
	return content.length <= DISPLAY_LIMIT ? { open: content } : undefined
}

/** Whether the line at `at` is a row below the head of a table. */
function inTable(source: string, at: number): boolean {
	const above = source.slice(0, at).split('\n').slice(0, -1)
	for (let index = above.length - 1; index >= 0; index--) {
		const line = above[index] ?? ''
		if (!line.trim()) return false
		if (line.includes('|') && DELIMITER_ROW.test(line)) return true
	}
	return false
}

/**
 * Whether the `$$` or `\[` at `at` can turn out to be a formula. The parser asks before it takes a
 * single line: a block it gave up on half way would have kept the lists and quotes on the lines it
 * had read from being seen.
 */
export function mayOpenDisplay(
	source: string,
	at: number,
	dollars: boolean,
	streaming: boolean,
): boolean {
	// A `$$` line still being written is held back whatever it says so far, unless it is a row.
	if (streaming && dollars && source.indexOf('\n', at) < 0 && source.indexOf('$$', at + 2) < 0)
		return !inTable(source, at)
	const read = readDisplay(source, at, dollars)
	return !!read && ('end' in read || (streaming && mayBeDisplay(read.open)))
}

/** The private-use character that stands for a pipe inside a formula of a table while it is parsed. */
export const PIPE_STAND_IN = '\ue000'

const DELIMITER_ROW = /^[ \t>]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*\r?$/

/** How many cells a row has when every pipe that is not escaped cuts it. */
function cellCount(row: string): number {
	const cells = row
		.replace(/^[ \t>]+/, '')
		.trim()
		.split(/(?<!\\)\|/)
	if (cells.length > 1 && !cells[0]?.trim()) cells.shift()
	if (cells.length > 1 && !cells[cells.length - 1]?.trim()) cells.pop()
	return cells.length
}

/**
 * One row of a table of `columns` cells with the pipes of its formulas stood in for. A pipe is
 * taken for a formula's only while the row has cells to spare; else it parts two cells.
 */
function guardRow(row: string, columns: number): string {
	if (!row.includes('$') && !row.includes('\\(')) return row
	let spare = cellCount(row) - columns
	let out = row
	for (let at = 0; at < row.length; at++) {
		const char = row[at]
		if (char === '`') {
			// A code span is left as written: the table reads its `\|` itself.
			let run = 1
			while (row[at + run] === '`') run++
			const close = new RegExp(`(?<!\`)\`{${run}}(?!\`)`, 'g')
			close.lastIndex = at + run
			at = close.exec(row) ? close.lastIndex - 1 : at + run - 1
			continue
		}
		const opener = char === '$' ? '$' : char === '\\' && row[at + 1] === '(' ? '\\(' : ''
		if (!opener || (char === '$' && row[at - 1] === '\\')) continue
		// Only as much of the row as a formula may take up is looked at, however long the row is.
		const from = Math.max(0, at - 16)
		const to = at + INLINE_LIMIT + 16
		// The pipe before a formula starts its cell, and one written `\|` is judged as a pipe.
		const read =
			row.slice(from, at).replace(/(?<!\\)\|/g, ' ') + row.slice(at, to).replace(/\\\|/g, ' |')
		const span = opener === '$' ? dollarSpan(read, at - from) : bracketSpan(read, at - from, false)
		if (!span) continue
		const end = opener === '$' ? row.indexOf('$', at + 1) + 1 : row.indexOf('\\)', at) + 2
		if (end <= at) continue
		const formula = row.slice(at, end)
		const bare = formula.match(/(?<!\\)\|/g)?.length ?? 0
		if (!formula.includes('|') || bare > Math.max(0, spare)) continue
		spare -= bare
		out = out.slice(0, at) + formula.replaceAll('|', PIPE_STAND_IN) + out.slice(end)
		at = end - 1
	}
	return out
}

/** The source with each row of its tables, outside fenced code, put through `change`. */
function inTableRows(source: string, change: (row: string, columns: number) => string): string {
	const lines = source.split('\n')
	let columns = 0
	let fence = ''
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index] ?? ''
		const mark = /^[ \t>]*(`{3,}|~{3,})/.exec(line)?.[1]
		if (fence) {
			if (mark?.startsWith(fence)) fence = ''
			continue
		}
		if (mark) {
			fence = mark
			columns = 0
			continue
		}
		if (!columns) {
			const next = lines[index + 1] ?? ''
			if (!line.includes('|') || !next.includes('|') || !DELIMITER_ROW.test(next)) continue
			columns = cellCount(next)
		} else if (!line.replace(/^[ \t>]+/, '').trim()) {
			columns = 0
			continue
		}
		if (line.includes('|') && !DELIMITER_ROW.test(line)) lines[index] = change(line, columns)
	}
	return lines.join('\n')
}

/**
 * A table cuts its cells at every pipe, also at one inside a formula. In the rows of a table, the
 * pipes of its formulas are stood in for, one character for one, so every offset holds.
 * `remarkMathSpans` puts them back.
 */
export function guardTablePipes(source: string): string {
	if (!source.includes('|') || source.includes(PIPE_STAND_IN)) return source
	if (!source.includes('$') && !source.includes('\\(')) return source
	return inTableRows(source, guardRow)
}

/**
 * The guarded source as the rules judge it, offset for offset: the pipes that part cells are the
 * edges of what stands in them, and a formula's own pipes are pipes.
 */
export function asCells(source: string, guarded: boolean): string {
	const parted = source.includes('|')
		? inTableRows(source, (row) => row.replace(/(?<!\\)\|/g, ' '))
		: source
	return guarded
		? parted.replaceAll(`\\${PIPE_STAND_IN}`, ' |').replaceAll(PIPE_STAND_IN, '|')
		: parted
}
