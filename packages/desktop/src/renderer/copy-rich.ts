import { type ComponentPropsWithoutRef, type ReactNode, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown, { type Components } from 'react-markdown'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import { type RichCopyPayload, copyRichPayload, copyTextPayload } from '../shared/clipboard-text.js'
import { guardTablePipes } from './markdown-math-rules.js'
import { remarkMathSpans } from './markdown-math.js'

/**
 * Copying a reply puts two spellings of it on the clipboard: the rendered
 * reply as HTML (so Word, Docs, Outlook and Teams keep bold, lists, links and
 * tables) and the same reply as plain text with no Markdown marks. The reply's
 * Markdown source is never what lands on the clipboard.
 */

const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace"
const CELL = {
	border: '1px solid #bbb',
	padding: '4px 8px',
	textAlign: 'left',
	verticalAlign: 'top',
} as const
const SAFE_LINK = /^(?:https?:|mailto:)/i

type El<T extends keyof React.JSX.IntrinsicElements> = ComponentPropsWithoutRef<T> & {
	node?: unknown
}

function formulaHtml(source: string, display: boolean): ReactNode {
	const lines = source
		.split('\n')
		.flatMap((line, index) => [
			...(index ? [createElement('br', { key: `br${index}` })] : []),
			line,
		])
	// Its own spaces are kept, there and in the plain text read back from this.
	return createElement(display ? 'p' : 'span', { style: { whiteSpace: 'pre-wrap' } }, ...lines)
}

/** Inline styles, because the apps pasted into drop a stylesheet but keep these. */
const richComponents: Components = {
	code: ({
		node: _node,
		children,
		className,
		'data-math': math,
		'data-math-source': source,
	}: El<'code'> & { 'data-math'?: string; 'data-math-source'?: string }) =>
		// A formula is copied as it was written, delimiters and all, not as code.
		math
			? formulaHtml(source ?? '', math === 'display')
			: createElement(
					'code',
					{ className, style: { fontFamily: MONO, fontSize: '0.92em', background: '#f2f2f2' } },
					children,
				),
	pre: ({ node: _node, children }: El<'pre'>) =>
		createElement(
			'pre',
			{
				style: {
					fontFamily: MONO,
					background: '#f6f6f6',
					border: '1px solid #ddd',
					padding: '8px 10px',
					whiteSpace: 'pre-wrap',
				},
			},
			children,
		),
	table: ({ node: _node, children }: El<'table'>) =>
		createElement(
			'table',
			{ style: { borderCollapse: 'collapse', border: '1px solid #bbb' } },
			children,
		),
	th: ({ node: _node, children }: El<'th'>) =>
		createElement('th', { style: { ...CELL, background: '#f2f2f2' } }, children),
	td: ({ node: _node, children }: El<'td'>) => createElement('td', { style: CELL }, children),
	blockquote: ({ node: _node, children }: El<'blockquote'>) =>
		createElement(
			'blockquote',
			{ style: { margin: '0 0 0 4px', paddingLeft: '10px', borderLeft: '3px solid #ccc' } },
			children,
		),
	a: ({ node: _node, children, href }: El<'a'>) =>
		href && SAFE_LINK.test(href)
			? createElement('a', { href }, children)
			: createElement('span', null, children),
	// A pasted document never reaches out to fetch a picture.
	img: ({ node: _node, alt }: El<'img'>) => createElement('span', null, alt ?? ''),
	input: ({ node: _node, checked }: El<'input'>) =>
		createElement('span', null, checked ? '☑ ' : '☐ '),
}

/** The reply as an HTML fragment, rendered by the same Markdown pipeline as the transcript. */
export function markdownToHtml(markdown: string): string {
	const source = guardTablePipes(markdown)
	return renderToStaticMarkup(
		createElement(
			Markdown,
			{
				remarkPlugins: [
					remarkFrontmatter,
					remarkGfm,
					[remarkMathSpans, { source, guarded: source !== markdown }],
				],
				components: richComponents,
			},
			source,
		) as ReactNode as never,
	)
}

const ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' ',
}
function decode(text: string): string {
	return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (whole, hex, dec, name) => {
		if (name) return ENTITIES[name.toLowerCase()] ?? whole
		const code = Number.parseInt(hex ?? dec, hex ? 16 : 10)
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
	})
}
function attribute(attrs: string, name: string): string | undefined {
	const found = new RegExp(`(?:^|\\s)${name}(?:="([^"]*)")?`, 'i').exec(attrs)
	return found ? decode(found[1] ?? '') : undefined
}

const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'section', 'div'])

