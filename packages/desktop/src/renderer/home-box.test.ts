import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { placeListMenu } from './composer-list-menu.js'
import { needsTwoParts } from './composer-two-part.js'
import { headingName } from './home-heading-name.js'

// The first screen's message box and heading: two lines of words over the controls, one column
// measure for the pane, the rule by which the docked box takes the same two parts, and where a list
// opens when the pane leaves it little room.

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

	it('is narrower than a conversation’s column, the words fading behind it too', () => {
		expect(composer).toContain(
			'.composer-wrap[data-home], .composer-wrap > .home-leaving { --frame-column-width: 41rem; }',
		)
	})

	it('keeps its heading’s space when the heading is hidden, so nothing moves by that alone', () => {
		const crowded = rule(
			css('./home-screen.css'),
			'.composer-wrap[data-home] .home-above[data-crowded]',
		)
		expect(crowded).toContain('min-height: 8px')
		expect(crowded).not.toContain('flex')
	})

	it('measures one column: 16 at the sides, 496 held from 528 to 560, 32 from there', () => {
		expect(rule(composer, '.composer-column')).toContain(
			'width: min( var(--frame-column-width), 100% - 2 * var(--frame-column-side-narrow), max(31rem, 100% - 2 * var(--frame-column-side)) )',
		)
		const column = (pane: number) => Math.min(41 * 16, pane - 32, Math.max(31 * 16, pane - 64))
		expect([320, 480, 528, 544, 560, 612, 900, 1600].map(column)).toEqual([
			288, 448, 496, 496, 496, 548, 656, 656,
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

	it('counts a tab as its whole stop', () => {
		// As one space each, these would measure 37 letters and stay beside the controls.
		expect(needsTwoParts(`${'i\t'.repeat(18)}i`, 460, measure)).toBe(true)
	})

	it('gives its own row up only well inside the room, so the edge does not flicker', () => {
		const at = 'x'.repeat(56)
		expect(needsTwoParts(at, 460, measure)).toBe(false)
		expect(needsTwoParts(at, 460, measure, true)).toBe(true)
		expect(needsTwoParts('x'.repeat(54), 460, measure, true)).toBe(false)
	})

	it('claims nothing where the room cannot be measured', () => {
		expect(needsTwoParts('x'.repeat(58), 0, measure)).toBe(false)
		expect(needsTwoParts('x'.repeat(58), 460, undefined)).toBe(false)
	})
})

describe('a list with little room', () => {
	afterEach(() => vi.unstubAllGlobals())

	it('lies over the box rather than shrink out of sight', () => {
		vi.stubGlobal('window', { innerWidth: 900, innerHeight: 600 })
		const docked = placeListMenu({ left: 100, bottomEdge: 20, width: 240 })
		expect(docked).toMatchObject({ bottom: 600 - 104, maxHeight: 96 })
		const home = placeListMenu({ left: 100, bottomEdge: 30, topEdge: 570, width: 240 })
		expect(home).toMatchObject({ bottom: 600 - 104, maxHeight: 96 })
	})

	it('keeps its place where there is room', () => {
		vi.stubGlobal('window', { innerWidth: 900, innerHeight: 600 })
		expect(placeListMenu({ left: 100, bottomEdge: 400, width: 240 })).toMatchObject({
			bottom: 200,
			maxHeight: 384,
		})
		expect(placeListMenu({ left: 100, bottomEdge: 200, topEdge: 300, width: 240 })).toMatchObject({
			top: 300,
			maxHeight: 292,
		})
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
