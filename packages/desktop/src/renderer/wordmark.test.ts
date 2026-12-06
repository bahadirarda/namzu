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

	it('draw the brand as text when it has no picture, cut to fit with the full name in the tooltip', () => {
		withBrand(brand())
		expect(html(createElement(Wordmark, { hero: true }))).toContain('DT Harness')
		expect(html(createElement(WordmarkInitial))).toContain('>D<')
		const side = html(createElement(SidebarWordmark))
		expect(side).toContain('sidebar-wordmark-branded')
		expect(side).toContain('title="DT Harness"')
		withBrand(brand({ productName: 'An Extremely Long Product Name Ltd' }))
		const cut = html(createElement(SidebarWordmark))
		expect(cut).toContain('title="An Extremely Long Product Name Ltd"')
		expect(cut).toContain('…')
		expect(cut).not.toContain('>An Extremely Long Product Name Ltd<')
	})

	it("draw the brand's pictures when it has them", () => {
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
		expect(html(createElement(Wordmark))).toContain('brand-wordmark-image')
		expect(html(createElement(SidebarWordmark))).toContain('sidebar-wordmark-branded')
	})
})
