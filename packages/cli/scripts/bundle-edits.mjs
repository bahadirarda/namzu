// Edits to a file esbuild has already written, with its source map kept right.
//
// The bundle has its white space removed, so a lot of code shares one line. Text put into such a
// line moves everything after it, and a map that is not moved along names the wrong place for every
// frame of a crash behind the edit.
import { Visitor, parseSync } from 'oxc-parser'

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** The first number of a source map segment, and the rest of the segment as it stands. */
function takeNumber(segment) {
	let value = 0
	for (let i = 0, shift = 0; ; i++, shift += 5) {
		const digit = DIGITS.indexOf(segment[i])
		value |= (digit & 31) << shift
		if (digit < 32) return [value & 1 ? -(value >>> 1) : value >>> 1, segment.slice(i + 1)]
	}
}

function writeNumber(number) {
	let rest = number < 0 ? (-number << 1) | 1 : number << 1
	let out = ''
	do {
		const digit = rest & 31
		rest >>>= 5
		out += DIGITS[rest > 0 ? digit | 32 : digit]
	} while (rest > 0)
	return out
}

/** One line of `mappings` after `edits` (`{ column, removed, added }`, in order) on that line. */
function moveLine(line, edits) {
	let before = 0
	let written = 0
	return line
		.split(',')
		.map((segment) => {
			const [delta, rest] = takeNumber(segment)
			before += delta
			let column = before
			// The other fields count from the segment before, in the source, and do not change.
			for (const e of edits) if (before >= e.column + e.removed) column += e.added - e.removed
			const moved = writeNumber(column - written) + rest
			written = column
			return moved
		})
		.join(',')
}

/**
 * Replace spans of `text` (`{ start, end, text }`, not overlapping, none across a line end) and move
 * the columns of its source map (the parsed `.map` file) with them.
 */
export function applyEdits(text, map, edits) {
	const sorted = [...edits].sort((a, b) => a.start - b.start)
	const lines = map.mappings.split(';')
	const perLine = new Map()
	let out = ''
	let at = 0
	let line = 0
	let lineStart = 0
	for (const edit of sorted) {
		if (/[\r\n]/.test(text.slice(edit.start, edit.end) + edit.text))
			throw new Error('An edit of the bundle may not contain a line end.')
		for (let next = text.indexOf('\n', lineStart); next >= 0 && next < edit.start; ) {
			line++
			lineStart = next + 1
			next = text.indexOf('\n', lineStart)
		}
		const onLine = perLine.get(line) ?? []
		onLine.push({
			column: edit.start - lineStart,
			removed: edit.end - edit.start,
			added: edit.text.length,
		})
		perLine.set(line, onLine)
		out += text.slice(at, edit.start) + edit.text
		at = edit.end
	}
	for (const [index, onLine] of perLine)
		if (lines[index]) lines[index] = moveLine(lines[index], onLine)
	return { text: out + text.slice(at), map: { ...map, mappings: lines.join(';') } }
}

/**
 * A regular expression literal written without a character beyond ASCII. Both halves of a pair are
 * escaped on their own: with the `u` or `v` flag two escapes in a row are one character again, and
 * without them the pattern always was the two halves.
 */
function asciiRegex(literal) {
	return literal.replace(
		// A backslash takes the character after it along; before a character beyond ASCII it means
		// nothing (`\é` is `é`), and left there it would escape the backslash of the escape.
		/\\([^])|[^]/g,
		(whole, escaped) => {
			const char = escaped ?? whole
			return char <= '\x7f' ? whole : `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
		},
	)
}

/**
 * The edits that take the characters beyond ASCII out of the regular expressions of a built file.
 *
 * esbuild writes them as escapes in strings, templates and names, but leaves a regular expression as
 * it was typed. One character above U+00FF anywhere makes Node hold the whole file at two bytes a
 * character, which costs time in every start that reads it.
 *
 * Comments (licences) stay as they are. Any other place stops the build: a tagged template hands
 * its raw text to its tag, so an escape there would be a different text.
 */
export function asciiRegexEdits(name, text) {
	if (/^[\x00-\x7f]*$/.test(text)) return []
	const { program, comments, errors } = parseSync(name, text, { lang: 'js', sourceType: 'module' })
	if (errors.length > 0) throw new Error(`${name} does not parse: ${errors[0].message}`)
	const regexes = []
	const tagged = []
	new Visitor({
		Literal(node) {
			if (node.regex) regexes.push(node)
		},
		TaggedTemplateExpression(node) {
			tagged.push(...node.quasi.quasis)
		},
	}).visit(program)
	const holds = (spans, index) => spans.find((s) => s.start <= index && index < s.end)
	const found = new Set()
	for (const { index } of text.matchAll(/[^\x00-\x7f]/g)) {
		const regex = holds(regexes, index)
		if (regex) found.add(regex)
		else if (!holds(comments, index)) {
			const place = holds(tagged, index) ? 'a tagged template' : 'code that is not a regular expression'
			throw new Error(
				`${name} has a character beyond ASCII in ${place}: ${JSON.stringify(text.slice(Math.max(0, index - 40), index + 40))}`,
			)
		}
	}
	return [...found].map(({ start, end }) => ({
		start,
		end,
		text: asciiRegex(text.slice(start, end)),
	}))
}
