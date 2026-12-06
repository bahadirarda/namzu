import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { SidebarWordmark, Wordmark, WordmarkInitial } from './wordmark.js'

const svg = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='
const brand = (extra: Record<string, unknown> = {}) => ({
	productName: 'DT Harness',
	shortName: 'DT Harness',
	agentName: 'DT Harness',
	tenant: 'T',
	trust: 'signed',
	source: 'pack',
	...extra,
})
const withBrand = (value: unknown) => {
	;(globalThis as { window?: unknown }).window = { namzu: { brand: value } }
}
afterEach(() => {
	;(globalThis as { window?: unknown }).window = undefined
})
const html = (el: React.ReactElement) => renderToStaticMarkup(el)

describe('the wordmarks', () => {
	it('draw the Namzu lettering and word with no brand', () => {
		withBrand(null)
		expect(html(createElement(Wordmark))).toContain('namzu-wordmark')
		expect(html(createElement(WordmarkInitial))).toContain('initial')
		expect(html(createElement(SidebarWordmark))).toBe(
			'<span class="sidebar-wordmark" data-sidebar-wordmark="true">Namzu</span>',
		)
	})

	it('draw the brand name as text in the Namzu lettering class, cut to fit with the full name in the tooltip', () => {
		withBrand(brand())
		const big = html(createElement(Wordmark, { hero: true }))
		expect(big).toContain('class="namzu-wordmark hero"')
		expect(big).toContain('>DT Harness<')
		expect(html(createElement(WordmarkInitial))).toContain('namzu-wordmark initial')
		expect(html(createElement(WordmarkInitial))).toContain('>D<')
		const side = html(createElement(SidebarWordmark))
		expect(side).toContain('class="sidebar-wordmark')
		expect(side).toContain('title="DT Harness"')
		withBrand(brand({ productName: 'An Extremely Long Product Name Ltd' }))
		const cut = html(createElement(SidebarWordmark))
		expect(cut).toContain('title="An Extremely Long Product Name Ltd"')
		expect(cut).toContain('…')
		expect(cut).not.toContain('>An Extremely Long Product Name Ltd<')
	})

	it('draw a pack image as the wordmark only when it is the full wordmark; the small logo is only the mark', () => {
		withBrand(
			brand({
				wordmark: { mime: 'image/svg+xml', dataUrl: svg },
				logo: { mime: 'image/svg+xml', dataUrl: svg },
			}),
		)
		expect(html(createElement(Wordmark))).toContain(`src="${svg}"`)
		expect(html(createElement(WordmarkInitial))).toContain('brand-mark-image')
		expect(html(createElement(SidebarWordmark))).toContain('sidebar-wordmark-image')
		withBrand(brand({ logo: { mime: 'image/svg+xml', dataUrl: svg } }))
		expect(html(createElement(Wordmark))).not.toContain('<img')
		expect(html(createElement(Wordmark))).toContain('namzu-wordmark')
		expect(html(createElement(WordmarkInitial))).toContain('brand-mark-image')
		expect(html(createElement(SidebarWordmark))).not.toContain('<img')
	})
})
