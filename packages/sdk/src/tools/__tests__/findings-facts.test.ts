import { describe, expect, it } from 'vitest'

import { admitToolFacts } from '../admit-facts.js'

/**
 * The findings of a review, read back from a record a host may not have written. A host draws each
 * one at its place, so the record is bounded and a finding it could not place or name costs the
 * whole report rather than being shown half made.
 */

const finding = (more: Record<string, unknown> = {}) => ({
	file: 'src/a.ts',
	line: 12,
	title: 'Off by one',
	summary: 'The last item is skipped.',
	...more,
})

const admit = (findings: unknown) => admitToolFacts({ kind: 'findings', findings })

describe('the facts of a review’s findings', () => {
	it('keeps what names, places and explains each finding, and nothing else', () => {
		const whole = finding({ failure: 'A list of one item.', outcome: 'fixed' })
		expect(admit([{ ...whole, html: '<script>' }])).toEqual({
			kind: 'findings',
			findings: [whole],
		})
	})

	it('keeps an empty report, which says the review found nothing', () => {
		expect(admit([])).toEqual({ kind: 'findings', findings: [] })
	})

	it('leaves out a line that is no line and an outcome nobody defined', () => {
		expect(admit([finding({ line: 0, outcome: 'postponed' })])).toEqual({
			kind: 'findings',
			findings: [{ file: 'src/a.ts', title: 'Off by one', summary: 'The last item is skipped.' }],
		})
	})

	it('drops the whole report when one finding has no file, title or summary', () => {
		for (const missing of ['file', 'title', 'summary'])
			expect(admit([finding(), finding({ [missing]: '' })])).toBeUndefined()
		expect(admit([finding(), null])).toBeUndefined()
		expect(admit('none')).toBeUndefined()
	})

	it('cuts a long report to the findings and lengths a record holds', () => {
		const admitted = admit(
			Array.from({ length: 40 }, () =>
				finding({
					title: 't'.repeat(500),
					summary: 's'.repeat(1_500),
					failure: 'f'.repeat(1_500),
				}),
			),
		)
		if (admitted?.kind !== 'findings') throw new Error('no report')
		expect(admitted.findings).toHaveLength(32)
		expect(admitted.findings[0]?.title).toHaveLength(120)
		expect(admitted.findings[0]?.summary).toHaveLength(1_000)
		expect(admitted.findings[0]?.failure).toHaveLength(1_000)
	})
})
