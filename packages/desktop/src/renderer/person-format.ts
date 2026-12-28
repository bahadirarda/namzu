/**
 * The parts of a sent message that are drawn as what they are: fenced code, bulleted and numbered
 * lists, "> " quoted lines, inline code, web links and "@" files. Everything else, headings, bold
 * and tables with it, stays as it was typed, with its line breaks. Copy and the model always get the
 * words as they were written; this is only how they are drawn.
 */
import { fileKind } from './file-panel/file-kind.js'

export interface PersonItem {
	text: string
	children: PersonList[]
}

export interface PersonList {
	ordered: boolean
	start: number
	items: PersonItem[]
}

export type PersonBlock =
	| { kind: 'text'; text: string }
	| { kind: 'code'; language: string; body: string }
	| { kind: 'list'; list: PersonList }
	| { kind: 'quote'; lines: string[] }

export type PersonSpan =
	| { kind: 'text'; text: string }
	| { kind: 'code'; text: string }
	| { kind: 'link'; href: string; label: string }
	/** `unsure`: a name with no sign of being a file, drawn as one only once the host finds it. */
	| { kind: 'file'; text: string; path: string; unsure?: true }

/** Past this many characters a message is drawn as its words: parsing it is not worth the wait. */
const MAX_FORMATTED = 262_144

/** Over this many lines a ">" at the start of one is taken for part of a paste, not a quote. */
const MAX_QUOTED_LINES = 200

export function personBlocks(text: string): PersonBlock[] {
	if (text.length > MAX_FORMATTED) return [{ kind: 'text', text }]
	const blocks: PersonBlock[] = []
	const lines = text.split('\n')
	const fences = closedFences(lines)
	let from = 0
	const words = (until: number, afterCode: boolean, beforeCode: boolean) => {
		let chunk = lines.slice(from, until)
		// The box draws its own space around it: the empty lines beside a fence are that space.
		if (afterCode) while (chunk[0] === '') chunk = chunk.slice(1)
		if (beforeCode) while (chunk.at(-1) === '') chunk = chunk.slice(0, -1)
		if (chunk.length) blocks.push(...listsAndQuotes(chunk))
	}
	for (const fence of fences) {
		words(fence.open, from > 0, true)
		blocks.push({
			kind: 'code',
			language: fence.language,
			body: lines.slice(fence.open + 1, fence.close).join('\n'),
		})
		from = fence.close + 1
	}
	words(lines.length, from > 0, false)
	return blocks
}

/** Each fence of three or more backticks that is closed; an open one stays as it was typed. */
function closedFences(lines: readonly string[]) {
	const found: { open: number; close: number; language: string }[] = []
	for (let at = 0; at < lines.length; at++) {
		const open = /^ {0,3}(`{3,})[ \t]*([^\s`]*)[^`]*$/.exec(lines[at] ?? '')
		if (!open) continue
		// Closed by a bare fence at least as long, as in a reply. The body has at least one line.
		const end = new RegExp(`^ {0,3}\`{${open[1]?.length ?? 3},}[ \\t]*$`)
		const close = lines.findIndex((line, index) => index > at + 1 && end.test(line))
		// What follows an open fence belongs to it, so it all stays as typed.
		if (close < 0) break
		found.push({ open: at, close, language: open[2] ?? '' })
		at = close
	}
	return found
}

const MARKER = /^([ \t]*)(?:[-*+]|(\d{1,9})\.)[ \t]+(\S.*)$/

function listsAndQuotes(lines: readonly string[]): PersonBlock[] {
	const blocks: PersonBlock[] = []
	let plain: string[] = []
	/** The lists a line may still go into, outermost first, each with its marker's indent. */
	let open: { indent: number; list: PersonList }[] = []
	const flush = () => {
		if (plain.length) blocks.push(...quotes(plain.join('\n')))
		plain = []
	}
	for (const line of lines) {
		const marker = MARKER.exec(line)
		if (!marker) {
			if (open.length && QUOTE_LINE.test(line)) {
				open = []
				plain.push(line)
				continue
			}
			if (open.length && line.trim()) {
				// A line that goes on under an item is that item's.
				const item = open.at(-1)?.list.items.at(-1)
				if (item) item.text += `\n${line.trim()}`
				continue
			}
			// The empty line that ends a list is the space between it and what follows.
			if (open.length) {
				open = []
				continue
			}
			plain.push(line)
			continue
		}
		const indent = (marker[1] ?? '').replace(/\t/g, '    ').length
		const number = marker[2] === undefined ? undefined : Number(marker[2])
		const ordered = number !== undefined
		const item: PersonItem = { text: marker[3] ?? '', children: [] }
		if (!open.length) {
			// Indented text is not a list, and only "1." starts one right under a sentence: a line
			// that happens to begin with a year or a count is that sentence going on.
			if (indent > 3 || (ordered && number !== 1 && plain.at(-1)?.trim())) {
				plain.push(line)
				continue
			}
			if (plain.at(-1) === '') plain.pop()
			flush()
			const list = { ordered, start: number ?? 1, items: [item] }
			blocks.push({ kind: 'list', list })
			open = [{ indent, list }]
			continue
		}
		while (open.length > 1 && indent < (open.at(-1)?.indent ?? 0)) open.pop()
		const last = open.at(-1) as { indent: number; list: PersonList }
		if (indent >= last.indent + 2) {
			const list = { ordered, start: number ?? 1, items: [item] }
			last.list.items.at(-1)?.children.push(list)
			open.push({ indent, list })
		} else if (last.list.ordered !== ordered) {
			const list = { ordered, start: number ?? 1, items: [item] }
			open.pop()
			const parent = open.at(-1)?.list.items.at(-1)
			if (parent) parent.children.push(list)
			else blocks.push({ kind: 'list', list })
			open.push({ indent, list })
		} else if (ordered && number !== last.list.start + last.list.items.length) {
			// A number that does not follow is not the next item.
			const held = last.list.items.at(-1)
			if (held) held.text += `\n${line.trim()}`
		} else last.list.items.push(item)
	}
	flush()
	return blocks
}

