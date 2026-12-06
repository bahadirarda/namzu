import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PAUSE_COPY, ProjectSettingsAdvanced } from './project-settings-advanced.js'
import { COMPUTER_OFF_COPY, ProjectSettingsEnvironment } from './project-settings-environment.js'
import { ProjectSettingsUsage } from './project-settings-usage.js'
import { formatTokens, projectUsageModel } from './project-usage-model.js'

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0)

describe('token counts', () => {
	it('reads as the page does', () => {
		expect(formatTokens(0)).toBe('0')
		expect(formatTokens(6)).toBe('6')
		expect(formatTokens(417)).toBe('417')
		expect(formatTokens(28_400)).toBe('28.4K')
		expect(formatTokens(203_923)).toBe('203.9K')
		expect(formatTokens(1_250_000)).toBe('1.3M')
		expect(formatTokens(Number.NaN)).toBe('0')
	})
})

describe('the usage page model', () => {
	const view = {
		totals: { input: 6, output: 417, cacheWrite: 28_400, cacheRead: 175_100 },
		rows: [
			{
				conversationId: 'a',
				title: 'Main',
				made: new Date(NOW - 10 * 60_000).toISOString(),
				tokens: 203_923,
			},
		],
		unreadable: 0,
	}
	it('totals, labels every segment and gives a row its whole share', () => {
		const model = projectUsageModel(view, NOW)
		expect(model.totalText).toBe('203.9K')
		expect(model.segments.map((s) => [s.label, s.text])).toEqual([
			['Input', '6'],
			['Output', '417'],
			['Cache write', '28.4K'],
			['Cache read', '175.1K'],
		])
		expect(model.rows[0]).toMatchObject({ title: 'Main', tokens: '203.9K', share: '100%' })
		expect(model.segments.reduce((sum, s) => sum + s.width, 0)).toBeCloseTo(100, 5)
	})
	it('keeps a tiny non-zero segment visible and a zero one out of the bar', () => {
		const model = projectUsageModel(view, NOW)
		expect(model.segments[0]?.width).toBeGreaterThan(0)
		const zero = projectUsageModel(
			{ ...view, totals: { input: 0, output: 5, cacheWrite: 0, cacheRead: 0 } },
			NOW,
		)
		expect(zero.segments.map((s) => s.width)).toEqual([0, 100, 0, 0])
	})
	it('is empty with nothing counted and names an unreadable conversation', () => {
		const empty = projectUsageModel(
			{ totals: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }, rows: [], unreadable: 2 },
			NOW,
		)
		expect(empty.empty).toBe(true)
		expect(empty.totalText).toBe('0')
		expect(empty.unreadableNote).toBe(
			'2 older conversations have no recorded usage, so the totals leave them out.',
		)
		expect(projectUsageModel({ ...view, unreadable: 1 }, NOW).unreadableNote).toBe(
			'An older conversation has no recorded usage, so the totals leave it out.',
		)
	})
	it('names an untitled conversation and shares rows to exactly 100', () => {
		const model = projectUsageModel(
			{
				totals: { input: 3, output: 0, cacheWrite: 0, cacheRead: 0 },
				rows: [
					{ conversationId: 'a', title: ' ', tokens: 1 },
					{ conversationId: 'b', title: 'B', tokens: 1 },
					{ conversationId: 'c', title: 'C', tokens: 1 },
				],
				unreadable: 0,
			},
			NOW,
		)
		expect(model.rows[0]?.title).toBe('Untitled conversation')
		expect(model.rows.map((r) => Number.parseInt(r.share)).reduce((a, b) => a + b, 0)).toBe(100)
	})
})

describe('the pages before the host has answered', () => {
	it('say they are reading, without a button that does something', () => {
		for (const page of [ProjectSettingsUsage, ProjectSettingsEnvironment]) {
			const html = renderToStaticMarkup(createElement(page, { projectId: 'p' }))
			expect(html).toMatch(/Reading/)
		}
		const advanced = renderToStaticMarkup(
			createElement(ProjectSettingsAdvanced, { projectId: 'p' }),
		)
		expect(advanced).toContain('Pause project')
		expect(advanced).toMatch(/<button[^>]*disabled[^>]*>Pause<\/button>/)
	})
})

describe('the confirmations', () => {
	it('say what will happen and how to undo it', () => {
		expect(COMPUTER_OFF_COPY.title).toBe('Turn off access to your computer?')
		expect(PAUSE_COPY.description).toMatch(/undone at any time/)
		expect(PAUSE_COPY.confirm).toBe('Pause')
	})
})
