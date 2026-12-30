import { expect, it, vi } from 'vitest'
import type { ConversationView, ProjectView } from '../shared/protocol.js'
import { type Listed, RowActionsWaiting, rowNow } from './row-actions-waiting.js'

const row = (id: string, projectId: string) => ({ id, projectId, title: id }) as ConversationView
const project = (id: string, patch: Partial<ProjectView> = {}): ProjectView => ({
	id,
	name: id,
	path: `/${id}`,
	trusted: false,
	status: 'connecting',
	...patch,
})
const a = row('a', 'first')
const b = row('b', 'second')
const listed = (patch: Partial<Listed> = {}): Listed => ({
	conversations: [],
	lists: new Map(),
	projects: [project('first'), project('second')],
	...patch,
})

it('carries out each action on its own row, whatever was pressed after it', () => {
	const waiting = new RowActionsWaiting()
	const run = { pin: vi.fn(), archive: vi.fn(), again: vi.fn() }
	waiting.add({ rows: [a], kind: 'pin', run: run.pin })
	waiting.add({ rows: [b], kind: 'archive', run: run.archive })
	waiting.add({ rows: [a], kind: 'pin', run: run.again })
	expect(waiting.take(listed())).toEqual({ ready: [], gone: [] })
	const now = { ...a, title: 'as listed' }
	for (const go of waiting.take(listed({ conversations: [now, b] })).ready) go()
	expect(run.pin).not.toHaveBeenCalled()
	expect(run.archive).toHaveBeenCalledWith([b])
	expect(run.again).toHaveBeenCalledWith([now])
	expect(waiting.take(listed({ conversations: [now, b] }))).toEqual({ ready: [], gone: [] })
})

it('tells what can never go: the project has not got the row, or cannot answer', () => {
	const waiting = new RowActionsWaiting()
	waiting.add({ rows: [a], kind: 'pin', run: vi.fn() })
	waiting.add({ rows: [b], kind: 'pin', run: vi.fn() })
	const one = listed({ projects: [project('first', { status: 'error' }), project('second')] })
	expect(waiting.take(one)).toEqual({ ready: [], gone: [a] })
	expect(rowNow(b, one)).toBe('waiting')
	expect(rowNow(b, { ...one, lists: new Map([['second', {} as never]]) })).toBe('gone')
	expect(rowNow(b, { ...one, projects: [project('second', { status: 'ready' })] })).toBe('gone')
})

it('does one press on several rows in one go, with those that are there', () => {
	const waiting = new RowActionsWaiting()
	const run = vi.fn()
	const c = row('c', 'second')
	waiting.add({ rows: [b, c], kind: 'all:pin', run })
	expect(waiting.take(listed())).toEqual({ ready: [], gone: [] })
	const { ready, gone } = waiting.take(
		listed({ conversations: [b], lists: new Map([['second', {} as never]]) }),
	)
	for (const go of ready) go()
	expect(run.mock.calls).toEqual([[[b]]])
	expect(gone).toEqual([c])
})

it('asks the person one thing at a time, and does what asks nothing meanwhile', () => {
	const waiting = new RowActionsWaiting()
	const run = { first: vi.fn(), second: vi.fn(), pin: vi.fn() }
	waiting.add({ rows: [a], kind: 'move-project', run: run.first })
	waiting.add({ rows: [b], kind: 'move-project', run: run.second })
	waiting.add({ rows: [b], kind: 'pin', run: run.pin })
	const both = listed({ conversations: [a, b] })
	for (const go of waiting.take(both).ready) go()
	expect(run.first).toHaveBeenCalledWith([a])
	expect(run.pin).toHaveBeenCalledWith([b])
	// The first is still being answered.
	expect(waiting.take(both, true).ready).toEqual([])
	expect(run.second).not.toHaveBeenCalled()
	for (const go of waiting.take(both).ready) go()
	expect(run.second).toHaveBeenCalledWith([b])
})
