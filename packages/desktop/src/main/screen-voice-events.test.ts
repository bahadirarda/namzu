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

function fixture(interrupted?: () => void, questionPending?: () => boolean) {
	const result = vi.fn()
	const failed = vi.fn()
	const issue = vi.fn()
	const unrecognized = vi.fn()
	const invalidate = vi.fn()
	const reviewEnded = vi.fn()
	const events = new ScreenVoiceEvents({
		id: created.session.id,
		result,
		failed,
		issue,
		unrecognized,
		invalidate,
		reviewEnded,
		interrupted,
		questionPending,
	})
	return {
		events,
		result,
		failed,
		issue,
		unrecognized,
		invalidate,
		reviewEnded,
	}
}

describe('continuous screen command deadline', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => {
		vi.restoreAllMocks()
		vi.useRealTimers()
	})

	it('expires an incomplete command without extending it on deltas or publishing a late completion', () => {
		const interrupted = vi.fn()
		const { events, result, failed, issue, unrecognized } = fixture(interrupted)
		events.receive(created)
		expect(vi.getTimerCount()).toBe(0)
		events.receive(batch(1, begin()))
		vi.advanceTimersByTime(14_999)
		events.receive(batch(2, delta(text.slice(0, 4))))
		expect(failed).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		expect(events.idle).toBe(true)
		expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentPartial')
		expect(interrupted).not.toHaveBeenCalled()
		events.receive(batch(3, delta(text.slice(4)), ready()))
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
		events.receive(complete(4, 'fresh'))
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'task',
			task: 'Open TextEdit',
		})
		events.receive(complete(5))
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenReplay')
		expect(failed).not.toHaveBeenCalled()
		expect(result).toHaveBeenCalledOnce()
	})

	it.each(['lost', 'overdue'])(
		'ends a review whose decision is %s without approving or replaying, and keeps listening',
		(mode) => {
			const { events, result, failed, reviewEnded } = fixture()
			events.receive(created)
			events.receive({ type: 'computer.safety.started' })
			events.receive(complete(1))
			if (mode === 'lost') vi.advanceTimersByTime(15_000)
			else vi.spyOn(performance, 'now').mockReturnValueOnce(performance.now() + 15_000)
			events.receive({ type: 'computer.safety.finished', outcome: 'allowed' })
			expect(reviewEnded).toHaveBeenCalledExactlyOnceWith('expired')
			// What streamed during the review never ran, even with a late approval; a new command runs.
			expect(result).not.toHaveBeenCalled()
			events.receive(complete(2, 'later'))
			expect(result).toHaveBeenCalledOnce()
			expect(failed).not.toHaveBeenCalled()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it.each(['blocked', 'cancelled', 'unavailable'])(
		'drops an action a safety check %s and keeps the session',
		(outcome) => {
			const { events, result, failed, reviewEnded } = fixture()
			events.receive(created)
			events.receive(batch(1, begin()))
			events.receive({ type: 'computer.safety.started' })
			events.receive(batch(2, ready()))
			events.receive({ type: 'computer.safety.finished', outcome })
			expect(reviewEnded).toHaveBeenCalledExactlyOnceWith(outcome)
			expect(result).not.toHaveBeenCalled()
			// A second finish for the same check changes nothing.
			events.receive({ type: 'computer.safety.finished', outcome })
			expect(reviewEnded).toHaveBeenCalledOnce()
			events.receive(complete(3, 'next'))
			expect(result).toHaveBeenCalledExactlyOnceWith({
				kind: 'task',
				task: 'Open TextEdit',
			})
			expect(failed).not.toHaveBeenCalled()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it('continues one review when a second check starts during it', () => {
		const { events, result, failed, reviewEnded } = fixture()
		events.receive(created)
		events.receive({ type: 'computer.safety.started' })
		vi.advanceTimersByTime(10_000)
		events.receive({ type: 'computer.safety.started' })
		vi.advanceTimersByTime(10_000)
		expect(reviewEnded).not.toHaveBeenCalled()
		events.receive(complete(1))
		expect(result).not.toHaveBeenCalled()
		events.receive({ type: 'computer.safety.finished', outcome: 'allowed' })
		events.receive(complete(2, 'after'))
		expect(result).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
	})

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
		const { events, result, failed, unrecognized } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin()))
		vi.spyOn(performance, 'now').mockReturnValueOnce(performance.now() + 15_000)
		events.receive(batch(2, ready()))
		expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentPartial')
		expect(failed).not.toHaveBeenCalled()
		expect(result).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
		events.receive(batch(3, begin('fresh'), ready(reply, 'fresh')))
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'reply',
			text: 'Hello.',
		})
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
		const interrupted = vi.fn()
		const { events, result, failed, unrecognized } = fixture(interrupted)
		events.receive(created)
		events.receive(batch(1, begin()))
		vi.advanceTimersByTime(14_000)
		events.receive({ type: 'computer.input.nack' })
		vi.advanceTimersByTime(1_000)
		expect(interrupted).toHaveBeenCalledOnce()
		expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentPartial')
		expect(failed).not.toHaveBeenCalled()
		expect(result).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
		events.receive(complete(2, 'fresh'))
		expect(result).toHaveBeenCalledOnce()
	})

	it('keeps a timeout terminal while a typed question waits', () => {
		const { events, result, failed, unrecognized } = fixture(vi.fn(), () => true)
		events.receive(created)
		events.receive(batch(1, begin()))
		vi.advanceTimersByTime(15_000)
		events.receive(complete(2, 'late'))
		expect(failed).toHaveBeenCalledExactlyOnceWith('interrupted')
		expect(result).not.toHaveBeenCalled()
		expect(unrecognized).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('drops an unfinished command at its deadline during a review, and keeps the session', () => {
		const { events, result, failed } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin()))
		vi.advanceTimersByTime(1000)
		events.receive({ type: 'computer.safety.started' })
		vi.advanceTimersByTime(14_000)
		events.receive(batch(2, ready()))
		events.receive({ type: 'computer.safety.finished', outcome: 'allowed' })
		expect(result).not.toHaveBeenCalled()
		events.receive(complete(3, 'next'))
		expect(result).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each([false, true])(
		'drops tasks next to expired data, including split tasks (%s)',
		(split) => {
			const { events, result, failed } = fixture(vi.fn())
			events.receive(created)
			events.receive(batch(1, begin()))
			vi.advanceTimersByTime(15_000)
			if (split) {
				events.receive(batch(2, ready(), begin('neighbor')))
				events.receive(batch(3, ready(text, 'neighbor')))
			} else events.receive(batch(2, ready(), begin('neighbor'), ready(text, 'neighbor')))
			expect(result).not.toHaveBeenCalled()
			events.receive(complete(split ? 4 : 3, 'fresh'))
			expect(result).toHaveBeenCalledOnce()
			expect(failed).not.toHaveBeenCalled()
		},
	)

	it.each([
		['screenReplay', batch(2, begin())],
		['screenDelta', batch(2, delta(12))],
		['screenSequence', batch(3, ready())],
	] as const)('preserves %s after a timeout', (code, event) => {
		const { events, result, failed, issue } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin()))
		vi.advanceTimersByTime(15_000)
		events.receive(event)
		expect(result).not.toHaveBeenCalled()
		expect(issue).toHaveBeenCalledExactlyOnceWith(code)
		expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
	})

	it.each([
		[['screenReplay'], batch(2, ready(), ready())],
		[['screenMismatch'], batch(2, delta('abc'), ready('xyz'))],
		[['screenCommandType'], batch(2, ready(text, 'cmd-1', 'computer.click'))],
		[[], batch(2, ready({ kind: 'task' }))],
	] as const)('costs only the expired command, noting %j, when it ends oddly', (words, event) => {
		const { events, result, failed, issue } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin()))
		vi.advanceTimersByTime(15_000)
		events.receive(event)
		expect(result).not.toHaveBeenCalled()
		expect(issue.mock.calls.map(([word]) => word)).toEqual(words)
		events.receive(complete(3, 'next'))
		expect(result).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
	})

	it('drains a split Unicode scalar without keeping the original command active', () => {
		const { events, result, failed } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin(), delta('\ud83d')))
		vi.advanceTimersByTime(15_000)
		events.receive(batch(2, delta('\ude00'), ready('😀')))
		expect(events.idle).toBe(true)
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
	})

	it('compares no expired text past what this host takes, and still runs none of it', () => {
		const { events, result, failed, issue } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin(), delta('x'.repeat(10))))
		vi.advanceTimersByTime(15_000)
		events.receive(batch(2, delta('x'.repeat(30_000))))
		events.receive(batch(3, delta('x'.repeat(30_000))))
		events.receive(batch(4, ready('other words')))
		expect(result).not.toHaveBeenCalled()
		expect(issue).not.toHaveBeenCalledWith('screenMismatch')
		expect(failed).not.toHaveBeenCalled()
	})

	it('compares nothing with a text that was already too long when it expired', () => {
		const { events, result, issue } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin(), delta('x'.repeat(4097))))
		vi.advanceTimersByTime(15_000)
		events.receive(batch(2, delta('y')))
		events.receive(batch(3, ready(`${'x'.repeat(4097)}y`)))
		expect(result).not.toHaveBeenCalled()
		expect(issue).toHaveBeenCalledWith('screenTextTooLong')
		expect(issue).not.toHaveBeenCalledWith('screenMismatch')
	})

	it('preserves an unrelated answer across a packet containing only a retired completion', () => {
		const { events, result, failed, invalidate } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin()))
		vi.advanceTimersByTime(15_000)
		events.receive(batch(2, begin('new')))
		events.receive(batch(3, delta(text), ready()))
		events.receive(batch(4, ready(reply, 'new')))
		expect(invalidate).toHaveBeenCalledTimes(2)
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'reply',
			text: 'Hello.',
		})
		expect(failed).not.toHaveBeenCalled()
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
		events.receive({
			...created,
			session: { ...created.session, computer: { inspect: true } },
		})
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
		events.receive({
			type: 'computer.inspect.started',
			input_video_capture_ntp_ms: stamp,
		})
		for (const t of [undefined, Number.NaN, stamp + 60000, stamp - 0.5]) events.receive(detail(t))
		// A picture that was sent has no age limit of its own: it counts until something retires it.
		events.receive(detail(stamp - 60_000))
		events.receive(detail(stamp - 100))
		events.receive(detail(stamp - 100))
		events.receive(detail(stamp - 101))
		events.receive({ type: 'computer.input.nack' })
		events.receive(detail(stamp - 1))
		events.receive({ type: 'computer.safety.started' })
		events.receive(detail(Date.now() + 2_208_988_800_000))
		events.close()
		events.receive(detail(Date.now() + 2_208_988_800_000))
		expect(inspect.mock.calls).toEqual([
			[
				{
					sessionId: created.session.id,
					commandId: 'detail-5',
					captureNtp: stamp - 60_000,
				},
			],
			[
				{
					sessionId: created.session.id,
					commandId: 'detail-6',
					captureNtp: stamp - 100,
				},
			],
		])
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
		events.receive({
			...created,
			session: { ...created.session, computer: { inspect: true } },
		})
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
		expect(inspect).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
	})
	it('does not dispatch a click or boost quality when a detail command shares a batch with a task', () => {
		const inspect = vi.fn()
		const result = vi.fn()
		const failed = vi.fn()
		const events = new ScreenVoiceEvents({
			id: created.session.id,
			inspect,
			result,
			failed,
		})
		events.receive({
			...created,
			session: { ...created.session, computer: { inspect: true } },
		})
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
		const body = JSON.stringify({
			kind: 'select',
			text: 'Overview',
			at: '510,242',
		})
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
	it('requires a current local picture and matching timestamps before clearing any draft', () => {
		const { events, result, failed, unrecognized } = fixture(vi.fn())
		const picture = { turn: 1, size: { width: 800, height: 600 } }
		const body = JSON.stringify({
			kind: 'clearDraft',
			app: 'Notes',
			at: '20,45',
		})
		const capture = Date.now() + 2_208_988_800_000 - 20
		const clear = (seq: number, ntp = capture) => {
			const id = String(seq)
			return batch(
				seq,
				{ ...begin(id), input_video_capture_ntp_ms: capture },
				{
					...ready(body, id),
					input_video_capture_ntp_ms: ntp,
				},
			)
		}
		events.receive(created)
		events.receive(clear(1))
		events.receive(clear(2, capture - 1), picture)
		expect(result).not.toHaveBeenCalled()
		events.receive(clear(3), picture)
		events.receive(clear(4), picture)
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'clearDraft',
			app: 'Notes',
			at: { x: 20, y: 45 },
			capturedAt: capture - 2_208_988_800_000,
		})
		expect(unrecognized.mock.calls).toEqual(Array(3).fill(['voiceIntentFrame']))
		expect(failed).not.toHaveBeenCalled()
	})
	it.each([
		['voiceIntentJson', 'private invalid text'],
		['voiceIntentTarget', '{"kind":"target","text":"Private"}'],
		['voiceIntentTask', '{"kind":"task","text":" Open Notes"}'],
		['voiceIntentCoordinates', '{"kind":"clearDraft","app":"Notes","at":"-1,50"}'],
		['voiceIntentShape', '{"kind":"private","text":"Private"}'],
	])('reports only the allowlisted cause %s for an invalid unpaired intent', (code, body) => {
		const { events, result, unrecognized, failed } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin(), ready(body)))
		expect(unrecognized).toHaveBeenCalledExactlyOnceWith(code)
		expect(result).not.toHaveBeenCalled()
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
			expect(failed).not.toHaveBeenCalled()
			expect(result).toHaveBeenCalledTimes(2)
		},
	)
	it('allows only one terminal notice for a published answer, without replaying it', () => {
		const interrupted = vi.fn()
		const { events, result, failed } = fixture(interrupted)
		events.receive(created)
		events.receive(batch(1, begin(), ready(reply)))
		const notice = { type: 'computer.command.cancelled', command_id: 'cmd-1' }
		expect(events.receive(notice)).toBe('late-answer')
		expect(interrupted).not.toHaveBeenCalled()
		// A second one is not taken as late: it stops what was planned.
		events.receive(notice)
		expect(interrupted).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
		expect(result).toHaveBeenCalledOnce()
	})
	it.each([complete(1), batch(1, begin(), ready(reply), begin('bad'), ready('invalid', 'bad'))])(
		'never retires a task or a discarded answer as a safe reply %#',
		(first) => {
			const interrupted = vi.fn()
			const { events, failed } = fixture(interrupted)
			events.receive(created)
			events.receive(first)
			const notice = {
				type: 'computer.command.cancelled',
				command_id: 'cmd-1',
			}
			expect(events.receive(notice)).toBeUndefined()
			expect(interrupted).toHaveBeenCalledOnce()
			expect(failed).not.toHaveBeenCalled()
		},
	)
	it('never runs a command that was cancelled before it was named', () => {
		const interrupted = vi.fn()
		const { events, result, failed } = fixture(interrupted)
		events.receive(created)
		events.receive({ type: 'computer.command.cancelled', command_id: 'cmd-1' })
		events.receive(complete(1))
		expect(result).not.toHaveBeenCalled()
		expect(interrupted).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
	})
	it('preserves user intervention and active cancellation after a published reply', () => {
		const interrupted = vi.fn()
		const { events, failed, result } = fixture(interrupted)
		events.receive(created)
		events.receive(batch(1, begin(), ready(reply)))
		events.receive({ type: 'computer.input.nack', command_id: 'cmd-1' })
		events.receive(batch(2, begin('current')))
		events.receive({
			type: 'computer.command.cancelled',
			command_id: 'current',
		})
		events.receive(complete(3, 'next'))
		expect(interrupted).toHaveBeenCalledTimes(2)
		expect(failed).not.toHaveBeenCalled()
		expect(result).toHaveBeenCalledTimes(2)
	})
	it('fails closed for a cancellation of a typed question', () => {
		const { events, failed } = fixture()
		events.receive(created)
		events.receive(batch(1, begin(), ready(reply)))
		events.receive({ type: 'computer.command.cancelled', command_id: 'cmd-1' })
		expect(failed).toHaveBeenCalledExactlyOnceWith('interrupted')
	})
	it('keeps the session when an answered command is cancelled during a review', () => {
		const { events, result, failed } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin(), ready(reply)))
		events.receive({ type: 'computer.safety.started' })
		events.receive({ type: 'computer.command.cancelled', command_id: 'cmd-1' })
		expect(result).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
	})
	it('matches the negotiated session and publishes only a complete result with matching chunks', () => {
		const { events, result, failed } = fixture()
		events.receive(JSON.stringify(created))
		events.receive({ type: 'computer.inspect.started', command: { text } })
		events.receive(batch(1, begin()))
		events.receive(batch(2, delta(text.slice(0, 8)), delta(text.slice(8))))
		expect(result).not.toHaveBeenCalled()
		events.receive(batch(3, ready()))
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'task',
			task: 'Open TextEdit',
		})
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

	it.each(['x'.repeat(65_537), batch(1, ...Array.from({ length: 65 }, () => begin()))])(
		'closes once on a wire size limit %#',
		(event) => {
			const { events, result, failed, issue, unrecognized } = fixture()
			events.receive(created)
			events.receive(event)
			events.receive(complete(2))
			expect(result).not.toHaveBeenCalled()
			expect(unrecognized).not.toHaveBeenCalled()
			expect(failed).toHaveBeenCalledExactlyOnceWith('limit')
			expect(issue).not.toHaveBeenCalled()
		},
	)

	it.each([
		batch(1, begin(), delta('x'.repeat(4097)), ready('x'.repeat(4097))),
		batch(1, begin(), ready('x'.repeat(4097))),
	])('fails only a text command longer than this host takes %#', (event) => {
		const { events, result, failed, issue } = fixture()
		events.receive(created)
		events.receive(event)
		expect(result).not.toHaveBeenCalled()
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenTextTooLong')
		events.receive(complete(2, 'next'))
		expect(result).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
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
		['screenMissingBegin', batch(1, ready())],
		['screenMissingBegin', batch(1, delta(text))],
		['screenCommandType', batch(1, begin('cmd-1', 'computer.unsafe type'))],
		['screenCommandType', batch(1, begin('cmd-1', 'other'))],
		['screenBeginOverlap', batch(1, begin(), begin('cmd-2'))],
		['screenCommandId', batch(1, begin('invalid id'))],
		['screenCommandId', batch(1, begin(), delta(text, 'other'))],
		['screenDelta', batch(1, begin(), delta(text, 'cmd-1', 'command'))],
		['screenCommandId', batch(1, begin(), ready(text, 'other'))],
		['screenOperation', batch(1, begin(), ready(), { op: 'unknown', command_id: 'cmd-2' })],
		['screenOperation', batch(1, begin(), { op: 'failed', command_id: 'cmd-1' })],
		['screenCommandType', batch(1, begin(), ready('bad intent'), begin('cmd-2', 'other'))],
		['screenCommandId', batch(1, begin('a', 'computer.move'), inertReady('b', 'computer.move'))],
	])('closes on %s without publishing a malformed batch %#', (code, event) => {
		const { events, result, failed, issue, unrecognized } = fixture()
		events.receive(created)
		events.receive(event)
		events.receive(complete(2))
		expect(result).not.toHaveBeenCalled()
		expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
		expect(issue).toHaveBeenLastCalledWith(code)
		expect(unrecognized).not.toHaveBeenCalled()
	})

	it.each([
		['a begin of an unknown command', [], batch(1, begin('cmd-1', 'computer.unknown'))],
		[
			'words that differ from those streamed',
			['screenMismatch'],
			batch(1, begin(), delta('different'), ready()),
		],
		[
			'another type than it began',
			['screenCommandType'],
			batch(1, begin(), ready(text, 'cmd-1', 'computer.click')),
		],
		['no words', ['screenTextForm.empty'], batch(1, begin(), ready(''))],
		[
			'words that are not a string',
			['screenTextForm.empty'],
			batch(1, begin(), ready({ kind: 'task', text: 'Open TextEdit' })),
		],
		[
			'a second begin after its end',
			['screenReplay', 'screenTextForm.words'],
			batch(1, begin(), ready('bad intent'), begin()),
		],
		[
			'a move ended as a click',
			['screenCommandType'],
			batch(1, begin('a', 'computer.move'), inertReady('a', 'computer.click')),
		],
		[
			'a move ended as text',
			['screenCommandType'],
			batch(1, begin('a', 'computer.move'), ready(text, 'a')),
		],
		[
			'words streamed by a move, which are not read',
			[],
			batch(1, begin('a', 'computer.move'), delta(text, 'a'), inertReady('a', 'computer.move')),
		],
	] as const)('costs only that command: %s', (_, words, event) => {
		const { events, result, failed, issue } = fixture()
		events.receive(created)
		events.receive(event)
		expect(result).not.toHaveBeenCalled()
		expect(issue.mock.calls.map(([word]) => word)).toEqual(words)
		events.receive(complete(2, 'next'))
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'task',
			task: 'Open TextEdit',
		})
		expect(failed).not.toHaveBeenCalled()
	})

	it.each([
		['voiceUnknownDraw', 'computer.canvas'],
		['voiceUnknownConfirm', 'computer.confirm'],
		['voiceUnknownOther', 'computer.warp'],
	])(
		'counts a begun command of an unknown type as %s, by name only, and runs nothing of it',
		(name, type) => {
			const unknownCommand = vi.fn()
			const result = vi.fn()
			const failed = vi.fn()
			const events = new ScreenVoiceEvents({
				id: created.session.id,
				result,
				failed,
				unknownCommand,
			})
			events.receive(created)
			events.receive(batch(1, begin('cmd-1', type)))
			// Its body is never read as an intent, however it reads.
			events.receive(batch(2, delta(text), ready(text, 'cmd-1', type)))
			expect(result).not.toHaveBeenCalled()
			expect(failed).not.toHaveBeenCalled()
			expect(unknownCommand).toHaveBeenCalledExactlyOnceWith(name)
			events.receive(complete(3, 'next'))
			expect(result).toHaveBeenCalledOnce()
		},
	)

	it('counts a whole command of an unknown type that cannot be dropped, by name only', () => {
		const unknownCommand = vi.fn()
		const failed = vi.fn()
		const events = new ScreenVoiceEvents({
			id: created.session.id,
			result: vi.fn(),
			failed,
			unknownCommand,
			interrupted: vi.fn(),
		})
		events.receive(created)
		events.receive(batch(1, inertReady('cmd-1', 'computer.unsafe type')))
		expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
		expect(unknownCommand).toHaveBeenCalledExactlyOnceWith('voiceUnknownOther')
	})

	it.each([
		['voiceUnknownDraw', 'computer.ink'],
		['voiceUnknownOther', 'computer.warp'],
	])('counts a whole command that is dropped as %s and goes on', (name, type) => {
		const unknownCommand = vi.fn()
		const failed = vi.fn()
		const events = new ScreenVoiceEvents({
			id: created.session.id,
			result: vi.fn(),
			failed,
			unknownCommand,
			interrupted: vi.fn(),
		})
		events.receive(created)
		events.receive(batch(1, inertReady('cmd-1', type)))
		expect(failed).not.toHaveBeenCalled()
		expect(unknownCommand).toHaveBeenCalledExactlyOnceWith(name)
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
			expect(result).toHaveBeenCalledExactlyOnceWith({
				kind: 'task',
				task: 'Open TextEdit',
			})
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
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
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
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'reply',
			text: 'Hello.',
		})
		expect(unrecognized).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
	})

	it.each([complete(1, 'other'), complete(3, 'other')])(
		'keeps sequence checks after an unsupported intent %#',
		(event) => {
			const { events, result, failed, unrecognized } = fixture()
			events.receive(created)
			events.receive(batch(1, begin(), ready('{"kind":"task","text":""}')))
			expect(unrecognized).toHaveBeenCalledOnce()
			expect(failed).not.toHaveBeenCalled()
			events.receive(event)
			expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
			expect(result).not.toHaveBeenCalled()
		},
	)

	it('never runs the id of an unsupported intent again', () => {
		const { events, result, failed } = fixture()
		events.receive(created)
		events.receive(batch(1, begin(), ready('{"kind":"task","text":""}')))
		events.receive(complete(2))
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
	})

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
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'task',
			task: 'Open TextEdit',
		})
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
		// Only one is late: another one stops what is planned, and ends no session.
		events.receive({ type: 'computer.command.cancelled', command_id: 'old' })
		expect(interrupted).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
		expect(result).toHaveBeenCalledOnce()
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
			expect(result).toHaveBeenCalledExactlyOnceWith({
				kind: 'reply',
				text: 'Hello.',
			})
			expect(failed).not.toHaveBeenCalled()
			events.receive(batch(3, old))
			expect(interrupted).toHaveBeenCalledOnce()
			expect(result).toHaveBeenCalledOnce()
			expect(failed).not.toHaveBeenCalled()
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
		const { events, result, failed, issue } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin('old')))
		events.receive(batch(2, ready(text, 'old'), begin('new'), delta(reply, 'new')))
		events.receive(batch(3, ready(text, 'new')))
		expect(result).not.toHaveBeenCalled()
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenMismatch')
		expect(failed).not.toHaveBeenCalled()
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

	it.each([complete(1, 'another'), complete(3, 'another')])(
		'fails once on sequence gaps and batch replays %#',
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

	it('ignores a command id that is sent again, however many have gone by', () => {
		const { events, result, failed, issue } = fixture()
		events.receive(created)
		for (let number = 1; number <= 1100; number++) events.receive(complete(number, `cmd-${number}`))
		expect(result).toHaveBeenCalledTimes(1100)
		events.receive(complete(1101, 'cmd-1'))
		expect(result).toHaveBeenCalledTimes(1100)
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenReplay')
		expect(failed).not.toHaveBeenCalled()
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
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'task',
			task: 'Open TextEdit',
		})
		expect(failed).not.toHaveBeenCalled()
	})

	it.each([
		['safety', { type: 'computer.safety.finished', outcome: 'denied' }],
		['safety', { type: 'computer.safety.finished', allowed: true }],
		['interrupted', { type: 'computer.input.nack' }],
		['interrupted', { type: 'computer.command.cancelled' }],
		['interrupted', batch(2, { op: 'cancelled', command_id: 'cmd-1' })],
		['transport', { type: 'session.closed' }],
		['transport', { type: 'session.closed', reason: 'protocol_error' }],
		['transport', { type: 'session.closed', reason: 'client_closed' }],
		['ended', { type: 'session.closed', reason: 'expired' }],
		['ended', { type: 'session.closed', reason: 'server_closed' }],
		['transport', { type: 'session.error' }],
		['ended', { type: 'computer.hangup' }],
		['ended', { type: 'hangup' }],
		['transport', { type: 'error' }],
	])(
		'treats an unknown review outcome, cancellation, error or hangup as terminal in a one-shot question %#',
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
			// Only content-free words of what came, never a code for the stream itself.
			for (const [word] of issue.mock.calls)
				expect(word).toMatch(
					/^(screenEndClosed|screenEndError|screenEventLifecycle|closeReason\.[a-zA-Z]+|errorCode\.other|errorType\.other)$/u,
				)
		},
	)

	it('ends a session that is still opening on an error or a close, as before', () => {
		for (const [event, reason] of [
			[{ type: 'error', error: { code: 'model_busy', message: 'm' } }, 'transport'],
			[{ type: 'session.closed', reason: 'client_closed' }, 'transport'],
			[{ type: 'session.closed', reason: 'expired' }, 'ended'],
			[{ type: 'computer.hangup' }, 'ended'],
		] as const) {
			const { events, failed } = fixture(vi.fn())
			events.receive(event)
			expect(failed).toHaveBeenCalledExactlyOnceWith(reason)
		}
	})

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

