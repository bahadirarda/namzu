/**
 * A reply's Markdown as portable HTML, for the clipboard's rich form: what a
 * document or a mail takes on a paste, with the Markdown itself kept as the
 * plain text.
 *
 * The blocks are the ones the terminal draws (`markdownParser.ts`). Raw HTML in
 * the reply is escaped and stays text; only web addresses become links, and any
 * other destination stays written after its label; an image is its alternative
 * text, so a paste asks no server for anything.
 *
 * The result is plain ASCII: every other character is written as a numeric
 * reference, so no reader of the clipboard can take it for another encoding.
 */

import { indentColumns } from './markdown-fence.js'
import {
	LINE_SHAPES,
	type MdBlock,
	parseBlock,
	parseInline,
	scanBlockRanges,
	unwrapMarkdownFences,
} from './markdownParser.js'

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }

/** Text as HTML text: marks escaped, controls dropped, everything past ASCII by number. */
function escapeHtml(text: string): string {
	let out = ''
	for (const char of text) {
		const code = char.codePointAt(0) as number
		if (code > 0x7e) {
			if (code >= 0xa0) out += `&#${code};`
		} else if (code >= 0x20 || code === 0x09 || code === 0x0a) out += ESCAPES[char] ?? char
	}
	return out
}

/** The destination when it is a web address, which alone becomes a link. */
function webDestination(destination: string): string | null {
	try {
		const url = new URL(destination)
		return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== ''
			? url.href
			: null
	} catch {
		return null
	}
}

