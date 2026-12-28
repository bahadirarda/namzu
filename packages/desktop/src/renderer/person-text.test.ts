import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { formatLiveFile, liveParts } from '../shared/live-file-reference.js'
import {
	MAX_OPENED,
	PERSON_TEXT_FOLD_AT,
	PersonText,
	balancesLines,
	narrowestWidth,
	rememberOpened,
	wasOpened,
	wordsKey,
} from './person-text.js'

const css = readFileSync(new URL('./person-text.css', import.meta.url), 'utf8')

describe('a sent text', () => {
	it('is balanced when it takes two or three lines, and only then', () => {
		expect([22, 44, 66, 88].map((height) => balancesLines(height, 22))).toEqual([
			false,
			true,
			true,
			false,
		])
		// A line height the page gives no number for balances nothing.
		expect(balancesLines(44, Number.NaN)).toBe(false)
	})

	it('is given the narrowest width that keeps its lines', () => {
		const tried: number[] = []
		// A text whose longest balanced line is 301.4px takes a third line under 302.
		expect(
			narrowestWidth(522.5, (width) => {
				tried.push(width)
				return width >= 302
			}),
		).toBe(302)
		expect(tried.length).toBeLessThanOrEqual(10)
		// One that cannot be narrowed keeps its width.
		expect(narrowestWidth(522.5, () => false)).toBe(523)
	})

	it('is balanced in the bubble it was sent in', () => {
		expect(css).toMatch(
			/\.message-bubble \.person-text\[data-balanced\] \{\s*text-wrap: balance;\s*\}/,
		)
	})

	it('folds above 300px, and then shows 200px', () => {
		expect(PERSON_TEXT_FOLD_AT).toBe(300)
		expect(css).toMatch(/\.person-text\[data-folded\] \{\s*max-height: 200px;/)
	})
})

describe('a file the sent message names', () => {
	const sent = [
		'Look at these two.',
		formatLiveFile('file', '/work/project/notes.md'),
		formatLiveFile('folder', '/work/project/src'),
	].join('\n\n')

	it('is a part of its own, between the words around it', () => {
		expect(liveParts(sent)).toEqual([
			{ words: 'Look at these two.' },
			{ kind: 'file', path: '/work/project/notes.md' },
			{ kind: 'folder', path: '/work/project/src' },
		])
		expect(liveParts('  Words only.\n\n')).toEqual([{ words: '  Words only.\n\n' }])
		expect(liveParts(formatLiveFile('file', '/a/b.ts'))).toEqual([
			{ kind: 'file', path: '/a/b.ts' },
		])
	})

	it('is drawn as its name in a chip, with the path only as its title', () => {
		const html = renderToStaticMarkup(createElement(PersonText, { text: sent }))
		expect(html).toContain('Look at these two.')
		expect(html).toContain('<span>notes.md</span>')
		expect(html).toContain('<span>src/</span>')
		expect(html).toContain('title="/work/project/notes.md"')
		expect(html).not.toContain('File in this conversation')
		expect(html).not.toContain('>/work/project/notes.md')
		// With no project to open it in, a chip is not a button.
		expect(html).not.toContain('<button')
	})
})

describe('a long message the person opened', () => {
	it('is remembered until it is folded again, and only so many are', () => {
		rememberOpened('conversation\0first', true)
		expect(wasOpened('conversation\0first')).toBe(true)
		expect(wasOpened('other\0first')).toBe(false)
		rememberOpened('conversation\0first', false)
		expect(wasOpened('conversation\0first')).toBe(false)
		for (let index = 0; index <= MAX_OPENED; index++) rememberOpened(`many\0${index}`, true)
		expect(wasOpened('many\x000')).toBe(false)
		expect(wasOpened(`many\0${MAX_OPENED}`)).toBe(true)
	})
})

describe('an "@" name that may or may not be a file', () => {
	it('stays the words it was until the host finds a file by it', () => {
		const html = renderToStaticMarkup(createElement(PersonText, { text: 'ask @alex about it' }))
		expect(html).toContain('ask @alex about it')
		expect(html).not.toContain('person-mention')
	})
})

describe('a message whose id changed once its history was read back', () => {
	it('is known by its words, within its own conversation', () => {
		rememberOpened(wordsKey('conversation', 'a long brief'), true)
		expect(wasOpened(wordsKey('conversation', 'a long brief'))).toBe(true)
		expect(wasOpened(wordsKey('conversation', 'a long briee'))).toBe(false)
		expect(wasOpened(wordsKey('other', 'a long brief'))).toBe(false)
	})
})
