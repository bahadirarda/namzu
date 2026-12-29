import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { QueuedMessageView } from '../shared/protocol.js'
import { pendingMessages } from './pending-messages.js'
import { PendingTail } from './pending-tail.js'

const item = (id: string, prompt = id): QueuedMessageView => ({ id, prompt })
const thread = (over: Partial<Parameters<typeof pendingMessages>[0]> = {}) => ({
	running: true,
	stopReason: undefined,
	liveInputs: [],
	queuedItems: [],
	...over,
})
const live = (id: string, status: 'pending' | 'delivered' | 'unknown' = 'pending') => ({
	id,
	prompt: id,
	status,
	timelineIndex: 0,
})

it('lists what was sent into the reply first, then what waits for it, in order', () => {
	const result = pendingMessages(
		thread({ liveInputs: [live('s1'), live('s2')], queuedItems: [item('q1'), item('q2')] }),
	)
	expect(result.rows.map((row) => [row.id, row.kind, row.note, row.editable])).toEqual([
		['s1', 'steer', 'Sending to this reply', false],
		['s2', 'steer', 'Sending to this reply', false],
		['q1', 'queued', 'After this reply', true],
		['q2', 'queued', 'After this reply', true],
	])
	expect(result.hold).toBeUndefined()
})

it('says a queued message leaves the open request open', () => {
	const open = { id: 'p', tool: 'write' } as never
	const waiting = pendingMessages({ ...thread({ queuedItems: [item('q1')] }), permissions: [open] })
	expect(waiting.rows.map((row) => row.note)).toEqual([
		'After this reply. The request above stays open until you answer it',
	])
	expect(
		pendingMessages({ ...thread({ queuedItems: [item('q1')] }), permissions: [] }).rows[0]?.note,
	).toBe('After this reply')
})

it('words only what goes into the reply as waiting for the running command', () => {
	const rows = pendingMessages({
		...thread({ liveInputs: [live('s1')], queuedItems: [item('q1')] }),
		activeToolIds: ['t'],
		tools: {
			t: { status: 'pending', callView: { kind: 'terminal', command: 'npm test' } },
		} as never,
		commandsMovable: true,
	}).rows
	// The one press that moves the command is offered on both; only the first goes in after it.
	expect(rows.map((row) => [row.id, row.note, row.shows, row.movable])).toEqual([
		['s1', 'Waiting for npm test', true, true],
		['q1', 'After this reply', undefined, true],
	])
})

it('drops a delivered message, says an unconfirmed one is unconfirmed, and shows no steer once settled', () => {
	expect(
		pendingMessages(thread({ liveInputs: [live('a', 'delivered'), live('b', 'unknown')] })).rows,
	).toMatchObject([{ id: 'b', note: 'Delivery not confirmed' }])
	expect(pendingMessages(thread({ running: false, liveInputs: [live('a')] })).rows).toEqual([])
})

// A parked message runs only when the person runs it (0581a548): the engine marks it `paused`.
it('says why parked messages are held, and offers to resume them', () => {
	const queuedItems = [{ ...item('q'), paused: true as const }]
	const held = (running: boolean, stopReason?: 'cancelled' | 'error' | 'end_turn') =>
		pendingMessages(thread({ running, stopReason, queuedItems }))
	expect(held(false, 'cancelled')).toMatchObject({
		hold: 'Paused because the reply was stopped',
		resumable: true,
		rows: [{ note: 'Paused', paused: true, editable: true }],
	})
	expect(held(false, 'error').hold).toBe('Paused after the failed reply')
	expect(held(false, 'end_turn').hold).toBe('Paused. Nothing is sent until you resume')
	expect(held(true).hold).toBe('Paused messages run only when you resume them')
	// One that is not parked waits for its turn, however the last reply ended.
	const waiting = pendingMessages(
		thread({ running: false, stopReason: 'cancelled', queuedItems: [item('q')] }),
	)
	expect(waiting.hold).toBeUndefined()
	expect(waiting.resumable).toBeUndefined()
	expect(waiting.rows).toMatchObject([{ note: 'After this reply' }])
})

function render(
	actions: Partial<Parameters<typeof PendingTail>[0]['actions']> = {},
	editing: string | null = null,
) {
	return renderToStaticMarkup(
		createElement(PendingTail, {
			pending: pendingMessages(thread({ liveInputs: [live('s')], queuedItems: [item('q')] })),
			actions: {
				onSendNow: vi.fn(),
				onSave: vi.fn(async () => {}),
				onRemove: vi.fn(),
				canSendNow: true,
				...actions,
			},
			editing,
			onEditingChange: vi.fn(),
		}),
	)
}

