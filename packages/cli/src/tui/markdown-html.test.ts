import { describe, expect, it } from 'vitest'

import { windowsClipboardHtml } from '../integrations/clipboard/rich.js'
import { markdownHtml } from './markdown-html.js'

/**
 * A reply copied as rich text is pasted into a document or a mail: nothing in
 * it may become markup, script or a request to a server.
 */

describe('a reply as HTML for the clipboard', () => {
	it('keeps raw HTML as text', () => {
		expect(markdownHtml('<img src=x onerror=alert(1)> & "so"')).toBe(
			'<p>&lt;img src=x onerror=alert(1)&gt; &amp; &quot;so&quot;</p>\n',
		)
		const code = markdownHtml('```html\n<script>a()</script>\n```')
		expect(code).toContain('&lt;script&gt;')
		expect(code).not.toContain('<script>')
	})

	it('links web addresses only, and asks no server for a picture', () => {
		expect(markdownHtml('[a](https://example.com/x_(y))')).toContain(
			'<a href="https://example.com/x_(y)">a</a>',
		)
		for (const destination of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x']) {
			const html = markdownHtml(`[press](${destination})`)
			expect(html, destination).not.toContain('<a ')
			expect(html).toContain('press (')
		}
		const image = markdownHtml('![a chart](https://example.com/c.png)')
		expect(image).toBe('<p>a chart</p>\n')
	})

	it('nests lists, and draws a table with every cell', () => {
		const lists = markdownHtml('- one\n  1. inner\n- two')
		expect(lists.replace(/\n/g, '')).toBe(
			'<ul><li>one<ol><li>inner</li></ol></li><li>two</li></ul>',
		)
		const table = markdownHtml('| a | b |\n| --- | ---: |\n| 1 |\n')
		expect(table).toContain('<th>a</th>')
		expect(table).toContain('<th style="text-align: right">b</th>')
		expect(table).toContain('<td style="text-align: right"></td>')
	})

	it('is plain ASCII, with the offsets of Windows’ format naming the fragment', () => {
		const html = markdownHtml('Işık — ok')
		expect(html).toBe('<p>I&#351;&#305;k &#8212; ok</p>\n')
		const clip = windowsClipboardHtml(html)
		const offset = (name: string) => Number(new RegExp(`${name}:(\\d+)`).exec(clip)?.[1])
		expect(clip.slice(offset('StartFragment'), offset('EndFragment'))).toBe(html)
		expect(clip.slice(offset('StartHTML')).startsWith('<html>')).toBe(true)
		expect(offset('EndHTML')).toBe(clip.length)
	})
})
