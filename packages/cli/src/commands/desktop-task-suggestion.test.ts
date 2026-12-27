import type { ToolContext, ToolDefinition } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import {
	DISMISS_TASK_TOOL,
	SUGGEST_TASK_TOOL,
	buildTaskSuggestionTools,
} from './desktop-task-suggestion.js'

/** A task offered to the person is only an offer: facts for the app, and nothing started. */

const tool = (name: string) =>
	buildTaskSuggestionTools().find((item) => item.name === name) as ToolDefinition
const context = {} as ToolContext
const task = { title: 'Fix the date parser', tldr: 'It drops the zone.', prompt: 'In a.ts, …' }

describe('suggest_task and dismiss_task', () => {
	it('offers the task under an id that dismiss_task takes back', async () => {
		const offered = await tool(SUGGEST_TASK_TOOL).execute(task, context)
		const taskId = (offered.data as { taskId: string }).taskId
		expect(offered.facts).toEqual({ kind: 'task_suggestion', taskId, ...task })
		expect(offered.output).toContain(taskId)
		const dismiss = tool(DISMISS_TASK_TOOL)
		expect(dismiss.inputSchema.safeParse({ task_id: taskId }).success).toBe(true)
		expect(dismiss.inputSchema.safeParse({ task_id: 'task_nope' }).success).toBe(false)
		expect((await dismiss.execute({ task_id: taskId }, context)).facts).toEqual({
			kind: 'task_withdrawn',
			taskId,
		})
	})

	it('waits for the whole reply, so a discarded answer leaves no card', () => {
		for (const item of buildTaskSuggestionTools()) expect(item.executionBarrier).toBe(true)
	})
})
