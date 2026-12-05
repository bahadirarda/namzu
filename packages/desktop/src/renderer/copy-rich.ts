import { type ComponentPropsWithoutRef, type ReactNode, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown, { type Components } from 'react-markdown'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import { type RichCopyPayload, copyRichPayload } from '../shared/clipboard-text.js'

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

/** Inline styles, because the apps pasted into drop a stylesheet but keep these. */
const richComponents: Components = {
	code: ({ node: _node, children, className }: El<'code'>) =>
		createElement(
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
	return renderToStaticMarkup(
		createElement(
			Markdown,
			{ remarkPlugins: [remarkFrontmatter, remarkGfm], components: richComponents },
			markdown,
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
	let out = ''
	const lists: { ordered: boolean; next: number }[] = []
	const links: { href: string; start: number }[] = []
	let liDepth = 0
	let preDepth = 0
	let firstCell = true
	const lineBreak = () => {
		out = out.replace(/[ \t]+$/, '')
		if (out && !out.endsWith('\n')) out += '\n'
	}
	const blockBreak = () => {
		out = out.replace(/[ \t]+$/, '')
		if (!out) return
		while (!out.endsWith('\n\n')) out += '\n'
	}
	const token = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)/g
	for (let found = token.exec(html); found; found = token.exec(html)) {
		if (found[4] !== undefined) {
			if (preDepth) {
				out += decode(found[4])
				continue
			}
			const text = decode(found[4]).replace(/\s+/g, ' ')
			out += out === '' || /[\n\t]$/.test(out) ? text.replace(/^ /, '') : text
			continue
		}
		const closing = found[1] === '/'
		const tag = (found[2] ?? '').toLowerCase()
		const attrs = found[3] ?? ''
		if (tag === 'pre') {
			if (closing) {
				preDepth = Math.max(0, preDepth - 1)
				out = out.replace(/\n+$/, '')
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
				out += '  '.repeat(Math.max(0, lists.length - 1)) + marker
			}
		} else if (BLOCKS.has(tag)) {
			if (liDepth > 0 && tag === 'p') lineBreak()
			else blockBreak()
		} else if (tag === 'table') {
			blockBreak()
		} else if (tag === 'tr') {
			lineBreak()
			firstCell = true
		} else if (tag === 'th' || tag === 'td') {
			if (!closing) {
				if (!firstCell) out += '\t'
				firstCell = false
			}
		} else if (tag === 'br') {
			out = `${out.replace(/[ \t]+$/, '')}\n`
		} else if (tag === 'hr') {
			blockBreak()
			out += '─'.repeat(8)
			blockBreak()
		} else if (tag === 'a') {
			if (closing) {
				const link = links.pop()
				if (link) {
					const shown = out.slice(link.start).trim()
					const bare = link.href.replace(/^mailto:/i, '')
					if (shown !== link.href && shown !== bare) out += ` (${bare})`
				}
			} else {
				links.push({ href: attribute(attrs, 'href') ?? '', start: out.length })
			}
		}
	}
	return out
		.replace(/[ \t]+\n/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim()
}

/** Both spellings of a reply's Markdown, ready for one clipboard write. */
export function markdownToRichCopy(markdown: string): RichCopyPayload {
	const html = markdownToHtml(markdown)
	return copyRichPayload({ text: htmlToPlain(html), html })
}

/** Write a reply's rendered form; a bridge without the rich write gets the plain text only. */
export async function copyReplyText(markdown: string): Promise<void> {
	const payload = markdownToRichCopy(markdown)
	if (typeof window === 'undefined' || !window.namzu)
		throw new Error('Copy is unavailable in this version of Namzu.')
	if (window.namzu.copyRich) return window.namzu.copyRich(payload)
	if (window.namzu.copyText) return window.namzu.copyText(payload.text)
	throw new Error('Copy is unavailable in this version of Namzu.')
}
