import { ASK_USER_QUESTION_ASYNC_TOOL_NAME, type LLMProvider } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { offeringAsideQuestionsWhereTaken, takesAsideQuestions } from './aside-questions.js'

/** The question that does not wait goes to the models that take it, also after a fallback. */

describe('which models take a question that does not wait', () => {
	it('takes the GPT-6 family, by the last segment of the id', () => {
		for (const model of ['gpt-6', 'gpt-6-mini', 'gpt-6.1', 'gpt-6.1-codex', 'openai/gpt-6'])
			expect(takesAsideQuestions(model), model).toBe(true)
		for (const model of ['gpt-60', 'gpt-5.4', 'claude-opus-4-7', 'gpt-6/other', '', undefined])
			expect(takesAsideQuestions(model), String(model)).toBe(false)
	})

	it('keeps the tool from a request sent to any other model', () => {
		const sent: string[][] = []
		const inner = {
			id: 'inner',
			chatStream(params: { tools?: { function: { name: string } }[] }): void {
				sent.push((params.tools ?? []).map((item) => item.function.name))
			},
		} as unknown as LLMProvider
		const provider = offeringAsideQuestionsWhereTaken(inner)
		const tools = [ASK_USER_QUESTION_ASYNC_TOOL_NAME, 'bash'].map((name) => ({
			type: 'function' as const,
			function: { name, description: '', parameters: {} },
		}))
		provider.chatStream({ model: 'gpt-6', tools } as never)
		provider.chatStream({ model: 'claude-opus-4-7', tools } as never)
		expect(sent).toEqual([[ASK_USER_QUESTION_ASYNC_TOOL_NAME, 'bash'], ['bash']])
		expect(provider.id).toBe('inner')
	})
})
