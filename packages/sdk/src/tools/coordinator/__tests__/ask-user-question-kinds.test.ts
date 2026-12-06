import { describe, expect, it } from 'vitest'

import type {
	HITLDecisionRequest,
	HITLResumeDecision,
	ResumeHandler,
	UserQuestionData,
} from '../../../types/hitl/index.js'
import type { SessionId, TurnId } from '../../../types/ids/index.js'
import type { ToolContext, ToolDefinition } from '../../../types/tool/index.js'
import { buildAskUserQuestionTool } from '../ask-user-question.js'

function context(): ToolContext {
	return {
		sessionId: '4db4b128-e808-43d9-ac50-b6e79a72c452' as SessionId,
		turnId: '0199a3c2-7c1e-7b4a-9d2f-5e6a7b8c9d0e' as TurnId,
		workingDirectory: '/tmp/test',
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
		toolUseId: 'toolu_kinds_1',
	}
}

function setup(decision: HITLResumeDecision) {
	const requests: HITLDecisionRequest[] = []
	const handler: ResumeHandler = async (request) => {
		requests.push(request)
		return decision
	}
	const tool: ToolDefinition = buildAskUserQuestionTool({ resumeHandler: handler })
	return {
		requests,
		tool,
		run: async (input: unknown) => tool.execute(tool.inputSchema.parse(input) as never, context()),
	}
}

const asked = (requests: HITLDecisionRequest[]): UserQuestionData => {
	const r = requests[0]
	if (!r || r.type !== 'user_question') throw new Error('no question parked')
	return r.question
}

const message = (tool: ToolDefinition, input: unknown): string => {
	const parsed = tool.inputSchema.safeParse(input)
	if (parsed.success) throw new Error('expected a rejection')
	return parsed.error.issues.map((i) => i.message).join(' | ')
}

describe('ask_user_question kinds', () => {
	it('parks a text question without options and returns what was typed', async () => {
		const { run, requests } = setup({
			action: 'answer_question',
			selectedOptionIds: [],
			freeText: ' 09:30 ',
		})
		const result = await run({
			title: 'Set up a task',
			questions: [
				{
					question: 'What time should it run?',
					kind: 'text',
					placeholder: 'e.g. 09:00',
					description: 'Local time.',
				},
			],
		})
		const q = asked(requests)
		expect(q.kind).toBe('text')
		expect(q.options).toEqual([])
		expect(q.placeholder).toBe('e.g. 09:00')
		expect(q.description).toBe('Local time.')
		expect(q.title).toBe('Set up a task')
		expect(q.allowFreeText).toBe(true)
		expect(result.success).toBe(true)
		expect(result.output).toContain('"09:30"')
		expect(result.output).not.toContain('own words')
	})

	it('parks a number question with its bounds', async () => {
		const { run, requests } = setup({
			action: 'answer_question',
			selectedOptionIds: [],
			freeText: '7',
		})
		const result = await run({
			questions: [
				{
					question: 'How many slides?',
					kind: 'number',
					min: 1,
					max: 20,
					step: 1,
					defaultValue: 5,
					unit: 'slides',
				},
			],
		})
		const q = asked(requests)
		expect(q).toMatchObject({
			kind: 'number',
			min: 1,
			max: 20,
			step: 1,
			defaultValue: 5,
			unit: 'slides',
		})
		expect(result.output).toContain('"7"')
	})

	it.each(['99', '0', 'abc', '1e'])(
		'treats a number answer of %s outside the bounds as no answer',
		async (typed) => {
			const { run } = setup({
				action: 'answer_question',
				selectedOptionIds: [],
				freeText: typed,
			})
			const result = await run({
				questions: [{ question: 'How many?', kind: 'number', min: 1, max: 20 }],
			})
			expect(result.output).not.toContain(`"${typed}"`)
		},
	)

	it('keeps a plain choice question as it was', async () => {
		const { run, requests } = setup({
			action: 'answer_question',
			selectedOptionIds: [],
			freeText: 'x',
		})
		await run({ questions: [{ question: 'Pick?', options: [{ label: 'A' }, { label: 'B' }] }] })
		expect(asked(requests).kind).toBeUndefined()
	})

	it('names the expected shape for a wrong-kind field', () => {
		const { tool } = setup({ action: 'abort' } as never)
		expect(
			message(tool, {
				questions: [{ question: 'Q?', kind: 'text', options: [{ label: 'A' }, { label: 'B' }] }],
			}),
		).toContain('takes no "options"')
		expect(
			message(tool, {
				questions: [
					{ question: 'Q?', options: [{ label: 'A' }, { label: 'B' }], placeholder: 'x' },
				],
			}),
		).toContain('Use {"kind":"text"}')
		expect(message(tool, { questions: [{ question: 'Q?', kind: 'number', min: 1 }] })).toContain(
			'both "min" and "max"',
		)
		expect(
			message(tool, { questions: [{ question: 'Q?', kind: 'number', min: 5, max: 1 }] }),
		).toContain('greater than "min"')
		expect(
			message(tool, {
				questions: [{ question: 'Q?', kind: 'number', min: 1, max: 5, defaultValue: 9 }],
			}),
		).toContain('between')
		expect(
			message(tool, {
				questions: [{ question: 'Q?', kind: 'number', min: 1, max: 5, placeholder: 'x' }],
			}),
		).toContain('only to "text"')
		expect(message(tool, { questions: [{ question: 'Q?', kind: 'text', min: 1 }] })).toContain(
			'only to "number"',
		)
		expect(message(tool, { questions: [{ question: 'Q?' }] })).toContain('needs "options"')
	})
})
