import { describe, expect, it } from 'vitest'

import { runtimeToolOverridesFor } from '../agent.js'
import { isTaskTool, taskCallLabel } from '../task-activity.js'

describe('the checklist tool', () => {
	it('is loaded up front even when the other planning tools wait behind a search', () => {
		const overrides = runtimeToolOverridesFor(undefined, 'deferred', [])
		expect(overrides.todo_write).toBe('active')
		expect(overrides.task_create).toBe('deferred')
		expect(overrides.search_tools).toBeUndefined()
	})

	it('follows an explicit tool list like the other planning tools', () => {
		expect(runtimeToolOverridesFor(['read'], 'active', []).todo_write).toBe('disabled')
		expect(runtimeToolOverridesFor(['read', 'todo_write'], 'active', []).todo_write).toBe('active')
	})

	it('folds into the plan block and reads as updating the plan', () => {
		expect(isTaskTool('todo_write')).toBe(true)
		expect(taskCallLabel('todo_write')).toBe('Updating the plan')
	})
})
