import { describe, expect, it, vi } from 'vitest'
import { ScreenVoiceEvents } from './screen-voice-events.js'

const created = { type: 'session.created', session: { id: 'screen-session' } }
const text = '{"kind":"task","text":"Open TextEdit"}'
const begin = (id = 'cmd-1', type = 'computer.text') => ({
	op: 'begin',
	command_id: id,
	command_type: type,
})
const delta = (append: unknown, id = 'cmd-1', field = 'text') => ({
	op: 'delta',
	command_id: id,
	field,
	append,
})
const ready = (value: unknown = text, id = 'cmd-1', type = 'computer.text') => ({
	op: 'ready',
	command_id: id,
	command: { type, text: value },
})
const batch = (seq: unknown, ...updates: unknown[]) => ({
	type: 'computer.commands',
	batch_seq: seq,
	updates,
})
const complete = (seq: number, id = 'cmd-1') => batch(seq, begin(id), ready(text, id))

function fixture() {
	const result = vi.fn()
	const failed = vi.fn()
	const events = new ScreenVoiceEvents({ id: created.session.id, result, failed })
	return { events, result, failed }
}

describe('screen voice data channel', () => {
	it('matches the negotiated session and publishes only a complete result with matching chunks', () => {
		const { events, result, failed } = fixture()
		events.receive(JSON.stringify(created))
		events.receive({ type: 'computer.inspect.started', command: { text } })
		events.receive(batch(1, begin()))
		events.receive(batch(2, delta(text.slice(0, 8)), delta(text.slice(8))))
		expect(result).not.toHaveBeenCalled()
		events.receive(batch(3, ready()))
		expect(result).toHaveBeenCalledExactlyOnceWith({ kind: 'task', task: 'Open TextEdit' })
		expect(failed).not.toHaveBeenCalled()
	})

	it('acknowledges the exact handshake and invalidates proposals before newer commands or safety', () => {
		const seen: string[] = []
		const events = new ScreenVoiceEvents({
			id: created.session.id,
			connected: () => seen.push('connected'),
			invalidate: () => seen.push('invalidated'),
			result: () => seen.push('ready'),
			failed: () => seen.push('failed'),
		})
		events.receive(created)
		events.receive(complete(1))
		events.receive({ type: 'computer.safety.started' })
		events.receive({ type: 'computer.safety.finished', outcome: 'allowed' })
		events.receive(batch(2, begin('cmd-2')))
		expect(seen).toEqual(['connected', 'invalidated', 'ready', 'invalidated', 'invalidated'])
		events.receive(created)
		expect(seen.at(-1)).toBe('failed')
	})

	it('supports a command without deltas, ordered commands, and inert statuses', () => {
		const { events, result, failed } = fixture()
		events.receive(created)
		events.receive(complete(1))
		events.receive({ type: 'computer.label.updated', text })
		events.receive(complete(2, 'cmd-2'))
		expect(result).toHaveBeenCalledTimes(2)
		expect(failed).not.toHaveBeenCalled()
	})

	it.each([
		{ type: 'session.created', session: { id: 'other' } },
		{ type: 'status' },
		complete(1),
		[],
		'not json',
		'x'.repeat(65_537),
	])('requires an exact first handshake before accepting any commands %#', (event) => {
		const { events, result, failed } = fixture()
		events.receive(event)
		events.receive(created)
		events.receive(complete(1))
		expect(result).not.toHaveBeenCalled()
		expect(failed).toHaveBeenCalledOnce()
	})

	it.each([
		created,
		batch(0, begin()),
		batch(2, begin()),
		batch('1', begin()),
		batch(1.5, begin()),
		batch(1),
		batch(1, ...Array.from({ length: 65 }, () => begin())),
		batch(1, ready()),
		batch(1, delta(text)),
		batch(1, begin('cmd-1', 'computer.click')),
		batch(1, begin(), begin('cmd-2')),
		batch(1, begin(), delta(text, 'other')),
		batch(1, begin(), delta(text, 'cmd-1', 'command')),
		batch(1, begin(), delta('x'.repeat(4097))),
		batch(1, begin(), delta('different'), ready()),
		batch(1, begin(), ready(text, 'other')),
		batch(1, begin(), ready(text, 'cmd-1', 'computer.click')),
		batch(1, begin(), ready('not a validated intent')),
		batch(1, begin(), ready({ kind: 'task', text: 'Open TextEdit' })),
		batch(1, begin(), { op: 'cancelled', command_id: 'cmd-1' }),
		batch(1, begin(), ready(), { op: 'unknown', command_id: 'cmd-2' }),
	])('fails closed before publishing a malformed batch %#', (event) => {
		const { events, result, failed } = fixture()
		events.receive(created)
		events.receive(event)
		events.receive(complete(2))
		expect(result).not.toHaveBeenCalled()
		expect(failed).toHaveBeenCalledOnce()
	})

	it.each([complete(1, 'another'), complete(2), complete(3, 'another')])(
		'fails once on sequence gaps, batch replays or command-id replays %#',
		(replay) => {
			const { events, result, failed } = fixture()
			events.receive(created)
			events.receive(complete(1))
			events.receive(replay)
			events.receive(complete(2, 'fresh'))
			expect(result).toHaveBeenCalledOnce()
			expect(failed).toHaveBeenCalledOnce()
		},
	)

	it('bounds the number of unique ids remembered without ever permitting a replay', () => {
		const { events, result, failed } = fixture()
		events.receive(created)
		for (let number = 1; number <= 1024; number++) events.receive(complete(number, `cmd-${number}`))
		expect(result).toHaveBeenCalledTimes(1024)
		events.receive(complete(1025, 'outside-cap'))
		expect(result).toHaveBeenCalledTimes(1024)
		expect(failed).toHaveBeenCalledOnce()
	})

	it('discards commands active during safety review and accepts fresh commands after allowance', () => {
		const { events, result, failed } = fixture()
		events.receive(created)
		events.receive(batch(1, begin()))
		events.receive({ type: 'computer.safety.started' })
		events.receive(batch(2, ready()))
		events.receive(batch(3, begin('cmd-2'), delta(text, 'cmd-2')))
		events.receive({ type: 'computer.safety.finished', outcome: 'allowed' })
		events.receive(batch(4, ready(text, 'cmd-2')))
		expect(result).not.toHaveBeenCalled()
		events.receive(complete(5, 'cmd-3'))
		expect(result).toHaveBeenCalledExactlyOnceWith({ kind: 'task', task: 'Open TextEdit' })
		expect(failed).not.toHaveBeenCalled()
	})

	it.each([
		{ type: 'computer.safety.finished', outcome: 'denied' },
		{ type: 'computer.safety.finished', allowed: true },
		{ type: 'computer.safety.started' },
		{ type: 'computer.input.nack' },
		{ type: 'computer.command.cancelled' },
		{ type: 'session.closed' },
		{ type: 'hangup' },
		{ type: 'error' },
	])(
		'treats a denied review, duplicate review, cancellation, error or hangup as terminal %#',
		(event) => {
			const { events, result, failed } = fixture()
			events.receive(created)
			events.receive(batch(1, begin()))
			events.receive({ type: 'computer.safety.started' })
			events.receive(event)
			events.receive({ type: 'computer.safety.finished', outcome: 'allowed' })
			events.receive(batch(2, ready()))
			expect(result).not.toHaveBeenCalled()
			expect(failed).toHaveBeenCalledOnce()
		},
	)

	it('silently ignores all messages after a local close', () => {
		const { events, result, failed } = fixture()
		events.receive(created)
		events.receive(batch(1, begin()))
		events.close()
		events.close()
		events.receive(batch(2, ready()))
		events.receive({ type: 'error' })
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
	})
})