/** The rendered text of an HTML fragment made by `markdownToHtml`: no Markdown marks anywhere. */
export function htmlToPlain(html: string): string {
	const lists: { ordered: boolean; next: number }[] = []
	const links: { href: string; start: number }[] = []
	let liDepth = 0
	let preDepth = 0
	// A table is written from its own cells and set aside: an empty cell or row is a tab or a line
	// with nothing on it, which the tidying of the text around it would take off.
	const tables: string[] = []
	let table: { start: number; rows: string[][] } | undefined
	let cellStart = 0
	// The text is built as parts that are only ever appended to or trimmed at the end. A string
	// read with `charCodeAt` or `replace(/x+$/)` on every step is flattened or rescanned each time,
	// which is quadratic on a long reply and froze the window.
	const parts: string[] = []
	const add = (text: string) => {
		if (text) parts.push(text)
	}
	const endCode = (back: number): number => {
		let remaining = back
		for (let i = parts.length - 1; i >= 0; i--) {
			const part = parts[i] as string
			if (remaining <= part.length) return part.charCodeAt(part.length - remaining)
			remaining -= part.length
		}
		return Number.NaN
	}
	const trimEnd = (strip: (code: number) => boolean) => {
		while (parts.length > 0) {
			const part = parts[parts.length - 1] as string
			let end = part.length
			while (end > 0 && strip(part.charCodeAt(end - 1))) end--
			if (end === part.length) return
			if (end === 0) parts.pop()
			else {
				parts[parts.length - 1] = part.slice(0, end)
				return
			}
		}
	}
	const trimBlanks = () => trimEnd((code) => code === 32 || code === 9)
	const trimNewlines = () => trimEnd((code) => code === 10)
	const lineBreak = () => {
		trimBlanks()
		if (parts.length > 0 && endCode(1) !== 10) add('\n')
	}
	const blockBreak = () => {
		trimBlanks()
		if (parts.length === 0) return
		while (!(endCode(1) === 10 && endCode(2) === 10)) add('\n')
	}
	/** The element a formula's source is written in, while it is being read. */
	let kept = ''
	const token = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)/g
	for (let found = token.exec(html); found; found = token.exec(html)) {
		if (found[4] !== undefined) {
			if (preDepth) {
				add(decode(found[4]))
				continue
			}
			const text = decode(found[4]).replace(/\s+/g, ' ')
			add(parts.length === 0 || endCode(1) === 10 ? text.replace(/^ /, '') : text)
			continue
		}
		const closing = found[1] === '/'
		const tag = (found[2] ?? '').toLowerCase()
		const attrs = found[3] ?? ''
		if (!closing && (tag === 'p' || tag === 'span') && attrs.includes('white-space:pre-wrap')) {
			kept = tag
			preDepth++
		} else if (closing && tag === kept) {
			kept = ''
			preDepth--
		}
		if (tag === 'pre') {
			if (closing) {
				preDepth = Math.max(0, preDepth - 1)
				trimNewlines()
				blockBreak()
			} else {
				blockBreak()
				preDepth++
			}
		} else if (tag === 'ul' || tag === 'ol') {
			if (closing) {
				lists.pop()
				if (lists.length === 0) blockBreak()
				else lineBreak()
			} else {
				if (lists.length === 0) blockBreak()
				else lineBreak()
				lists.push({
					ordered: tag === 'ol',
					next: Number.parseInt(attribute(attrs, 'start') ?? '1', 10) || 1,
				})
			}
		} else if (tag === 'li') {
			if (closing) {
				liDepth = Math.max(0, liDepth - 1)
				lineBreak()
			} else {
				liDepth++
				lineBreak()
				const list = lists[lists.length - 1]
				const marker = list?.ordered ? `${list.next++}. ` : '• '
				add('  '.repeat(Math.max(0, lists.length - 1)) + marker)
			}
		} else if (BLOCKS.has(tag)) {
			if (liDepth > 0 && tag === 'p') lineBreak()
			else blockBreak()
		} else if (tag === 'table') {
			if (!closing) {
				blockBreak()
				table = { start: parts.length, rows: [] }
			} else if (table) {
				parts.length = table.start
				tables.push(table.rows.map((row) => row.join('\t')).join('\n'))
				// No text holds this character: the Markdown reader and `decode` both refuse it.
				add('\0')
				table = undefined
				blockBreak()
			}
		} else if (tag === 'tr') {
			if (!closing) table?.rows.push([])
		} else if (tag === 'th' || tag === 'td') {
			if (!closing) cellStart = parts.length
			else
				table?.rows.at(-1)?.push(
					parts
						.splice(cellStart)
						.join('')
						.replace(/[\t\n]+/g, ' ')
						.trim(),
				)
		} else if (tag === 'br') {
			trimBlanks()
			add('\n')
		} else if (tag === 'hr') {
			blockBreak()
			add('─'.repeat(8))
			blockBreak()
		} else if (tag === 'a') {
			if (closing) {
				const link = links.pop()
				if (link) {
					const shown = parts.slice(Math.min(link.start, parts.length)).join('').trim()
					const bare = link.href.replace(/^mailto:/i, '')
					if (shown !== link.href && shown !== bare) add(` (${bare})`)
				}
			} else {
				links.push({ href: attribute(attrs, 'href') ?? '', start: parts.length })
			}
		}
	}
	const [first = '', ...rest] = parts
		.join('')
		.replace(/[ \t]+\n/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.replace(/^\n+/, '')
		.trimEnd()
		.split('\0')
	return rest.reduce((text, piece, at) => `${text}${tables[at] ?? ''}${piece}`, first)
}