describe('recovering an interrupted live command', () => {
	const picture = { turn: 1, size: { width: 800, height: 600 } }
	const capturedAt = 1_900_000_000_000
	const stamp = capturedAt + 2_208_988_800_000
	const move = {
		op: 'ready',
		command_id: 'move',
		input_video_capture_ntp_ms: stamp,
		command: {
			type: 'computer.move',
			x: { absolute: 75 },
			y: { absolute: 80 },
		},
	}
	const click = {
		op: 'ready',
		command_id: 'click',
		input_video_capture_ntp_ms: stamp,
		command: { type: 'computer.click', button: 'left' },
	}
	const name = '{"kind":"target","text":"Save"}'
	const selection = [
		move,
		click,
		{ ...begin('target'), input_video_capture_ntp_ms: stamp },
		delta(name, 'target'),
		{ ...ready(name, 'target'), input_video_capture_ntp_ms: stamp },
	]
	beforeEach(() => {
		vi.useFakeTimers()
		vi.setSystemTime(capturedAt + 100)
	})
	afterEach(() => vi.useRealTimers())

	it.each([
		['the service takes the reply back', 'stale_context'],
		['the person stops it', 'user_input'],
	])('answers a click that waits for its name when %s as %s', (why, answer) => {
		const skipped = vi.fn()
		const events = new ScreenVoiceEvents({
			id: created.session.id,
			result: vi.fn(),
			failed: vi.fn(),
			issue: vi.fn(),
			interrupted: vi.fn(),
			skipped,
		})
		events.receive(created)
		events.receive(batch(1, move, click), picture)
		if (why === 'the person stops it') events.interrupt(true)
		else events.receive({ type: 'computer.input.nack' })
		expect(skipped).toHaveBeenLastCalledWith(['click'], answer)
		events.close()
	})

	const select = '{"kind":"select","text":"Save","at":"412,685"}'
	it.each(['effect', 'nack', 'gap'])('requires a fresh picture to point after %s', (why) => {
		const { events, result, unrecognized, failed } = fixture(vi.fn())
		events.receive(created)
		if (why === 'effect') events.retirePictures()
		else if (why === 'nack') events.receive({ type: 'computer.input.nack' })
		else events.pictureGap()
		vi.advanceTimersByTime(20)
		const point = '{"kind":"point","text":"100,200"}'
		const send = (seq: number, first?: number, last = first) => {
			const id = `p${seq}`
			events.receive(
				batch(
					seq,
					{ ...begin(id), input_video_capture_ntp_ms: first },
					{ ...ready(point, id), input_video_capture_ntp_ms: last },
				),
				picture,
			)
		}
		send(1, stamp)
		send(2, stamp + 100)
		send(3)
		send(4, stamp + 101, stamp + 102)
		expect(unrecognized.mock.calls).toEqual(Array(4).fill(['voiceIntentFrame']))
		expect(result).not.toHaveBeenCalled()
		send(5, stamp + 110)
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'point',
			x: 100,
			y: 200,
		})
		expect(failed).not.toHaveBeenCalled()
		events.close()
	})

	const placed = [
		{ ...begin('placed'), input_video_capture_ntp_ms: stamp },
		{ ...ready(select, 'placed'), input_video_capture_ntp_ms: stamp },
	]
	it.each([
		['screenFrameMissing', undefined, stamp + 110],
		['screenFrameMismatch', stamp + 110, stamp + 111],
		['screenFrameStale', stamp - 5000, stamp - 5000],
		['screenFrameStale', stamp + 121, stamp + 121],
		['screenFrameRetired', stamp + 100, stamp + 100],
		['screenFrameAfterGap', stamp + 110, stamp + 110],
	] as const)('reports only a coarse picture rejection (%s)', (reason, first, last) => {
		const { events, result, failed, issue, unrecognized } = fixture(vi.fn())
		events.receive(created)
		events.pictureGap()
		vi.advanceTimersByTime(20)
		events.receive(
			batch(
				1,
				{ ...placed[0], input_video_capture_ntp_ms: first },
				{ ...placed[1], input_video_capture_ntp_ms: last },
			),
		)
		// The reason, then what the command asked for, as a word.
		expect(issue.mock.calls).toEqual([[reason], ['intentTask']])
		expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentFrame')
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
		events.close()
	})
	it.each([
		['no turn', true, undefined, 'screenFrameNoTurn', 'voiceIntentTurn', 'execution_failed'],
		['no size', false, undefined, 'screenFrameNoSize', 'voiceIntentFrame', 'stale_context'],
		[
			'live mismatch',
			true,
			{ ...picture.size, width: 801, speaking: 2, waitForDraft: true as const },
			'screenFrameLiveMismatch',
			'voiceIntentFrame',
			'stale_context',
		],
	] as const)(
		'tells a draft refused on a current picture for %s apart from a stale one',
		(_, missingTurn, live, word, cause, answer) => {
			const skipped = vi.fn()
			const issue = vi.fn()
			const unrecognized = vi.fn()
			const events = new ScreenVoiceEvents({
				id: created.session.id,
				result: vi.fn(),
				failed: vi.fn(),
				issue,
				unrecognized,
				invalidate: vi.fn(),
				interrupted: vi.fn(),
				native: vi.fn(),
				skipped,
			})
			events.receive(created)
			const draft = JSON.stringify({
				kind: 'draft',
				app: 'Notes',
				at: '21,43',
				text: 'Hello',
			})
			events.receive(
				batch(1, { ...begin('d'), input_video_capture_ntp_ms: stamp }),
				undefined,
				missingTurn,
				live && { ...live, width: picture.size.width },
			)
			events.receive(
				batch(2, { ...ready(draft, 'd'), input_video_capture_ntp_ms: stamp }),
				undefined,
				missingTurn,
				live,
			)
			expect(issue.mock.calls).toEqual([[word], ['intentDraft']])
			expect(unrecognized).toHaveBeenCalledExactlyOnceWith(cause)
			// Nothing ran either way; only a picture that was not current asks for a resend from a new one.
			expect(skipped).toHaveBeenCalledExactlyOnceWith(['d'], answer)
			events.close()
		},
	)
	it.each([
		'draft',
		'prose',
		'no opt-in',
		'changed turn',
		'changed size',
		'changed capture',
		'no start',
		'clear',
	])('binds a waiting draft to one measured frame and one utterance (%s)', (mode) => {
		const { events, result, failed, unrecognized } = fixture(vi.fn())
		const live = {
			...picture.size,
			speaking: 2,
			waitForDraft: true as const,
		}
		events.receive(created)
		events.receive(
			batch(1, { ...begin(), input_video_capture_ntp_ms: stamp }),
			undefined,
			true,
			mode === 'no start' ? undefined : live,
		)
		const text =
			mode === 'clear'
				? { kind: 'clearDraft', app: 'Notes', at: '21,43' }
				: {
						kind: mode === 'prose' ? 'prose' : 'draft',
						app: 'Notes',
						at: '21,43',
						text: 'Hello',
					}
		events.receive(
			batch(2, {
				...ready(JSON.stringify(text)),
				input_video_capture_ntp_ms: mode === 'changed capture' ? stamp + 1 : stamp,
			}),
			undefined,
			true,
			{
				...live,
				speaking: mode === 'changed turn' ? 3 : 2,
				width: mode === 'changed size' ? 801 : 800,
				waitForDraft: mode === 'no opt-in' ? undefined : true,
			},
		)
		if (mode === 'draft' || mode === 'prose') {
			expect(result).toHaveBeenCalledExactlyOnceWith({
				kind: 'draft',
				app: 'Notes',
				at: { x: 21, y: 43 },
				text: 'Hello',
				capturedAt,
				...(mode === 'prose' ? { prose: true } : {}),
			})
		} else {
			expect(result).not.toHaveBeenCalled()
			expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentFrame')
		}
		expect(failed).not.toHaveBeenCalled()
		events.close()
	})
	it('never lends a live selection picture to a clear, sequence or pointer pair', () => {
		const { events, result, failed, issue, unrecognized } = fixture(vi.fn())
		const live = { ...picture.size, speaking: 2 }
		events.receive(created)
		events.pictureGap()
		vi.advanceTimersByTime(20)
		const send = (seq: number, body: string) => {
			const id = String(seq)
			const input_video_capture_ntp_ms = stamp + 100 + seq
			events.receive(
				batch(
					seq,
					{ ...begin(id), input_video_capture_ntp_ms },
					{ ...ready(body, id), input_video_capture_ntp_ms },
				),
				undefined,
				true,
				live,
			)
		}
		send(1, '{"kind":"clearDraft","app":"Notes","at":"20,45"}')
		send(2, '{"kind":"sequence","steps":[{"text":"One","at":"1,2"},{"text":"Two","at":"3,4"}]}')
		const pair = selection.map((update) => ({
			...update,
			input_video_capture_ntp_ms: stamp + 103,
		}))
		events.receive(batch(3, ...pair), undefined, true, live)
		expect(unrecognized.mock.calls).toEqual([
			['voiceIntentFrame'],
			['voiceIntentFrame'],
			['voiceIntentPointTurn'],
		])
		expect(issue.mock.calls).toEqual([
			['screenFrameLiveMismatch'],
			['intentDraft'],
			['screenFrameLiveMismatch'],
			['intentTask'],
		])
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
		events.close()
	})
	it.each([1, 2, 3, 4])(
		'drains an old pointer across a verified change at boundary %i and admits a newer capture',
		(cut) => {
			const interrupted = vi.fn()
			const { events, result, failed, unrecognized } = fixture(interrupted)
			events.receive(created)
			events.receive(batch(1, ...selection.slice(0, cut)), picture)
			events.retirePictures()
			events.receive(batch(2, ...selection.slice(cut)), picture)
			expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentPoint')
			const at = (id: string, offset: number) =>
				placed.map((update) => ({
					...update,
					command_id: id,
					input_video_capture_ntp_ms: stamp + offset,
				}))
			// A later delivery cannot make a pre-change or same-millisecond picture fresh.
			vi.advanceTimersByTime(10)
			events.receive(batch(3, ...at('earlier', 99)), picture)
			events.receive(batch(4, ...at('equal', 100)), picture)
			expect(result).not.toHaveBeenCalled()
			expect(unrecognized).toHaveBeenLastCalledWith('voiceIntentFrame')
			events.receive(batch(5, ...at('later', 101)), picture)
			expect(result).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({
					capturedAt: capturedAt + 101,
					task: 'Click "Save".',
				}),
			)
			expect(interrupted).not.toHaveBeenCalled()
			expect(failed).not.toHaveBeenCalled()
			events.close()
		},
	)
	it.each(['together', 'streamed'])(
		'binds one named click to a single picture with no move or click receipt (%s)',
		(mode) => {
			const { events, result, failed, unrecognized } = fixture(vi.fn())
			events.receive(created)
			if (mode === 'together') events.receive(batch(1, ...placed), picture)
			else {
				events.receive(batch(1, placed[0], delta(select, 'placed')), picture)
				expect(result).not.toHaveBeenCalled()
				events.receive(batch(2, placed[1]), picture)
			}
			expect(result).toHaveBeenCalledExactlyOnceWith({
				kind: 'task',
				task: 'Click "Save".',
				at: { x: 412, y: 685 },
				capturedAt,
			})
			const reused = placed.map((u) => ({ ...u, command_id: 'new-id' }))
			events.receive(batch(mode === 'together' ? 2 : 3, ...reused), {
				...picture,
				turn: 2,
			})
			expect(result).toHaveBeenCalledOnce()
			expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentFrame')
			expect(failed).not.toHaveBeenCalled()
			events.close()
		},
	)
	it('never infers the named click capture from the local picture, a delta or an orphan ready', () => {
		const { events, result, failed, unrecognized } = fixture(vi.fn())
		events.receive(created)
		events.receive(
			batch(
				1,
				begin(),
				{ ...delta(select), input_video_capture_ntp_ms: stamp },
				{
					...ready(select),
					input_video_capture_ntp_ms: stamp,
				},
			),
			picture,
		)
		events.receive(batch(2, placed[0], ready(select, 'placed')), picture)
		events.receive(batch(3, { ...placed[1], command_id: 'orphan' }), picture)
		expect(unrecognized.mock.calls).toEqual([
			['voiceIntentFrame'],
			['voiceIntentFrame'],
			['voiceIntentCommand'],
		])
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
		events.close()
	})
	it.each([0, 1, 2, 3, 4])(
		'reports a lost local utterance at pointer update %i even if later packets regain it',
		(index) => {
			const { events, result, failed, unrecognized } = fixture(vi.fn())
			events.receive(created)
			for (const [i, update] of selection.entries())
				events.receive(batch(i + 1, update), i === index ? undefined : picture, i === index)
			expect(result).not.toHaveBeenCalled()
			expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentPointTurn')
			expect(failed).not.toHaveBeenCalled()
			events.close()
		},
	)
	it.each(['picture gap', 'changed size', 'pair mismatch', 'name mismatch', 'changed turn'])(
		'keeps the first pointer rejection after a later missing utterance (%s)',
		(reason) => {
			const { events, result, failed, unrecognized } = fixture(vi.fn())
			events.receive(created)
			events.receive(batch(1, move), picture)
			if (reason === 'picture gap') events.pictureGap()
			const next = { ...picture, size: { ...picture.size } }
			if (reason === 'changed size') next.size.width++
			if (reason === 'changed turn') next.turn++
			events.receive(
				batch(
					2,
					reason === 'pair mismatch' ? { ...click, input_video_capture_ntp_ms: stamp - 1 } : click,
				),
				next,
			)
			events.receive(batch(3, reason === 'name mismatch' ? begin('target') : selection[2]), picture)
			events.receive(batch(4, ...selection.slice(3)), undefined, true)
			expect(result).not.toHaveBeenCalled()
			expect(unrecognized).toHaveBeenCalledExactlyOnceWith(
				reason === 'changed turn' ? 'voiceIntentPointTurn' : 'voiceIntentPoint',
			)
			expect(failed).not.toHaveBeenCalled()
			events.close()
		},
	)

	it.each([1, 2, 3, 4])('retires the whole pointer after timeout at boundary %i', (cut) => {
		const interrupted = vi.fn()
		const { events, result, failed, issue, unrecognized } = fixture(interrupted)
		events.receive(created)
		events.receive(batch(1, ...selection.slice(0, cut)), picture)
		vi.advanceTimersByTime(15_000)
		expect(events.idle).toBe(true)
		expect(vi.getTimerCount()).toBe(0)
		expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentPointerTimeout')
		events.receive(batch(2, ...selection.slice(cut)), picture)
		expect(unrecognized).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
		expect(interrupted).not.toHaveBeenCalled()
		const next = (prefix: string, time: number) =>
			selection.map((update) => ({
				...update,
				command_id: prefix + update.command_id,
				...('input_video_capture_ntp_ms' in update ? { input_video_capture_ntp_ms: time } : {}),
			}))
		const floor = Date.now() + 2_208_988_800_000
		vi.advanceTimersByTime(10)
		events.receive(batch(3, ...next('stale', floor)), {
			...picture,
			turn: 2,
		})
		events.receive(batch(4, ...next('oldTurn', floor + 1)), picture)
		expect(result).not.toHaveBeenCalled()
		expect(issue).toHaveBeenCalledWith('screenFrameTurn')
		events.receive(batch(5, ...next('fresh', floor + 2)), {
			...picture,
			turn: 3,
		})
		expect(result).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ kind: 'task', task: 'Click "Save".' }),
			'freshclick',
		)
		expect(failed).not.toHaveBeenCalled()
		events.receive(complete(6, 'move'))
		expect(issue).toHaveBeenLastCalledWith('screenReplay')
		expect(result).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
	})

	it('does not let a delayed name on the expired frame become a new unscoped task', () => {
		const { events, result, failed, unrecognized, invalidate } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, move, click), picture)
		vi.advanceTimersByTime(15_000)
		const next = { ...picture, turn: 2 }
		events.receive(batch(2, { ...begin(), input_video_capture_ntp_ms: stamp }), next)
		events.receive(batch(3, ready()), next)
		expect(invalidate).toHaveBeenCalledOnce()
		expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentPointerTimeout')
		expect(result).not.toHaveBeenCalled()
		events.receive(complete(4, 'fresh'), next)
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'task',
			task: 'Open TextEdit',
		})
		expect(failed).not.toHaveBeenCalled()
	})

	it('rejects a task whose ready update alone references an expired picture', () => {
		const { events, result, failed } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, move, click), picture)
		vi.advanceTimersByTime(15_000)
		events.receive(batch(2, begin(), { ...ready(), input_video_capture_ntp_ms: stamp }), {
			...picture,
			turn: 2,
		})
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
	})

	it('keeps an unanswered typed pointer terminal', () => {
		const { events, failed, unrecognized } = fixture()
		events.receive(created)
		events.receive(batch(1, move), picture)
		vi.advanceTimersByTime(15_000)
		expect(failed).toHaveBeenCalledExactlyOnceWith('interrupted')
		expect(unrecognized).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('retires a NACKed stream when the next answer starts, allowing one late cancellation only', () => {
		const interrupted = vi.fn()
		const { events, result, failed, issue } = fixture(interrupted)
		events.receive(created)
		events.receive(batch(1, begin('old'), delta('private', 'old')))
		vi.advanceTimersByTime(14000)
		events.receive({ type: 'computer.input.nack' })
		events.receive(batch(2, begin('answer')))
		vi.advanceTimersByTime(2000)
		const notice = { type: 'computer.command.cancelled', command_id: 'old' }
		expect(events.receive(notice)).toBe('late-answer')
		events.receive(batch(3, ready(reply, 'answer')))
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'reply',
			text: 'Hello.',
		})
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenDroppedInterrupted')
		expect(interrupted).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
		events.receive(notice)
		expect(interrupted).toHaveBeenCalledTimes(2)
		expect(result).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
	})

	it.each([true, false])(
		'never executes a replacement that overlaps a NACKed partial (split %s)',
		(split) => {
			const { events, result, failed, unrecognized } = fixture(vi.fn())
			events.receive(created)
			events.receive(batch(1, begin('old')))
			events.receive({ type: 'computer.input.nack' })
			if (split) {
				events.receive(batch(2, begin()))
				events.receive(batch(3, ready()))
			} else events.receive(complete(2))
			expect(result).not.toHaveBeenCalled()
			expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentBatch')
			events.receive(complete(split ? 4 : 3, 'fresh'))
			expect(result).toHaveBeenCalledOnce()
			expect(failed).not.toHaveBeenCalled()
		},
	)

	it.each([1, 2, 3, 4])(
		'drains a late cancellation between pointer updates at boundary %i',
		(cut) => {
			const interrupted = vi.fn()
			const { events, result, failed, issue, unrecognized } = fixture(interrupted)
			events.receive(created)
			events.receive(batch(1, begin('old'), ready(reply, 'old')))
			result.mockClear()
			events.receive(batch(2, ...selection.slice(0, cut)), picture)
			events.receive(batch(3, { op: 'cancelled', command_id: 'old' }), picture)
			events.receive(batch(4, ...selection.slice(cut)), picture)
			expect(result).not.toHaveBeenCalled()
			expect(interrupted).not.toHaveBeenCalled()
			expect(issue).toHaveBeenCalledWith('screenDroppedPointer')
			expect(unrecognized).toHaveBeenCalledWith('voiceIntentPoint')
			expect(events.idle).toBe(true)
			expect(vi.getTimerCount()).toBe(0)
			events.receive(complete(5, 'fresh'))
			expect(result).toHaveBeenCalledOnce()
			expect(failed).not.toHaveBeenCalled()
			events.receive(complete(6, 'click'))
			expect(issue).toHaveBeenLastCalledWith('screenReplay')
		},
	)

	it.each([1, 2, 3, 4])(
		'interrupts a cancellation for the pending pointer at boundary %i once',
		(cut) => {
			for (const separate of [false, true]) {
				const interrupted = vi.fn()
				const { events, result, failed } = fixture(interrupted)
				events.receive(created)
				events.receive(batch(1, ...selection.slice(0, cut)), picture)
				const command_id = cut === 1 ? 'move' : 'click'
				let seq = 2
				if (separate) events.receive({ type: 'computer.command.cancelled', command_id })
				else events.receive(batch(seq++, { op: 'cancelled', command_id }), picture)
				events.receive(batch(seq++, ...selection.slice(cut)), picture)
				expect(result).not.toHaveBeenCalled()
				expect(interrupted).toHaveBeenCalledOnce()
				expect(events.idle).toBe(true)
				expect(vi.getTimerCount()).toBe(0)
				events.receive(complete(seq++, 'fresh'))
				expect(result).toHaveBeenCalledOnce()
				expect(failed).not.toHaveBeenCalled()
				events.receive(batch(seq, { op: 'cancelled', command_id }))
				expect(result).toHaveBeenCalledOnce()
				expect(failed).not.toHaveBeenCalled()
			}
		},
	)

	it('retires the abandoned picture even when the service repeats it under fresh IDs', () => {
		const { events, result, failed, unrecognized } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, move, ready(reply)), picture)
		const next = selection.map((update) => ({
			...update,
			command_id: `new-${update.command_id}`,
		}))
		events.receive(batch(2, ...next), { ...picture, turn: 2 })
		expect(result).not.toHaveBeenCalled()
		expect(unrecognized).toHaveBeenCalledTimes(2)
		expect(failed).not.toHaveBeenCalled()
	})

	it('discards an abandoned move and a neighboring edit across packets, then requires fresh IDs', () => {
		const { events, result, failed, issue, unrecognized } = fixture(vi.fn())
		const edit = '{"kind":"draft","app":"Notes","at":"52,68","text":"private"}'
		events.receive(created)
		events.receive(batch(1, move), picture)
		events.receive(batch(2, { ...begin(), input_video_capture_ntp_ms: stamp }), picture)
		events.receive(
			batch(3, delta(edit), {
				...ready(edit),
				input_video_capture_ntp_ms: stamp,
			}),
			picture,
		)
		expect(events.idle).toBe(true)
		expect(result).not.toHaveBeenCalled()
		expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentPoint')
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenDroppedPointer')
		expect(failed).not.toHaveBeenCalled()
		events.receive(complete(4, 'fresh'))
		expect(result).toHaveBeenCalledOnce()
		events.receive(complete(5, 'move'))
		expect(issue).toHaveBeenLastCalledWith('screenReplay')
	})

	it('never authorizes the pointer or a second command after the name in one batch', () => {
		const { events, result, failed, unrecognized } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, ...selection, begin('next')), picture)
		events.receive(batch(2, ready(text, 'next')), picture)
		expect(result).not.toHaveBeenCalled()
		expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentPoint')
		expect(events.idle).toBe(true)
		expect(failed).not.toHaveBeenCalled()
	})

	it.each([click, ready(), ready(reply), ready(text, 'shortcut', 'computer.press')])(
		'drains atomic updates without a begin, never their instructions %#',
		(atomic) => {
			const { events, result, failed, issue, unrecognized } = fixture(vi.fn())
			events.receive(created)
			events.receive(batch(1, atomic, begin('other'), ready(text, 'other')))
			expect(result).not.toHaveBeenCalled()
			expect(issue).toHaveBeenCalledExactlyOnceWith('screenDroppedReady')
			expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentCommand')
			events.receive(complete(2, 'fresh'))
			expect(result).toHaveBeenCalledOnce()
			expect(failed).not.toHaveBeenCalled()
			events.receive(batch(3, atomic))
			expect(issue).toHaveBeenLastCalledWith('screenReplay')
		},
	)

	const scroll = {
		op: 'ready',
		command_id: 'scroll',
		command: { type: 'computer.scroll', dx: 0, dy: -120 },
		input_video_capture_ntp_ms: stamp,
	}
	it('quarantines an unfamiliar ready during speech without lending its picture or ID', () => {
		const { events, result, failed, issue, unrecognized } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, scroll), undefined, true, {
			...picture.size,
			speaking: 1,
		})
		expect(events.idle).toBe(true)
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenDroppedUnknownReady')
		expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentCommand')
		events.receive(batch(2, ...placed), picture)
		expect(issue).toHaveBeenNthCalledWith(2, 'screenFrameRetired')
		expect(issue).toHaveBeenLastCalledWith('intentTask')
		expect(result).not.toHaveBeenCalled()
		events.receive(batch(3, begin('fresh'), ready(reply, 'fresh')))
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'reply',
			text: 'Hello.',
		})
		expect(failed).not.toHaveBeenCalled()
		events.receive(complete(4, 'scroll'))
		expect(issue).toHaveBeenLastCalledWith('screenReplay')
		expect(result).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
	})

	it('never interprets an unknown ready body or publishes adjacent commands across packets', () => {
		const { events, result, failed, issue } = fixture(vi.fn())
		events.receive(created)
		events.receive(
			batch(1, begin(), ready(), ready(text, 'extra', 'computer.future.action'), begin('later')),
		)
		events.receive(batch(2, ready(text, 'later')))
		expect(result).not.toHaveBeenCalled()
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenDroppedUnknownReady')
		events.receive(complete(3, 'fresh'))
		expect(result).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
	})

	const detail = (command_id: string, input_video_capture_ntp_ms?: number) => ({
		op: 'ready',
		command_id,
		command: { type: 'computer.inspect' },
		input_video_capture_ntp_ms,
	})
	function inspectionFixture() {
		const inspect = vi.fn()
		const issue = vi.fn()
		const result = vi.fn()
		const failed = vi.fn()
		const events = new ScreenVoiceEvents({
			id: created.session.id,
			inspect,
			issue,
			result,
			failed,
			interrupted: vi.fn(),
		})
		events.receive({
			...created,
			session: { ...created.session, computer: { inspect: true } },
		})
		return { events, inspect, issue, result, failed }
	}

	it('distinguishes dropped atomic detail requests from a negotiated fresh request', () => {
		const { events, inspect, issue, result, failed } = inspectionFixture()
		events.receive(batch(1, detail('missing')))
		events.receive(batch(2, detail('mixed', stamp), begin(), ready(reply)))
		expect(issue.mock.calls).toEqual([['screenDroppedInspect'], ['screenDroppedInspect']])
		expect(inspect).not.toHaveBeenCalled()
		expect(result).not.toHaveBeenCalled()
		events.receive(batch(3, detail('fresh', stamp + 1)))
		expect(inspect).toHaveBeenCalledExactlyOnceWith({
			sessionId: created.session.id,
			commandId: 'fresh',
			captureNtp: stamp + 1,
		})
		expect(failed).not.toHaveBeenCalled()
		events.receive(batch(4, detail('missing', stamp + 2)))
		expect(issue).toHaveBeenLastCalledWith('screenReplay')
		expect(inspect).toHaveBeenCalledOnce()
	})

	it.each([false, true])(
		'quarantines a streamed inspect next to an atomic one (split=%s)',
		(split) => {
			const { events, inspect, issue, result, failed } = inspectionFixture()
			const first = [detail('atomic', stamp), begin('stream', 'computer.inspect')]
			if (split) {
				events.receive(batch(1, ...first))
				events.receive(batch(2, detail('stream', stamp + 1)))
			} else {
				events.receive(batch(1, ...first, detail('stream', stamp + 1), begin(), ready(reply)))
			}
			expect(issue).toHaveBeenCalledExactlyOnceWith('screenDroppedInspect')
			expect(inspect).not.toHaveBeenCalled()
			expect(result).not.toHaveBeenCalled()
			expect(events.idle).toBe(true)
			events.receive(batch(split ? 3 : 2, detail('fresh', stamp + 2)))
			expect(inspect).toHaveBeenCalledExactlyOnceWith({
				sessionId: created.session.id,
				commandId: 'fresh',
				captureNtp: stamp + 2,
			})
			expect(failed).not.toHaveBeenCalled()
		},
	)

	it('never recovers an unknown ready in a one-shot question', () => {
		const { events, result, failed } = fixture()
		events.receive(created)
		events.receive(batch(1, scroll))
		expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
		expect(result).not.toHaveBeenCalled()
	})

	it.each([scroll, ready()])(
		'drops a whole command that arrives during a review, also after it is allowed %#',
		(atomic) => {
			const { events, result, failed, reviewEnded } = fixture(vi.fn())
			events.receive(created)
			events.receive({ type: 'computer.safety.started' })
			events.receive(batch(1, atomic))
			events.receive({ type: 'computer.safety.finished', outcome: 'allowed' })
			expect(result).not.toHaveBeenCalled()
			expect(reviewEnded).not.toHaveBeenCalled()
			events.receive(complete(2, 'later'))
			expect(result).toHaveBeenCalledExactlyOnceWith({
				kind: 'task',
				task: 'Open TextEdit',
			})
			expect(failed).not.toHaveBeenCalled()
		},
	)

	it.each([
		['screenPointerClick', batch(1, move, delta(text))],
		['screenPointerName', batch(1, move, click, delta(text))],
		['screenCommandId', batch(1, move, begin('b'), ready(text, 'c'))],
		['screenMissingBegin', batch(1, delta(text))],
		['screenMissingBegin', batch(1, ready(text, 'id', 'computer.unsafe type'))],
		['screenMissingBegin', batch(1, ready(text, 'id', 'other'))],
		['screenCommandId', batch(1, begin(), scroll)],
		['screenEnvelope', batch(1, { ...scroll, append: 'private' })],
		['screenEnvelope', batch(1, { ...scroll, input_video_capture_ntp_ms: 'private' })],
		['screenBeginOverlap', batch(1, begin(), begin('new'))],
		['screenSequence', batch(2, click)],
	])('still closes on %s before any recovery or dispatch %#', (code, event) => {
		const { events, result, failed, issue, unrecognized } = fixture(vi.fn())
		events.receive(created)
		events.receive(event, picture)
		events.receive(complete(2, 'later'))
		expect(failed).toHaveBeenCalledExactlyOnceWith('protocol')
		expect(issue).toHaveBeenCalledExactlyOnceWith(code)
		expect(result).not.toHaveBeenCalled()
		expect(unrecognized).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each([
		['a mismatch after a move', batch(1, move, begin(), delta('private'), ready())],
		['a cancellation of an unseen id', batch(1, { op: 'cancelled', command_id: 'unseen' })],
		[
			'a command named like a safety outcome',
			batch(1, ready(text, 'id', 'computer.safety.finished')),
		],
		['a command named like a confirmation', batch(1, ready(text, 'id', 'computer.confirm'))],
		['a named cancel of one', batch(1, ready(text, 'id', 'computer.cancelConfirmation'))],
		['a begin of an unknown command', batch(1, begin('draw', 'computer.draw'))],
		['a repeated unknown command', batch(1, scroll, scroll)],
		['an empty text without a begin', batch(1, ready(''))],
		['an object as text without a begin', batch(1, ready({ kind: 'task', text: 'private' }))],
		['a repeated click', batch(1, click, click)],
	] as const)('costs only that command and approves nothing: %s', (_, event) => {
		const { events, result, failed, reviewEnded } = fixture(vi.fn())
		events.receive(created)
		events.receive(event, picture)
		expect(result).not.toHaveBeenCalled()
		expect(reviewEnded).not.toHaveBeenCalled()
		events.receive(complete(2, 'later'))
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'task',
			task: 'Open TextEdit',
		})
		expect(failed).not.toHaveBeenCalled()
		events.close()
	})

	it('discards a raw press before the first utterance without dispatching it or disconnecting', () => {
		const { events, result, failed, issue } = fixture(vi.fn())
		events.receive(created)
		events.receive(
			batch(1, {
				op: 'ready',
				command_id: 'early',
				command: { type: 'computer.press', key: 'enter' },
			}),
		)
		expect(result).not.toHaveBeenCalled()
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenDroppedReady')
		expect(events.idle).toBe(true)
		events.receive(complete(2, 'new'))
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'task',
			task: 'Open TextEdit',
		})
		expect(failed).not.toHaveBeenCalled()
	})
})

