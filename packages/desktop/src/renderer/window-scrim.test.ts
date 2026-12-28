import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { SCRIM_SELECTOR, colorAlpha, combinedStrength, watchScrims } from './window-scrim.js'

describe('window scrim', () => {
	it('reads the opacity of a computed colour', () => {
		expect(colorAlpha('rgba(0, 0, 0, 0.4)')).toBeCloseTo(0.4)
		expect(colorAlpha('color(srgb 0 0 0 / 0.78)')).toBeCloseTo(0.78)
		expect(colorAlpha('color(srgb 0 0 0 / 50%)')).toBeCloseTo(0.5)
		expect(colorAlpha('rgb(0, 0, 0)')).toBe(1)
	})

	it('counts nested scrims: the buttons stay dimmed until the last one is gone', () => {
		expect(combinedStrength([])).toBe(0)
		expect(combinedStrength([0.4])).toBe(0.4)
		expect(combinedStrength([0.4, 0.5])).toBe(0.7)
		expect(combinedStrength([0.4, 0.5].slice(0, 1))).toBe(0.4)
	})

	it('looks through what arrives, never through the whole page again', () => {
		let tell: (records: { addedNodes: unknown[] }[]) => void = () => undefined
		vi.stubGlobal(
			'MutationObserver',
			class {
				constructor(heard: typeof tell) {
					tell = heard
				}
				observe() {}
				disconnect() {}
			},
		)
		/** Only what the watcher asks of an element. */
		const element = (scrim: boolean, inside: object[] = []) => ({
			nodeType: 1,
			isConnected: true,
			matches: () => scrim,
			firstElementChild: inside[0] ?? null,
			querySelectorAll: () => inside,
		})
		const root = { body: {}, querySelectorAll: vi.fn(() => []) }
		const report = vi.fn()
		const stop = watchScrims(root as unknown as Document, report, {
			getComputedStyle: () => ({ backgroundColor: 'rgba(0, 0, 0, 0.4)' }) as CSSStyleDeclaration,
		})
		tell([{ addedNodes: [{ nodeType: 3 }, element(false)] }])
		expect(report).not.toHaveBeenCalled()
		const [outer, inner] = [element(true), element(true)]
		tell([{ addedNodes: [outer, element(false, [inner])] }])
		inner.isConnected = false
		tell([{ addedNodes: [] }])
		outer.isConnected = false
		tell([{ addedNodes: [] }])
		expect(report.mock.calls).toEqual([[0.64], [0.4], [0]])
		expect(root.querySelectorAll).toHaveBeenCalledTimes(1)
		stop()
		vi.unstubAllGlobals()
	})

	it('knows every scrim class the renderer draws', () => {
		const used = new Set<string>()
		for (const name of [
			'dialog.css',
			'settings-page.css',
			'command-palette.css',
			'update-dialog.css',
			'pals-page.css',
			'pal-communication-dialog.css',
			'image-lightbox.css',
		]) {
			const css = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')
			for (const match of css.matchAll(/^\.([\w-]*(?:scrim|backdrop)[\w-]*)\s*\{/gm))
				used.add(`.${match[1]}`)
		}
		for (const selector of used) expect(SCRIM_SELECTOR).toContain(selector)
	})
})