/** Both spellings of a reply's Markdown, ready for one clipboard write. */
export function markdownToRichCopy(markdown: string): RichCopyPayload {
	const html = markdownToHtml(markdown)
	return copyRichPayload({ text: htmlToPlain(html), html })
}

/**
 * Rendering is synchronous and the Markdown pipeline slows faster than the reply grows (a quarter of a
 * megabyte took seconds), so a reply past this size is copied as written rather than freezing the window.
 */
export const RICH_COPY_LIMIT = 100_000

/** Write a reply's rendered form; a bridge without the rich write gets the plain text only. */
export async function copyReplyText(markdown: string): Promise<void> {
	if (typeof window === 'undefined' || !window.namzu)
		throw new Error('Copy is unavailable in this version of Namzu.')
	const { copyRich, copyText } = window.namzu
	if (!copyRich && !copyText) throw new Error('Copy is unavailable in this version of Namzu.')
	if (markdown.length > RICH_COPY_LIMIT) {
		if (copyText) return copyText(copyTextPayload(markdown))
		throw new Error('That reply is too large to copy formatted.')
	}
	await writeBoth(markdownToHtml(markdown))
}

/** Write an HTML fragment made here, with its plain text beside it. */
async function writeBoth(html: string): Promise<void> {
	const { copyRich, copyText } = window.namzu ?? {}
	const text = htmlToPlain(html)
	if (copyRich) {
		try {
			return await copyRich(copyRichPayload({ text, html }))
		} catch (error) {
			// Markup can outgrow the limit while the text still fits: plain text beats no copy.
			if (!copyText || !(error instanceof Error) || !/too large|formatted text/.test(error.message))
				throw error
		}
	}
	if (copyText) return copyText(copyTextPayload(text))
	throw new Error('Copy is unavailable in this version of Namzu.')
}

/** As much of a parsed Markdown element as copying a table reads. */
export interface MarkupElement {
	type: string
	tagName?: string
	value?: string
	properties?: Record<string, unknown>
	children?: readonly MarkupElement[]
}

const escapeHtml = (value: string): string =>
	value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const TABLE_STYLES: Record<string, string> = {
	table: 'border-collapse:collapse;border:1px solid #bbb',
	th: 'border:1px solid #bbb;padding:4px 8px;text-align:left;vertical-align:top;background:#f2f2f2',
	td: 'border:1px solid #bbb;padding:4px 8px;text-align:left;vertical-align:top',
	code: `font-family:${MONO};font-size:0.92em;background:#f2f2f2`,
}
const TABLE_TAGS = new Set(['table', 'thead', 'tbody', 'tr', 'th', 'td', 'strong', 'em', 'del'])

/**
 * One table of a reply as an HTML fragment. It is made from the parsed table itself, so a table
 * inside a list or a quote, and its links written by reference, copy like any other.
 */
export function tableToHtml(node: MarkupElement): string {
	if (node.type === 'text') return escapeHtml(node.value ?? '')
	const tag = node.tagName ?? ''
	// The line breaks the parser keeps between rows and cells would otherwise paste as spaces.
	const between = tag === 'table' || tag === 'thead' || tag === 'tbody' || tag === 'tr'
	const inner = () =>
		(node.children ?? [])
			.filter((child) => !between || child.type !== 'text')
			.map(tableToHtml)
			.join('')
	if (tag === 'br') return '<br>'
	const formula = node.properties?.dataMathSource
	if (typeof formula === 'string')
		return `<span style="white-space:pre-wrap">${escapeHtml(formula).replaceAll('\n', '<br>')}</span>`
	if (tag === 'input') return node.properties?.checked ? '\u2611 ' : '\u2610 '
	if (tag === 'img') return escapeHtml(String(node.properties?.alt ?? ''))
	if (tag === 'a') {
		const href = String(node.properties?.href ?? '')
		return SAFE_LINK.test(href) ? `<a href="${escapeHtml(href)}">${inner()}</a>` : inner()
	}
	const style = TABLE_STYLES[tag]
	if (style) return `<${tag} style="${escapeHtml(style)}">${inner()}</${tag}>`
	return TABLE_TAGS.has(tag) ? `<${tag}>${inner()}</${tag}>` : inner()
}

/** A table on the clipboard: formatted for a document, and tab-separated for a sheet. */
export async function copyTable(node: MarkupElement): Promise<void> {
	if (typeof window === 'undefined' || !window.namzu)
		throw new Error('Copy is unavailable in this version of Namzu.')
	await writeBoth(tableToHtml(node))
}
