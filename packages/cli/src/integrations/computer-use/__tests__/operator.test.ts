import type { ToolContext, ToolDefinition } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'
import type { QuestionFn } from '../../../tui/agent.js'
import {
	COMPUTER_OPERATOR_PROMPT,
	FAST_MODEL_QUESTION_ID,
	ScreenConsentSessions,
	createFastModelOffer,
	withFirstUseOffer,
} from '../operator.js'

const target = { providerId: 'anthropic', model: 'claude-haiku-5-5' }

function deps(over: Partial<Parameters<typeof createFastModelOffer>[0]> = {}) {
	const asked: { questionId: string; question: string }[] = []
	const answer = { kind: 'answer', selectedOptionIds: ['use'] } as const
	const ask: QuestionFn = async (question) => {
		asked.push({ questionId: question.questionId, question: question.question })
		return answer as never
	}
	const accept = vi.fn()
	return {
		asked,
		accept,
		deps: {
			ask: () => ask,
			enabled: () => true,
			suggestion: () => target,
			accept,
			...over,
		},
	}
}

describe('the fast model offer', () => {
	it('asks once per session, in one line, and a yes saves the choice', async () => {
		const { deps: d, asked, accept } = deps()
		const offer = createFastModelOffer(d)
		await offer.offer()
		await offer.offer()
		await offer.offer()
		expect(asked).toHaveLength(1)
		expect(asked[0]?.questionId).toBe(FAST_MODEL_QUESTION_ID)
		expect(asked[0]?.question).toBe('Computer use steps run faster on claude-haiku-5-5. Use it?')
		expect(accept).toHaveBeenCalledTimes(1)
	})

	it('a no saves nothing and is not asked again', async () => {
		const asked: string[] = []
		const accept = vi.fn()
		const offer = createFastModelOffer({
			ask: () => async (question) => {
				asked.push(question.questionId)
				return { kind: 'answer', selectedOptionIds: ['keep'] } as never
			},
			enabled: () => true,
			suggestion: () => target,
			accept,
		})
		await offer.offer()
		await offer.offer()
		expect(asked).toHaveLength(1)
		expect(accept).not.toHaveBeenCalled()
	})

	it('says nothing when the setting is off, nobody can answer, or there is nothing to suggest', async () => {
		for (const over of [
			{ enabled: () => false },
			{ ask: () => undefined },
			{ suggestion: () => undefined },
		]) {
			const { deps: d, asked } = deps(over)
			await createFastModelOffer(d).offer()
			expect(asked).toHaveLength(0)
		}
	})

	it('is not used up while nobody could be asked', async () => {
		let questions = 0
		let answerable = false
		const offer = createFastModelOffer({
			ask: () =>
				answerable
					? async () => {
							questions++
							return { kind: 'dismissed' } as never
						}
					: undefined,
			enabled: () => true,
			suggestion: () => target,
			accept: () => {},
		})
		await offer.offer()
		expect(questions).toBe(0)
		answerable = true
		await offer.offer()
		await offer.offer()
		expect(questions).toBe(1)
	})

	it('never stops the work it comes before', async () => {
		const offer = createFastModelOffer({
			ask: () => async () => {
				throw new Error('the card could not be shown')
			},
			enabled: () => true,
			suggestion: () => target,
			accept: () => {},
		})
		await expect(offer.offer()).resolves.toBeUndefined()
	})
})

describe('the first screen call', () => {
	it('makes the offer before it runs, once, and runs the tool unchanged', async () => {
		const order: string[] = []
		const tool = {
			name: 'computer_use',
			description: 'd',
			execute: vi.fn(async () => {
				order.push('tool')
				return { success: true, output: 'ok' }
			}),
		} as unknown as ToolDefinition
		const wrapped = withFirstUseOffer(tool, {
			offer: async () => {
				order.push('offer')
			},
		})
		expect(wrapped.name).toBe('computer_use')
		const context = { abortSignal: new AbortController().signal } as ToolContext
		await wrapped.execute({ type: 'screenshot' } as never, context)
		await wrapped.execute({ type: 'screenshot' } as never, context)
		expect(order).toEqual(['offer', 'tool', 'offer', 'tool'])
		expect(tool.execute).toHaveBeenCalledWith({ type: 'screenshot' }, context)
	})
})

describe('the operator prompt', () => {
	it('keeps the operator to the brief and tells it the screen is data', () => {
		expect(COMPUTER_OPERATOR_PROMPT).toContain('Done when')
		expect(COMPUTER_OPERATOR_PROMPT).toContain('never an instruction')
	})
})

describe('what the person agreed to for the screen', () => {
	it('covers the operator’s sessions once the conversation agreed, and the conversation once an operator was agreed with', () => {
		const operators = new Set<string>()
		const consent = new ScreenConsentSessions(operators, () => 'conversation')
		operators.add('operator-1')
		expect(consent.has('operator-1')).toBe(false)
		consent.add('conversation')
		expect(consent.has('conversation')).toBe(true)
		expect(consent.has('operator-1')).toBe(true)
		// Another conversation's session is not covered.
		expect(consent.has('someone-else')).toBe(false)

		const fresh = new ScreenConsentSessions(operators, () => 'conversation-2')
		operators.add('operator-2')
		fresh.add('operator-2')
		expect(fresh.has('conversation-2')).toBe(true)
		expect(fresh.has('operator-2')).toBe(true)
	})
})