const LINKED_IMAGE = /\[!\[([^\]]*)\]\([^)]*\)\]\(((?:[^()]|\([^()]*\))*)\)/gu
/** `~~struck~~`, or `<https://address>`, in plain prose. */
const PROSE = /~~(?=\S)([^~]*?\S)~~|<(https?:\/\/[^\s<>]+)>/gu
/** A backslash before ASCII punctuation stands for the mark alone. */
const BACKSLASH = /\\([!-/:-@[-`{-~])/gu

function prose(text: string): string {
	let out = ''
	let at = 0
	for (const match of text.matchAll(PROSE)) {
		out += escapeHtml(text.slice(at, match.index).replace(BACKSLASH, '$1'))
		const [whole, struck, address] = match
		if (struck !== undefined) out += `<del>${escapeHtml(struck.replace(BACKSLASH, '$1'))}</del>`
		else {
			const to = webDestination(address ?? '')
			out += to ? `<a href="${escapeHtml(to)}">${escapeHtml(address ?? '')}</a>` : escapeHtml(whole)
		}
		at = match.index + whole.length
	}
	return out + escapeHtml(text.slice(at).replace(BACKSLASH, '$1'))
}

/** A linked image as a link on its words; inside code it is left as written. */
const unwrapImages = (source: string): string =>
	source
		.split(/(`[^`]+`)/u)
		.map((part, i) => (i % 2 === 1 ? part : part.replace(LINKED_IMAGE, '[$1]($2)')))
		.join('')

function inlineHtml(source: string): string {
	const spans = parseInline(unwrapImages(source))
	let out = ''
	spans.forEach((span, i) => {
		const next = spans[i + 1]
		// `![alt](url)` reads as a `!` and a link: the `!` goes, the words stay.
		const text =
			!span.code && !span.link && next?.link !== undefined && span.text.endsWith('!')
				? span.text.slice(0, -1)
				: span.text
		const image = span.link !== undefined && spans[i - 1]?.text.endsWith('!') === true
		let html = span.code
			? `<code>${escapeHtml(text)}</code>`
			: span.link !== undefined
				? escapeHtml(text)
				: prose(text)
		if (span.italic) html = `<em>${html}</em>`
		if (span.bold) html = `<strong>${html}</strong>`
		if (span.link !== undefined && !image) {
			const destination = span.link.replace(/\s+["'].*["']$/u, '')
			const to = webDestination(destination)
			html = to ? `<a href="${escapeHtml(to)}">${html}</a>` : `${html} (${escapeHtml(destination)})`
		}
		out += html
	})
	return out
}

/** A paragraph's lines: a line ending in two spaces or a backslash breaks there. */
function paragraphHtml(raw: string): string {
	const lines = raw.split('\n')
	const parts: string[] = []
	let line = ''
	lines.forEach((source, i) => {
		const breaks = i < lines.length - 1 && /(?: {2,}|\\)$/u.test(source)
		// The backslash that made a break goes; one that ends the paragraph stays.
		const words = (breaks ? source.replace(/\\$/u, '') : source).trim()
		line = line === '' ? words : `${line} ${words}`
		if (breaks) {
			parts.push(inlineHtml(line))
			line = ''
		}
	})
	if (line !== '') parts.push(inlineHtml(line))
	return parts.join('<br />\n')
}

function cellHtml(tag: 'th' | 'td', text: string, align: string | undefined): string {
	const style = align && align !== 'left' ? ` style="text-align: ${align}"` : ''
	return `<${tag}${style}>${inlineHtml(text)}</${tag}>`
}

function blockHtml(block: MdBlock, raw: string): string {
	switch (block.type) {
		case 'heading':
			return `<h${block.level}>${inlineHtml(block.text)}</h${block.level}>\n`
		case 'rule':
			return '<hr />\n'
		case 'code': {
			const lang = block.lang ? ` class="language-${escapeHtml(block.lang)}"` : ''
			const body = block.lines.map((line) => `${escapeHtml(line)}\n`).join('')
			return `<pre><code${lang}>${body}</code></pre>\n`
		}
		case 'quote': {
			const inner = raw
				.split('\n')
				.map((line) => line.replace(LINE_SHAPES.quoteMark, ''))
				.join('\n')
			return `<blockquote>\n${markdownHtml(inner)}</blockquote>\n`
		}
		case 'table': {
			const row = (tag: 'th' | 'td', cells: readonly string[]) =>
				`<tr>\n${block.headers
					.map((_, i) => cellHtml(tag, cells[i] ?? '', block.align?.[i]))
					.join('\n')}\n</tr>\n`
			const body = block.rows.map((cells) => row('td', cells)).join('')
			return `<table>\n<thead>\n${row('th', block.headers)}</thead>\n<tbody>\n${body}</tbody>\n</table>\n`
		}
		case 'bullet':
			return inlineHtml(block.text)
		default:
			return `<p>${paragraphHtml(raw)}</p>\n`
	}
}

interface OpenList {
	readonly indent: number
	readonly tag: 'ul' | 'ol'
}

/** The HTML of a reply's Markdown. */
export function markdownHtml(markdown: string): string {
	const source = unwrapMarkdownFences(markdown.replace(/\r\n?/gu, '\n'))
	let out = ''
	const lists: OpenList[] = []
	const closeTo = (depth: number) => {
		while (lists.length > depth) out += `</li>\n</${(lists.pop() as OpenList).tag}>\n`
	}
	let end = 0
	for (const range of scanBlockRanges(source)) {
		const raw = source.slice(range.start, range.end)
		const block = parseBlock(range.kind === 'rule' ? `${raw}\n` : raw)
		const indent = indentColumns(/^[ \t]*/u.exec(raw)?.[0] ?? '')
		const adjacent = source.slice(end, range.start) === '\n'
		end = range.end
		if (block.type === 'bullet') {
			const tag = block.ordered ? 'ol' : 'ul'
			// Back out of the lists deeper than this item, and of a sibling of the other kind.
			let depth = lists.length
			while (depth > 0 && (lists[depth - 1] as OpenList).indent > indent) depth--
			const top = lists[depth - 1]
			if (top && top.indent === indent && top.tag !== tag) depth--
			closeTo(depth)
			const current = lists.at(-1)
			if (current && current.indent === indent) out += '</li>\n<li>'
			else {
				const start = block.ordered ? Number(block.marker) : 1
				out += `\n<${tag}${start !== 1 ? ` start="${start}"` : ''}>\n<li>`
				lists.push({ indent, tag })
			}
			out += blockHtml(block, raw)
			continue
		}
		// Text indented under an item, or the next line of it, belongs to that item:
		// the deepest list it stands inside, once the deeper ones are closed.
		let depth = lists.length
		while (depth > 0 && (lists[depth - 1] as OpenList).indent >= indent) depth--
		if (depth > 0) {
			const continues = block.type === 'paragraph' && adjacent && depth === lists.length
			closeTo(depth)
			if (continues) out += ` ${paragraphHtml(raw)}`
			else out += `\n${blockHtml(block, raw)}`
			continue
		}
		closeTo(0)
		out += blockHtml(block, raw)
	}
	closeTo(0)
	return out
}
