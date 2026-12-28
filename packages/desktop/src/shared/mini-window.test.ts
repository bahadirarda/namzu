import { describe, expect, it } from 'vitest'
import { MINI_LIFETIME_MS, MiniMemory, type MiniSource, miniItems } from './mini-window.js'
import { type ThreadState, emptyThread } from './projection.js'
import type { ConversationView, PermissionView } from './protocol.js'

/** What the mini window lists, in what order, and for how long. */

const NOW = Date.parse('2026-12-28T12:00:00.000Z')
const at = (ago: number) => new Date(NOW - ago).toISOString()
const HOUR = 60 * 60 * 1000

function source(
	id: string,
	thread: Partial<ThreadState> = {},
	over: Partial<Omit<MiniSource, 'view' | 'thread'>> & { view?: Partial<ConversationView> } = {},
): MiniSource {
	const { view, ...rest } = over
	return {
		view: { id, projectId: 'p', title: id, updatedAt: at(0), ...view } as ConversationView,
		thread: { ...emptyThread(), turn: 1, ...thread },
		waiting: [],
		unread: false,
		...rest,
	}
}
const request = (id: string): PermissionView => ({
	id,
	sessionId: 's',
	projectId: 'p',
	calls: [{ id, name: 'bash', input: {}, isDestructive: false }],
})
const listed = (
	sources: MiniSource[],
	dismissed: ReadonlyMap<string, string> = new Map(),
	now = NOW,
) => miniItems(sources, dismissed, now).map((item) => [item.sessionId, item.status])

it('lists what needs the person, then failures, then new replies, then work, newest first', () => {
	const running = { running: true }
	expect(
		listed([
			source('quiet'),
			source('working', running),
			source('new-old', {}, { unread: true, view: { updatedAt: at(2 * HOUR) } }),
			source('broke', { error: 'No credit left.' }),
			source('new', {}, { unread: true }),
			source('asks', running, { waiting: [request('r1')] }),
		]),
	).toEqual([
		['asks', 'waiting'],
		['broke', 'failed'],
		['new', 'ready'],
		['new-old', 'ready'],
		['working', 'running'],
	])
})

it('lists a scheduled conversation only when it needs the person or failed', () => {
	const scheduled = { view: { scheduled: true as const } }
	expect(
		listed([
			source('working', { running: true }, scheduled),
			source('new', {}, { ...scheduled, unread: true }),
			source('broke', { error: 'x' }, scheduled),
			source('asks', {}, { ...scheduled, waiting: [request('r1')] }),
		]),
	).toEqual([
		['asks', 'waiting'],
		['broke', 'failed'],
	])
})

describe('how long a row stays', () => {
	const old = (ago: number) => ({ view: { updatedAt: at(ago) } })

	it.each([
		['failed', { error: 'x' }, {}],
		['waiting', {}, { waiting: [request('r1')] }],
		['ready', {}, { unread: true }],
	] as const)('drops a %s one after its time', (status, thread, over) => {
		const life = MINI_LIFETIME_MS[status]
		expect(listed([source('in', thread, { ...over, ...old(life - 1000) })])).toHaveLength(1)
		expect(listed([source('out', thread, { ...over, ...old(life + 1000) })])).toEqual([])
	})

	it('keeps work listed however long it runs', () => {
		expect(listed([source('long', { running: true }, old(30 * 24 * HOUR))])).toHaveLength(1)
	})

	it('counts from the reply’s end or the request’s arrival, not the conversation’s date', () => {
		const memory = new MiniMemory()
		const stale = old(48 * HOUR)
		const asks = source('asks', {}, { ...stale, waiting: [request('r1')] })
		const [first] = memory.apply([asks], NOW)
		expect(listed([first as MiniSource])).toHaveLength(1)
		// The same request seen later has not arrived again.
		const [later] = memory.apply([asks], NOW + 25 * HOUR)
		expect(listed([later as MiniSource], new Map(), NOW + 25 * HOUR)).toEqual([])
		memory.ended('broke', true, NOW)
		const [broke] = memory.apply([source('broke', { error: 'x' }, stale)], NOW)
		expect(listed([broke as MiniSource])).toHaveLength(1)
	})
})

describe('a dismissed row', () => {
	const rows = (sources: MiniSource[], dismissed: Map<string, string>) => listed(sources, dismissed)

	it('stays away until the conversation moves on', () => {
		const first = source('a', { turn: 1, error: 'x' })
		const key = miniItems([first], new Map(), NOW)[0]?.key as string
		const dismissed = new Map([['a', key]])
		expect(rows([first], dismissed)).toEqual([])
		expect(rows([source('a', { turn: 2, error: 'x' })], dismissed)).toEqual([['a', 'failed']])
	})

	it('comes back for a new request inside the same turn', () => {
		const asks = (id: string) => source('a', { turn: 1 }, { waiting: [request(id)] })
		const dismissed = new Map([['a', miniItems([asks('r1')], new Map(), NOW)[0]?.key as string]])
		expect(rows([asks('r1')], dismissed)).toEqual([])
		expect(rows([asks('r2')], dismissed)).toEqual([['a', 'waiting']])
	})

	it('does not come back because its history was let go', () => {
		const dismissed = new Map([['a', '3']])
		expect(rows([source('a', { turn: 0 }, { unread: true })], dismissed)).toEqual([])
		expect(rows([source('a', { turn: 0 }, { waiting: [request('r1')] })], dismissed)).toEqual([
			['a', 'waiting'],
		])
	})
})

describe('what was not seen', () => {
	const ready = (memory: MiniMemory, thread: Partial<ThreadState> = {}) =>
		listed(memory.apply([source('a', thread)], NOW))

	it('is new when it finished while the person was elsewhere, until they see it', () => {
		const memory = new MiniMemory()
		memory.ended('a', false, NOW)
		expect(ready(memory)).toEqual([['a', 'ready']])
		memory.seen(new Set(['another']))
		expect(ready(memory)).toEqual([['a', 'ready']])
		memory.seen(new Set(['a']))
		expect(ready(memory)).toEqual([])
	})

	it('is not new when the person was looking, or once it works again', () => {
		const memory = new MiniMemory()
		memory.ended('a', true, NOW)
		expect(ready(memory)).toEqual([])
		memory.ended('a', false, NOW)
		ready(memory, { running: true })
		expect(ready(memory)).toEqual([])
	})
})