describe('live display label', () => {
	const label = (value: unknown = 'Visible controls') => ({
		op: 'ready',
		command_id: 'label-1',
		command: {
			type: 'computer.label',
			text: value,
			at: [118.5, 67],
			style: { color: 'primary' },
		},
	})
	it('shows a standalone label only once as untrusted plain text', () => {
		const { events, result, issue } = fixture()
		events.receive(created)
		events.receive(batch(1, label()))
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'reply',
			text: 'Visible controls',
		})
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
		expect(issue).toHaveBeenCalledWith('screenLabelOverlap')
		expect(result).not.toHaveBeenCalled()
	})
	it('discards a live label and its overlapping partial before accepting a fresh request', () => {
		const { events, result, issue, failed } = fixture(vi.fn())
		events.receive(created)
		events.receive(batch(1, begin(), delta(text)))
		events.receive(batch(2, label()))
		events.receive(batch(3, ready()))
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenDroppedLabel')
		expect(result).not.toHaveBeenCalled()
		events.receive(complete(4, 'next'))
		expect(result).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
		events.receive(batch(5, label()))
		expect(issue).toHaveBeenLastCalledWith('screenReplay')
	})
})

describe('native keyboard, wheel and timing commands', () => {
	const picture = { turn: 1, size: { width: 800, height: 600 } }
	const capturedAt = 1_900_000_000_000
	const stamp = capturedAt + 2_208_988_800_000
	const move = {
		op: 'ready',
		command_id: 'move',
		input_video_capture_ntp_ms: stamp,
		command: {
			type: 'computer.move',
			x: { absolute: 400 },
			y: { absolute: 300 },
		},
	}
	const nativeReady = (id: string, command: object) => ({
		op: 'ready',
		command_id: id,
		command,
	})
	const handed = (native: ReturnType<typeof vi.fn>) =>
		native.mock.calls.map(([commands]) => commands)
	const unread = (id: string) => ({ id, command: { type: 'computer.text' } })
	beforeEach(() => {
		vi.useFakeTimers()
		vi.setSystemTime(capturedAt + 100)
	})
	afterEach(() => vi.useRealTimers())

	function nativeFixture(continuous = true, questionPending = () => false, clicks = false) {
		const native = vi.fn()
		const result = vi.fn()
		const failed = vi.fn()
		const issue = vi.fn()
		const unrecognized = vi.fn()
		const events = new ScreenVoiceEvents({
			id: created.session.id,
			result,
			failed,
			issue,
			unrecognized,
			native,
			questionPending,
			...(continuous ? { interrupted: vi.fn() } : {}),
			...(clicks ? { clicks } : {}),
		})
		events.receive(created)
		return { events, native, result, failed, issue, unrecognized }
	}

	it.each([
		['words', 'hello there', { type: 'computer.type', text: 'hello there' }],
		[
			'a native command',
			JSON.stringify({ type: 'computer.press', key: 't' }),
			{ type: 'computer.press', key: 't' },
		],
	])('hands over a whole text command that holds %s as that command, once', (_, text, command) => {
		const { events, native, result, issue, unrecognized } = nativeFixture(true, () => false, true)
		const whole = nativeReady('whole', { type: 'computer.text', text })
		events.receive(batch(1, whole))
		expect(handed(native)).toEqual([[{ id: 'whole', command }]])
		expect(issue).not.toHaveBeenCalledWith('screenDroppedReady')
		expect(unrecognized).not.toHaveBeenCalled()
		// The same command again is a replay: nothing is typed or pressed twice.
		events.receive(batch(2, whole))
		expect(native).toHaveBeenCalledOnce()
		expect(issue).toHaveBeenLastCalledWith('screenReplay')
		expect(result).not.toHaveBeenCalled()
	})

	it.each([
		['a modifier beside its words', { text: '\n', modifiers: ['shift'] }],
		['an app beside its words', { text: 'hello', app: 'Notes' }],
		['more words than one command carries', { text: 'a'.repeat(8188) }],
	])('types nothing of a whole text command with %s', (_, fields) => {
		const { events, native } = nativeFixture(true, () => false, true)
		events.receive(batch(1, nativeReady('whole', { type: 'computer.text', ...fields })))
		// It takes its turn to fail, as one that cannot be read does after a begin.
		expect(handed(native)).toEqual([[{ id: 'whole', command: { type: 'computer.text' } }]])
	})

	it('still needs a begin for a whole text command that asks for anything else', () => {
		const { events, native, result, issue } = nativeFixture(true, () => false, true)
		const text = JSON.stringify({ kind: 'task', task: 'Open TextEdit' })
		events.receive(batch(1, nativeReady('whole', { type: 'computer.text', text })))
		// It only holds its place in the order, as one that was refused.
		expect(handed(native)).toEqual([
			[
				{
					id: 'whole',
					command: { type: 'computer.text' },
					refused: 'execution_failed',
				},
			],
		])
		expect(result).not.toHaveBeenCalled()
		expect(issue).toHaveBeenCalledExactlyOnceWith('screenDroppedReady')
	})

	it('hands over each streamed or whole native command once, in order, without a protocol error', () => {
		const { events, native, failed, issue, unrecognized } = nativeFixture()
		const hold = { type: 'computer.hold', key: 'cmd' }
		const press = { type: 'computer.press', key: 't' }
		events.receive(batch(1, begin('hold', 'computer.hold'), nativeReady('hold', hold)))
		events.receive(
			batch(2, nativeReady('press', press), nativeReady('release', { type: 'computer.release' })),
		)
		expect(handed(native)).toEqual([
			[{ id: 'hold', command: hold }],
			[
				{ id: 'press', command: press },
				{ id: 'release', command: { type: 'computer.release' } },
			],
		])
		expect(events.idle).toBe(true)
		events.receive(batch(3, nativeReady('press', press)))
		expect(issue).toHaveBeenLastCalledWith('screenReplay')
		expect(native).toHaveBeenCalledTimes(2)
		expect(failed).not.toHaveBeenCalled()
		expect(unrecognized).not.toHaveBeenCalled()
	})

	describe('sent as the text of a text command', () => {
		const wrapped = (id: string, command: object, ntp?: number) => ({
			op: 'ready',
			command_id: id,
			...(ntp ? { input_video_capture_ntp_ms: ntp } : {}),
			command: { type: 'computer.text', text: JSON.stringify(command) },
		})
		const click = { type: 'computer.click', button: 'left' }
		const pointer = {
			x: 500,
			y: 500,
			pixel: { x: 400, y: 300, width: 800, height: 600 },
		}

		it('runs each as the native command it is, on its own picture', () => {
			const { events, native, result, issue, failed, unrecognized } = nativeFixture(
				true,
				undefined,
				true,
			)
			const press = { type: 'computer.press', key: 't' }
			events.receive(batch(1, begin('a'), wrapped('a', move.command, stamp)), picture)
			events.receive(batch(2, begin('b'), wrapped('b', click)), picture)
			events.receive(batch(3, begin('c'), wrapped('c', press)), picture)
			expect(handed(native)).toEqual([
				[{ id: 'a', command: move.command, pointer }],
				[{ id: 'b', command: click, pointer }],
				[{ id: 'c', command: press, pointer }],
			])
			expect(issue.mock.calls).toEqual(Array(3).fill(['screenNativeInText']))
			for (const other of [result, failed, unrecognized]) expect(other).not.toHaveBeenCalled()
		})

		it('follows a move of its own, and places a later move that names no picture', () => {
			const { events, native } = nativeFixture(true, undefined, true)
			events.receive(batch(1, move, begin('b'), wrapped('b', click)), picture)
			expect(handed(native)).toEqual([
				[
					{ id: 'move', command: move.command, pointer },
					{ id: 'b', command: click, pointer },
				],
			])
			events.receive(batch(2, begin('c'), wrapped('c', move.command)), picture)
			events.receive(batch(3, begin('d'), wrapped('d', click)), picture)
			expect(handed(native).slice(1)).toEqual([
				[{ id: 'c', command: move.command, pointer }],
				[{ id: 'd', command: click, pointer }],
			])
		})

		it('runs one that is named by its kind when it is complete, and guesses nothing otherwise', () => {
			const { events, native, unrecognized } = nativeFixture(true, undefined, true)
			events.receive(batch(1, move, nativeReady('b', click)), picture)
			native.mockClear()
			const scroll = { dy: -240 }
			events.receive(batch(2, begin('c'), wrapped('c', { kind: 'scroll', ...scroll })), picture)
			expect(handed(native)).toEqual([
				[{ id: 'c', command: { type: 'computer.scroll', ...scroll }, pointer }],
			])
			// What could not be read takes its place, and presses nothing of its own.
			events.receive(batch(3, begin('d'), wrapped('d', { kind: 'click', at: '10,20' })), picture)
			expect(handed(native).slice(1)).toEqual([[unread('d')]])
			expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentNative')
		})

		it('gives it nothing that the native command itself does not have', () => {
			const { events, native, unrecognized } = nativeFixture()
			events.receive(batch(1, begin('a'), wrapped('a', click)), picture)
			events.receive(batch(2, begin('b'), wrapped('b', { type: 'computer.teleport' })), picture)
			// Each only takes its turn, so what was planned after it does not run: no click, no body.
			expect(handed(native)).toEqual([[unread('a')], [unread('b')]])
			expect(unrecognized.mock.calls).toEqual([['voiceIntentNative'], ['voiceIntentNative']])
		})
	})

	it('places the pointer with a move, so the wheel goes where the picture showed', () => {
		const { events, native, failed } = nativeFixture()
		const scroll = { type: 'computer.scroll', dy: -120, dx: 0 }
		events.receive(batch(1, move), picture)
		events.receive(batch(2, nativeReady('scroll', scroll)), picture)
		const pointer = {
			x: 500,
			y: 500,
			pixel: { x: 400, y: 300, width: 800, height: 600 },
		}
		expect(handed(native)).toEqual([
			[
				{ id: 'move', command: move.command, pointer },
				{ id: 'scroll', command: scroll, pointer },
			],
		])
		expect(failed).not.toHaveBeenCalled()
	})

	it('runs a left click after a move where the pointer is at once, with Full access', () => {
		const { events, native, failed, unrecognized } = nativeFixture(true, () => false, true)
		const click = { type: 'computer.click', button: 'left' }
		const pointer = {
			x: 500,
			y: 500,
			pixel: { x: 400, y: 300, width: 800, height: 600 },
		}
		events.receive(batch(1, move), picture)
		expect(handed(native)).toEqual([[{ id: 'move', command: move.command, pointer }]])
		events.receive(batch(2, nativeReady('click', click)), picture)
		expect(handed(native).slice(1)).toEqual([[{ id: 'click', command: click, pointer }]])
		expect(events.idle).toBe(true)
		expect(vi.getTimerCount()).toBe(0)
		expect(failed).not.toHaveBeenCalled()
		expect(unrecognized).not.toHaveBeenCalled()
	})

	it('runs the click at once when something other than a name follows it', () => {
		const { events, native, failed } = nativeFixture(true, () => false, true)
		const click = { type: 'computer.click', button: 'left' }
		const enter = { type: 'computer.press', key: 'enter' }
		events.receive(
			batch(1, move, nativeReady('click', click), nativeReady('enter', enter)),
			picture,
		)
		expect(handed(native)).toEqual([
			[
				expect.objectContaining({
					id: move.command_id,
					pointer: expect.any(Object),
				}),
				expect.objectContaining({
					id: 'click',
					command: click,
					pointer: expect.any(Object),
				}),
				expect.objectContaining({ id: 'enter', command: enter }),
			],
		])
		events.receive(batch(2, { ...move, command_id: 'move-2' }), picture)
		events.receive(batch(3, nativeReady('click-2', click)), picture)
		events.receive(batch(4, nativeReady('enter-2', enter)), picture)
		expect(
			native.mock.calls.slice(1).map(([commands]) => commands.map(({ id }: { id: string }) => id)),
		).toEqual([['move-2'], ['click-2'], ['enter-2']])
		expect(failed).not.toHaveBeenCalled()
	})

	it.each(['same packet', 'next packet'])(
		'with Full access answers a move a new command follows (%s), and runs that command as usual',
		(when) => {
			const { events, native, result, failed, unrecognized } = nativeFixture(
				true,
				() => false,
				true,
			)
			if (when === 'same packet')
				events.receive(batch(1, move, begin('t'), ready(text, 't')), picture)
			else {
				events.receive(batch(1, move), picture)
				events.receive(batch(2, begin('t'), ready(text, 't')), picture)
			}
			expect(handed(native)).toEqual([
				[
					expect.objectContaining({
						id: move.command_id,
						pointer: expect.any(Object),
					}),
				],
			])
			expect(result).toHaveBeenCalledExactlyOnceWith({
				kind: 'task',
				task: 'Open TextEdit',
			})
			expect(unrecognized).not.toHaveBeenCalled()
			vi.advanceTimersByTime(20_000)
			expect(failed).not.toHaveBeenCalled()
		},
	)

	it('without Full access still treats a move then a new command as an abandoned aim', () => {
		const { events, native, result, unrecognized } = nativeFixture(true, () => false, false)
		events.receive(batch(1, move, begin('t'), ready(text, 't')), picture)
		expect(native).not.toHaveBeenCalled()
		expect(result).not.toHaveBeenCalled()
		expect(unrecognized).toHaveBeenCalled()
	})

	it('presses nothing for a name that follows a click which already went out, with Full access', () => {
		const { events, native, result, failed } = nativeFixture(true, () => false, true)
		const click = { type: 'computer.click', button: 'left' }
		events.receive(batch(1, move), picture)
		events.receive(batch(2, nativeReady('click', click)), picture)
		events.receive(
			batch(3, begin('name'), ready('{"kind":"target","text":"Save"}', 'name')),
			picture,
		)
		expect(handed(native).map((commands) => commands.map(({ id }: { id: string }) => id))).toEqual([
			['move'],
			['click'],
			['name'],
		])
		expect(handed(native)[2]).toEqual([unread('name')])
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
	})

	it('keeps a click waiting for its name without Full access, and answers the move', () => {
		const { events, native, failed } = nativeFixture()
		events.receive(batch(1, move), picture)
		events.receive(
			batch(2, nativeReady('click', { type: 'computer.click', button: 'left' })),
			picture,
		)
		expect(handed(native)).toEqual([
			[expect.objectContaining({ id: 'move', command: move.command })],
		])
		expect(failed).not.toHaveBeenCalled()
		expect(events.idle).toBe(false)
	})

	it('publishes a text intent and the native command after it from one packet', () => {
		const { events, native, result } = nativeFixture()
		events.receive(
			batch(1, begin(), ready(), nativeReady('enter', { type: 'computer.press', key: 'enter' })),
		)
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'task',
			task: 'Open TextEdit',
		})
		expect(native).toHaveBeenCalledOnce()
	})

	it('never runs a native command in a one-shot question, during a review or for a typed question', () => {
		const once = nativeFixture(false)
		once.events.receive(
			batch(
				1,
				begin('p', 'computer.press'),
				nativeReady('p', { type: 'computer.press', key: 'a' }),
			),
		)
		expect(once.native).not.toHaveBeenCalled()
		const review = nativeFixture()
		review.events.receive({ type: 'computer.safety.started' })
		review.events.receive(batch(1, begin('p', 'computer.press')))
		review.events.receive({
			type: 'computer.safety.finished',
			outcome: 'allowed',
		})
		review.events.receive(batch(2, nativeReady('p', { type: 'computer.press', key: 'a' })))
		expect(review.native).not.toHaveBeenCalled()
		const question = nativeFixture(true, () => true)
		question.events.receive(batch(1, nativeReady('p', { type: 'computer.press', key: 'a' })))
		expect(question.native).not.toHaveBeenCalled()
	})

	it('drops a native command whose packet was cancelled', () => {
		const { events, native, failed } = nativeFixture()
		events.receive(
			batch(1, nativeReady('p', { type: 'computer.press', key: 'a' }), begin(), {
				op: 'cancelled',
				command_id: 'cmd-1',
			}),
		)
		expect(native).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
	})
})

