/**
 * The parts of a content search most searches never need, so a start reads none of
 * them: what a search leaves unread and says about it, a leading `!` in `include`,
 * matches that span lines, and the hint for a pattern that needs a line break.
 */

import { open } from 'node:fs/promises'

import { createGlobFilter } from '../../sandbox/file-walk.js'

/**
 * Whether a negated `include` leaves a file out, read as ripgrep reads `!glob`:
 * the file, or a folder above it, matches. `pattern` is the glob without the `!`,
 * relative to the search root; `foldersOnly` is for one written with a final `/`.
 */
export function excludedBy(pattern: string, foldersOnly: boolean): (path: string) => boolean {
	const filter = createGlobFilter(pattern, true)
	return (path) => {
		const parts = path.split('/')
		if (foldersOnly) parts.pop()
		return parts.some((_, index) => filter.matches(parts.slice(0, index + 1).join('/')))
	}
}

/** Whether a search would read this host file: within the size cap and no NUL where binary files have one. */
export async function searchable(path: string, cap: number, sample: number): Promise<boolean> {
	try {
		const file = await open(path, 'r')
		try {
			if ((await file.stat()).size > cap) return false
			const head = Buffer.alloc(sample)
			const { bytesRead } = await file.read(head, 0, sample, 0)
			return !head.subarray(0, bytesRead).includes(0)
		} finally {
			await file.close()
		}
	} catch {
		return false
	}
}

const NAMED_AT_MOST = 3

/** The line that names the files a search did not read for their size. */
export function oversizedNotice(paths: readonly string[], cap: number): string {
	const more = paths.length - NAMED_AT_MOST
	return `(Not searched, over ${cap / 1024 / 1024} MB: ${paths.slice(0, NAMED_AT_MOST).join(', ')}${more > 0 ? ` and ${more} more` : ''}.)`
}

/**
 * Whether a pattern is written to match a line break: one in the pattern
 * itself, or an escape that names one, `\n` and `\r` among them. A pattern
 * like that cannot be found inside a single line, and every line is tested on
 * its own while `multiline` is off.
 */
function patternNeedsLineBreak(pattern: string): boolean {
	for (let index = 0; index < pattern.length; index += 1) {
		const char = pattern[index]
		if (char === '\n' || char === '\r' || char === '\u2028' || char === '\u2029') return true
		if (char === '[' && pattern[index + 1] === '^') {
			// A negated class such as `[^\n]` excludes a line break; it does not ask for one.
			index = skipNegatedClass(pattern, index + 2)
			continue
		}
		if (char !== '\\') continue
		const next = pattern[index + 1]
		// An escaped backslash and the `n` after it are a literal `\n` in the
		// text being searched, so the two are stepped over together.
		if (next === '\\') {
			index += 1
			continue
		}
		if (next === 'n' || next === 'r') return true
		if (next === 'u' && ['2028', '2029'].includes(pattern.slice(index + 2, index + 6))) return true
	}
	return false
}

/** The index of the `]` that closes a negated class whose body starts at `from`, or the end of the pattern. */
function skipNegatedClass(pattern: string, from: number): number {
	for (let index = from; index < pattern.length; index += 1) {
		if (pattern[index] === '\\') index += 1
		else if (pattern[index] === ']') return index
	}
	return pattern.length
}

/**
 * A sentence for the emptiest of evidence: a pattern that needs a line break,
 * searched one line at a time, can only come back with nothing. Naming the
 * pattern and the flag that changes that is worth more than "no matches".
 */
export function lineBreakHint(pattern: string, multiline: boolean): string | undefined {
	if (multiline || !patternNeedsLineBreak(pattern)) return undefined
	return `The pattern ${JSON.stringify(pattern)} contains a line break, and multiline is off: each line is tested on its own, so a match that spans lines cannot be found. Pass multiline: true to search across lines.`
}

/** One hit per match over the whole text, from the line it starts on to the line it ends on. */
export function multilineHits(content: string, regex: RegExp): [number, number][] {
	const hits: [number, number][] = []
	const starts = [0]
	for (let i = content.indexOf('\n'); i !== -1; i = content.indexOf('\n', i + 1)) starts.push(i + 1)
	const lineOf = (offset: number): number => {
		let lo = 0
		let hi = starts.length - 1
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1
			if ((starts[mid] ?? 0) <= offset) lo = mid
			else hi = mid - 1
		}
		return lo
	}
	regex.lastIndex = 0
	for (let m = regex.exec(content); m !== null; m = regex.exec(content)) {
		const text = m[0]
		if (text.length === 0) regex.lastIndex++
		// A match that ends on a newline covers the lines before it, not the next one.
		const end = m.index + text.length - (text.endsWith('\n') ? 1 : 0)
		hits.push([lineOf(m.index), lineOf(Math.max(m.index, end))])
	}
	return hits
}

/** Lazy fragments: a dense file never allocates every match before paging. */
export function* matchingFragments(content: string, regex: RegExp, multiline: boolean) {
	const subjects = multiline ? [content] : content.split('\n')
	let line = 1
	for (const subject of subjects) {
		regex.lastIndex = 0
		let previous = 0
		for (let match = regex.exec(subject); match !== null; match = regex.exec(subject)) {
			if (multiline) {
				for (let i = previous; i < match.index; i++) if (subject[i] === '\n') line++
				previous = match.index
			}
			if (match[0].length === 0) {
				regex.lastIndex++
				continue
			}
			// Keep a multiline substring on one output row, never forge path rows.
			yield { line, text: match[0].replace(/\n/g, '\\n') }
		}
		if (!multiline) line++
	}
}
