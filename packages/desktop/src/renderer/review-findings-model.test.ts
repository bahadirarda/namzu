// What a review reported and where each finding stands: read from the review's calls, followed
// through the fix, and written into the request that asks for the fix.
import { describe, expect, it } from 'vitest'
import {
	type Finding,
	findingKey,
	findingStatus,
	findingsOfTool,
	fixRequest,
	newestReport,
	stillOpen,
} from './review-findings-model.js'

const finding = (file: string, title: string, more: Partial<Finding> = {}): Finding => ({
	file,
	title,
	summary: `${title} is wrong`,
	...more,
})
const call = (id: string, ...findings: Finding[]) => ({ id, asked: `review ${id}`, findings })
const reported = (findings: unknown, more: object = {}) =>
	findingsOfTool({
		title: 'report_findings',
		status: 'completed',
		facts: { kind: 'findings', findings },
		...more,
	})

describe('reading a report', () => {
	it('takes only a finished report_findings call, and only findings that say where and what', () => {
		const listed = [
			{ file: 'a.ts', line: 3, summary: 'Off by one', outcome: 'maybe' },
			{ file: '', summary: 'nowhere' },
			{ file: 'b.ts' },
			null,
		]
		expect(reported(listed)).toEqual([
			{ file: 'a.ts', line: 3, title: 'Off by one', summary: 'Off by one' },
		])
		expect(reported(listed, { title: 'bash' })).toBeUndefined()
		expect(reported(listed, { status: 'failed' })).toBeUndefined()
		expect(reported(Array(40).fill({ file: 'a.ts', summary: 's' }))).toHaveLength(32)
	})
})

describe('the model’s words in a report', () => {
	it('lose control characters, and a name loses its line breaks', () => {
		const [read] =
			reported([
				{ file: 'a\nb.ts', title: 'Two\nlines', summary: 'Bell\u0007 rings.' },
				{ file: 'a.ts', summary: '' },
			]) ?? []
		expect(read).toEqual({ file: 'a b.ts', title: 'Two lines', summary: 'Bell rings.' })
		expect(reported([], { facts: undefined })).toBeUndefined()
	})
})

describe('the newest review', () => {
	const first = call('1', finding('a.ts', 'Leak', { line: 3 }), finding('b.ts', 'Race'))

	it('takes what became of its findings from a later call about them alone', () => {
		const report = newestReport([
			first,
			call('2', finding('a.ts', 'Leak', { line: 9, outcome: 'fixed' })),
		])
		expect(report?.id).toBe('1')
		expect(report?.asked).toBe('review 1')
		expect(report?.findings.map((item) => [item.line, item.outcome])).toEqual([
			[3, 'fixed'],
			[undefined, undefined],
		])
	})

	it('is a later call that names anything new, or says no outcome', () => {
		for (const later of [
			call('2', finding('c.ts', 'Null', { outcome: 'fixed' })),
			call('2', finding('a.ts', 'Leak')),
		])
			expect(newestReport([first, later])?.id).toBe('2')
		expect(newestReport([])).toBeUndefined()
	})

	it('is replaced by a later review that found nothing, or one naming something new beside an old', () => {
		expect(newestReport([first, call('2')])).toMatchObject({ id: '2', findings: [] })
		const mixed = call(
			'2',
			finding('a.ts', 'Leak', { line: 3, outcome: 'fixed' }),
			finding('c.ts', 'Null'),
		)
		expect(newestReport([first, mixed])?.id).toBe('2')
	})

	it('keeps two findings of one name apart, the outcome going to the nearer line', () => {
		const report = newestReport([
			call('1', finding('a.ts', 'Leak', { line: 3 }), finding('a.ts', 'Leak', { line: 90 })),
			call('2', finding('a.ts', 'Leak', { line: 88, outcome: 'skipped' })),
		])
		const [near, far] = report?.findings ?? []
		expect(findingKey(near as Finding)).not.toBe(findingKey(far as Finding))
		expect([near?.outcome, far?.outcome]).toEqual([undefined, 'skipped'])
	})
})

describe('where a finding stands', () => {
	const stands = (more: Partial<Finding>, dismissed = false, fixing = false) =>
		findingStatus(finding('a.ts', 'Leak', more), { dismissed, fixing })

	it('is dismissed over all, then what the fix said, then being fixed', () => {
		expect(stands({ outcome: 'fixed' }, true)).toBe('dismissed')
		expect(stands({ outcome: 'fixed' }, false, true)).toBe('fixed')
		expect(stands({ outcome: 'no_change_needed' })).toBe('unchanged')
		expect(stands({ outcome: 'skipped' }, false, true)).toBe('fixing')
		expect(stands({ outcome: 'skipped' })).toBe('skipped')
		expect(stands({})).toBe('open')
		expect(['open', 'skipped', 'fixing', 'fixed'].map((s) => stillOpen(s as never))).toEqual([
			true,
			true,
			false,
			false,
		])
	})
})

describe('the request for a fix', () => {
	it('marks what the review wrote as material, apart from the request itself', () => {
		const { text, pasted } = fixRequest([
			finding('a.ts', 'Leak', { line: 3, failure: 'run it\ntwice' }),
		])
		const [range] = pasted
		const material = text.slice(range?.start, range?.end)
		expect(material).toContain('`a.ts:3`')
		expect(material).toContain('> Leak is wrong')
		expect(material).toContain('   > twice')
		expect(material).not.toContain('report_findings')
		expect(text).toContain('report_findings')
		// Outside the marked stretch stands nothing the review wrote.
		const own = text.slice(0, range?.start) + text.slice(range?.end)
		expect(own).not.toContain('Leak')
	})

	it('stays under a message’s limit with a full report of long findings', () => {
		const long = 'x'.repeat(1_000)
		const all = Array.from({ length: 32 }, (_, i) =>
			finding(`src/file-${i}.ts`, `Finding ${i}`, { summary: long, failure: long }),
		)
		const { text } = fixRequest(all)
		expect(text.length).toBeLessThan(40_000)
		expect(text).toContain('32. `src/file-31.ts`')
	})
})