describe('a drag, recorded until its release', () => {
	const picture = { turn: 1, size: { width: 800, height: 600 } }
	const capturedAt = 1_900_000_000_000
	const stamp = capturedAt + 2_208_988_800_000
	const moveTo = (id: string, x: object, y: object, ms?: number) => ({
		op: 'ready',
		command_id: id,
		input_video_capture_ntp_ms: stamp,
		command: {
			type: 'computer.move',
			x,
			y,
			...(ms === undefined ? {} : { ms }),
		},
	})
	const to = (id: string, x: number, y: number, ms?: number) =>
		moveTo(id, { absolute: x }, { absolute: y }, ms)
	const nativeReady = (id: string, command: object) => ({
		op: 'ready',
		command_id: id,
		command,
	})
	const drag = (id = 'drag') => nativeReady(id, { type: 'computer.drag', button: 'left' })
	const release = (id = 'release') => nativeReady(id, { type: 'computer.release' })
	const point = (x: number, y: number) => ({
		x: Math.round((x * 1000) / 800),
		y: Math.round((y * 1000) / 600),
		pixel: { x, y, width: 800, height: 600 },
	})
	beforeEach(() => {
		vi.useFakeTimers()
		vi.setSystemTime(capturedAt + 100)
	})
	afterEach(() => vi.useRealTimers())

	function dragging(clicks = true) {
		const native = vi.fn()
		const dragEnded = vi.fn()
		const result = vi.fn()
		const failed = vi.fn()
		const issue = vi.fn()
		const unrecognized = vi.fn()
		const events = new ScreenVoiceEvents({
			id: created.session.id,
			result,
			failed,
			issue,
			unrecognized,
			native,
			dragEnded,
			interrupted: vi.fn(),
			...(clicks ? { clicks } : {}),
		})
		events.receive(created)
		const ids = () =>
			native.mock.calls.map(([commands]) =>
				commands.map(({ id, drag }: { id: string; drag?: number }) =>
					drag ? `${id}@${drag}` : id,
				),
			)
		return {
			events,
			native,
			dragEnded,
			result,
			failed,
			issue,
			unrecognized,
			ids,
		}
	}

	it('hands over a straight drag as the move, the drag, its timed move and the release', () => {
		const { events, native, failed, unrecognized } = dragging()
		events.receive(
			batch(1, to('start', 400, 300), drag(), to('end', 600, 450, 250), release()),
			picture,
		)
		expect(native).toHaveBeenCalledOnce()
		expect(native.mock.calls[0]?.[0]).toEqual([
			{ id: 'start', command: expect.any(Object), pointer: point(400, 300) },
			{
				id: 'drag',
				command: { type: 'computer.drag', button: 'left' },
				pointer: point(400, 300),
				drag: 1,
			},
			{
				id: 'end',
				command: expect.objectContaining({ ms: 250 }),
				pointer: point(600, 450),
				drag: 1,
			},
			{
				id: 'release',
				command: { type: 'computer.release' },
				pointer: point(600, 450),
				drag: 1,
			},
		])
		expect(unrecognized).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
		expect(events.idle).toBe(true)
	})

	it('takes every move as a point of the path across packets, first in a packet or not, and offsets from the last one', () => {
		const { events, native, ids, failed, unrecognized } = dragging()
		events.receive(batch(1, to('start', 100, 100), drag()), picture)
		events.receive(batch(2, to('a', 200, 150)), picture)
		events.receive(
			batch(3, nativeReady('pause', { type: 'computer.sleep', ms: 200 }), to('b', 300, 100)),
			picture,
		)
		events.receive(batch(4, moveTo('c', { relative: -50 }, { relative: 20 }), release()), picture)
		expect(ids()).toEqual([['start', 'drag@1'], ['a@1'], ['pause@1', 'b@1'], ['c@1', 'release@1']])
		expect(native.mock.calls[3][0][0].pointer).toEqual(point(250, 120))
		// Nothing waits for a click or a name, so no hover timer runs and nothing is a notice.
		vi.advanceTimersByTime(20_000)
		expect(native).toHaveBeenCalledTimes(4)
		expect(unrecognized).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
		// After the release a move is an aim again, answered on its own.
		events.receive(batch(5, to('after', 10, 10)), picture)
		vi.advanceTimersByTime(150)
		expect(ids().at(-1)).toEqual(['after'])
	})

	it('accepts a begun drag and a begun move of it, without ending the session', () => {
		const { events, ids, failed, issue } = dragging(false)
		events.receive(batch(1, to('start', 400, 300)), picture)
		events.receive(batch(2, begin('drag', 'computer.drag'), drag()), picture)
		events.receive(batch(3, begin('end', 'computer.move')), picture)
		events.receive(batch(4, to('end', 500, 300), release()), picture)
		expect(failed).not.toHaveBeenCalled()
		expect(issue).not.toHaveBeenCalled()
		expect(ids()).toEqual([
			['start', 'drag@1'],
			['end@1', 'release@1'],
		])
	})

	it('leaves a move it cannot place without a point, for the host to drop the drag', () => {
		const { events, native } = dragging()
		events.receive(batch(1, to('start', 400, 300), drag()), picture)
		events.receive(batch(2, to('out', 900, 300)), picture)
		events.receive(batch(3, moveTo('then', { relative: 1 }, { relative: 1 })), picture)
		expect(native.mock.calls.slice(1).map(([[command]]) => command)).toEqual([
			{ id: 'out', command: expect.any(Object), drag: 1 },
			{ id: 'then', command: expect.any(Object), drag: 1 },
		])
	})

	it('ends the drag at a text command, after the native commands before it, and aims the next move', () => {
		const { events, native, dragEnded, ids, result } = dragging()
		events.receive(batch(1, to('start', 400, 300), drag(), begin('t'), ready(text, 't')), picture)
		expect(ids()).toEqual([['start', 'drag@1']])
		// With the run of what came after it in that packet, which the host ends with the drag.
		expect(dragEnded).toHaveBeenCalledExactlyOnceWith(1, expect.objectContaining({ broken: false }))
		expect(dragEnded.mock.invocationCallOrder[0]).toBeGreaterThan(
			native.mock.invocationCallOrder[0],
		)
		expect(result).toHaveBeenCalledOnce()
		// The release that follows is a plain one, and the next drag has its own number.
		events.receive(batch(2, release('r2')), picture)
		events.receive(
			batch(3, to('m', 100, 100), drag('d2'), to('n', 200, 100), release('r3')),
			picture,
		)
		expect(ids().slice(1)).toEqual([['r2'], ['m', 'd2@2', 'n@2', 'r3@2']])
	})

	it('marks a key that comes while a drag records, and records nothing after it', () => {
		const { events, ids, dragEnded } = dragging()
		events.receive(
			batch(
				1,
				to('start', 400, 300),
				drag(),
				nativeReady('key', { type: 'computer.press', key: 'a' }),
			),
			picture,
		)
		events.receive(batch(2, to('m', 100, 100)), picture)
		vi.advanceTimersByTime(150)
		expect(ids()).toEqual([['start', 'drag@1', 'key@1'], ['m']])
		expect(dragEnded).not.toHaveBeenCalled()
	})

	it('records nothing more once the host dropped the drag, or a safety check started', () => {
		const dropped = dragging()
		dropped.events.receive(batch(1, to('start', 400, 300), drag()), picture)
		dropped.events.endDrag()
		dropped.events.receive(batch(2, to('m', 100, 100)), picture)
		vi.advanceTimersByTime(150)
		expect(dropped.ids()).toEqual([['start', 'drag@1'], ['m']])
		const reviewed = dragging()
		reviewed.events.receive(batch(1, to('start', 400, 300), drag()), picture)
		reviewed.events.receive({ type: 'computer.safety.started' })
		expect(reviewed.dragEnded).toHaveBeenCalledExactlyOnceWith(1)
	})
})

