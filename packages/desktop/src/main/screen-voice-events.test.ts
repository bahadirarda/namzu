import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScreenVoiceEvents } from './screen-voice-events.js'

const created = { type: 'session.created', session: { id: 'screen-session' } }
const text = '{"kind":"task","text":"Open TextEdit"}'
const reply = '{"kind":"reply","text":"Hello."}'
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
const inertReady = (id: string, type: string) => ({
	op: 'ready',
	command_id: id,
	command: { type, x: 12, y: 13 },
})
const batch = (seq: unknown, ...updates: unknown[]) => ({
	type: 'computer.commands',
	batch_seq: seq,
	updates,
})
const complete = (seq: number, id = 'cmd-1') => batch(seq, begin(id), ready(text, id))

function fixture(interrupted?: () => void) {
	const result = vi.fn()
	const failed = vi.fn()
	const issue = vi.fn()
	const unrecognized = vi.fn()
	const invalidate = vi.fn()
	const events = new ScreenVoiceEvents({
		id: created.session.id,
		result,
		failed,
		issue,
		unrecognized,
		invalidate,
		interrupted,
	})
	return { events, result, failed, issue, unrecognized, invalidate }
}

describe('continuous screen command deadline', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => {
		vi.restoreAllMocks()
		vi.useRealTimers()
	})

	it('bounds an incomplete command even with deltas, then ignores late completions and replays', () => {
		const { events, result, failed } = fixture(vi.fn())
		events.receive(created)
		expect(vi.getTimerCount()).toBe(0)
		events.receive(batch(1, begin()))
		vi.advanceTimersByTime(14_999)
		events.receive(batch(2, delta(text)))
		expect(failed).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		events.receive(batch(3, ready()))
		events.receive(complete(4))
		events.receive(complete(5, 'new'))
		expect(failed).toHaveBeenCalledExactlyOnceWith('interrupted')
		expect(result).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each(['lost', 'overdue'])(
		'ends the session when a safety decision is %s without approving or replaying',
		(mode) => {
			const { events, result, failed } = fixture()
			events.receive(created)
			events.receive({ type: 'computer.safety.started' })
			events.receive(complete(1))
			if (mode === 'lost') vi.advanceTimersByTime(15_000)
			else vi.spyOn(performance, 'now').mockReturnValueOnce(performance.now() + 15_000)
			events.receive({ type: 'computer.safety.finished', outcome: 'allowed' })
			events.receive(complete(2, 'later'))
			expect(failed).toHaveBeenCalledExactlyOnceWith('safety')
			expect(result).not.toHaveBeenCalled()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it.each(['allowed', 'closed'])('clears the safety timer when %s', (mode) => {
		const { events, failed } = fixture()
		events.receive(created)
		events.receive({ type: 'computer.safety.started' })
		if (mode === 'closed') events.close()
		else events.receive({ type: 'computer.safety.finished', outcome: 'allowed' })
		expect(vi.getTimerCount()).toBe(0)
		vi.advanceTimersByTime(15_000)
		expect(failed).not.toHaveBeenCalled()
	})

	it('rejects an overdue completion even if queued ahead of the timeout callback', () => {
		const { events, result, failed } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin()))
		vi.spyOn(performance, 'now').mockReturnValueOnce(performance.now() + 15_000)
		events.receive(batch(2, ready()))
		expect(failed).toHaveBeenCalledExactlyOnceWith('interrupted')
		expect(result).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('gives the next partial its own deadline when one batch ends an answer and begins another', () => {
		const { events, result, failed } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin()))
		vi.advanceTimersByTime(14_000)
		events.receive(batch(2, ready(reply), begin('next')))
		expect(vi.getTimerCount()).toBe(1)
		vi.advanceTimersByTime(14_999)
		events.receive(batch(3, ready(reply, 'next')))
		expect(vi.getTimerCount()).toBe(0)
		vi.advanceTimersByTime(30_000)
		expect(result).toHaveBeenCalledTimes(2)
		expect(failed).not.toHaveBeenCalled()
	})

	it.each([
		{ type: 'computer.command.cancelled', command_id: 'cmd-1' },
		batch(2, { op: 'cancelled', command_id: 'cmd-1' }),
	])('clears the timer on terminal cancellation and permits a fresh command %#', (cancel) => {
		const interrupted = vi.fn()
		const { events, result, failed } = fixture(interrupted)
		events.receive(created)
		events.receive(batch(1, begin()))
		events.receive(cancel)
		expect(vi.getTimerCount()).toBe(0)
		vi.advanceTimersByTime(15_000)
		events.receive(complete('batch_seq' in cancel ? 3 : 2, 'fresh'))
		expect(interrupted).toHaveBeenCalledOnce()
		expect(result).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('never lets a discarded partial block a continuous channel forever', () => {
		const { events, result, failed } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin()))
		vi.advanceTimersByTime(14_000)
		events.receive({ type: 'computer.input.nack' })
		vi.advanceTimersByTime(1_000)
		expect(failed).toHaveBeenCalledExactlyOnceWith('interrupted')
		expect(result).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('releases partial timers on local close or protocol failure and never arms one for typed input', () => {
		const local = fixture(vi.fn())
		const broken = fixture(vi.fn())
		const typed = fixture()
		for (const { events } of [local, broken, typed]) {
			events.receive(created)
			events.receive(batch(1, begin()))
		}
		expect(vi.getTimerCount()).toBe(2)
		local.events.close()
		broken.events.receive(batch(2, begin('other')))
		expect(vi.getTimerCount()).toBe(0)
		vi.advanceTimersByTime(15_000)
		typed.events.receive(batch(2, ready(reply)))
		expect(typed.result).toHaveBeenCalledOnce()
		expect(typed.failed).not.toHaveBeenCalled()
		expect(local.failed).not.toHaveBeenCalled()
		expect(broken.failed).toHaveBeenCalledExactlyOnceWith('protocol')
	})
})

describe('screen voice data channel', () => {
	it('reports only an inference delivery acknowledgement after the session handshake', () => {
		const accepted = vi.fn()
		const result = vi.fn()
		const failed = vi.fn()
		const options = { id: created.session.id, accepted, result, failed }
		const ack = {
			type: 'input.accepted',
			client_event_id: 'typed-01',
			delivery: 'inference_transport',
		}
		const early = new ScreenVoiceEvents(options)
		early.receive(ack)
		expect(failed).toHaveBeenCalledExactlyOnceWith('handshake')
		const events = new ScreenVoiceEvents(options)
		events.receive(created)
		for (const client_event_id of [undefined, '', ' ', 42, null, ['typed-01']])
			events.receive({ ...ack, client_event_id })
		for (const delivery of [undefined, 'queued', 'Inference_Transport', true])
			events.receive({ ...ack, delivery })
		events.receive({ ...ack, type: 'other.accepted' })
		expect(accepted).not.toHaveBeenCalled()
		events.receive(JSON.stringify(ack))
		events.close()
		events.receive(ack)
		expect(accepted).toHaveBeenCalledExactlyOnceWith('typed-01')
		expect(result).not.toHaveBeenCalled()
		expect(failed).toHaveBeenCalledOnce()
	})

	it('is idle only after a matching handshake with no unfinished command or safety review', () => {
		const { events, failed } = fixture()
		expect(events.idle).toBe(false)
		events.receive(created)
		expect(events.idle).toBe(true)
		events.receive(batch(1, begin()))
		expect(events.idle).toBe(false)
		events.receive(batch(2, delta(reply)))
		expect(events.idle).toBe(false)
		events.receive(batch(3, ready(reply)))
		expect(events.idle).toBe(true)
		events.receive({ type: 'computer.safety.started' })
		expect(events.idle).toBe(false)
		events.receive({ type: 'computer.safety.finished', outcome: 'allowed' })
		expect(events.idle).toBe(true)
		events.close()
		expect(events.idle).toBe(false)
		expect(failed).not.toHaveBeenCalled()
	})

	it.each([true, false])('rejects extra fields on detail commands (streaming=%s)', (streaming) => {
		const { events, result, failed } = fixture()
		events.receive({ ...created, session: { ...created.session, computer: { inspect: true } } })
		const updates = streaming ? [begin('extra', 'computer.inspect')] : []
		events.receive(batch(1, ...updates, ready('Click', 'extra', 'computer.inspect')))
		expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
		expect(result).not.toHaveBeenCalled()
	})
	it('only requests more detail for fresh frames of a negotiated, uninterrupted session', () => {
		const inspect = vi.fn()
		const result = vi.fn()
		const failed = vi.fn()
		const open = (enabled: unknown) => {
			const events = new ScreenVoiceEvents({
				id: created.session.id,
				inspect,
				result,
				failed,
				interrupted: vi.fn(),
			})
			events.receive({
				type: created.type,
				session: { ...created.session, computer: { inspect: enabled } },
			})
			return events
		}
		const stamp = Date.now() + 2_208_988_800_000
		let index = 0
		const detail = (input_video_capture_ntp_ms: unknown) =>
			batch(++index, {
				op: 'ready',
				command_id: `detail-${index}`,
				command: { type: 'computer.inspect' },
				input_video_capture_ntp_ms,
			})
		for (const option of [false, 'true', undefined]) {
			index = 0
			open(option).receive(detail(stamp))
		}
		expect(inspect).not.toHaveBeenCalled()
		index = 0
		const events = open(true)
		expect(inspect).not.toHaveBeenCalled()
		events.receive({ type: 'computer.inspect.started', input_video_capture_ntp_ms: stamp })
		for (const t of [undefined, Number.NaN, stamp + 60000, stamp - 5000, stamp - 0.5])
			events.receive(detail(t))
		events.receive(detail(stamp - 100))
		events.receive(detail(stamp - 100))
		events.receive(detail(stamp - 101))
		events.receive({ type: 'computer.input.nack' })
		events.receive(detail(stamp - 1))
		events.receive({ type: 'computer.safety.started' })
		events.receive(detail(Date.now() + 2_208_988_800_000))
		events.close()
		events.receive(detail(Date.now() + 2_208_988_800_000))
		expect(inspect).toHaveBeenCalledExactlyOnceWith({
			sessionId: created.session.id,
			commandId: 'detail-6',
			captureNtp: stamp - 100,
		})
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
	})
	it('waits for the matching detail command and a newer picture before accepting a selection', () => {
		const inspect = vi.fn()
		const result = vi.fn()
		const failed = vi.fn()
		const invalidate = vi.fn()
		const unrecognized = vi.fn()
		const events = new ScreenVoiceEvents({
			id: created.session.id,
			inspect,
			result,
			failed,
			invalidate,
			unrecognized,
		})
		events.receive({ ...created, session: { ...created.session, computer: { inspect: true } } })
		const stamp = Date.now() + 2_208_988_800_000 - 120
		const start = (id: string) => ({
			...begin(id, 'computer.inspect'),
			input_video_capture_ntp_ms: stamp,
		})
		const end = (command_id: string, input_video_capture_ntp_ms = stamp) => ({
			op: 'ready',
			command_id,
			input_video_capture_ntp_ms,
			command: { type: 'computer.inspect' },
		})
		events.receive(batch(1, start('old'), end('old', stamp - 1)))
		events.receive(batch(2, start('zoom')))
		expect(inspect).not.toHaveBeenCalled()
		events.receive(batch(3, end('zoom')))
		expect(inspect).toHaveBeenCalledExactlyOnceWith({
			sessionId: created.session.id,
			commandId: 'zoom',
			captureNtp: stamp,
		})
		expect(invalidate).not.toHaveBeenCalled()
		events.receive(located(4, stamp))
		expect(result).not.toHaveBeenCalled()
		expect(unrecognized).toHaveBeenCalledOnce()
		events.receive(located(5, stamp + 1))
		expect(result).toHaveBeenCalledOnce()
		events.receive(batch(6, end('zoom', stamp + 2)))
		expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
	})
	it('does not dispatch a click or boost quality when a detail command shares a batch with a task', () => {
		const inspect = vi.fn()
		const result = vi.fn()
		const failed = vi.fn()
		const events = new ScreenVoiceEvents({ id: created.session.id, inspect, result, failed })
		events.receive({ ...created, session: { ...created.session, computer: { inspect: true } } })
		events.receive(
			batch(
				1,
				{
					op: 'ready',
					command_id: 'detail',
					command: { type: 'computer.inspect' },
					input_video_capture_ntp_ms: Date.now() + 2_208_988_800_000,
				},
				begin(),
				ready(),
			),
		)
		expect(result).not.toHaveBeenCalled()
		expect(inspect).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
	})
	const located = (seq: number, first: unknown, last: unknown = first) => {
		const id = `select-${seq}`
		const body = JSON.stringify({ kind: 'select', text: 'Overview', at: '510,242' })
		return batch(seq, { ...begin(id), input_video_capture_ntp_ms: first }, delta(body, id), {
			...ready(body, id),
			input_video_capture_ntp_ms: last,
		})
	}
	it('matches a position to one picture, converting only NTP milliseconds', () => {
		const { events, result, unrecognized, failed } = fixture()
		events.receive(created)
		const now = Date.now()
		const capture = now + 2208988800000 - 325
		events.receive(located(1, capture))
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'task',
			task: 'Click "Overview".',
			at: { x: 510, y: 242 },
			capturedAt: now - 325,
		})
		events.receive(located(2, capture))
		events.receive(located(3, capture - 1))
		expect(unrecognized).toHaveBeenCalledTimes(2)
		expect(unrecognized.mock.calls).toEqual([['voiceIntentFrame'], ['voiceIntentFrame']])
		events.receive(located(4, capture + 1))
		expect(result).toHaveBeenCalledTimes(2)
		expect(failed).not.toHaveBeenCalled()
	})
	it('never converts a missing, mixed or stale picture into a global label search', () => {
		const { events, result, unrecognized, failed } = fixture()
		events.receive(created)
		const ntp = Date.now() + 2208988800000
		const values = [
			0,
			undefined,
			Number.NaN,
			'',
			ntp - 5001,
			ntp + 60000,
			ntp - 0.5,
			Date.now(),
			null,
		]
		for (const [i, v] of values.entries()) events.receive(located(i + 1, v))
		events.receive(located(values.length + 1, ntp - 40, ntp - 30))
		expect(result).not.toHaveBeenCalled()
		expect(unrecognized).toHaveBeenCalledTimes(values.length + 1)
		expect(failed).not.toHaveBeenCalled()
	})
	it('requires a picture captured after a user interruption', () => {
		const result = vi.fn()
		const events = new ScreenVoiceEvents({
			id: created.session.id,
			result,
			interrupted: vi.fn(),
			failed: vi.fn(),
		})
		events.receive(created)
		const before = Date.now() + 2208988800000 - 1
		events.receive({ type: 'computer.input.nack' })
		events.receive(located(1, before))
		expect(result).not.toHaveBeenCalled()
	})
	it.each([reply, '{"kind":"clarify","text":"Which one?"}'])(
		'keeps a newer partial and its picture valid after a late cancellation of a published answer %#',
		(answer) => {
			const interrupted = vi.fn()
			const { events, failed, result, invalidate } = fixture(interrupted)
			events.receive(created)
			events.receive(batch(1, begin('old'), ready(answer, 'old')))
			const [start, chunk, end] = located(2, Date.now() + 2_208_988_800_000 - 100).updates
			events.receive(batch(2, start, chunk))
			events.receive({ type: 'computer.command.cancelled', command_id: 'old' })
			events.receive(batch(3, end))
			expect(failed).not.toHaveBeenCalled()
			expect(interrupted).not.toHaveBeenCalled()
			expect(invalidate).toHaveBeenCalledTimes(2)
			expect(result).toHaveBeenCalledTimes(2)
			expect(result).toHaveBeenLastCalledWith(
				expect.objectContaining({ kind: 'task', task: 'Click "Overview".' }),
			)
			events.receive(complete(4, 'old'))
			expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
			expect(result).toHaveBeenCalledTimes(2)
		},
	)
	it('allows only one terminal notice for a published answer, without replaying it', () => {
		const interrupted = vi.fn()
		const { events, result, failed } = fixture(interrupted)
		events.receive(created)
		events.receive(batch(1, begin(), ready(reply)))
		const notice = { type: 'computer.command.cancelled', command_id: 'cmd-1' }
		events.receive(notice)
		expect(interrupted).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
		events.receive(notice)
		expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
		expect(result).toHaveBeenCalledOnce()
	})
	it.each([
		complete(1),
		batch(1, begin(), ready(reply), begin('bad'), ready('invalid', 'bad')),
		batch(1, begin('another'), ready(reply, 'another')),
	])('never retires a task, discarded answer or unknown id as a safe reply %#', (first) => {
		const { events, failed, issue } = fixture(vi.fn())
		events.receive(created)
		events.receive(first)
		events.receive({ type: 'computer.command.cancelled', command_id: 'cmd-1' })
		expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenCommandId')
	})
	it('preserves user intervention and active cancellation after a published reply', () => {
		const interrupted = vi.fn()
		const { events, failed, result } = fixture(interrupted)
		events.receive(created)
		events.receive(batch(1, begin(), ready(reply)))
		events.receive({ type: 'computer.input.nack', command_id: 'cmd-1' })
		events.receive(batch(2, begin('current')))
		events.receive({ type: 'computer.command.cancelled', command_id: 'current' })
		events.receive(complete(3, 'next'))
		expect(interrupted).toHaveBeenCalledTimes(2)
		expect(failed).not.toHaveBeenCalled()
		expect(result).toHaveBeenCalledTimes(2)
	})
	it.each([true, false])(
		'fails closed for cancellation in typed or review mode (typed=%s)',
		(typed) => {
			const { events, failed } = fixture(typed ? undefined : vi.fn())
			events.receive(created)
			events.receive(batch(1, begin(), ready(reply)))
			if (!typed) events.receive({ type: 'computer.safety.started' })
			events.receive({ type: 'computer.command.cancelled', command_id: 'cmd-1' })
			expect(failed).toHaveBeenCalledExactlyOnceWith('interrupted')
		},
	)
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

	it.each([
		'Click "New Conversation".',
		'Click "Suggestion".',
		'Click "New Conversation" in the current window, type "Bring the signed estimate and the updated production schedule to the review meeting" into the message box, and stop without sending.',
	])('preserves the complete task %j', (task) => {
		const { events, result, failed } = fixture()
		const command = JSON.stringify({ kind: 'task', text: task })
		events.receive(created)
		events.receive(batch(1, begin(), delta(command.slice(0, 32))))
		events.receive(batch(2, delta(command.slice(32)), ready(command)))
		expect(result).toHaveBeenCalledExactlyOnceWith({ kind: 'task', task })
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
	])('requires an exact first handshake before accepting any commands %#', (event) => {
		const { events, result, failed, issue } = fixture()
		events.receive(event)
		events.receive(created)
		events.receive(complete(1))
		expect(result).not.toHaveBeenCalled()
		expect(failed).toHaveBeenCalledExactlyOnceWith('handshake')
		expect(issue).not.toHaveBeenCalled()
	})

	it.each([
		'x'.repeat(65_537),
		batch(1, ...Array.from({ length: 65 }, () => begin())),
		batch(1, begin(), delta('x'.repeat(4097))),
		batch(1, begin(), ready('x'.repeat(4097))),
	])('closes once on a wire size limit %#', (event) => {
		const { events, result, failed, issue, unrecognized } = fixture()
		events.receive(created)
		events.receive(event)
		events.receive(complete(2))
		expect(result).not.toHaveBeenCalled()
		expect(unrecognized).not.toHaveBeenCalled()
		expect(failed).toHaveBeenCalledExactlyOnceWith('limit')
		expect(issue).not.toHaveBeenCalled()
	})

	it.each([
		['screenReplay', created],
		['screenSequence', batch(0, begin())],
		['screenSequence', batch(2, begin())],
		['screenSequence', batch('1', begin())],
		['screenSequence', batch(1.5, begin())],
		['screenEnvelope', 'not json'],
		['screenEnvelope', batch(1)],
		['screenEnvelope', batch(1, null)],
		['screenCommandState', batch(1, ready())],
		['screenCommandState', batch(1, delta(text))],
		['screenCommandType', batch(1, begin('cmd-1', 'computer.unknown'))],
		['screenCommandState', batch(1, begin(), begin('cmd-2'))],
		['screenCommandId', batch(1, begin('invalid id'))],
		['screenCommandId', batch(1, begin(), delta(text, 'other'))],
		['screenDelta', batch(1, begin(), delta(text, 'cmd-1', 'command'))],
		['screenMismatch', batch(1, begin(), delta('different'), ready())],
		['screenCommandId', batch(1, begin(), ready(text, 'other'))],
		['screenCommandType', batch(1, begin(), ready(text, 'cmd-1', 'computer.click'))],
		['screenEnvelope', batch(1, begin(), ready(''))],
		['screenEnvelope', batch(1, begin(), ready({ kind: 'task', text: 'Open TextEdit' }))],
		['screenOperation', batch(1, begin(), ready(), { op: 'unknown', command_id: 'cmd-2' })],
		['screenOperation', batch(1, begin(), { op: 'failed', command_id: 'cmd-1' })],
		['screenReplay', batch(1, begin(), ready('bad intent'), begin())],
		['screenCommandType', batch(1, begin(), ready('bad intent'), begin('cmd-2', 'other'))],
		['screenCommandType', batch(1, begin('a', 'computer.move'), inertReady('a', 'computer.click'))],
		['screenCommandType', batch(1, begin('a', 'computer.move'), ready(text, 'a'))],
		['screenCommandId', batch(1, begin('a', 'computer.move'), inertReady('b', 'computer.move'))],
		['screenDelta', batch(1, begin('a', 'computer.move'), delta(text, 'a'))],
	])('closes on %s without publishing a malformed batch %#', (code, event) => {
		const { events, result, failed, issue, unrecognized } = fixture()
		events.receive(created)
		events.receive(event)
		events.receive(complete(2))
		expect(result).not.toHaveBeenCalled()
		expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
		expect(issue).toHaveBeenCalledExactlyOnceWith(code)
		expect(unrecognized).not.toHaveBeenCalled()
	})

	it('still releases the session if the diagnostic callback fails', () => {
		const { events, issue, failed } = fixture()
		issue.mockImplementation(() => {
			throw new Error('unavailable')
		})
		events.receive(created)
		events.receive(batch(3, begin()))
		expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
	})

	it.each(['computer.click', 'computer.move', 'computer.task.activate'])(
		'discards every result around an inert %s, including a pending text command',
		(type) => {
			const { events, result, failed, issue, unrecognized, invalidate } = fixture()
			events.receive(created)
			events.receive(
				batch(
					1,
					begin('a'),
					ready(reply, 'a'),
					begin('inert', type),
					inertReady('inert', type),
					begin('b'),
					ready(text, 'b'),
					begin('partial'),
					delta(text, 'partial'),
				),
			)
			expect(invalidate).toHaveBeenCalledOnce()
			expect(unrecognized).toHaveBeenCalledOnce()
			events.receive(batch(2, ready(text, 'partial')))
			expect(result).not.toHaveBeenCalled()
			events.receive(complete(3, 'fresh'))
			expect(result).toHaveBeenCalledExactlyOnceWith({ kind: 'task', task: 'Open TextEdit' })
			expect(failed).not.toHaveBeenCalled()
			expect(issue).not.toHaveBeenCalled()
		},
	)

	it('discards both halves of a split non-text command and disallows replay', () => {
		const { events, result, failed, issue, unrecognized } = fixture()
		events.receive(created)
		events.receive(batch(1, begin('a'), ready(reply, 'a'), begin('b', 'computer.click')))
		expect(unrecognized).not.toHaveBeenCalled()
		events.receive(batch(2, inertReady('b', 'computer.click'), begin('c'), ready(reply, 'c')))
		expect(unrecognized).toHaveBeenCalledOnce()
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
		events.receive(complete(3, 'b'))
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenReplay')
		expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
	})

	it('does not read text embedded in a non-text command as an intent', () => {
		const { events, result, failed } = fixture()
		events.receive(created)
		events.receive(
			batch(1, begin('a', 'computer.task.activate'), ready(text, 'a', 'computer.task.activate')),
		)
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
	})

	it('rejects an unrecognized batch atomically, invalidates prior work and drains its partial', () => {
		const { events, result, failed, invalidate, unrecognized } = fixture()
		events.receive(created)
		events.receive(complete(1, 'previous'))
		result.mockClear()
		invalidate.mockClear()
		events.receive(
			batch(
				2,
				begin('a'),
				ready(reply, 'a'),
				begin('b'),
				ready('not a validated intent', 'b'),
				begin('c'),
				ready('also invalid', 'c'),
				begin('d'),
				delta(text, 'd'),
			),
		)
		expect(invalidate).toHaveBeenCalledOnce()
		expect(unrecognized).toHaveBeenCalledOnce()
		events.receive(batch(3, ready(text, 'd')))
		expect(result).not.toHaveBeenCalled()
		events.receive(batch(4, begin('fresh'), ready(reply, 'fresh')))
		expect(result).toHaveBeenCalledExactlyOnceWith({ kind: 'reply', text: 'Hello.' })
		expect(unrecognized).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
	})

	it.each([complete(1, 'other'), complete(2), complete(3, 'other')])(
		'keeps sequence and id checks after an unsupported intent %#',
		(event) => {
			const { events, result, failed, unrecognized } = fixture()
			events.receive(created)
			events.receive(batch(1, begin(), ready('{"kind":"task","text":"How are you?"}')))
			expect(unrecognized).toHaveBeenCalledOnce()
			expect(failed).not.toHaveBeenCalled()
			events.receive(event)
			expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
			expect(result).not.toHaveBeenCalled()
		},
	)

	it.each([
		batch(1, begin(), ready(), begin('b'), ready(text, 'b')),
		batch(1, begin(), ready(), begin('b'), ready(reply, 'b')),
		batch(1, begin(), ready(reply), begin('b'), ready(text, 'b')),
		batch(1, begin(), ready(), begin('b'), ready('bad intent', 'b')),
		batch(1, begin(), ready('bad intent'), begin('b'), ready(text, 'b')),
	])('never publishes a task or its neighbors in a mixed batch %#', (event) => {
		const { events, result, failed, unrecognized } = fixture()
		events.receive(created)
		events.receive(event)
		expect(unrecognized).toHaveBeenCalledOnce()
		expect(result).not.toHaveBeenCalled()
		events.receive(complete(2, 'fresh'))
		expect(result).toHaveBeenCalledExactlyOnceWith({ kind: 'task', task: 'Open TextEdit' })
		expect(failed).not.toHaveBeenCalled()
	})

	it.each([reply, '{"kind":"clarify","text":"Which one?"}'])(
		'keeps a newer read-only answer after a mixed task, split=%s',
		(answer) => {
			const { events, result, failed, unrecognized, invalidate } = fixture(vi.fn())
			events.receive(created)
			events.receive(batch(1, begin('old')))
			events.receive(batch(2, ready(text, 'old'), begin('new')))
			expect(result).not.toHaveBeenCalled()
			expect(unrecognized).not.toHaveBeenCalled()
			events.receive(batch(3, ready(answer, 'new')))
			expect(result).toHaveBeenCalledOnce()
			expect(result.mock.calls[0]?.[0].kind).toBe(JSON.parse(answer).kind)
			expect(unrecognized).not.toHaveBeenCalled()
			expect(invalidate).toHaveBeenCalledTimes(2)
			expect(failed).not.toHaveBeenCalled()
		},
	)
	it('ignores one late cancellation of a dropped task while the later reply completes', () => {
		const interrupted = vi.fn()
		const { events, result, failed, issue, unrecognized } = fixture(interrupted)
		events.receive(created)
		events.receive(batch(1, begin('old')))
		events.receive(batch(2, ready(text, 'old'), begin('new')))
		expect(events.receive({ type: 'computer.command.cancelled', command_id: 'old' })).toBe(
			'late-answer',
		)
		events.receive(batch(3, ready(reply, 'new')))
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'reply',
			text: 'Hello.',
		})
		expect(failed).not.toHaveBeenCalled()
		expect(issue).not.toHaveBeenCalled()
		expect(unrecognized).not.toHaveBeenCalled()
		expect(interrupted).not.toHaveBeenCalled()
		events.receive({ type: 'computer.command.cancelled', command_id: 'old' })
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenCommandId')
	})

	it.each(['published', 'dropped'])(
		'skips a late in-batch cancellation for a %s ID, once',
		(state) => {
			const interrupted = vi.fn()
			const { events, result, failed } = fixture(interrupted)
			events.receive(created)
			events.receive(
				batch(1, begin('old'), ready(state === 'dropped' ? text : reply, 'old'), begin('new')),
			)
			result.mockClear()
			const old = { op: 'cancelled', command_id: 'old' }
			events.receive(batch(2, old, ready(reply, 'new')))
			expect(interrupted).not.toHaveBeenCalled()
			expect(result).toHaveBeenCalledExactlyOnceWith({ kind: 'reply', text: 'Hello.' })
			expect(failed).not.toHaveBeenCalled()
			events.receive(batch(3, old))
			expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
		},
	)

	it('never authorizes another task alongside a late cancellation', () => {
		const { events, result } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin('old'), ready(reply, 'old')))
		result.mockClear()
		events.receive(
			batch(2, { op: 'cancelled', command_id: 'old' }, begin('new'), ready(text, 'new')),
		)
		expect(result).not.toHaveBeenCalled()
	})

	it('publishes only the later read-only result from a mixed completed batch', () => {
		const { events, result, unrecognized } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin('old'), ready(text, 'old'), begin('new'), ready(reply, 'new')))
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'reply',
			text: 'Hello.',
		})
		expect(unrecognized).not.toHaveBeenCalled()
	})

	it('does not execute a later task after preserving a mixed partial', () => {
		const { events, result, unrecognized } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin('old')))
		events.receive(batch(2, ready(text, 'old'), begin('new')))
		events.receive(batch(3, ready(text, 'new')))
		expect(result).not.toHaveBeenCalled()
		expect(unrecognized).toHaveBeenCalledOnce()
	})
	it('keeps continuous mixed labels and tasks atomic', () => {
		const { events, result } = fixture(vi.fn())
		events.receive(created)
		events.receive(
			batch(1, begin(), ready(), {
				op: 'ready',
				command_id: 'label-1',
				command: {
					type: 'computer.label',
					text: 'Visible controls',
					at: [1, 1],
				},
			}),
		)
		expect(result).not.toHaveBeenCalled()
	})
	it('validates the later partial before publishing a mixed answer', () => {
		const { events, result, failed } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin('old')))
		events.receive(batch(2, ready(text, 'old'), begin('new'), delta(reply, 'new')))
		events.receive(batch(3, ready(text, 'new')))
		expect(result).not.toHaveBeenCalled()
		expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
	})

	it('rejects a task followed by a partial and discards the continuation', () => {
		const { events, result, failed, unrecognized } = fixture()
		events.receive(created)
		events.receive(batch(1, begin(), ready(), begin('partial')))
		expect(unrecognized).toHaveBeenCalledOnce()
		events.receive(batch(2, ready(text, 'partial')))
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
	})

	it('accepts multiple replies but rejects a task begun alongside an earlier reply', () => {
		const { events, result, failed, unrecognized } = fixture()
		events.receive(created)
		events.receive(batch(1, begin(), ready(reply), begin('b'), ready(reply, 'b'), begin('c')))
		expect(result).toHaveBeenCalledTimes(2)
		events.receive(batch(2, ready(text, 'c')))
		expect(unrecognized).toHaveBeenCalledOnce()
		expect(result).toHaveBeenCalledTimes(2)
		expect(failed).not.toHaveBeenCalled()
	})

	it.each([complete(1, 'another'), complete(2), complete(3, 'another')])(
		'fails once on sequence gaps, batch replays or command-id replays %#',
		(replay) => {
			const { events, result, failed, issue } = fixture()
			events.receive(created)
			events.receive(complete(1))
			events.receive(replay)
			events.receive(complete(2, 'fresh'))
			expect(result).toHaveBeenCalledOnce()
			expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
			expect(issue).toHaveBeenCalledExactlyOnceWith(
				replay.batch_seq === 3 ? 'screenSequence' : 'screenReplay',
			)
		},
	)

	it('bounds the number of unique ids remembered without ever permitting a replay', () => {
		const { events, result, failed } = fixture()
		events.receive(created)
		for (let number = 1; number <= 1024; number++) events.receive(complete(number, `cmd-${number}`))
		expect(result).toHaveBeenCalledTimes(1024)
		events.receive(complete(1025, 'outside-cap'))
		expect(result).toHaveBeenCalledTimes(1024)
		expect(failed).toHaveBeenCalledExactlyOnceWith('limit')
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
		['safety', { type: 'computer.safety.finished', outcome: 'denied' }],
		['safety', { type: 'computer.safety.finished', allowed: true }],
		['safety', { type: 'computer.safety.started' }],
		['interrupted', { type: 'computer.input.nack' }],
		['interrupted', { type: 'computer.command.cancelled' }],
		['interrupted', batch(2, { op: 'cancelled', command_id: 'cmd-1' })],
		['transport', { type: 'session.closed' }],
		['transport', { type: 'session.error' }],
		['transport', { type: 'computer.hangup' }],
		['transport', { type: 'hangup' }],
		['transport', { type: 'error' }],
	])(
		'treats a denied review, duplicate review, cancellation, error or hangup as terminal %#',
		(reason, event) => {
			const { events, result, failed, issue } = fixture()
			events.receive(created)
			events.receive(batch(1, begin()))
			events.receive({ type: 'computer.safety.started' })
			events.receive(event)
			events.receive({ type: 'computer.safety.finished', outcome: 'allowed' })
			events.receive(batch(2, ready()))
			expect(result).not.toHaveBeenCalled()
			expect(failed).toHaveBeenCalledExactlyOnceWith(reason)
			expect(issue).not.toHaveBeenCalled()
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

describe('live display label', () => {
	const label = (value: unknown = 'Visible controls') => ({
		op: 'ready',
		command_id: 'label-1',
		command: { type: 'computer.label', text: value, at: [118.5, 67], style: { color: 'primary' } },
	})
	it('shows a standalone label only once as untrusted plain text', () => {
		const { events, result, issue } = fixture()
		events.receive(created)
		events.receive(batch(1, label()))
		expect(result).toHaveBeenCalledExactlyOnceWith({ kind: 'reply', text: 'Visible controls' })
		events.receive(batch(2, label()))
		expect(issue).toHaveBeenCalledWith('screenReplay')
		expect(result).toHaveBeenCalledOnce()
	})
	it.each([text, 'https://example.com', 'x'.repeat(150)])(
		'never promotes a label to an instruction %#',
		(value) => {
			const { events, result } = fixture()
			events.receive(created)
			events.receive(batch(1, label(value)))
			expect(result).not.toHaveBeenCalled()
		},
	)
	it('rejects mixed labels and actions as a unit', () => {
		const { events, result } = fixture()
		events.receive(created)
		events.receive(batch(1, begin(), ready(), label()))
		expect(result).not.toHaveBeenCalled()
	})
	it('does not admit a label inside a partial command', () => {
		const { events, result, issue } = fixture()
		events.receive(created)
		events.receive(batch(1, begin(), label()))
		expect(issue).toHaveBeenCalledWith('screenCommandState')
		expect(result).not.toHaveBeenCalled()
	})
})
