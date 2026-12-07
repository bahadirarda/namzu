import { describe, expect, it } from 'vitest'

import { InMemoryTaskStore } from '../../../store/task/memory.js'
import type { SessionId, TurnId } from '../../../types/ids/index.js'
import type { ToolDefinition } from '../../../types/tool/index.js'
import { buildTaskTools } from '../index.js'
import { checklistLines } from '../todo-write.js'

const SESSION = '4a7c1d52-3b0e-4f8a-9c11-2d6e8f0a1b33' as SessionId
const TURN = '0199a3c2-7c1e-7b4a-9d2f-5e6a7b8c9d0e' as TurnId

describe('the checklist keeps the order of its last write', () => {
	it('puts a renamed step where it stood, not last', async () => {
		const store = new InMemoryTaskStore()
		const tools = buildTaskTools(store, { sessionId: SESSION, turnId: TURN, turnStartedAt: 0 })
		const todo = tools.find((tool) => tool.name === 'todo_write') as ToolDefinition
		const write = (todos: { content: string; status: string }[]) =>
			todo.execute(todo.inputSchema.parse({ todos }), {} as never)
		await write([
			{ content: 'Read the module', status: 'completed' },
			{ content: 'Write tests', status: 'in_progress' },
			{ content: 'Run them', status: 'pending' },
		])
		// The middle step is renamed: the store sees a new task, created last.
		await write([
			{ content: 'Read the module', status: 'completed' },
			{ content: 'Write the unit tests', status: 'in_progress' },
			{ content: 'Run them', status: 'pending' },
		])
		const tasks = await store.list({ sessionId: SESSION })
		expect(checklistLines(tasks)).toEqual([
			'1. [completed] Read the module',
			'2. [in_progress] Write the unit tests',
			'3. [pending] Run them',
		])
	})

	it('falls back to the store order for steps written before positions were kept', async () => {
		const store = new InMemoryTaskStore()
		for (const subject of ['First', 'Second']) {
			await store.create({
				sessionId: SESSION,
				turnId: TURN,
				subject,
				metadata: { todoList: true },
			})
		}
		expect(checklistLines(await store.list({ sessionId: SESSION }))).toEqual([
			'1. [pending] First',
			'2. [pending] Second',
		])
	})

	it('clips a very long step to one short line', async () => {
		const store = new InMemoryTaskStore()
		await store.create({
			sessionId: SESSION,
			turnId: TURN,
			subject: `Do this\n${'x'.repeat(5000)}`,
			metadata: { todoList: true },
		})
		const [line] = checklistLines(await store.list({ sessionId: SESSION }))
		expect(line).not.toContain('\n')
		expect((line as string).length).toBeLessThan(260)
	})

	it('carries nothing when every step is finished, since that list belongs to an earlier request', async () => {
		const store = new InMemoryTaskStore()
		const task = await store.create({
			sessionId: SESSION,
			turnId: TURN,
			subject: 'Old step',
			metadata: { todoList: true },
		})
		await store.update(task.id, { status: 'in_progress' })
		await store.update(task.id, { status: 'completed' })
		expect(checklistLines(await store.list({ sessionId: SESSION }))).toEqual([])
	})
})
