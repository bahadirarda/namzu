import type { ToolContext } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import {
	NOT_AN_OVERVIEW_TEXT,
	OVERVIEW_OFF_TEXT,
	type OverviewSource,
	type ProjectRef,
	UNKNOWN_PROJECT_TEXT,
} from './overview.js'
import { type ThreadRow, type ThreadsHost, buildThreadTools } from './tools.js'

const PROJECT: ProjectRef = { id: 'p1', name: 'Website' }
const context = {} as ToolContext

function fixture(overview: Partial<{ enabled: boolean; project: ProjectRef | undefined }> = {}) {
	const state = { enabled: true, project: PROJECT as ProjectRef | undefined, ...overview }
	const rows: ThreadRow[] = []
	const calls: string[] = []
	const starts: unknown[] = []
	const source: OverviewSource = { enabled: () => state.enabled, of: () => state.project }
	const host: ThreadsHost = {
		overview: source,
		list: () => rows,
		async start(input, project) {
			calls.push(`start:${input.title}`)
			starts.push(input)
			const row: ThreadRow = {
				name: input.title.toLowerCase().replace(/\W+/gu, '-'),
				title: input.title,
				state: 'working',
				projectId: project.id,
				startedAt: 1,
			}
			rows.push(row)
			return { ok: true, thread: row }
		},
		async message(name) {
			calls.push(`message:${name}`)
			return { ok: true }
		},
		async stop(name) {
			calls.push(`stop:${name}`)
			return { ok: true }
		},
	}
	const tools = Object.fromEntries(buildThreadTools(host).map((tool) => [tool.name, tool]))
	const run = (name: string, input: Record<string, unknown>) =>
		tools[name]?.execute(input as never, context) as Promise<{
			success: boolean
			output: string
			error?: string
			data?: Record<string, unknown>
		}>
	return { state, rows, calls, starts, run, tools }
}

