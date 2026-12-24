import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { needsTwoParts } from './composer-two-part.js'
import { headingName } from './home-heading-name.js'

// The first screen's message box and heading: two lines of words over the controls, one column
// measure for the pane, and the rule by which the docked box takes the same two parts.

const css = (name: string) =>
	readFileSync(new URL(name, import.meta.url), 'utf8')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/\s+/g, ' ')

const composer = css('./composer.css')
const theme = css('./theme.css')

/** The declarations of the first rule with this selector. */
const rule = (sheet: string, selector: string) => {
	const at = sheet.indexOf(`${selector} {`)
	expect(at, selector).toBeGreaterThanOrEqual(0)
	return sheet.slice(at, sheet.indexOf('}', at))
}

describe('the box of the first screen', () => {
	it('is 104 high at rest: two lines of words, the gap and the controls, in 8 of padding', () => {
		const home = rule(composer, '.composer-wrap[data-home]')
		expect(home).toContain('--home-writing: calc(2 * var(--leading-reading) + 8px)')
		expect(home).toContain(
			'--frame-input-height: calc(var(--home-writing) + var(--box-send) + 24px)',
		)
		expect(theme).toContain('--leading-reading: 22px')
		expect(theme).toContain('--box-send: 28px')
		expect(2 * 22 + 8 + 28 + 24).toBe(104)
	})

	it('puts the words above and the controls below them, in one grid for both places', () => {
		expect(composer).toContain(
			'.normal-composer-shell [data-two-part] { grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: "body body body" "plus . actions"; }',
		)
	})

	it('measures one column: 16 at the sides, 496 held from 528 to 560, 32 from there', () => {
		expect(rule(composer, '.composer-column')).toContain(
			'width: min( var(--frame-column-width), 100% - 2 * var(--frame-column-side-narrow), max(31rem, 100% - 2 * var(--frame-column-side)) )',
		)
		const column = (pane: number) => Math.min(768, pane - 32, Math.max(31 * 16, pane - 64))
		expect([320, 480, 528, 544, 560, 612, 900, 1600].map(column)).toEqual([
			288, 448, 496, 496, 496, 548, 768, 768,
		])
	})
})

describe('the docked box', () => {
	const measure = (text: string) => text.length * 8

	it('stays one row while the words fit beside the controls', () => {
		expect(needsTwoParts('', 460, measure)).toBe(false)
		expect(needsTwoParts('A short follow up.', 460, measure)).toBe(false)
	})

	it('takes two parts for a wrap, a new line, or a row with no room for words', () => {
		expect(needsTwoParts('x'.repeat(58), 460, measure)).toBe(true)
		expect(needsTwoParts('one\ntwo', 460, measure)).toBe(true)
		expect(needsTwoParts('', 111, measure)).toBe(true)
		expect(needsTwoParts('x'.repeat(501), 100_000, measure)).toBe(true)
	})

	it('claims nothing where the room cannot be measured', () => {
		expect(needsTwoParts('x'.repeat(58), 0, measure)).toBe(false)
		expect(needsTwoParts('x'.repeat(58), 460, undefined)).toBe(false)
	})
})

describe('a project name in the heading', () => {
	const letters = (text: string) => Array.from(new Intl.Segmenter().segment(text)).length

	it('is whole up to 40 letters', () => {
		const name = 'a'.repeat(40)
		expect(headingName(name)).toBe(name)
	})

	it('is cut after a whole word where one ends well into the room', () => {
		expect(headingName('Çağrı yönlendirme ve işlem güvenliği altyapısı')).toBe(
			'Çağrı yönlendirme ve işlem güvenliği…',
		)
	})

	it('never halves a letter made of several code points', () => {
		const family = '👨‍👩‍👧'
		const shown = headingName(family.repeat(45))
		expect(shown).toBe(`${family.repeat(39)}…`)
		expect(letters(shown)).toBe(40)
	})
})
