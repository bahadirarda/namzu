import { describe, expect, it } from 'vitest'
import type { BrowserSuggestion } from '../shared/browser-history.js'
import { completion } from './browser-address-field.js'
import { byDay } from './browsing-history-dialog.js'

const rows = (address: string): BrowserSuggestion[] => [
	{ url: `https://${address}`, title: 'Page', address },
]

describe('how typed words are completed by the first suggestion', () => {
	it('adds the rest of an address that starts with them', () => {
		expect(completion('exa', rows('example.test/Docs'))).toBe('mple.test/Docs')
		expect(completion('EXA', rows('example.test/Docs'))).toBe('mple.test/Docs')
		expect(completion('https://www.exa', rows('example.test'))).toBe('mple.test')
	})

	it('adds nothing where the words are elsewhere, or a path differs in case', () => {
		expect(completion('docs', rows('example.test/Docs'))).toBe('')
		expect(completion('example.test/d', rows('example.test/Docs'))).toBe('')
		expect(completion('', rows('example.test'))).toBe('')
		expect(completion('https://', rows('example.test'))).toBe('')
		expect(completion('exa', [])).toBe('')
	})
})

describe('the history list', () => {
	it('puts the lines under today, yesterday and the day itself', () => {
		const now = new Date(2026, 5, 20, 12).getTime()
		const visit = (id: string, day: number) => ({
			id,
			url: 'https://example.test',
			title: id,
			host: 'example.test',
			at: new Date(2026, 5, day, 9).getTime(),
		})
		const days = byDay([visit('a', 20), visit('b', 20), visit('c', 19), visit('d', 2)], now)
		expect(days.map((day) => day.visits.map((line) => line.id))).toEqual([['a', 'b'], ['c'], ['d']])
		expect(days.slice(0, 2).map((day) => day.label)).toEqual(['Today', 'Yesterday'])
	})
})
