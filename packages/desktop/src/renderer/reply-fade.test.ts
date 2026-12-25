import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { describe, expect, it } from 'vitest'
import { blockFade, rehypeRunFade } from './reply-fade.js'

const draw = (source: string, fade: string) =>
	renderToStaticMarkup(
		createElement(
			Markdown,
			{ remarkPlugins: [remarkGfm], rehypePlugins: [[rehypeRunFade, { fade }]] },
			source,
		),
	)

describe('the fading runs of a block', () => {
	it('are given in the offsets of the block, and only those that fall in it', () => {
		const runs = [
			{ from: 0, to: 10, at: 1 },
			{ from: 15, to: 30, at: 2 },
		]
		expect(blockFade(runs, 12, 40)).toBe('3:18:2,')
		expect(blockFade(runs, 100, 40)).toBeUndefined()
	})

	it('wrap the new words in a span without changing them', () => {
		const html = draw('Hello brave new world', '6:11:5,')
		expect(html).toBe('<p>Hello <span data-run-at="5">brave</span> new world</p>')
	})

	it('leave code whole and put no span between the parts of a table or a list', () => {
		const source = '`abc` def\n\n```\nghi\n```\n\n| a | b |\n| - | - |\n| c | d |\n\n- e\n'
		const html = draw(source, `0:${source.length}:5,`)
		expect(html).toContain('<code>abc</code>')
		expect(html).toContain('<pre><code>ghi\n</code></pre>')
		expect(html).not.toMatch(/<(table|thead|tbody|tr|ul)>\s*<span/)
		expect(html).toContain('<th><span data-run-at="5">a</span></th>')
	})
})
