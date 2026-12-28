/**
 * `report_findings`: how a review hands over what it found, one record per finding with its file and
 * line, so a host can draw each at its place. Calling it again for the same findings with an
 * `outcome` each says what a fix run did with them.
 */
import {
	type ReviewFindingFact,
	type ToolDefinition,
	defineTool,
	mcpJsonSchemaToZod,
} from '@namzu/sdk'

export const REPORT_FINDINGS_TOOL = 'report_findings'

const MAX_FINDINGS = 32
const OUTCOMES = ['fixed', 'skipped', 'no_change_needed'] as const

export type ReviewFinding = ReviewFindingFact

const said = (value: unknown, maximum: number): string =>
	typeof value === 'string' ? value.trim().slice(0, maximum) : ''

/** What the record keeps of a call: bounded, and nothing without a file and words. */
export function readFindings(input: unknown): ReviewFinding[] {
	const listed = (input as { findings?: unknown } | null)?.findings
	if (!Array.isArray(listed)) return []
	return listed.slice(0, MAX_FINDINGS).flatMap((item: Record<string, unknown> | null) => {
		const file = said(item?.file, 1_024)
		const summary = said(item?.summary, 1_000)
		if (!item || !file || !summary) return []
		const failure = said(item.failure, 1_000)
		const outcome = OUTCOMES.find((known) => known === item.outcome)
		return [
			{
				file,
				...(Number.isSafeInteger(item.line) && (item.line as number) > 0
					? { line: item.line as number }
					: {}),
				title: said(item.title, 120) || summary.slice(0, 120),
				summary,
				...(failure ? { failure } : {}),
				...(outcome ? { outcome } : {}),
			},
		]
	})
}

const place = (finding: ReviewFinding) =>
	finding.line ? `${finding.file}:${finding.line}` : finding.file

/** The findings as a person reads them, one line each: what the call answers with. */
const listed = (findings: readonly ReviewFinding[]): string =>
	findings.length
		? findings
				.map(
					(finding) =>
						`${place(finding)}  ${finding.title}${finding.outcome ? ` (${finding.outcome.replace(/_/g, ' ')})` : ''}`,
				)
				.join('\n')
		: 'No issues found'

export function buildReportFindingsTool(): ToolDefinition {
	return defineTool({
		name: REPORT_FINDINGS_TOOL,
		discoveryHint: 'Report the findings of a code review, each at its file and line',
		description:
			'Report the findings of a code review. Call it once when the review is done, with only the findings that survived your checking, most serious first; an empty list says there are none. In your reply, then give one line per finding with its place in backticks as `path:line`. When you later fix reported findings, call it once more with the same findings, each with an outcome.',
		inputSchema: mcpJsonSchemaToZod({
			type: 'object',
			properties: {
				findings: {
					type: 'array',
					maxItems: MAX_FINDINGS,
					items: {
						type: 'object',
						properties: {
							file: {
								type: 'string',
								description: 'Path from the working directory.',
							},
							line: {
								type: 'integer',
								minimum: 1,
								description: 'The line in the file as it is now.',
							},
							title: { type: 'string', description: 'A few words.' },
							summary: {
								type: 'string',
								description: 'What is wrong, in one or two sentences.',
							},
							failure: {
								type: 'string',
								description: 'The input or state that gives the wrong result.',
							},
							outcome: {
								type: 'string',
								enum: [...OUTCOMES],
								description: 'Only when reporting again after fixing.',
							},
						},
						required: ['file', 'summary'],
						additionalProperties: false,
					},
				},
			},
			required: ['findings'],
			additionalProperties: false,
		}),
		category: 'custom',
		permissions: [],
		readOnly: true,
		destructive: false,
		concurrencySafe: true,
		presentCall: (input) => {
			const count = readFindings(input).length
			return {
				kind: 'generic',
				label: count === 1 ? '1 finding' : `${count} findings`,
			}
		},
		// The words of the result, so a host that shows a tool's result as it is reads one line
		// per finding, live and in a saved conversation.
		presentResult: (_input, result) =>
			result.success ? { kind: 'terminal', output: result.output } : undefined,
		timeoutMs: 10_000,
		async execute(input) {
			const findings = readFindings(input)
			return {
				success: true,
				output: listed(findings),
				// What a host draws each finding from.
				facts: { kind: 'findings', findings },
			}
		},
	})
}
