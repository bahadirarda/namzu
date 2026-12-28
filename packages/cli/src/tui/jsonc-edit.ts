/**
 * Change one member of a hand-written JSONC file without rewriting the rest of
 * it: the comments, the layout and every other member stay as they are.
 */

import { isDeepStrictEqual } from 'node:util'

import { parseJsonc, stringEnd } from './jsonc.js'

interface Member {
	readonly key: string
	/** The key's opening quote, and the value's first character and the one after its last. */
	readonly start: number
	readonly valueStart: number
	readonly valueEnd: number
}

/** The next character that is not white space, a comment or a comma. */
function skip(text: string, from: number): number {
	let i = from
	while (i < text.length) {
		const ch = text[i] as string
		if (/[\s,]/u.test(ch)) i += 1
		else if (ch === '/' && text[i + 1] === '/') {
			const end = text.indexOf('\n', i)
			i = end === -1 ? text.length : end
		} else if (ch === '/' && text[i + 1] === '*') {
			const end = text.indexOf('*/', i + 2)
			i = end === -1 ? text.length : end + 2
		} else break
	}
	return i
}

function valueEnd(text: string, from: number): number {
	const first = text[from]
	if (first === '"') return stringEnd(text, from)
	if (first !== '{' && first !== '[') {
		let i = from
		while (i < text.length && !/[\s,}\]/]/u.test(text[i] as string)) i += 1
		return i
	}
	let depth = 0
	let i = from
	while (i < text.length) {
		const ch = text[i] as string
		if (ch === '"') {
			i = stringEnd(text, i)
			continue
		}
		if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
			i = skip(text, i)
			continue
		}
		if (ch === '{' || ch === '[') depth += 1
		else if (ch === '}' || ch === ']') depth -= 1
		i += 1
		if (depth === 0) return i
	}
	throw new SyntaxError('Unterminated value')
}

/** The members of the object that opens at `open`. */
function members(text: string, open: number): Member[] {
	const found: Member[] = []
	let i = skip(text, open + 1)
	while (text[i] === '"') {
		const keyEnd = stringEnd(text, i)
		const colon = skip(text, keyEnd)
		if (text[colon] !== ':') throw new SyntaxError('A member has no value')
		const start = skip(text, colon + 1)
		const end = valueEnd(text, start)
		found.push({
			key: JSON.parse(text.slice(i, keyEnd)) as string,
			start: i,
			valueStart: start,
			valueEnd: end,
		})
		i = skip(text, end)
	}
	return found
}

function indentOfLine(text: string, at: number): string {
	const start = text.lastIndexOf('\n', at - 1) + 1
	return /^[ \t]*/u.exec(text.slice(start, at))?.[0] ?? ''
}

function written(value: unknown): string {
	return Array.isArray(value)
		? `[${value.map((item) => JSON.stringify(item)).join(', ')}]`
		: JSON.stringify(value)
}

/** The comments written between two places of the text. */
function commentsIn(text: string, from: number, to: number): string[] {
	const found: string[] = []
	let i = from
	while (i < to) {
		if (text[i] === '"') {
			i = stringEnd(text, i)
			continue
		}
		const two = text.slice(i, i + 2)
		if (two === '//') {
			const end = text.indexOf('\n', i)
			found.push(text.slice(i, end === -1 ? text.length : end).trimEnd())
			i = end === -1 ? text.length : end
		} else if (two === '/*') {
			const end = text.indexOf('*/', i + 2)
			found.push(text.slice(i, end === -1 ? text.length : end + 2))
			i = end === -1 ? text.length : end + 2
		} else i += 1
	}
	return found
}

/** A new first member, on its own line, with the comma a later member needs. */
function insert(text: string, open: number, key: string, value: string): string {
	const existing = members(text, open)[0]
	const outer = indentOfLine(text, open)
	const indent = existing ? indentOfLine(text, existing.start) || `${outer}  ` : `${outer}  `
	const close = text[open + 1] === '}' ? `\n${outer}` : ''
	return `${text.slice(0, open + 1)}\n${indent}${JSON.stringify(key)}: ${value},${close}${text.slice(open + 1)}`
}

/** The member gone, with its comma and, when nothing else is on it, its line. */
function remove(text: string, member: Member): string {
	let end = member.valueEnd
	// The comma may stand after a comment.
	const comma = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*,/u.exec(text.slice(end))
	if (comma) end += comma[0].length
	let start = member.start
	const lineStart = text.lastIndexOf('\n', start - 1) + 1
	const rest = /^[ \t]*\r?\n/u.exec(text.slice(end))
	const wholeLines = rest !== null && text.slice(lineStart, start).trim() === ''
	if (wholeLines) {
		start = lineStart
		end += rest[0].length
	}
	// What the person wrote inside the value stays where the member was.
	const indent = indentOfLine(text, member.start)
	const kept = commentsIn(text, member.start, end)
		.map((comment) => (wholeLines ? `${indent}${comment}\n` : `${comment}\n${indent}`))
		.join('')
	return text.slice(0, start) + kept + text.slice(end)
}

/** The values of the array that opens at `open`, and where each ends. */
function itemEnds(text: string, open: number): number[] {
	const ends: number[] = []
	let i = skip(text, open + 1)
	while (i < text.length && text[i] !== ']') {
		const end = valueEnd(text, i)
		if (end <= i) throw new SyntaxError('The list could not be read')
		ends.push(end)
		i = skip(text, end)
	}
	return ends
}

