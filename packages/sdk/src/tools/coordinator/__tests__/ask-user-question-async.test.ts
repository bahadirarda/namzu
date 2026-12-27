import { describe, expect, it, vi } from 'vitest'

import type { ToolContext } from '../../../types/tool/index.js'
import { admitToolFacts } from '../../admit-facts.js'
import { buildAskUserQuestionAsyncTool } from '../ask-user-question-async.js'

/**
 * The question that does not wait: it returns at once, puts its questions with the person only
 * where somebody can answer, and is never asked from an answer that is thrown away.
 */

const context = { toolUseId: 'toolu_1' } as ToolContext
const input = { questions: [{ title: 'Which audience?', options: ['Board'] }, { title: 'When?' }] }

describe('ask_user_question_async', () => {
	it('hands its questions over and returns, with nothing to wait for', async () => {
		const ask = vi.fn()
		const tool = buildAskUserQuestionAsyncTool({ answerable: () => true, ask })
		const result = await tool.execute(input, context)
		expect(result).toMatchObject({
			success: true,
			facts: { kind: 'async_questions', questions: input.questions },
		})
		expect(result.output).toContain('do not wait for it')
		expect(ask).toHaveBeenCalledExactlyOnceWith(input.questions, 'toolu_1')
		expect(tool.executionBarrier).toBe(true)
	})

	it('asks nothing where nobody can answer, and says so', async () => {
		const ask = vi.fn()
		const tool = buildAskUserQuestionAsyncTool({ answerable: () => false, ask })
		const result = await tool.execute(input, context)
		expect(result.success).toBe(false)
		expect(result.error).toContain('without assuming consent')
		expect(result.facts).toBeUndefined()
		expect(ask).not.toHaveBeenCalled()
	})

	it('takes no more than a card and a terminal row can hold', () => {
		const { inputSchema } = buildAskUserQuestionAsyncTool({ answerable: () => true })
		const takes = (questions: unknown) => inputSchema.safeParse({ questions }).success
		expect(takes(input.questions)).toBe(true)
		expect(takes([])).toBe(false)
		expect(takes([{ title: 'x', options: [] }])).toBe(false)
		expect(takes([{ title: 'x'.repeat(2_001) }])).toBe(false)
		// The bound of an option is in bytes.
		expect(takes([{ title: 'x', options: ['é'.repeat(256)] }])).toBe(true)
		expect(takes([{ title: 'x', options: ['é'.repeat(257)] }])).toBe(false)
		expect(takes(Array.from({ length: 33 }, () => ({ title: 'x' })))).toBe(false)
	})
})

describe('the facts of what a call left with the person', () => {
	it('are admitted whole or not at all', () => {
		const asked = { kind: 'async_questions', questions: input.questions }
		expect(admitToolFacts(asked)).toEqual(asked)
		expect(admitToolFacts({ kind: 'async_questions', questions: [{ title: '' }] })).toBeUndefined()
		const task = { kind: 'task_suggestion', taskId: 't', title: 'a', tldr: 'b', prompt: 'c' }
		expect(admitToolFacts(task)).toEqual(task)
		expect(admitToolFacts({ ...task, prompt: 'x'.repeat(32_001) })).toBeUndefined()
		expect(admitToolFacts({ kind: 'task_withdrawn', taskId: 't' })).toEqual({
			kind: 'task_withdrawn',
			taskId: 't',
		})
		expect(admitToolFacts({ kind: 'task_withdrawn' })).toBeUndefined()
	})
})
