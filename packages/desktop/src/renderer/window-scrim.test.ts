import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SCRIM_SELECTOR, colorAlpha, combinedStrength } from './window-scrim.js'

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