describe('text commands that never ran', () => {
	function answering(continuous = true) {
		const skipped = vi.fn()
		const publishing = vi.fn()
		const result = vi.fn()
		const unrecognized = vi.fn()
		const events = new ScreenVoiceEvents({
			id: created.session.id,
			result,
			publishing,
			skipped,
			unrecognized,
			failed: vi.fn(),
			issue: vi.fn(),
			invalidate: vi.fn(),
			...(continuous ? { interrupted: vi.fn() } : {}),
		})
		events.receive(created)
		return { events, skipped, publishing, result, unrecognized }
	}

	it('names each published command just before its intent, and answers nothing for it', () => {
		const { events, skipped, publishing, result } = answering()
		events.receive(complete(1, 'a'))
		expect(publishing).toHaveBeenCalledExactlyOnceWith('a')
		expect(result).toHaveBeenCalledOnce()
		expect(publishing.mock.invocationCallOrder[0]).toBeLessThan(result.mock.invocationCallOrder[0])
		expect(skipped).not.toHaveBeenCalled()
		events.close()
	})

	it.each([
		['is not JSON', 'not an intent', 'voiceIntentJson'],
		['has no kind it knows', JSON.stringify({ kind: 'teleport' }), 'voiceIntentShape'],
		[
			'is a native command in text',
			JSON.stringify({ type: 'computer.click' }),
			'voiceIntentNative',
		],
	])(
		'answers a text command it could not read, that %s, as invalid: nothing of the picture refused it',
		(_, raw, cause) => {
			const { events, skipped, result, unrecognized } = answering()
			events.receive(batch(1, begin('a'), ready(raw, 'a')))
			expect(unrecognized).toHaveBeenCalledExactlyOnceWith(cause)
			expect(result).not.toHaveBeenCalled()
			expect(skipped).toHaveBeenCalledExactlyOnceWith(['a'], 'invalid_command')
			events.close()
		},
	)

	it('answers each text of a refused packet by its own cause, and a readable one by the packet', () => {
		const { events, skipped, result, unrecognized } = answering()
		events.receive(
			batch(
				1,
				begin('a'),
				ready(text, 'a'),
				begin('b'),
				ready('not an intent', 'b'),
				begin('c'),
				ready(reply, 'c'),
			),
		)
		expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentJson')
		expect(result).not.toHaveBeenCalled()
		// The readable ones did not run only because the packet as a whole was refused: the same command
		// on its own may run, but nothing about the picture is claimed.
		expect(skipped.mock.calls).toEqual([
			[['a'], 'execution_failed'],
			[['b'], 'invalid_command'],
			[['c'], 'execution_failed'],
		])
		events.close()
	})

	it('answers a task dropped beside a reply, and publishes only the reply', () => {
		const { events, skipped, publishing, result } = answering()
		events.receive(batch(1, begin('a'), ready(text, 'a'), begin('b'), ready(reply, 'b')))
		expect(skipped).toHaveBeenCalledExactlyOnceWith(['a'], 'stale_context')
		expect(publishing).toHaveBeenCalledExactlyOnceWith('b')
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'reply',
			text: 'Hello.',
		})
		events.close()
	})

	it('answers nothing in a one-shot session', () => {
		const { events, skipped } = answering(false)
		events.receive(batch(1, begin('a'), ready('not an intent', 'a')))
		expect(skipped).not.toHaveBeenCalled()
		events.close()
	})
})