describe('the thread tools', () => {
	it('are five, each named for one move', () => {
		expect(Object.keys(fixture().tools).sort()).toEqual([
			'list_threads',
			'message_thread',
			'read_thread',
			'start_thread',
			'stop_thread',
		])
	})

	it('start a thread that carries the project id', async () => {
		const t = fixture()
		const result = await t.run('start_thread', { title: 'Speed up search', prompt: 'Profile it.' })
		expect(result.success).toBe(true)
		expect(result.data).toMatchObject({ thread: 'speed-up-search', projectId: 'p1' })
		expect(t.rows[0]?.projectId).toBe('p1')
	})

	it.each(['start_thread', 'message_thread', 'list_threads', 'read_thread', 'stop_thread'])(
		'refuse %s in a conversation that is not an Overview, and start nothing',
		async (name) => {
			const t = fixture({ project: undefined })
			const result = await t.run(name, {
				title: 'x',
				prompt: 'y',
				thread: 'x',
				message: 'y',
			})
			expect(result.success).toBe(false)
			expect(result.error).toBe(NOT_AN_OVERVIEW_TEXT)
			expect(t.calls).toEqual([])
		},
	)

	it.each(['start_thread', 'message_thread', 'list_threads', 'read_thread', 'stop_thread'])(
		'refuse %s for a project Namzu does not know',
		async (name) => {
			const t = fixture({ project: { id: '  ', name: 'Ghost' } })
			const result = await t.run(name, { title: 'x', prompt: 'y', thread: 'x', message: 'y' })
			expect(result.error).toBe(UNKNOWN_PROJECT_TEXT)
			expect(t.calls).toEqual([])
		},
	)

	it('refuse everything once the setting is off, even in a conversation that opened with it on', async () => {
		const t = fixture()
		t.state.enabled = false
		const result = await t.run('start_thread', { title: 'a', prompt: 'b' })
		expect(result.error).toBe(OVERVIEW_OFF_TEXT)
		expect(t.calls).toEqual([])
	})

	it('refuse to stop a thread that finished or was stopped, and stop one that works', async () => {
		const t = fixture()
		t.rows.push(
			{ name: 'a', title: 'A', state: 'done', projectId: 'p1', startedAt: 1, result: 'ok' },
			{ name: 'b', title: 'B', state: 'stopped', projectId: 'p1', startedAt: 1 },
			{ name: 'c', title: 'C', state: 'working', projectId: 'p1', startedAt: 1 },
			{ name: 'd', title: 'D', state: 'needs-you', projectId: 'p1', startedAt: 1 },
		)
		expect((await t.run('stop_thread', { thread: 'a' })).error).toContain('already finished')
		expect((await t.run('stop_thread', { thread: 'b' })).error).toContain('already been stopped')
		expect((await t.run('stop_thread', { thread: 'zzz' })).error).toContain('no thread called')
		expect((await t.run('stop_thread', { thread: 'c' })).success).toBe(true)
		expect((await t.run('stop_thread', { thread: 'd', reason: 'wrong way' })).success).toBe(true)
		expect(t.calls).toEqual(['stop:c', 'stop:d'])
	})

	it('refuse a message to a stopped or unknown thread, and send one to a finished thread', async () => {
		const t = fixture()
		t.rows.push(
			{ name: 'a', title: 'A', state: 'done', projectId: 'p1', startedAt: 1 },
			{ name: 'b', title: 'B', state: 'stopped', projectId: 'p1', startedAt: 1 },
		)
		expect((await t.run('message_thread', { thread: 'b', message: 'hi' })).success).toBe(false)
		expect((await t.run('message_thread', { thread: 'nope', message: 'hi' })).success).toBe(false)
		expect((await t.run('message_thread', { thread: 'a', message: 'more' })).success).toBe(true)
		expect(t.calls).toEqual(['message:a'])
	})

	it('list the threads with their state and project, and read a result', async () => {
		const t = fixture()
		t.rows.push({
			name: 'a',
			title: 'A',
			state: 'done',
			projectId: 'p1',
			startedAt: 1,
			result: 'All green.',
		})
		const listed = await t.run('list_threads', {})
		expect(listed.output).toBe('- a (A): finished its piece of work')
		expect(listed.data).toMatchObject({
			projectId: 'p1',
			threads: [{ name: 'a', state: 'done', projectId: 'p1' }],
		})
		const read = await t.run('read_thread', { thread: 'a' })
		expect(read.output).toContain('All green.')
		t.rows.push({ name: 'w', title: 'W', state: 'working', projectId: 'p1', startedAt: 1 })
		expect((await t.run('read_thread', { thread: 'w' })).output).toContain(
			'not reported a result yet',
		)
	})

	it('say so when there are no threads', async () => {
		expect((await fixture().run('list_threads', {})).output).toBe('No threads yet.')
	})

	it('mark the read-only ones read-only and the rest not', () => {
		const t = fixture()
		const readOnly = Object.fromEntries(
			Object.values(t.tools).map((tool) => [tool.name, tool.isReadOnly?.({} as never)]),
		)
		expect(readOnly).toEqual({
			start_thread: false,
			message_thread: false,
			list_threads: true,
			read_thread: true,
			stop_thread: false,
		})
	})

	it('passes what a thread waits for and the paths it will change to the host, without empty words', async () => {
		const f = fixture()
		const result = await f.run('start_thread', {
			title: 'Second',
			prompt: 'Go.',
			after: ['first', '', '  '],
			paths: ['src', ' '],
		})
		expect(result.success, result.error).toBe(true)
		expect(f.starts[0]).toMatchObject({ after: ['first'], paths: ['src'] })
	})

	it('says a queued thread is queued, and what it waits for', async () => {
		const f = fixture()
		const host = buildThreadTools({
			overview: { enabled: () => true, of: () => PROJECT },
			list: () => [],
			async start(input, project) {
				return {
					ok: true,
					thread: {
						name: 'later',
						title: input.title,
						state: 'queued',
						projectId: project.id,
						startedAt: 1,
						note: 'Waiting for first to finish',
					},
				}
			},
			async message() {
				return { ok: true }
			},
			async stop() {
				return { ok: true }
			},
		}).find((tool) => tool.name === 'start_thread')
		const out = (await host?.execute(
			{ title: 'Later', prompt: 'x', after: ['first'] } as never,
			context,
		)) as {
			output: string
		}
		expect(out.output).toContain('is queued')
		expect(out.output).toContain('Waiting for first to finish')
		void f
	})
})