it('draws each waiting message as a row that does not look sent, in order, under one count', () => {
	const html = render()
	expect(html.split('2 messages waiting<')).toHaveLength(2)
	expect(html).not.toContain('data-composer-tray')
	const rows = html.split('data-pending-message-id=').slice(1)
	expect(rows).toHaveLength(2)
	expect(rows[0]).toContain('data-pending-kind="steer"')
	expect(rows[1]).toContain('data-pending-kind="queued"')
	for (const row of rows) {
		expect(row).toContain('class="pending-preview"')
		expect(row).not.toContain('message-bubble')
		expect(row).not.toContain('is-user')
	}
	expect(html.indexOf('data-pending-kind="steer"')).toBeLessThan(
		html.indexOf('data-pending-kind="queued"'),
	)
})

it('keeps the note readable to a screen reader, and visible only when delivery is unsure or some messages are parked', () => {
	const html = render()
	expect(html).toContain('Sending to this reply')
	expect(html).not.toMatch(/class="pending-note"[^>]*>Sending to this reply/)
	const stopped = (queuedItems: QueuedMessageView[]) =>
		renderToStaticMarkup(
			createElement(PendingTail, {
				pending: pendingMessages(thread({ running: false, stopReason: 'cancelled', queuedItems })),
				actions: {
					onSendNow: vi.fn(),
					onSave: vi.fn(async () => {}),
					onRemove: vi.fn(),
					canSendNow: true,
				},
				editing: null,
				onEditingChange: vi.fn(),
			}),
		)
	// Every row parked: the line above says so once, and the row keeps it for a screen reader.
	const parked = stopped([{ ...item('q'), paused: true }])
	expect(parked).toContain('Paused because the reply was stopped')
	expect(parked).toContain('<span class="sr-only">Paused</span>')
	expect(parked).not.toMatch(/class="pending-note"/)
	// Only some parked: the row that is says so itself.
	const mixed = stopped([{ ...item('q'), paused: true }, item('r')])
	const [first, second] = mixed.split('data-pending-message-id=').slice(1)
	expect(first).toMatch(/class="pending-note"[^>]*>Paused</)
	expect(second).not.toMatch(/class="pending-note"/)
})

it('draws nothing when no message is waiting', () => {
	expect(
		renderToStaticMarkup(
			createElement(PendingTail, {
				pending: { rows: [] },
				actions: {
					onSendNow: vi.fn(),
					onSave: vi.fn(async () => {}),
					onRemove: vi.fn(),
					canSendNow: true,
				},
				editing: null,
				onEditingChange: vi.fn(),
			}),
		),
	).toBe('')
})

it('offers Send now only on a message still waiting, and Edit and Remove only where it can still be taken back', () => {
	const rows = render().split('data-pending-message-id=').slice(1)
	expect(rows).toHaveLength(2)
	// A message already in the reply has nothing left for Send now to do.
	expect(rows[0]).not.toContain('Send now')
	expect(rows[0]).not.toContain('Edit')
	expect(rows[0]).not.toContain('Remove')
	expect(rows[1]).toContain('Send now')
	expect(rows[1]).toContain('Edit')
	expect(rows[1]).toContain('Remove')
})

it('turns the row being edited into an editor and says its keys', () => {
	const html = render({}, 'q')
	expect(html).toContain('aria-label="Edit waiting message"')
	expect(html).toContain('Enter saves · Shift+Enter adds a line · Esc cancels')
	// A message already sent into the reply never opens an editor.
	expect(render({}, 's')).not.toContain('Edit waiting message')
})

it('disables every action while the conversation is not ready, and hides Send now where it cannot work', () => {
	const off = render({ disabled: true })
	for (const label of ['Send now: q', 'Edit: q', 'Remove: q'])
		expect(off.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0]).toMatch(
			/\bdisabled=/,
		)
	expect(render({ canSendNow: false })).not.toContain('Send now')
})

it('keeps the same rows, in the same order and under the same ids, when Send now takes waiting messages into the reply', () => {
	const before = pendingMessages(thread({ queuedItems: [item('a'), item('b'), item('c')] }))
	// Send now on b: a and b move into the reply, c still waits.
	const taken = pendingMessages(
		thread({ liveInputs: [live('a'), live('b')], queuedItems: [item('c')] }),
	)
	expect(before.rows.map((row) => row.id)).toEqual(['a', 'b', 'c'])
	expect(taken.rows.map((row) => [row.id, row.kind, row.note, row.editable])).toEqual([
		['a', 'steer', 'Sending to this reply', false],
		['b', 'steer', 'Sending to this reply', false],
		['c', 'queued', 'After this reply', true],
	])
	// Once the model has read them they are messages, not rows.
	expect(
		pendingMessages(
			thread({
				liveInputs: [live('a', 'delivered'), live('b', 'delivered')],
				queuedItems: [item('c')],
			}),
		).rows.map((row) => row.id),
	).toEqual(['c'])
})