describe('what a live session ends on', () => {
	const error = (fields: Record<string, unknown>, extra: object = {}) => ({
		type: 'error',
		error: {
			type: 'invalid_request_error',
			message: 'private words',
			...fields,
		},
		...extra,
	})
	const live = (questionTooLarge?: (id: string) => boolean) => {
		const result = vi.fn()
		const failed = vi.fn()
		const issue = vi.fn()
		const events = new ScreenVoiceEvents({
			id: created.session.id,
			result,
			failed,
			issue,
			unrecognized: vi.fn(),
			invalidate: vi.fn(),
			interrupted: vi.fn(),
			...(questionTooLarge ? { questionTooLarge } : {}),
		})
		events.receive(created)
		return { events, result, failed, issue }
	}

	it.each([
		['ended', { type: 'session.closed', reason: 'expired' }],
		['ended', { type: 'session.closed', reason: 'server_closed' }],
		['ended', { type: 'session.closed', reason: 'client_closed' }],
		['protocol', { type: 'session.closed', reason: 'protocol_error' }],
		['protocol', { type: 'session.closed' }],
		['protocol', { type: 'session.closed', reason: 'something_new' }],
		['protocol', { type: 'error' }],
		['protocol', { type: 'error', error: 'text' }],
		['protocol', { type: 'error', error: { code: 7, message: 'm' } }],
		['protocol', { type: 'error', error: { code: 'model_busy' } }],
		['protocol', error({ code: 'input_too_large' })],
		['protocol', error({ code: 'input_too_large', client_event_id: 'other-input' })],
		['limit', error({ code: 'rate_limit_exceeded' })],
		['service', error({ code: 'forbidden' })],
		['service', error({ code: 'state_resync_required' })],
		['service', error({ code: 'history_unavailable' })],
		['service', error({ code: 'history_store_unavailable' })],
		['service', error({ code: 'history_writer_fenced' })],
		['service', error({ code: 'history_checkpoint_failed' })],
		['service', error({ code: 'task_state_conflict' })],
		[
			'service',
			error(
				{ code: 'invalid_value', client_event_id: 'result-event' },
				{ namzuInput: { kind: 'resultFailed', pending: true, age: 'lt100ms' } },
			),
		],
	] as const)('ends with %s on %j', (reason, event) => {
		const { events, failed, result } = live(() => false)
		events.receive(event)
		events.receive(complete(1))
		expect(failed).toHaveBeenCalledExactlyOnceWith(reason)
		expect(result).not.toHaveBeenCalled()
	})

	it.each([
		error({ code: 'internal_error', type: 'service_unavailable_error' }),
		error({ code: 'model_busy', type: 'service_unavailable_error' }),
		error({ code: 'invalid_value' }),
		error({ code: 'invalid_value', client_event_id: 'unknown-event' }),
		error(
			{ code: 'invalid_value', client_event_id: 'accepted-event' },
			{ namzuInput: { kind: 'resultFailed', pending: false, age: 'lt1s' } },
		),
		error(
			{ code: 'invalid_value', client_event_id: 'forgotten-event' },
			{ namzuInput: { kind: 'none', pending: true } },
		),
		// The peer's own note counts only beside an id the error names.
		error({ code: 'invalid_value' }, { namzuInput: { kind: 'resultFailed', pending: true } }),
		error({ code: 'input_too_large', client_event_id: 'question' }),
		{ type: 'session.error' },
		{ type: 'computer.error', error: { code: 'forbidden', message: 'm' } },
		{ type: 'session.cancelled' },
		{ type: 'hangup' },
		{ type: 'session.hangup' },
		{ type: 'computer.hangup' },
	])('goes on after %j, with every command still answered', (event) => {
		const tooLarge = vi.fn((id: string) => id === 'question')
		const { events, failed, result } = live(tooLarge)
		events.receive(batch(1, begin()))
		events.receive(event)
		events.receive(batch(2, ready()))
		expect(failed).not.toHaveBeenCalled()
		expect(result).toHaveBeenCalledExactlyOnceWith({
			kind: 'task',
			task: 'Open TextEdit',
		})
		expect(tooLarge.mock.calls.length).toBe(
			'error' in event &&
				(event.error as { client_event_id?: string }).client_event_id === 'question'
				? 1
				: 0,
		)
	})

	it('notes each error and close by fixed words only, never its message or ids', () => {
		const { events, issue } = live()
		events.receive(
			error(
				{
					code: 'invalid_value',
					type: 'Bad Type!',
					client_event_id: 'result-event',
				},
				{ namzuInput: { kind: 'resultSkipped', pending: false, age: 'ge1s' } },
			),
		)
		events.receive(
			error({ code: 'x'.repeat(65) }, { namzuInput: { kind: 'typedAsk', pending: true } }),
		)
		events.receive({ type: 'session.cancelled' })
		const words = issue.mock.calls.map(([word]) => word)
		expect(words).toEqual([
			'screenEndError',
			'errorCode.invalid_value',
			'errorType.other',
			'errorHasClientEventId',
			'errorFor.resultSkipped',
			'errorAccepted',
			'errorAge.ge1s',
			'screenEndError',
			'errorCode.other',
			'errorType.invalid_request_error',
			'screenEventLifecycle',
		])
		expect(JSON.stringify(words)).not.toContain('private')
		events.receive({ type: 'session.closed', reason: 'protocol_error' })
		expect(issue.mock.calls.slice(words.length).map(([word]) => word)).toEqual([
			'screenEndClosed',
			'closeReason.protocolError',
		])
	})

	it('notes an error that ends the session as a service end', () => {
		const { events, issue, failed } = live()
		events.receive(error({ code: 'forbidden' }))
		expect(issue).toHaveBeenLastCalledWith('screenEndService')
		expect(failed).toHaveBeenCalledExactlyOnceWith('service')
	})
})