/**
 * The text with `item` added at the end of the top-level list `name`, on lines of its own. Throws
 * when there is no such list, or when it cannot be added without touching anything else.
 */
export function appendJsoncArrayItem(source: string, name: string, item: object): string {
	const before = parseJsonc(source) as Record<string, unknown> | null
	const root = skip(source, 0)
	if (source[root] !== '{') throw new SyntaxError('The file does not hold an object')
	// The last of two members with one name is the one that counts.
	const list = members(source, root)
		.filter((member) => member.key === name)
		.at(-1)
	if (!list || source[list.valueStart] !== '[') throw new SyntaxError(`"${name}" is not a list`)
	const ends = itemEnds(source, list.valueStart)
	const outer = indentOfLine(source, list.start)
	const last = ends.at(-1)
	// Items are indented as the first one is, where it stands on a line of its own.
	const first = skip(source, list.valueStart + 1)
	const unit = outer.includes('\t') ? '\t' : '  '
	const indent =
		ends.length > 0 && source.lastIndexOf('\n', first) > list.valueStart
			? indentOfLine(source, first)
			: `${outer}${unit}`
	const written = JSON.stringify(item, null, unit).replaceAll('\n', `\n${indent}`)
	// The new item goes before the closing bracket, so a comment after the last one stays with it.
	const close = list.valueEnd - 1
	let head = source.slice(0, close).trimEnd()
	if (last !== undefined) {
		const after = source.slice(last, close)
		const comma = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*,/u.test(after)
		if (!comma) head = `${head.slice(0, last)},${head.slice(last)}`
	}
	const next = `${head}\n${indent}${written}\n${outer}${source.slice(close)}`
	const expected = {
		...before,
		[name]: [...((before?.[name] as unknown[]) ?? []), item],
	}
	if (!isDeepStrictEqual(parseJsonc(next), expected))
		throw new SyntaxError('The change could not be written without altering the rest of the file')
	return next
}

/**
 * The text with the top-level member `name` set to `value`. Throws when the text is not an object,
 * or when the change cannot be made without touching anything else.
 */
export function editJsoncTopMember(source: string, name: string, value: unknown): string {
	const before = parseJsonc(source)
	const root = skip(source, 0)
	if (source[root] !== '{') throw new SyntaxError('The file does not hold an object')
	// The last of two members with one name is the one that counts.
	const last = members(source, root)
		.filter((member) => member.key === name)
		.at(-1)
	let next: string
	if (last) {
		// Comments inside the old value move above its line: the new one is written fresh.
		const indent = indentOfLine(source, last.start)
		const kept = commentsIn(source, last.valueStart, last.valueEnd)
			.map((comment) => `${comment}\n${indent}`)
			.join('')
		next = `${source.slice(0, last.start)}${kept}${source.slice(last.start, last.valueStart)}${written(value)}${source.slice(last.valueEnd)}`
	} else next = insert(source, root, name, written(value))
	const expected = { ...(before as Record<string, unknown>), [name]: value }
	if (!isDeepStrictEqual(parseJsonc(next), expected))
		throw new SyntaxError('The change could not be written without altering the rest of the file')
	return next
}

/**
 * The text with `document[group][name]` set to `value`, or removed when `value`
 * is undefined. Throws when the text is not an object of objects, or when the
 * change cannot be made without touching anything else.
 */
export function editJsoncMember(
	source: string,
	group: string,
	name: string,
	value: unknown,
): string {
	// A file of comments alone, or an empty one, gets an object to hold the member.
	const text = skip(source, 0) < source.length ? source : `${source.trimEnd()}\n{}\n`.trimStart()
	const before = (parseJsonc(text) ?? {}) as Record<string, unknown>
	const root = skip(text, 0)
	if (text[root] !== '{') throw new SyntaxError('The file does not hold an object')
	// The last of two members with one name is the one that counts.
	const holder = members(text, root)
		.filter((member) => member.key === group)
		.at(-1)
	if (holder && text[holder.valueStart] !== '{')
		throw new SyntaxError(`"${group}" does not hold an object`)
	let next = text
	const same = holder
		? members(text, holder.valueStart).filter((member) => member.key === name)
		: []
	if (value === undefined) {
		for (const member of [...same].reverse()) next = remove(next, member)
	} else {
		const last = same.at(-1)
		if (last) {
			// Comments inside the old value move above its line: the new one is written fresh.
			const indent = indentOfLine(text, last.start)
			const kept = commentsIn(text, last.valueStart, last.valueEnd)
				.map((comment) => `${comment}\n${indent}`)
				.join('')
			next = `${text.slice(0, last.start)}${kept}${text.slice(last.start, last.valueStart)}${written(value)}${text.slice(last.valueEnd)}`
		} else if (holder) next = insert(text, holder.valueStart, name, written(value))
		else next = insert(text, root, group, `{ ${JSON.stringify(name)}: ${written(value)} }`)
	}
	const expected = structuredClone(before)
	const entries = { ...((expected[group] as Record<string, unknown> | undefined) ?? {}) }
	if (value === undefined) delete entries[name]
	else entries[name] = value
	if (holder || value !== undefined) expected[group] = entries
	if (!isDeepStrictEqual(parseJsonc(next), expected))
		throw new SyntaxError('The change could not be written without altering the rest of the file')
	return next
}
