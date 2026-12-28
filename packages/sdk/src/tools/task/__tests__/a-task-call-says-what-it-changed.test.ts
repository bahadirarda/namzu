import { describe, expect, it } from 'vitest'

import { InMemoryTaskStore } from '../../../store/task/memory.js'
import type { SessionId, TurnId } from '../../../types/ids/index.js'
import type { ToolDefinition, ToolResult } from '../../../types/tool/index.js'
import { admitToolFacts } from '../../admit-facts.js'
import { buildTaskTools } from '../index.js'

const SESSION = '4a7c1d52-3b0e-4f8a-9c11-2d6e8f0a1b33' as SessionId
const TURN = '0199a3c2-7c1e-7b4a-9d2f-5e6a7b8c9d0e' as TurnId

function tools() {
	const store = new InMemoryTaskStore()
	const built = buildTaskTools(store, {
		sessionId: SESSION,
		turnId: TURN,
		turnStartedAt: 0,
	})
	const run = (name: string, input: unknown): Promise<ToolResult> => {
		const tool = built.find((candidate) => candidate.name === name) as ToolDefinition
		return tool.execute(tool.inputSchema.parse(input), {} as never)
	}
	return { store, run }
}

const change = (name: string, subject?: string) => ({
	kind: 'task_change',
	change: name,
	...(subject ? { subject } : {}),
})

describe('a task call says what it changed', () => {
	it('names the task a create or an update was about, a removed one too', async () => {
		const { store, run } = tools()
		expect((await run('task_create', { subject: 'Write\nthe parser' })).facts).toEqual(
			change('added', 'Write the parser'),
		)
		const [task] = await store.list({ sessionId: SESSION })
		const id = String(task?.id)
		expect((await run('task_update', { id, status: 'in_progress' })).facts).toEqual(
			change('started', 'Write the parser'),
		)
		expect((await run('task_update', { id, subject: 'Write the lexer' })).facts).toEqual(
			change('renamed', 'Write the lexer'),
		)
		expect((await run('task_update', { id, description: 'Tokens first' })).facts).toEqual(
			change('updated', 'Write the lexer'),
		)
		expect((await run('task_update', { id, status: 'deleted' })).facts).toEqual(
			change('removed', 'Write the lexer'),
		)
		// A refused call changed nothing, so it claims no change of its own.
		const missing = await run('task_update', { id, status: 'completed' })
		expect(missing.success).toBe(false)
		expect(missing.facts).toEqual(change('updated'))
		expect(admitToolFacts(missing.facts)).toEqual(change('updated'))
	})

	it('says only that a whole list was emptied', async () => {
		const { run } = tools()
		const todos = [{ content: 'Read the module', status: 'pending' }]
		expect((await run('todo_write', { todos })).facts).toBeUndefined()
		expect((await run('todo_write', { todos: [] })).facts).toEqual(change('cleared'))
	})
})