describe("the service's own memory and what ends a session for it", () => {
	const update = {
		type: 'memory.update',
		update: { update_id: 'u-1', base_revision: 0 },
	}
	const historyError = (code: string, message = 'No.') => ({
		type: 'error',
		error: { code, message },
	})
	function remembering(options: Partial<ConstructorParameters<typeof ScreenVoiceEvents>[0]> = {}) {
		const result = vi.fn()
		const failed = vi.fn()
		const issue = vi.fn()
		const memory = vi.fn()
		const events = new ScreenVoiceEvents({
			id: created.session.id,
			result,
			failed,
			issue,
			memory,
			...options,
		})
		return { events, result, failed, issue, memory }
	}

	it('hands on a memory update, also before the session is ready and past the command limit', () => {
		const { events, failed, memory } = remembering()
		events.receive(update)
		events.receive(created)
		const long = {
			...update,
			update: { update_id: 'u-2', base_revision: 1, more: 'ü'.repeat(100_000) },
		}
		events.receive(JSON.stringify(long))
		expect(memory.mock.calls.map(([event]) => event.update.update_id)).toEqual(['u-1', 'u-2'])
		expect(failed).not.toHaveBeenCalled()
	})

	it('still refuses anything else of that length', () => {
		const { events, failed } = remembering()
		events.receive(created)
		events.receive(JSON.stringify({ type: 'computer.commands', more: 'x'.repeat(100_000) }))
		expect(failed).toHaveBeenCalledExactlyOnceWith('limit')
	})

	it('ends for its history where the ready session did not restore what was offered', () => {
		const { events, failed } = remembering({ created: () => false })
		events.receive(created)
		expect(failed).toHaveBeenCalledExactlyOnceWith('service')
		expect(events.history).toBe('lost')
	})

	it.each([
		'state_resync_required',
		'history_unavailable',
		'history_store_unavailable',
		'history_writer_fenced',
		'history_checkpoint_failed',
		'history_already_started',
	])('ends for its history on %s, so that another session takes over', (code) => {
		const { events } = remembering()
		events.receive(historyError(code))
		expect(events.history).toBe('lost')
	})

	it('knows a service that takes no history', () => {
		const { events } = remembering()
		events.receive(created)
		events.receive(historyError('invalid_session', 'Unsupported field in session.state_snapshot.'))
		expect(events.history).toBe('unsupported')
	})

	it.each(['computer.task.activate', 'computer.task.finish', 'computer.task.dismiss'])(
		'hands %s to its own answer and leaves what comes with it alone',
		(type) => {
			const task = vi.fn()
			const { events, result, failed } = remembering({ task })
			events.receive(created)
			events.receive(
				batch(
					1,
					begin('cmd-1', type),
					{ op: 'ready', command_id: 'cmd-1', command: { type, task_id: 7 } },
					begin('cmd-2'),
					ready(text, 'cmd-2'),
				),
			)
			expect(task).toHaveBeenCalledExactlyOnceWith('cmd-1', 7, type)
			expect(result).toHaveBeenCalledExactlyOnceWith({
				kind: 'task',
				task: 'Open TextEdit',
			})
			expect(failed).not.toHaveBeenCalled()
		},
	)

	it('notes an event type it does not act on once, by its code word, and goes on', () => {
		const { events, issue, failed } = remembering()
		events.receive(created)
		events.receive({ type: 'memory.attachment.request' })
		events.receive({ type: 'memory.attachment.request' })
		events.receive({ type: 'Not A Word' })
		expect(
			issue.mock.calls.map(([word]) => word).filter((word) => word.startsWith('eventType.')),
		).toEqual(['eventType.memory.attachment.request', 'eventType.other'])
		expect(failed).not.toHaveBeenCalled()
	})

	it.each(['memory.history.request', 'memory.attachment.request'])(
		'waits on for the session where %s comes before it, and goes without history if it stalls',
		(type) => {
			const { events, failed } = remembering()
			events.receive({ type })
			expect(failed).not.toHaveBeenCalled()
			events.stalled()
			expect(events.history).toBe('unsupported')
			const ready = remembering()
			ready.events.receive({ type })
			ready.events.receive(created)
			ready.events.stalled()
			expect(ready.failed).not.toHaveBeenCalled()
			expect(ready.events.history).toBeUndefined()
		},
	)

	it('keeps the noted event names few and free of numbers', () => {
		const { events, issue } = remembering()
		events.receive(created)
		events.receive({ type: 'progress.12345' })
		events.receive({ type: 'progress.12346' })
		for (let n = 0; n < 40; n++) events.receive({ type: `kind.${'a'.repeat(n + 1)}` })
		const noted = issue.mock.calls.map(([word]) => word).filter((w) => w.startsWith('eventType.'))
		expect(noted).toHaveLength(16)
		expect(noted.filter((word) => word === 'eventType.other')).toHaveLength(1)
		expect(noted.join()).not.toMatch(/[0-9]/)
	})

	it('says which command the service took back, and nothing of that for a NACK', () => {
		const interrupted = vi.fn()
		const { events } = remembering({ interrupted, cancelled: () => true })
		events.receive(created)
		events.receive(complete(1))
		events.receive({ type: 'computer.command.cancelled', command_id: 'cmd-1' })
		expect(interrupted).toHaveBeenLastCalledWith(['cmd-1'])
		events.receive({ type: 'computer.input.nack' })
		expect(interrupted.mock.lastCall).toEqual([])
	})
})
