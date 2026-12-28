import type { ToolContext } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { REPORT_FINDINGS_TOOL, buildReportFindingsTool, readFindings } from './findings-tool.js'

/**
 * `report_findings`: what a review hands over. The host draws each finding from the facts, and a
 * person reading the result as it is reads one line per finding.
 */

const tool = buildReportFindingsTool()
const run = (input: unknown) => tool.execute(input as never, {} as ToolContext)

describe('reporting the findings of a review', () => {
	it('answers with a line per finding at its place, and the findings as facts', async () => {
		const result = await run({
			findings: [
				{ file: 'src/a.ts', line: 3, title: 'Lost write', summary: 'The write is not awaited.' },
				{ file: 'src/b.ts', summary: 'No test covers the error.', outcome: 'no_change_needed' },
			],
		})

		expect(result).toMatchObject({ success: true })
		expect(result.output.split('\n')).toEqual([
			'src/a.ts:3  Lost write',
			'src/b.ts  No test covers the error. (no change needed)',
		])
		expect(result.facts).toEqual({
			kind: 'findings',
			findings: [
				{ file: 'src/a.ts', line: 3, title: 'Lost write', summary: 'The write is not awaited.' },
				{
					file: 'src/b.ts',
					title: 'No test covers the error.',
					summary: 'No test covers the error.',
					outcome: 'no_change_needed',
				},
			],
		})
	})

	it('says so when the review found nothing', async () => {
		await expect(run({ findings: [] })).resolves.toMatchObject({
			success: true,
			output: 'No issues found',
			facts: { kind: 'findings', findings: [] },
		})
	})

	it('records only findings that name a file and say something', () => {
		const good = { file: 'a.ts', summary: 'x' }
		expect(
			readFindings({
				findings: [null, { summary: 'no file' }, { file: 'a.ts', summary: '  ' }, good],
			}),
		).toEqual([{ file: 'a.ts', title: 'x', summary: 'x' }])
		expect(readFindings({})).toEqual([])
		expect(
			readFindings({ findings: Array.from({ length: 40 }, () => ({ ...good, line: 1.5 })) }),
		).toEqual(Array.from({ length: 32 }, () => ({ file: 'a.ts', title: 'x', summary: 'x' })))
	})

	it('names how many there are on its row and asks no permission', () => {
		expect(tool.name).toBe(REPORT_FINDINGS_TOOL)
		expect(tool.presentCall?.({ findings: [{ file: 'a', summary: 'b' }] })).toMatchObject({
			label: '1 finding',
		})
		expect(tool.presentCall?.({ findings: [] })).toMatchObject({ label: '0 findings' })
		expect(tool.isReadOnly?.({ findings: [] } as never)).toBe(true)
	})
})
