import { describe, expect, it, vi } from 'vitest'

import { toAcpTaskUpdate } from '../../../bridge/acp/tasks.js'
import { TurnRecorder } from '../../../manager/session/turn-recorder.js'
import { EventTranslator } from '../../../runtime/query/events.js'
import { InMemorySessionLog } from '../../../store/session-log/index.js'
import { InMemoryTaskStore } from '../../../store/task/memory.js'
import type { SessionId, TurnId } from '../../../types/ids/index.js'
import type { SessionEvent } from '../../../types/session/index.js'
import type { ToolDefinition } from '../../../types/tool/index.js'
import { buildTaskTools } from '../index.js'
import { TODO_LIST_MARK } from '../todo-write.js'

const SESSION = '4a7c1d52-3b0e-4f8a-9c11-2d6e8f0a1b33' as SessionId
const TURN = '0199a3c2-7c1e-7b4a-9d2f-5e6a7b8c9d0e' as TurnId

function setup(store = new InMemoryTaskStore()) {
	const tools = buildTaskTools(store, { sessionId: SESSION, turnId: TURN, turnStartedAt: 0 })
	const todo = tools.find((tool) => tool.name === 'todo_write') as ToolDefinition
	const write = (todos: unknown) => todo.execute(todo.inputSchema.parse({ todos }), {} as never)
	return { store, todo, write, tools }
}

const three = (a: string, b: string, c: string) => [
	{ content: 'Read the config', status: a, activeForm: 'Reading the config' },
	{ content: 'Change the default', status: b, activeForm: 'Changing the default' },
	{ content: 'Run the tests', status: c, activeForm: 'Running the tests' },
]

describe('todo_write schema', () => {
	it('is offered with the other task tools for a list one session uses', () => {
		const { tools } = setup()
		expect(tools.map((tool) => tool.name)).toEqual([
			'task_create',
			'task_update',
			'task_list',
			'todo_write',
		])
	})

	it('accepts only the three states and refuses an empty step', () => {
		const { todo } = setup()
		const parse = (todos: unknown) => todo.inputSchema.safeParse({ todos }).success
		expect(parse(three('pending', 'in_progress', 'completed'))).toBe(true)
		expect(parse([{ content: 'x', status: 'failed' }])).toBe(false)
		expect(parse([{ content: '', status: 'pending' }])).toBe(false)
		expect(parse([{ content: 'x', status: 'pending' }])).toBe(true)
	})
})

describe('todo_write state transitions', () => {
	it('writes the whole list, then walks it forward one step at a time', async () => {
		const { store, write } = setup()
		const first = await write(three('in_progress', 'pending', 'pending'))
		expect(first.success).toBe(true)
		expect(first.data).toMatchObject({ total: 3, done: 0, created: 3 })
		const ids = (await store.list()).map((task) => task.id)

		await write(three('completed', 'in_progress', 'pending'))
		await write(three('completed', 'completed', 'in_progress'))
		const last = await write(three('completed', 'completed', 'completed'))

		const tasks = await store.list()
		expect(tasks.map((task) => task.id)).toEqual(ids)
		expect(tasks.map((task) => task.status)).toEqual(['completed', 'completed', 'completed'])
		expect(last.data).toMatchObject({ total: 3, done: 3, created: 0 })
		expect(tasks.every((task) => task.metadata?.[TODO_LIST_MARK] === true)).toBe(true)
	})

	it('refuses two running steps and changes nothing', async () => {
		const { store, write } = setup()
		const result = await write(three('in_progress', 'in_progress', 'pending'))
		expect(result.success).toBe(false)
		expect(result.output).toContain('More than one item is in_progress')
		expect(await store.list()).toEqual([])
	})

	it('never moves a closed step back', async () => {
		const { store, write } = setup()
		await write(three('completed', 'pending', 'pending'))
		await write(three('pending', 'in_progress', 'pending'))
		const [first] = await store.list()
		expect(first?.status).toBe('completed')
	})

	it('treats a closed step repeated as open in a later turn as a new step', async () => {
		const store = new InMemoryTaskStore()
		await setup(store).write(three('completed', 'completed', 'completed'))
		const later = buildTaskTools(store, {
			sessionId: SESSION,
			turnId: '0199a3c2-7c1e-7b4a-9d2f-5e6a7b8c9d0f' as TurnId,
			turnStartedAt: 0,
		}).find((tool) => tool.name === 'todo_write') as ToolDefinition
		await later.execute(
			later.inputSchema.parse({ todos: [{ content: 'Run the tests', status: 'in_progress' }] }),
			{} as never,
		)
		const tasks = await store.list()
		expect(tasks.map((task) => [task.subject, task.status])).toEqual([
			['Run the tests', 'in_progress'],
		])
	})

	it('drops a step that is left out and adds a new one', async () => {
		const { store, write } = setup()
		await write(three('in_progress', 'pending', 'pending'))
		const result = await write([
			{ content: 'Read the config', status: 'completed' },
			{ content: 'Run the tests', status: 'in_progress' },
			{ content: 'Write the note', status: 'pending' },
		])
		expect(result.data).toMatchObject({ total: 3, created: 1, dropped: 1 })
		expect((await store.list()).map((task) => task.subject).sort()).toEqual([
			'Read the config',
			'Run the tests',
			'Write the note',
		])
	})

	it('leaves tasks that other tools made alone', async () => {
		const { store, write } = setup()
		const delegated = await store.create({
			sessionId: SESSION,
			turnId: TURN,
			subject: 'Worker task',
		})
		await write(three('pending', 'pending', 'pending'))
		await write([{ content: 'Only step', status: 'in_progress' }])
		expect((await store.get(delegated.id))?.status).toBe('pending')
		expect((await store.list()).map((task) => task.subject).sort()).toEqual([
			'Only step',
			'Worker task',
		])
	})

	it('finds its own list again when a resumed session builds a new tool over the same store', async () => {
		const store = new InMemoryTaskStore()
		await setup(store).write(three('completed', 'in_progress', 'pending'))
		const resumed = setup(store)
		const result = await resumed.write(three('completed', 'completed', 'in_progress'))
		expect(result.data).toMatchObject({ total: 3, done: 2, created: 0 })
		expect(await store.list()).toHaveLength(3)
	})

	it('reads in plain words, without ids', () => {
		const { todo } = setup()
		const call = todo.presentCall?.({
			todos: three('completed', 'in_progress', 'pending'),
		} as never)
		expect(call).toMatchObject({ label: 'Update checklist · Changing the default' })
		expect(todo.presentCall?.({ todos: [] } as never)).toMatchObject({ label: 'Update checklist' })
	})
})