it('says what sending a waiting message now would do to it', () => {
	const when = (
		over: Partial<Parameters<typeof pendingMessages>[0]>,
		extra: Partial<QueuedMessageView> = {},
	) =>
		pendingMessages(thread({ queuedItems: [{ ...item('q'), ...extra }], ...over })).rows.at(-1)
			?.sends
	expect(when({ liveInputSupported: true })).toBe('step')
	expect(when({ liveInputSupported: false })).toBe('stops')
	// A command and a message with files cannot be read into the running reply.
	expect(when({ liveInputSupported: true }, { command: true })).toBe('stops')
	expect(when({ liveInputSupported: true }, { attachments: [{ id: 'f' } as never] })).toBe('stops')
	expect(when({ running: false, stopReason: 'end_turn' })).toBe('starts')
	// Nothing is promised of one that cannot be sent as it is, or of one already on its way.
	expect(when({}, { lost: ['notes.txt'] })).toBeUndefined()
	expect(pendingMessages(thread({ liveInputs: [live('s')] })).rows[0]?.sends).toBeUndefined()
})

const card = (
	queued: QueuedMessageView[],
	over: Partial<Parameters<typeof pendingMessages>[0]> = {},
) =>
	renderToStaticMarkup(
		createElement(PendingTail, {
			pending: pendingMessages(thread({ queuedItems: queued, ...over })),
			actions: {
				onSendNow: vi.fn(),
				onSave: vi.fn(async () => {}),
				onRemove: vi.fn(),
				onClearAll: vi.fn(async () => {}),
				canSendNow: true,
			},
			editing: null,
			onEditingChange: vi.fn(),
		}),
	)

it('keeps one message as a row, and folds two or more into a shut bar that names the next', () => {
	const one = card([item('a')])
	expect(one).not.toContain('pending-toggle')
	expect(one).not.toMatch(/<ul[^>]*hidden/)
	const two = card([item('a'), item('b')])
	expect(two).toMatch(/class="pending-toggle" aria-expanded="false"/)
	expect(two).toContain('2 messages waiting')
	expect(two).toContain('Up next: a')
	expect(two).toMatch(/<ul[^>]*hidden/)
	// Removing them all is offered in the open list only.
	expect(two).not.toContain('Remove all')
})

it('names the next by its files where it has no words', () => {
	const files = { attachments: [{ id: 'f', name: 'one.png' } as never] }
	expect(card([{ id: 'a', prompt: '', ...files }, item('b')])).toContain('Up next: one.png')
})

it('starts open where a message asks something of the person, with Remove all under it', () => {
	const paused = card(
		[
			{ ...item('a'), paused: true },
			{ ...item('b'), paused: true },
		],
		{ running: false, stopReason: 'cancelled' },
	)
	expect(paused).toMatch(/class="pending-toggle" aria-expanded="true"/)
	expect(paused).not.toMatch(/<ul[^>]*hidden/)
	expect(paused).toContain('Remove all')
})

it('shows what a waiting command printed, and offers no way to send one that never ran', () => {
	const rows = (text: string) =>
		renderToStaticMarkup(
			createElement(PendingTail, {
				pending: {
					rows: [{ id: 'c', kind: 'not-sent', text, note: 'Not sent', editable: false }],
				},
				actions: {
					onSendNow: vi.fn(),
					onSave: vi.fn(async () => {}),
					onRemove: vi.fn(),
					onSendAgain: vi.fn(),
					onPutBack: vi.fn(),
					canSendNow: true,
				},
				editing: null,
				onEditingChange: vi.fn(),
			}),
		)
	const stopped = rows(
		'<shell-input>npm test</shell-input>\n<shell-output>2 passed so far</shell-output>\n<shell-exit>stopped</shell-exit>',
	)
	expect(stopped).toContain('data-shell-cell')
	expect(stopped).toContain('2 passed so far')
	expect(stopped).toContain('Stopped before it finished')
	expect(stopped).not.toContain('&lt;shell-output')
	expect(stopped).toContain('Send again')
	const neverRan = rows('<shell-input>npm test</shell-input>')
	expect(neverRan).toContain('! npm test')
	expect(neverRan).not.toContain('Send again')
	expect(neverRan).toContain('Put back in the box')
})
