import { afterEach, expect, it, vi } from 'vitest'
import { copyRichPayload } from '../shared/clipboard-text.js'
import {
	RICH_COPY_LIMIT,
	copyReplyText,
	htmlToPlain,
	markdownToHtml,
	markdownToRichCopy,
} from './copy-rich.js'

const SAMPLE = [
	'# Title',
	'',
	'Some **bold**, *italic*, ~~gone~~ and `inline` text with [a link](https://example.org/a?x=1&y=2).',
	'',
	'- one',
	'- two',
	'  - nested',
	'',
	'1. first',
	'2. second',
	'',
	'| Name | Qty |',
	'| --- | --- |',
	'| apple | 3 |',
	'| pear | 4 |',
	'',
	'```ts',
	'const a = 1 < 2',
	'```',
].join('\n')

afterEach(() => vi.unstubAllGlobals())

it('renders the reply as HTML with inline styles for code and tables', () => {
	const html = markdownToHtml(SAMPLE)
	expect(html).toContain('<h1>Title</h1>')
	expect(html).toContain('<strong>bold</strong>')
	expect(html).toContain('<em>italic</em>')
	expect(html).toContain('<a href="https://example.org/a?x=1&amp;y=2">a link</a>')
	expect(html).toMatch(/<code style="[^"]*monospace/)
	expect(html).toMatch(/<pre style="[^"]*monospace/)
	expect(html).toMatch(/<table style="[^"]*border-collapse/)
	expect(html).toContain('const a = 1 &lt; 2')
})

it('writes plain text with no Markdown marks', () => {
	expect(markdownToRichCopy(SAMPLE).text).toBe(
		[
			'Title',
			'',
			'Some bold, italic, gone and inline text with a link (https://example.org/a?x=1&y=2).',
			'',
			'\u2022 one',
			'\u2022 two',
			'  \u2022 nested',
			'',
			'1. first',
			'2. second',
			'',
			'Name\tQty',
			'apple\t3',
			'pear\t4',
			'',
			'const a = 1 < 2',
		].join('\n'),
	)
})

it('keeps a bare link as its address and numbering from a start', () => {
	expect(markdownToRichCopy('See <https://example.org> now\n\n3. c\n4. d').text).toBe(
		'See https://example.org now\n\n3. c\n4. d',
	)
})

it('never emits scripts, handlers, remote images or javascript links', () => {
	const html = markdownToHtml(
		'<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n![pic](https://evil.example/p.png)\n\n[x](javascript:alert(1))\n\n[ok](mailto:a@b.example)',
	)
	expect(html).not.toMatch(/<script|<img|<[^>]*onerror=|javascript:/i)
	expect(markdownToRichCopy('![pic](https://evil.example/p.png)').text).toBe('pic')
	expect(html).toContain('href="mailto:a@b.example"')
})

it('keeps a code block as its plain code, blank lines included', () => {
	expect(htmlToPlain('<p>a</p>\n<pre><code>x\n\n  y\n</code></pre>\n<p>b</p>')).toBe(
		'a\n\nx\n\n  y\n\nb',
	)
})

it('lets code that mentions handlers or javascript: be copied', () => {
	const payload = markdownToRichCopy('Use `onclick=run()` or a `javascript:void(0)` link.')
	expect(payload.text).toBe('Use onclick=run() or a javascript:void(0) link.')
})

it('refuses an HTML half that could execute', () => {
	expect(() => copyRichPayload({ text: 'a', html: '<p onclick="x()">a</p>' })).toThrow()
	expect(() => copyRichPayload({ text: 'a', html: '<script>x</script>' })).toThrow()
	expect(() => copyRichPayload({ text: 'a', html: '<a href="javascript:x">a</a>' })).toThrow()
	expect(() => copyRichPayload({ text: 'a' })).toThrow()
	expect(copyRichPayload({ text: 'a', html: '<p>a</p>' })).toEqual({ text: 'a', html: '<p>a</p>' })
})

it('copies a reply through the rich bridge, and the plain one when it is absent', async () => {
	const copyRich = vi.fn(async (_p: { text: string; html: string }) => {})
	vi.stubGlobal('window', { namzu: { copyRich, copyText: vi.fn() } })
	await copyReplyText('a **b**')
	expect(copyRich).toHaveBeenCalledExactlyOnceWith({
		text: 'a b',
		html: '<p>a <strong>b</strong></p>',
	})
	const copyText = vi.fn(async (_t: string) => {})
	vi.stubGlobal('window', { namzu: { copyText } })
	await copyReplyText('a **b**')
	expect(copyText).toHaveBeenCalledExactlyOnceWith('a b')
})

it('copies a very large reply as written instead of rendering it', async () => {
	const copyRich = vi.fn(async (_p: { text: string; html: string }) => {})
	const copyText = vi.fn(async (_t: string) => {})
	vi.stubGlobal('window', { namzu: { copyRich, copyText } })
	const big = 'word '.repeat(RICH_COPY_LIMIT)
	await copyReplyText(big)
	expect(copyRich).not.toHaveBeenCalled()
	expect(copyText).toHaveBeenCalledExactlyOnceWith(big)
})

it('falls back to the plain text when the HTML half is refused as too large', async () => {
	const copyRich = vi.fn(async (_p: { text: string; html: string }) => {
		throw new Error('That is too large to copy. The limit is 4 MB.')
	})
	const copyText = vi.fn(async (_t: string) => {})
	vi.stubGlobal('window', { namzu: { copyRich, copyText } })
	await copyReplyText('a **b**')
	expect(copyText).toHaveBeenCalledExactlyOnceWith('a b')
})

it('turns a long reply into plain text in linear time', () => {
	const html =
		'<p>Some <strong>bold</strong> text <a href="https://x.y/z">a link</a></p><ul><li>a</li></ul>'
	expect(htmlToPlain(html.repeat(20_000)).length).toBeGreaterThan(400_000)
}, 30_000) // Vitest's own timeout catches a return to quadratic building, which took minutes at this size.

it('keeps Turkish letters in both halves', () => {
	const payload = markdownToRichCopy('**İstanbul** ığüşöç')
	expect(payload.text).toBe('İstanbul ığüşöç')
	expect(payload.html).toContain('<strong>İstanbul</strong> ığüşöç')
})