describe('todo_write reaches the plan box', () => {
	const LOG = {
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
		debug: vi.fn(),
		child: vi.fn(() => LOG),
	}

	it('sends task events a host draws as a checklist, the same ones a delegated plan sends', async () => {
		const recorder = new TurnRecorder({
			turnId: TURN,
			agentId: 'a',
			agentName: 'A',
			turnConfig: { model: 'mock', tokenBudget: 0, timeoutMs: 0 },
			providerId: 'mock',
			log: LOG,
			sessionId: SESSION,
			topicId: 'bcc64cd7-b81a-4dff-a633-203f1a03a837',
			projectId: 'b0f376f8-52af-4302-bf4f-d7bcf3cf34c3',
			tenantId: 'a8bb2035-b5d5-4866-815b-a67fc7085cc6',
			sessionLog: new InMemorySessionLog({ sessionId: SESSION }),
		} as any)
		await recorder.open({ session: { cwd: '/tmp' } })
		await recorder.begin()
		const store = new InMemoryTaskStore()
		const emitter = new EventTranslator(recorder)
		const stop = emitter.wireTaskStore(store, SESSION)
		const { write } = setup(store)

		await write(three('in_progress', 'pending', 'pending'))
		await write(three('completed', 'in_progress', 'pending'))

		const seen: SessionEvent[] = []
		await vi.waitFor(() => {
			seen.push(...emitter.drainPending())
			expect(seen.filter((event) => event.type === 'task_created')).toHaveLength(3)
			expect(seen.filter((event) => event.type === 'task_updated').length).toBeGreaterThanOrEqual(3)
		})
		stop()

		const rows = seen.flatMap((event) => {
			const row = toAcpTaskUpdate(event, SESSION)
			return row ? [row.task] : []
		})
		const last = new Map(rows.map((row) => [row.subject, row]))
		expect([...last.values()].map((row) => [row.subject, row.status])).toEqual([
			['Read the config', 'completed'],
			['Change the default', 'in_progress'],
			['Run the tests', 'pending'],
		])
		expect(last.get('Change the default')?.activeForm).toBe('Changing the default')
	})
})

describe('todo_write reports the list it saved', () => {
	it('names every step with its status, so a model that lost its copy reads the truth', async () => {
		const { write } = setup()
		await write(three('completed', 'in_progress', 'pending'))
		const second = await write(three('completed', 'completed', 'in_progress'))
		expect(second.output).toContain('1. [completed] Read the config')
		expect(second.output).toContain('2. [completed] Change the default')
		expect(second.output).toContain('3. [in_progress] Run the tests')
	})

	it('reports an unchanged step again, so a new request seeds its whole panel', async () => {
		const store = new InMemoryTaskStore()
		const seen: string[] = []
		store.on((event) => {
			seen.push(event.task.subject)
		})
		const { write } = setup(store)
		await write(three('completed', 'completed', 'pending'))
		seen.length = 0
		await write(three('completed', 'completed', 'completed'))
		expect(seen).toEqual(['Read the config', 'Change the default', 'Run the tests'])
	})
})