/** A line that starts a quote, which ends the list above it. */
const QUOTE_LINE = /^>( |$)/

const QUOTED = /(^> .*(?:\n>(?: .*|$))*\n?)/m
/** The head of a diff, or a line a test or build log begins with ">". */
const LOG =
	/^(?:\d[\d,]*[acd]\d[\d,]*\n[<>] |E {3}|Execution failed for task '|> (?: *\d+ \||[\w.-]+@\d|Task :))/m

function quotes(text: string): PersonBlock[] {
	const whole: PersonBlock[] = text ? [{ kind: 'text', text }] : []
	const parts = text.split(QUOTED)
	if (
		parts.length === 1 ||
		text.split('\n').length > MAX_QUOTED_LINES ||
		/^ {0,3}(?:```|~~~)/m.test(text) ||
		LOG.test(text)
	)
		return whole
	return parts.flatMap((part, index): PersonBlock[] => {
		const quoted = index % 2 === 1
		if (quoted) return [{ kind: 'quote', lines: part.replace(/\n$/, '').split('\n') }]
		const words = part.replace(/^\n+|\n+$/g, '')
		return words ? [{ kind: 'text', text: words }] : []
	})
}

const INLINE_CODE = /`([^`\n]+)`/g
export const LINK =
	/\[([^\]\n]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)|(https?:\/\/[^\s<>"'`]+)/g
const MENTION = /(?<=^|\s)@(?:"([^"`\n]+)"|([^\s`"]+))/g
const TRAILING = /[.,;:!?'"]+$/

/** An address without the full stop or closing bracket of the sentence around it. */
export function wholeAddress(found: string): string {
	let address = found.replace(TRAILING, '')
	while (/[)\]}]$/.test(address)) {
		const close = address.at(-1) as string
		const opener = close === ')' ? '(' : close === ']' ? '[' : '{'
		if (address.split(opener).length >= address.split(close).length) break
		address = address.slice(0, -1).replace(TRAILING, '')
	}
	return address
}

/** What an agent, a skill, a plugin or a conversation picked from the list is written with. */
const NAMED_KIND = / \((?:agent|skill|plugin|conversation)\b[^()]*\)$/

/**
 * An "@" name reads as a file when it is a path: a folder, or a name a file would have. Any other
 * name may still be one, such as a build file with no ending, so the host is asked about it.
 */
function namedPath(name: string): { path: string; unsure?: true } | undefined {
	const path = name.replaceAll('\\', '/')
	if (!path || path.length > 1000) return undefined
	if (path.endsWith('/')) return path.length > 1 ? { path } : undefined
	const sure =
		// A conversation's title may read like a path.
		!NAMED_KIND.test(path) &&
		/\.[a-z][^/]*$/i.test(path) &&
		(path.includes('/') || path.startsWith('.') || fileKind(path) !== 'other')
	return sure ? { path } : { path, unsure: true }
}

/** A run of words cut at its inline code, links and named files. */
export function personSpans(text: string): PersonSpan[] {
	const found: { from: number; to: number; span: PersonSpan }[] = []
	const taken = (from: number, to: number) =>
		found.some((other) => from < other.to && to > other.from)
	const add = (from: number, to: number, span: PersonSpan) => {
		if (!taken(from, to)) found.push({ from, to, span })
	}
	for (const match of text.matchAll(INLINE_CODE))
		add(match.index, match.index + match[0].length, { kind: 'code', text: match[1] ?? '' })
	for (const match of text.matchAll(LINK)) {
		if (match[2]) {
			add(match.index, match.index + match[0].length, {
				kind: 'link',
				href: match[2],
				label: match[1] ?? match[2],
			})
			continue
		}
		const address = wholeAddress(match[3] ?? '')
		if (!/^https?:\/\/./.test(address)) continue
		add(match.index, match.index + address.length, {
			kind: 'link',
			href: address,
			label: address,
		})
	}
	for (const match of text.matchAll(MENTION)) {
		const quoted = match[1]
		const name = quoted ?? (match[2] ?? '').replace(TRAILING, '')
		const named = namedPath(name)
		if (!named) continue
		const written = quoted === undefined ? `@${name}` : match[0]
		add(match.index, match.index + written.length, { kind: 'file', text: written, ...named })
	}
	found.sort((a, b) => a.from - b.from)
	const spans: PersonSpan[] = []
	let at = 0
	for (const item of found) {
		if (item.from > at) spans.push({ kind: 'text', text: text.slice(at, item.from) })
		spans.push(item.span)
		at = item.to
	}
	if (at < text.length) spans.push({ kind: 'text', text: text.slice(at) })
	return spans
}
