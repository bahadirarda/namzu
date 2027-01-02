import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { guessChromePlatform } from './window-menu-labels.js'

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')
const html = read('../../index.html')
const style = read('./style.css')

/** The value of one declaration in the first rule whose selector is exactly `selector`. */
function value(selector: string, property: string): string | undefined {
	const start = style.search(
		new RegExp(`^\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} {`, 'm'),
	)
	if (start < 0) throw new Error(`missing rule ${selector}`)
	const body = style.slice(start, style.indexOf('}', start))
	return new RegExp(`\\s${property}: ([^;]+);`).exec(body)?.[1]
}

/** Runs public/theme-boot.js for a page with this saved state and answers what it said of the sidebar. */
const startSidebar = (saved: Record<string, string>, firstRun = false) =>
	startAttributes(saved, firstRun).get('data-start-sidebar')
function startAttributes(
	saved: Record<string, string>,
	firstRun = false,
	platform = 'MacIntel',
): Map<string, string> {
	const attributes = new Map<string, string>()
	runInNewContext(read('../../public/theme-boot.js'), {
		localStorage: { getItem: () => null },
		navigator: { platform },
		window: {
			matchMedia: () => ({ matches: false }),
			namzu: { viewState: { snapshot: saved }, firstRun: { show: firstRun } },
		},
		document: {
			documentElement: {
				classList: { toggle: () => undefined, add: () => undefined },
				style: { setProperty: () => undefined },
				setAttribute: (name: string, text: string) => attributes.set(name, text),
			},
		},
	})
	return attributes
}

describe('the first frame of the page', () => {
	it('counts as a page with something in it before the bundle has run', () => {
		// Chromium holds `ready-to-show`, which shows the window, until the document has ended, and it
		// ends after the bundle, or holds more than 200 letters. Hidden letters count; removed ones do not.
		const body = html.slice(html.indexOf('<body>')).replace(/<!--.*?-->/gs, '')
		const letters = body.replace(/<[^>]*>/g, '')
		expect(letters.length).toBeGreaterThan(200)
		expect(letters).toMatch(/^a+$/)
		expect(body).toMatch(/^<body><div aria-hidden="true" style="[^"]*visibility:hidden[^"]*">/)
		expect(body).not.toContain('display:none')
	})

	it('draws the sidebar and the main region as the app draws them', () => {
		expect(html).toContain('<div id="root" class="start-frame"></div>')
		const place = ':root:not([data-start-sidebar="off"]) .start-frame:empty::before'
		for (const property of ['width', 'background', 'border-right']) {
			expect(value('.sidebar', property), property).toBeTruthy()
			expect(value(place, property), property).toBe(value('.sidebar', property))
		}
		expect(value('.start-frame:empty', 'background')).toBe(value('.workspace', 'background'))
	})

	it('says which system it is as the app says it, so the title does not slide to its place', () => {
		for (const platform of ['MacIntel', 'Win32', 'Linux x86_64', 'FreeBSD amd64', ''])
			expect(startAttributes({}, false, platform).get('data-chrome-platform'), platform).toBe(
				guessChromePlatform(platform),
			)
	})

	it('opens a project that nobody opened by hand at its full height', () => {
		// The panel of such a project says `transition-none`; a rule with more weight would bring the travel back.
		const travelling = [
			...read('./sidebar-navigation.css').matchAll(
				/^([^{}]*\.sidebar-project-panel[^{}]*) {([^}]*)}/gm,
			),
		]
			.filter(([, , body]) => /transition-property: height/.test(body ?? ''))
			.map(([, selector]) => selector?.trim().split('\n').at(-1))
		expect(travelling).toEqual([
			'.sidebar-project-group > .sidebar-project-panel:not(.transition-none)',
		])
	})

	it('keeps the place of the first Pal as tall as its row', () => {
		const pals = read('./pals-page.css')
		expect(pals).toMatch(/^\.sidebar-pals-loading {[^}]*\sheight: var\(--frame-row-height\);/m)
		expect(pals).toMatch(
			/^\.sidebar-pals \.sidebar-pal-row {[^}]*\sheight: var\(--frame-row-height\);/m,
		)
	})

	it('leaves the sidebar out where the app starts without one', () => {
		expect(startSidebar({})).toBeUndefined()
		expect(startSidebar({ 'namzu.sidebar-collapsed': 'false' })).toBeUndefined()
		expect(startSidebar({ 'namzu.sidebar-collapsed': 'true' })).toBe('off')
		expect(startSidebar({}, true)).toBe('off')
	})
})
