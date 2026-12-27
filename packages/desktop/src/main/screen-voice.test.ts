import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COMMAND_SETTLE_MS } from '../shared/control-bar-voice.js'
import { LiveInputNotSent } from '../shared/expected-host-answer.js'
import type { LiveScreenPoint } from './live-screen-point.js'
import { monotonicSeconds } from './live-screen-session.js'
import { ScreenVoice } from './screen-voice.js'

const session = 'screen-session'
/** What the model is told of an input that may have gone out, where the person did not stop it. */
const unseen = 'It may or may not have happened: check the next picture before you do it again.'
const created = { type: 'session.created', session: { id: session } }

function fixture(connected = true) {
	const host = {
		available: vi.fn(() => true),
		answered: vi.fn(),
		direct: false,
		dispatch: vi.fn((_task: string) => false),
		refresh: vi.fn(),
		failed: vi.fn(),
		completed: vi.fn(),
	}
	const voice = new ScreenVoice(host)
	voice.attach(session)
	if (connected) voice.receive(created)
	let seq = 0
	const updates = (...items: unknown[]) =>
		voice.receive({
			type: 'computer.commands',
			batch_seq: ++seq,
			updates: items,
		})
	const begin = (id: string) => ({
		op: 'begin',
		command_id: id,
		command_type: 'computer.text',
	})
	const ready = (id: string, kind: 'reply' | 'task' | 'clarify', text: string) => ({
		op: 'ready',
		command_id: id,
		command: { type: 'computer.text', text: JSON.stringify({ kind, text }) },
	})
	const complete = (id: string, kind: 'reply' | 'task' | 'clarify', text: string) =>
		updates(begin(id), ready(id, kind, text))
	return { voice, host, begin, ready, updates, complete }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('a question on the existing display share', () => {
	const accepted = (id: string) => ({
		type: 'input.accepted',
		client_event_id: id,
		delivery: 'inference_transport',
	})

	it('requires a ready idle peer and a matching acknowledgement before showing an answer', () => {
		const { voice, host, complete, updates, begin, ready } = fixture(false)
		expect(voice.ask('before')).toBeUndefined()
		voice.receive(created)
		updates(begin('older'))
		expect(voice.ask('pending')).toBeUndefined()
		updates(ready('older', 'reply', 'Earlier answer.'))
		const request = voice.ask('What is visible?')
		expect(request).toEqual({
			sessionId: session,
			text: 'What is visible?',
			eventId: expect.any(String),
		})
		expect(voice.ask('second')).toBeUndefined()
		voice.receive(accepted('wrong'))
		complete('late', 'reply', 'Out of date.')
		expect(voice.view?.running).toBe(true)
		voice.receive(accepted(request!.eventId))
		complete('current', 'reply', 'This is visible.')
		expect(voice.view).toEqual({
			running: false,
			result: 'This is visible.',
			replyId: expect.any(String),
		})
		expect(host.completed.mock.calls).toEqual([['Earlier answer.'], ['This is visible.']])
		vi.advanceTimersByTime(16000)
		expect(host.failed).not.toHaveBeenCalled()
		voice.close()
	})
	it('ends only the typed question the service refused as too large, and the session goes on', () => {
		const { voice, host } = fixture()
		const request = voice.ask('A long question')!
		const tooLarge = (client_event_id: string) => ({
			type: 'error',
			error: {
				type: 'invalid_request_error',
				code: 'input_too_large',
				message: 'm',
				client_event_id,
			},
		})
		voice.receive(tooLarge(request.eventId))
		expect(voice.view).toEqual({
			running: false,
			error: expect.stringMatching(/too long/u),
		})
		expect(host.failed).not.toHaveBeenCalled()
		expect(host.answered).not.toHaveBeenCalled()
		// Another input refused as too large is not one the session can go on from.
		voice.receive(tooLarge('another'))
		expect(host.failed).toHaveBeenCalledExactlyOnceWith('protocol')
	})
	it('ends the session as the service asked, without calling it a lost connection', () => {
		const { voice, host } = fixture()
		voice.receive({
			type: 'error',
			error: { code: 'history_unavailable', message: 'm' },
		})
		expect(host.failed).toHaveBeenCalledExactlyOnceWith('service')
	})
	it('waits for the actual answer after an unsupported standalone completion', () => {
		const { voice, host, updates, complete } = fixture()
		host.direct = true
		const request = voice.ask('What is visible?')!
		voice.receive(accepted(request.eventId))
		updates({
			op: 'ready',
			command_id: 'orphan',
			command: { type: 'computer.scroll' },
		})
		expect(host.answered).not.toHaveBeenCalled()
		expect(voice.view?.running).toBe(true)
		complete('fresh', 'reply', 'An empty document.')
		expect(host.answered).toHaveBeenCalledExactlyOnceWith(request.eventId, true)
		expect(host.completed).toHaveBeenCalledExactlyOnceWith('An empty document.')
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(host.failed).not.toHaveBeenCalled()
		voice.close()
	})
	it('drains an older reply that started between admission and acknowledgement', () => {
		const { voice, host, updates, begin, ready } = fixture()
		const request = voice.ask('Question')!
		updates(begin('before'))
		voice.receive(accepted(request.eventId))
		updates(ready('before', 'reply', 'Before.'))
		expect(host.answered).not.toHaveBeenCalled()
		expect(voice.view?.running).toBe(true)
		updates(begin('current'))
		voice.receive(accepted(request.eventId))
		updates(ready('current', 'reply', 'After.'))
		expect(host.completed).toHaveBeenCalledExactlyOnceWith('After.')
		expect(host.answered).toHaveBeenCalledExactlyOnceWith(request.eventId, true)
		voice.close()
	})
	it.each([true, false])(
		'cannot authorize a task even with overlapping audio (direct %s)',
		(direct) => {
			const { voice, host, begin, ready } = fixture()
			host.direct = direct
			host.dispatch.mockReturnValue(true)
			const question = voice.ask('What is this?')!
			voice.receive(accepted(question.eventId), 4)
			const command = (i: number, turn: number) =>
				voice.receive(
					{
						type: 'computer.commands',
						batch_seq: i,
						updates: [begin(String(i)), ready(String(i), 'task', 'Open Notes.')],
					},
					turn,
				)
			command(1, 5)
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(voice.view?.approval).toBeUndefined()
			expect(voice.view?.error).toContain('No action')
			expect(host.answered).toHaveBeenCalledExactlyOnceWith(question.eventId, false)
			if (direct) {
				command(2, 5)
				expect(host.dispatch).not.toHaveBeenCalled()
				command(3, 6)
				expect(host.dispatch).toHaveBeenCalledOnce()
			}
			voice.close()
		},
	)
	it.each(['cancel', 'timeout', 'nack'])(
		'ends only the question on %s, and drops its late answer without acting on it',
		(reason) => {
			const { voice, host, complete } = fixture()
			const question = voice.ask('Question')!
			if (reason === 'cancel') voice.skip()
			else if (reason === 'nack') voice.receive({ type: 'computer.input.nack' })
			else vi.advanceTimersByTime(15000)
			if (reason === 'cancel') expect(voice.view).toBeUndefined()
			else expect(voice.view?.error).toContain('No action')
			voice.receive(accepted(question.eventId))
			complete('stale', 'task', 'Open TextEdit')
			expect(voice.view?.approval).toBeUndefined()
			expect(voice.view?.result).toBeUndefined()
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.failed).not.toHaveBeenCalled()
			expect(host.completed).not.toHaveBeenCalled()
			expect(voice.ask('new question')).toBeDefined()
		},
	)
})

describe('screen voice presentation', () => {
	it.each(['ready', 'different screen', 'not located', 'expired'] as const)(
		'locates every step on the same current display before the first click (%s)',
		(scenario) => {
			const dispatch = vi.fn((_task: string, _point?: LiveScreenPoint) => true)
			let secondValid = true
			const now = Date.now()
			const voice = new ScreenVoice({
				direct: true,
				dispatch,
				refresh: vi.fn(),
				available: () => true,
				completed: vi.fn(),
				failed: vi.fn(),
				locate: ({ x, y }, expiresAt) => {
					if (x === 50 && scenario === 'not located') return
					return {
						x: x + 1010,
						y: y - 120,
						expiresAt,
						current: () => x !== 50 || secondValid,
						screenId: x === 50 && scenario === 'different screen' ? 'other' : session,
					}
				},
			})
			voice.attach(session)
			voice.receive(created)
			const text = JSON.stringify({
				kind: 'sequence',
				steps: [
					{ text: 'New', at: '30,40' },
					{ text: 'More', at: '50,60' },
				],
			})
			const send = (seq: number) => {
				const base = {
					command_id: `c${seq}`,
					input_video_capture_ntp_ms: now + 2_208_988_800_000 - 200 + seq,
				}
				voice.receive(
					{
						type: 'computer.commands',
						batch_seq: seq,
						updates: [
							{ ...base, op: 'begin', command_type: 'computer.text' },
							{
								...base,
								op: 'ready',
								command: { type: 'computer.text', text },
							},
						],
					},
					1,
				)
			}
			if (scenario === 'expired') vi.advanceTimersByTime(5000)
			send(1)
			if (scenario === 'ready') {
				expect(dispatch).toHaveBeenCalledExactlyOnceWith(
					'Click "New".\nClick "More".',
					expect.objectContaining({
						screenId: session,
						expiresAt: now + 4801,
						x: 1040,
						y: -80,
						following: [{ x: 1060, y: -60 }],
					}),
				)
				const [, selection] = dispatch.mock.calls[0]
				secondValid = false
				expect(selection?.current()).toBe(false)
				send(2)
				expect(dispatch).toHaveBeenCalledTimes(1)
			} else expect(dispatch).not.toHaveBeenCalled()
			voice.close()
		},
	)
	it('closes terminally on a handshake timeout and ignores a late connection and reply', () => {
		const { voice, host, complete } = fixture(false)
		expect(voice.signaled).toBe(true)
		vi.advanceTimersByTime(12_000)
		expect(host.failed).toHaveBeenCalledOnce()
		expect(voice.signaled).toBe(false)
		voice.receive(created)
		complete('late', 'reply', 'Ankara.')
		expect(voice.view).toBeUndefined()
		expect(host.completed).not.toHaveBeenCalled()
		expect(host.failed).toHaveBeenCalledOnce()
	})

	it('clears the handshake timeout only for a valid matching session', () => {
		const connected = fixture()
		const wrong = fixture(false)
		wrong.voice.receive({ type: 'session.created', session: { id: 'other' } })
		vi.advanceTimersByTime(12_000)
		expect(connected.host.failed).not.toHaveBeenCalled()
		expect(wrong.host.failed).toHaveBeenCalledOnce()
		expect(wrong.voice.signaled).toBe(false)
		expect(connected.voice.signaled).toBe(true)
	})

	it('never trusts a remote microphone turn, and consumes a local turn only once', () => {
		const { voice, host, begin, ready } = fixture()
		host.direct = true
		host.dispatch.mockReturnValue(true)
		const task = (seq: number, turn?: number) =>
			voice.receive(
				{
					type: 'computer.commands',
					batch_seq: seq,
					microphoneTurn: 99,
					updates: [begin(`c${seq}`), ready(`c${seq}`, 'task', 'Open Calculator.')],
				},
				turn,
			)
		task(1)
		expect(host.dispatch).not.toHaveBeenCalled()
		task(2, 1)
		expect(voice.view).toBeUndefined()
		task(3, 1)
		expect(host.dispatch).toHaveBeenCalledTimes(1)
		task(4, 2)
		expect(host.dispatch).toHaveBeenCalledTimes(2)
	})
	it('never uses a later utterance to authorize an earlier partial task', () => {
		const { voice, host, begin, ready } = fixture()
		host.direct = true
		host.dispatch.mockReturnValue(true)
		voice.receive({ type: 'computer.commands', batch_seq: 1, updates: [begin('first')] }, 1)
		voice.receive(
			{
				type: 'computer.commands',
				batch_seq: 2,
				updates: [ready('first', 'task', 'Open Calculator.')],
			},
			2,
		)
		expect(host.dispatch).not.toHaveBeenCalled()
		// The bar asks for nothing: the drop is for the model and the record.
		expect(voice.view).toBeUndefined()
	})

	it('keeps the next utterance available when a previous answer finishes late', () => {
		const { voice, host, begin, ready } = fixture()
		host.direct = true
		host.dispatch.mockReturnValue(true)
		voice.receive({ type: 'computer.commands', batch_seq: 1, updates: [begin('one')] }, 1)
		voice.receive(
			{
				type: 'computer.commands',
				batch_seq: 2,
				updates: [ready('one', 'reply', 'Hello.')],
			},
			2,
		)
		expect(voice.view?.result).toBe('Hello.')
		for (const seq of [3, 4]) {
			const id = String(seq)
			voice.receive(
				{
					type: 'computer.commands',
					batch_seq: seq,
					updates: [begin(id), ready(id, 'task', 'Open TextEdit.')],
				},
				2,
			)
		}
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith('Open TextEdit.')
	})

	it.each(['timer', 'queued completion'])(
		'keeps the first numbered utterance when an unnumbered partial times out (%s)',
		(order) => {
			const { voice, host, begin, ready, updates } = fixture()
			host.direct = true
			host.dispatch.mockReturnValue(true)
			updates(begin('old'))
			const late = {
				type: 'computer.commands',
				batch_seq: 2,
				updates: [ready('old', 'task', 'Open Maps.')],
			}
			if (order === 'timer') {
				voice.receive({ type: 'computer.inspect.started' }, 1)
				vi.advanceTimersByTime(15_000)
				voice.receive(late, 1)
			} else {
				// The late packet can reach the peer before its queued timer callback.
				const now = vi.spyOn(performance, 'now').mockReturnValueOnce(performance.now() + 15_000)
				try {
					voice.receive(late, 1)
				} finally {
					now.mockRestore()
				}
			}
			expect(voice.signaled).toBe(true)
			expect(voice.view).toBeUndefined()
			expect(host.dispatch).not.toHaveBeenCalled()
			for (const seq of [3, 4]) {
				const id = String(seq)
				voice.receive(
					{
						type: 'computer.commands',
						batch_seq: seq,
						updates: [begin(id), ready(id, 'task', 'Open Notes.')],
					},
					1,
				)
			}
			expect(host.dispatch).toHaveBeenCalledExactlyOnceWith('Open Notes.')
			expect(host.failed).not.toHaveBeenCalled()
			voice.close()
		},
	)

	function pointerUpdates(withClick = true, extra = '') {
		const stamp = Date.now() + 2_208_988_800_000
		const text = withClick
			? `{"kind":"target","text":"Search"${extra}}`
			: `{"kind":"select","text":"Search","at":"19,79"${extra}}`
		return [
			{
				op: 'ready',
				command_id: 'm',
				command: {
					type: 'computer.move',
					x: { absolute: 31 },
					y: { absolute: 71 },
				},
			},
			{
				op: 'ready',
				command_id: 'c',
				command: { type: 'computer.click', button: 'left' },
			},
			{ op: 'begin', command_id: 't', command_type: 'computer.text' },
			{
				op: 'ready',
				command_id: 't',
				command: { type: 'computer.text', text },
			},
		]
			.slice(withClick ? 0 : 2)
			.map((update) => ({ ...update, input_video_capture_ntp_ms: stamp }))
	}

	it.each([
		[true, 'approve'],
		[false, 'approve'],
		[true, 'dismiss'],
	] as const)(
		'never presses before a person approves what the peer flagged (click command: %s, %s)',
		(withClick, choice) => {
			const { voice, host } = fixture()
			const dispatch = vi.fn(() => true)
			Object.assign(host, {
				direct: true,
				dispatch,
				locate: (at: { x: number; y: number }, expiresAt: number) => ({
					...at,
					expiresAt,
					screenId: session,
					current: () => true,
				}),
			})
			const updates = pointerUpdates(withClick, ',"confirm":true')
			voice.receive({ type: 'computer.commands', batch_seq: 1, updates }, 1, {
				width: 1600,
				height: 900,
			})
			const approval = voice.view?.approval
			expect(approval).toMatchObject({
				detail: 'Click "Search".\nIt may send, delete or pay.',
				once: false,
			})
			expect(dispatch).not.toHaveBeenCalled()
			const task = voice.takeProposal(approval?.id ?? '', choice === 'approve')
			if (choice === 'approve')
				expect(task).toMatchObject({
					task: 'Click "Search".',
					point: { screenId: session },
				})
			else expect(task).toBeUndefined()
			expect(voice.takeProposal(approval?.id ?? '', true)).toBeUndefined()
			expect(dispatch).not.toHaveBeenCalled()
			voice.close()
		},
	)

	it.each([
		'refused',
		'accepted',
		'missing',
		'throw',
		'changed',
		'expired',
		'other session',
		'no click',
	])('answers a click as failed only on a definite refusal (%s)', (mode) => {
		const clickResult = vi.fn()
		const dispatch = vi.fn(() => {
			if (mode === 'throw') throw new Error('uncertain')
			if (mode === 'changed') voice.pictureGap(session)
			if (mode === 'expired') vi.advanceTimersByTime(5000)
			return mode === 'accepted'
		})
		// As the app has it: results can be sent from the start of the session.
		const host = {
			direct: true,
			clickResult,
			dispatch: mode === 'missing' ? undefined : dispatch,
			locate: (at: { x: number; y: number }, expiresAt: number) => ({
				...at,
				expiresAt,
				screenId: mode === 'other session' ? 'other' : session,
				current: () => true,
			}),
			available: () => true,
			refresh: vi.fn(),
			completed: vi.fn(),
			failed: vi.fn(),
		}
		const voice = new ScreenVoice(host)
		voice.attach(session)
		voice.receive(created)
		const updates = pointerUpdates(mode !== 'no click')
		const batch = { type: 'computer.commands', batch_seq: 1, updates }
		const send = () => voice.receive(batch, 1, { width: 1600, height: 900 })
		if (mode === 'throw') expect(send).toThrow('uncertain')
		else send()
		send()
		// A host that took it, or cannot say, is the one to answer it.
		const refused = !['accepted', 'missing', 'throw'].includes(mode)
		expect(clickResult.mock.calls.map(([r]) => [r.commandId, r.status])).toEqual(
			refused ? [['t', 'failed'], ...(mode === 'no click' ? [] : [['c', 'failed']])] : [],
		)
		expect(voice.view?.error).toBeUndefined()
		expect(dispatch).toHaveBeenCalledTimes(mode === 'missing' ? 0 : 1)
		voice.close()
	})

	it.each([1, 2, 3])('does not spend a new utterance on a stale pointer after update %i', (cut) => {
		const { voice, host, begin, ready } = fixture()
		host.direct = true
		host.dispatch.mockReturnValue(true)
		const size = { width: 1600, height: 900 }
		const stream = pointerUpdates()
		const receive = (seq: number, turn: number, updates: unknown[]) =>
			voice.receive({ type: 'computer.commands', batch_seq: seq, updates }, turn, size)
		receive(1, 1, stream.slice(0, cut))
		receive(2, 2, stream.slice(cut))
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(host.failed).not.toHaveBeenCalled()
		expect(voice.view?.error).toBeUndefined()
		for (const seq of [3, 4]) {
			const id = `new-${seq}`
			receive(seq, 2, [begin(id), ready(id, 'task', 'Open TextEdit.')])
		}
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith('Open TextEdit.')
	})

	it('keeps the new utterance when a standalone selection expires while streaming', () => {
		const { voice, host, begin, ready } = fixture()
		host.direct = true
		host.dispatch.mockReturnValue(true)
		const stamp = Date.now() + 2_208_988_800_000
		voice.receive(
			{
				type: 'computer.commands',
				batch_seq: 1,
				updates: [{ ...begin('old'), input_video_capture_ntp_ms: stamp }],
			},
			1,
		)
		vi.advanceTimersByTime(5100)
		voice.receive(
			{
				type: 'computer.commands',
				batch_seq: 2,
				updates: [
					{
						op: 'ready',
						command_id: 'old',
						input_video_capture_ntp_ms: stamp,
						command: {
							type: 'computer.text',
							text: '{"kind":"select","text":"Search","at":"50,30"}',
						},
					},
				],
			},
			2,
		)
		expect(host.dispatch).not.toHaveBeenCalled()
		voice.receive(
			{
				type: 'computer.commands',
				batch_seq: 3,
				updates: [begin('fresh'), ready('fresh', 'task', 'Open TextEdit.')],
			},
			2,
		)
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith('Open TextEdit.')
	})

	it('does not stitch quick answers to two different microphone turns', () => {
		const { voice, begin, ready } = fixture()
		for (const turn of [1, 2]) {
			const id = String(turn)
			voice.receive(
				{
					type: 'computer.commands',
					batch_seq: turn,
					updates: [begin(id), ready(id, 'reply', `Answer ${id}.`)],
				},
				turn,
			)
			expect(voice.view?.result).toBe(`Answer ${id}.`)
		}
	})

	it('keeps a standing offer past an invalid intent, and accepts the next utterance', () => {
		const { voice, host, complete } = fixture()
		complete('a', 'task', 'Open Calculator.')
		const id = voice.view?.approval?.id ?? ''
		complete('b', 'task', 'Open Mail.\nOpen Notes.')
		// Nothing was said since the card went up: it stays, and it still offers only its own task.
		expect(voice.view?.approval).toMatchObject({ id, detail: 'Open Calculator.' })
		expect(voice.takeProposal(id, true)).toBe('Open Calculator.')
		expect(voice.takeProposal(id, true)).toBeUndefined()
		expect(voice.view).toBeUndefined()
		expect(host.failed).not.toHaveBeenCalled()
		complete('c', 'reply', 'Hello')
		expect(voice.view?.result).toBe('Hello')
	})
	it('requires the exact Run choice and exposes each task at most once', () => {
		const { voice, host, complete } = fixture()
		complete('first', 'task', 'Open TextEdit')
		const id = voice.view?.approval?.id
		if (!id) throw new Error('Expected the task proposal')
		expect(voice.view?.approval).toEqual({
			id: expect.stringMatching(/^voice-proposal:/u),
			title: 'Run this task?',
			detail: 'Open TextEdit',
			once: false,
			provider: { allow: 'Run', keep: 'Dismiss' },
		})
		expect(voice.takeProposal('voice-proposal:other', true)).toBeUndefined()
		expect(voice.takeProposal(id, true)).toBe('Open TextEdit')
		expect(voice.takeProposal(id, true)).toBeUndefined()
		expect(voice.view).toBeUndefined()
		expect(host.completed).not.toHaveBeenCalled()
	})

	it.each(['expiry', 'next command'])('keeps an offer on the bar past %s', (reason) => {
		const { voice, host, begin, updates, complete } = fixture()
		complete('first', 'task', 'Open TextEdit')
		const id = voice.view?.approval?.id
		if (!id) throw new Error('Expected the task proposal')
		if (reason === 'expiry') vi.advanceTimersByTime(10 * 60_000)
		if (reason === 'next command') updates(begin('second'))
		// No answer is not a yes: nothing ran, and it runs once when Run is pressed.
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(voice.view?.approval?.id).toBe(id)
		expect(voice.takeProposal(id, true)).toBe('Open TextEdit')
		expect(voice.takeProposal(id, true)).toBeUndefined()
		expect(host.completed).not.toHaveBeenCalled()
	})

	it.each(['dismissal', 'unavailable', 'safety', 'wire failure', 'close'])(
		'invalidates an outstanding proposal on %s',
		(reason) => {
			const { voice, host, complete } = fixture()
			complete('first', 'task', 'Open TextEdit')
			const id = voice.view?.approval?.id
			if (!id) throw new Error('Expected the task proposal')
			if (reason === 'dismissal') expect(voice.takeProposal(id, false)).toBeUndefined()
			if (reason === 'unavailable') host.available.mockReturnValue(false)
			if (reason === 'safety') voice.receive({ type: 'computer.safety.started' })
			if (reason === 'wire failure') voice.receive({ type: 'error' })
			if (reason === 'close') voice.close()
			if (reason !== 'unavailable') expect(voice.view?.approval).toBeUndefined()
			expect(voice.takeProposal(id, true)).toBeUndefined()
			expect(host.completed).not.toHaveBeenCalled()
		},
	)

	it('says a safety check stopped an action and keeps listening', () => {
		const { voice, host, complete } = fixture()
		voice.receive({ type: 'computer.safety.started' })
		voice.receive({ type: 'computer.safety.finished', outcome: 'blocked' })
		expect(host.failed).not.toHaveBeenCalled()
		expect(voice.view?.error).toMatch(/safety check stopped/u)
		complete('after', 'task', 'Open TextEdit')
		expect(voice.view?.approval).toBeDefined()
	})

	it('never records a proposal or an unverified action claim as a completed reply', () => {
		const { voice, host, complete } = fixture()
		complete('first', 'reply', 'I opened TextEdit.')
		expect(voice.view?.error).toMatch(/could not verify/u)
		complete('second', 'task', 'Open TextEdit')
		expect(voice.view?.approval).toBeDefined()
		expect(host.completed).not.toHaveBeenCalled()
	})

	it.each(['reply', 'clarify'] as const)(
		'renews the presentation of an identical %s only on the next delivery',
		(kind) => {
			const { voice, begin, ready, updates, complete } = fixture()
			complete('first', kind, 'TextEdit')
			const first = voice.view?.replyId
			expect(first).toEqual(expect.any(String))
			vi.advanceTimersByTime(11000)
			voice.receive({ type: 'computer.inspect.started' })
			updates(begin('next'))
			expect(voice.view?.replyId).toBe(first)
			updates(ready('next', kind, 'TextEdit'))
			expect(voice.view?.result).toBe('TextEdit')
			expect(voice.view?.replyId).toEqual(expect.any(String))
			expect(voice.view?.replyId).not.toBe(first)
			voice.close()
		},
	)

	it('does not merge a reply with stale presentation after a skip or the stitching window', () => {
		const { voice, host, complete } = fixture()
		complete('first', 'reply', 'A new')
		vi.advanceTimersByTime(100)
		complete('second', 'reply', 'answer.')
		expect(voice.view?.result).toBe('A new answer.')
		voice.skip()
		complete('third', 'reply', 'Separate answer.')
		expect(voice.view?.result).toBe('Separate answer.')
		vi.advanceTimersByTime(700)
		complete('fourth', 'reply', 'Later answer.')
		expect(voice.view?.result).toBe('Later answer.')
		expect(host.completed).toHaveBeenLastCalledWith('Later answer.')
	})

	it('discards a ready after local Stop while accepting a fresh command', () => {
		const { voice, host, begin, ready, updates, complete } = fixture()
		updates(begin('stopped'))
		voice.skip()
		updates(ready('stopped', 'task', 'Open TextEdit'))
		expect(voice.view).toBeUndefined()
		expect(host.completed).not.toHaveBeenCalled()
		expect(host.failed).not.toHaveBeenCalled()
		complete('next', 'reply', 'Fresh answer.')
		expect(voice.view?.result).toBe('Fresh answer.')
	})

	it('rejects an unverified claim assembled from individually harmless replies', () => {
		const { voice, host, complete } = fixture()
		complete('first', 'reply', 'I brought TextEdit')
		complete('second', 'reply', 'to the front.')
		expect(voice.view?.error).toMatch(/could not verify/u)
		expect(host.completed).not.toHaveBeenCalledWith('I brought TextEdit to the front.')
	})

	it('shows a clarification on its own and does not add it to recall', () => {
		const { voice, host, complete } = fixture()
		complete('first', 'reply', 'Home.')
		complete('second', 'clarify', 'Which application?')
		expect(voice.view?.result).toBe('Which application?')
		expect(host.completed).toHaveBeenCalledExactlyOnceWith('Home.')
	})
})

describe('ongoing live work', () => {
	function harness(direct = true, extra: Record<string, unknown> = {}) {
		const host = {
			direct,
			issue: vi.fn(),
			turnIssue: vi.fn(),
			blockedAction: vi.fn(),
			allowLiveNavigation: true,
			speechBoundary: vi.fn(),
			liveLaunch: vi.fn(),
			liveSelection: vi.fn(),
			prepareDraft: vi.fn(),
			prepareClear: vi.fn(),
			locate: vi.fn((at: { x: number; y: number }, expiresAt: number) => ({
				...at,
				expiresAt,
				screenId: session,
				current: (): boolean => true,
			})),
			available: vi.fn(() => true),
			working: vi.fn(() => false),
			steer: vi.fn(() => true),
			dispatch: vi.fn(() => true),
			point: vi.fn<(_x: number, _y: number, current: () => boolean) => boolean | Promise<boolean>>(
				() => true,
			),
			mark: vi.fn(() => true),
			hover: vi.fn(),
			interrupt: vi.fn(),
			refresh: vi.fn(),
			failed: vi.fn(),
			completed: vi.fn(),
		}
		Object.assign(host, extra)
		const voice = new ScreenVoice(host)
		voice.attach(session)
		voice.receive(created)
		let seq = 0
		const receive = (
			turn: number | { speaking: number; live?: boolean; tail?: boolean },
			...updates: unknown[]
		) => voice.receive({ type: 'computer.commands', batch_seq: ++seq, updates }, turn)
		const begin = (id: string) => ({
			op: 'begin',
			command_id: id,
			command_type: 'computer.text',
		})
		const ready = (id: string, value: unknown) => ({
			op: 'ready',
			command_id: id,
			command: { type: 'computer.text', text: JSON.stringify(value) },
		})
		const push = (
			turn: number | { speaking: number; live?: boolean; tail?: boolean },
			value: unknown,
		) => {
			const id = String(seq + 1)
			receive(turn, begin(id), ready(id, value))
		}
		return { host, voice, push, begin, ready, receive }
	}
	it('separates an unsupported payload from a missing voice turn without recording its contents', () => {
		const { host, voice, push } = harness()
		push(1, { kind: 'unrecognized', text: 'private' })
		expect(host.turnIssue).toHaveBeenCalledExactlyOnceWith('voiceIntentShape')
		expect(host.dispatch).not.toHaveBeenCalled()
		voice.close()
	})
	it('says nothing of a rejection, and gives the spent turn no other action', () => {
		const { host, voice, push } = harness()
		push(1, { kind: 'target', text: 'Private label' })
		expect(host.turnIssue).toHaveBeenCalledExactlyOnceWith('voiceIntentTarget')
		expect(voice.view).toBeUndefined()
		push(1, { kind: 'task', text: 'Open Notes.' })
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(host.failed).not.toHaveBeenCalled()
		voice.close()
	})
	const blocked = (voice: ScreenVoice) => {
		voice.receive({ type: 'computer.safety.started' })
		voice.receive({ type: 'computer.safety.finished', outcome: 'blocked' })
	}
	it('clears a safety check\u2019s notice after 3200 ms', () => {
		const { host, voice } = harness()
		blocked(voice)
		const notice = voice.view
		expect(notice?.error).toMatch(/safety check stopped/u)
		host.refresh.mockClear()
		vi.advanceTimersByTime(3199)
		expect(voice.view).toBe(notice)
		expect(host.refresh).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		expect(voice.view).toBeUndefined()
		expect(host.refresh).toHaveBeenCalledOnce()
		voice.close()
	})
	it('removes that notice at the next begin and keeps the new reply past the old deadline', () => {
		const { host, voice, receive, begin, ready } = harness()
		blocked(voice)
		vi.advanceTimersByTime(1000)
		host.refresh.mockClear()
		receive(2, begin('fresh'))
		expect(voice.view).toBeUndefined()
		expect(host.refresh).toHaveBeenCalledOnce()
		receive(2, ready('fresh', { kind: 'reply', text: 'Here is the answer.' }))
		const answer = voice.view
		expect(answer?.result).toBe('Here is the answer.')
		host.refresh.mockClear()
		vi.advanceTimersByTime(3200)
		expect(voice.view).toBe(answer)
		expect(host.refresh).not.toHaveBeenCalled()
		expect(host.completed).toHaveBeenCalledExactlyOnceWith('Here is the answer.')
		voice.close()
	})
	it('recovers from a partial timeout before the first numbered utterance', () => {
		const { host, voice, push, receive, begin, ready } = harness()
		receive(0, begin('incomplete'))
		vi.advanceTimersByTime(15_000)
		expect(host.turnIssue).toHaveBeenCalledExactlyOnceWith('voiceIntentPartial')
		expect(voice.view).toBeUndefined()
		receive(1, ready('incomplete', { kind: 'task', text: 'Open Maps.' }))
		expect(host.dispatch).not.toHaveBeenCalled()
		push(1, { kind: 'task', text: 'Open Notes.' })
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith('Open Notes.')
		expect(host.interrupt).not.toHaveBeenCalled()
		expect(host.failed).not.toHaveBeenCalled()
		expect(voice.view).toBeUndefined()
		voice.close()
	})
	it.each([
		[0, 'voiceTurnUnbound'],
		[{ speaking: 1 }, 'voiceTurnSpeaking'],
	] as const)(
		'records a task on no finished turn (%s) without offering or replaying it',
		(turn, code) => {
			const { host, voice, push } = harness()
			push(turn, { kind: 'task', text: 'Open Notes.' })
			expect(host.turnIssue).toHaveBeenCalledExactlyOnceWith(code)
			expect(host.issue).toHaveBeenCalledExactlyOnceWith('screenNoTurn')
			expect(voice.view).toBeUndefined()
			voice.receive({ type: 'computer.inspect.started' }, 1)
			vi.advanceTimersByTime(3200)
			expect(voice.view).toBeUndefined()
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.steer).not.toHaveBeenCalled()
			expect(host.failed).not.toHaveBeenCalled()
			voice.close()
		},
	)
	it.each([
		['draft', true, { speaking: 1 }, 1, 'voiceTurnEarly'],
		['clearDraft', true, 1, 2, 'voiceTurnChanged'],
		['draft', false, 0, 0, 'voiceTurnUnbound'],
		['clearDraft', false, { speaking: 1 }, { speaking: 1 }, 'voiceTurnSpeaking'],
	] as const)(
		'rejects an unmatched %s in direct mode = %s without preparing a change',
		(kind, direct, first, last, code) => {
			const { host, voice, begin, ready } = harness(direct)
			const value = {
				kind,
				app: 'Notes',
				at: '2,3',
				...(kind === 'draft' ? { text: 'Private' } : {}),
			}
			const stamp = Date.now() + 2_208_988_800_000 - 10
			const send = (
				seq: number,
				turn: number | { speaking: number; live?: boolean; tail?: boolean },
				update: object,
			) =>
				voice.receive(
					{
						type: 'computer.commands',
						batch_seq: seq,
						updates: [{ ...update, input_video_capture_ntp_ms: stamp }],
					},
					turn,
					{ width: 1600, height: 900 },
				)
			send(1, first, begin('draft'))
			send(2, last, ready('draft', value))
			expect(host.turnIssue).toHaveBeenCalledExactlyOnceWith(code)
			expect(host.issue).toHaveBeenCalledExactlyOnceWith('screenNoTurn')
			expect(voice.view).toBeUndefined()
			vi.advanceTimersByTime(3200)
			expect(voice.view).toBeUndefined()
			expect(host.prepareDraft).not.toHaveBeenCalled()
			expect(host.prepareClear).not.toHaveBeenCalled()
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.steer).not.toHaveBeenCalled()
			voice.close()
		},
	)
	it('a launch needs foreground speech to subside and spends the serial only once', () => {
		const { host, voice, receive, begin, ready, push } = harness()
		const input = { speaking: 4, live: true }
		const app = { kind: 'task', text: 'Launch Work Chat.' }
		receive(input, begin('launch'))
		expect(host.dispatch).not.toHaveBeenCalled()
		receive(input, ready('launch', app))
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(host.liveLaunch).not.toHaveBeenCalled()
		push({ speaking: 4, tail: true }, app)
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(app.text)
		expect(host.liveLaunch).toHaveBeenCalledOnce()
		push(input, app)
		push(4, app)
		expect(host.dispatch).toHaveBeenCalledOnce()
		push({ speaking: 5, live: true, tail: true }, { kind: 'task', text: 'Launch Notes.' })
		expect(host.dispatch).toHaveBeenLastCalledWith('Launch Notes.')
		expect(host.dispatch).toHaveBeenCalledTimes(2)
		voice.close()
	})
	it('accepts a launch finishing on the same now quiet input, with no fallback on failure', () => {
		const { host, voice, receive, begin, ready, push } = harness()
		host.dispatch.mockReturnValue(false)
		const app = { kind: 'task', text: 'Launch Studio-2.' }
		receive({ speaking: 1, live: true }, begin('a'))
		receive(1, ready('a', app))
		push(1, app)
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(app.text)
		expect(host.steer).not.toHaveBeenCalled()
		voice.close()
	})
	it('releases a complete live launch only on this peer’s local quiet boundary, once', () => {
		const { host, voice, receive, begin, ready, push } = harness()
		const live = { speaking: 1, live: true }
		const app = { kind: 'task', text: 'Launch Studio.' }
		receive(live, begin('studio'))
		voice.speechSettled(1, undefined, session)
		expect(host.dispatch).not.toHaveBeenCalled()
		receive(live, ready('studio', app))
		vi.advanceTimersByTime(100)
		voice.speechSettled(1, undefined, 'earlier')
		voice.speechSettled(1)
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(host.turnIssue).not.toHaveBeenCalled()
		voice.speechSettled(1, undefined, session)
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(app.text)
		expect(host.liveLaunch).not.toHaveBeenCalled()
		expect(host.speechBoundary.mock.calls).toEqual([
			['voiceBoundaryPending'],
			['voiceBoundaryQuiet'],
		])
		voice.speechSettled(1, undefined, session)
		push(1, app)
		expect(host.dispatch).toHaveBeenCalledOnce()
		push(2, { kind: 'task', text: 'Launch Calendar.' })
		expect(host.dispatch).toHaveBeenCalledTimes(2)
		voice.close()
	})
	describe('a pointer click', () => {
		const picture = { width: 1600, height: 900 }
		function clicking(reply: unknown = { status: 'sent' }) {
			const clickResult = vi.fn()
			const liveInput = vi.fn(async (_request: unknown, _signal?: AbortSignal) => reply)
			const f = harness(true, { clickResult, liveInput })
			let seq = 0
			const capture = Date.now() + 2_208_988_800_000 - 10
			const send = (...updates: object[]) =>
				f.voice.receive({ type: 'computer.commands', batch_seq: ++seq, updates }, 1, picture)
			const move = {
				op: 'ready',
				command_id: 'move',
				input_video_capture_ntp_ms: capture,
				command: {
					type: 'computer.move',
					x: { absolute: 800 },
					y: { absolute: 450 },
				},
			}
			const click = (id = 'click') => ({
				op: 'ready',
				command_id: id,
				command: { type: 'computer.click', button: 'left' },
			})
			const answers = () =>
				clickResult.mock.calls.map(([result]) => {
					const { timestamp, ...rest } = result
					return rest
				})
			const inputs = () => liveInput.mock.calls.map(([input]) => input as { kind: string })
			const kinds = () => inputs().map((input) => input.kind)
			return {
				...f,
				clickResult,
				liveInput,
				send,
				move,
				click,
				answers,
				inputs,
				kinds,
			}
		}

		it('clicks where the move put the pointer, with the virtual pointer, and answers once', async () => {
			const { voice, host, liveInput, send, move, click, answers } = clicking()
			// In one packet the move is only where the click starts, so the app is not told of it.
			send(move, click())
			await vi.advanceTimersByTimeAsync(200)
			expect(host.locate).toHaveBeenCalledOnce()
			expect(liveInput).toHaveBeenCalledExactlyOnceWith(
				{
					kind: 'click',
					x: 500,
					y: 500,
					modifiers: [],
					expiresAt: expect.any(Number),
				},
				expect.any(AbortSignal),
			)
			// The move is answered too, as every move is; it sends no input.
			expect(answers()).toEqual([
				{
					sessionId: session,
					commandId: 'move',
					status: 'succeeded',
					held: [],
				},
				{
					sessionId: session,
					commandId: 'click',
					status: 'succeeded',
					held: [],
				},
			])
			// Nothing waits for a name, and no task or select ran for it.
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.turnIssue).toHaveBeenCalledExactlyOnceWith('voiceNativeClickSent')
			voice.close()
		})

		it.each([
			['strong speech', { speaking: 2, live: true }],
			['speech that is ending', { speaking: 2, tail: true }],
			['no utterance', undefined],
		])('clicks at once with %s, since a click belongs to its picture', async (_, turn) => {
			const { voice, liveInput, move, click, answers, kinds } = clicking()
			const updates = [move, click()]
			updates.forEach((update, i) =>
				voice.receive(
					{ type: 'computer.commands', batch_seq: i + 1, updates: [update] },
					turn,
					picture,
				),
			)
			await vi.advanceTimersByTimeAsync(200)
			// A move in a packet of its own tells the app a pointer is there; the click follows.
			expect(kinds()).toEqual(['move', 'click'])
			expect(liveInput).toHaveBeenLastCalledWith(
				expect.objectContaining({ kind: 'click', x: 500, y: 500 }),
				expect.any(AbortSignal),
			)
			expect(answers().map((a) => a.status)).toEqual(['succeeded', 'succeeded'])
			voice.close()
		})

		it.each([
			['resized', 'voiceNativeCausePointer', 'failed'],
			['lost', 'voiceNativeCausePointer', 'failed'],
			['gap', 'voiceNativeClickUnsent', 'skipped'],
			['effect', 'voiceNativeCausePointer', 'failed'],
		])(
			'does not click during speech once the picture is %s between the move and the click',
			async (reason, issue, status) => {
				const { voice, host, move, click, answers, kinds } = clicking()
				const turn = { speaking: 2, live: true }
				const packet = (batch_seq: number, update: object) => ({
					type: 'computer.commands',
					batch_seq,
					updates: [update],
				})
				voice.receive(packet(1, move), turn, picture)
				if (reason === 'gap') voice.pictureGap(session)
				if (reason === 'effect') voice.effectObserved()
				const size =
					reason === 'lost'
						? undefined
						: reason === 'resized'
							? { ...picture, width: 1200 }
							: picture
				voice.receive(packet(2, click()), turn, size)
				await vi.advanceTimersByTimeAsync(200)
				expect(kinds()).not.toContain('click')
				expect(host.turnIssue).toHaveBeenCalledWith(issue)
				expect(answers().at(-1)).toMatchObject({ commandId: 'click', status })
				voice.close()
			},
		)

		describe('writing on the screen', () => {
			const text = {
				type: 'computer.label',
				at: [800, 450],
				text: 'Buradan başla',
				style: { color: 'red' },
			}
			function drawing() {
				const f = clicking()
				const draw = vi.fn(async (..._: unknown[]) => true)
				const clearDrawings = vi.fn()
				Object.assign(f.host, { draw, clearDrawings })
				let seq = 0
				const packet = (turn: unknown, size: typeof picture | undefined, ...updates: object[]) =>
					f.voice.receive({ type: 'computer.commands', batch_seq: ++seq, updates }, turn, size)
				const ready = (
					id: string,
					command: object,
					capture = f.move.input_video_capture_ntp_ms,
				) => ({
					op: 'ready',
					command_id: id,
					input_video_capture_ntp_ms: capture,
					command,
				})
				return { ...f, draw, clearDrawings, packet, ready }
			}

			it.each([
				['a finished request', 1],
				['ongoing speech', { speaking: 2, live: true }],
				['no utterance', undefined],
			])('writes a label on its picture during %s and answers it', async (_, turn) => {
				const { voice, host, draw, liveInput, packet, ready, answers } = drawing()
				packet(turn, picture, ready('words', text))
				await vi.advanceTimersByTimeAsync(200)
				expect(draw).toHaveBeenCalledExactlyOnceWith(
					expect.objectContaining({
						kind: 'label',
						at: [800, 450],
						text: 'Buradan başla',
					}),
					picture,
					expect.any(Function),
				)
				expect(answers()).toEqual([
					{
						sessionId: session,
						commandId: 'words',
						status: 'succeeded',
						held: [],
					},
				])
				expect(liveInput).not.toHaveBeenCalled()
				expect(host.dispatch).not.toHaveBeenCalled()
				expect(voice.view).toBeUndefined()
				voice.close()
			})

			it('leaves a command whose text still streams as it is', async () => {
				const { voice, host, draw, packet, ready, begin, ready: whole } = drawing()
				const stamp = {
					input_video_capture_ntp_ms: Date.now() + 2_208_988_800_000 - 10,
				}
				packet(1, picture, { ...begin('launch'), ...stamp })
				packet(1, picture, whole('words', text))
				packet(
					1,
					picture,
					ready('launch', {
						type: 'computer.text',
						text: JSON.stringify({ kind: 'task', text: 'Launch Studio.' }),
					}),
				)
				await vi.advanceTimersByTimeAsync(200)
				expect(draw).toHaveBeenCalledOnce()
				expect(host.dispatch).toHaveBeenCalledExactlyOnceWith('Launch Studio.')
				voice.close()
			})

			it('takes a label whose words stream in, and draws it once, whole', async () => {
				const { voice, draw, packet, ready } = drawing()
				packet(1, picture, {
					op: 'begin',
					command_id: 'words',
					command_type: 'computer.label',
					preview: { at: [800, 450] },
				})
				packet(1, picture, {
					op: 'delta',
					command_id: 'words',
					field: 'text',
					append: 'Buradan ',
				})
				packet(1, picture, {
					op: 'delta',
					command_id: 'words',
					field: 'text',
					append: 'başla',
				})
				packet(1, picture, ready('words', text))
				await vi.advanceTimersByTimeAsync(200)
				expect(draw).toHaveBeenCalledExactlyOnceWith(
					expect.objectContaining({ text: 'Buradan başla' }),
					picture,
					expect.any(Function),
				)
				voice.close()
			})

			it.each([
				['no picture', 'failed'],
				['an effect', 'failed'],
				['a gap', 'skipped'],
				['a surface that failed', 'failed'],
			])('writes no label after %s, and answers it as %s', async (reason, status) => {
				const { voice, draw, host, packet, ready, answers } = drawing()
				vi.advanceTimersByTime(20)
				if (reason === 'an effect') voice.effectObserved()
				if (reason === 'a gap') voice.pictureGap(session)
				if (reason === 'a surface that failed') draw.mockResolvedValue(false)
				packet(1, reason === 'no picture' ? undefined : picture, ready('words', text))
				await vi.advanceTimersByTimeAsync(200)
				expect(draw).toHaveBeenCalledTimes(reason === 'a surface that failed' ? 1 : 0)
				expect(answers().at(-1)).toMatchObject({
					commandId: 'words',
					status,
				})
				// What the gap made stale is said as that, not as a drawing that failed.
				if (reason !== 'a gap') expect(host.turnIssue).toHaveBeenCalledWith('voiceDrawFailed')
				voice.close()
			})

			it('clears on command, and leaves a pointer placed before it where it was', async () => {
				const { voice, clearDrawings, liveInput, move, click, packet, ready, answers, kinds } =
					drawing()
				packet(1, picture, move)
				packet(1, picture, ready('clear', { type: 'computer.annotations.clear' }), click())
				await vi.advanceTimersByTimeAsync(200)
				expect(clearDrawings).toHaveBeenCalledOnce()
				expect(kinds()).toEqual(['move', 'click'])
				expect(liveInput).toHaveBeenLastCalledWith(
					expect.objectContaining({ kind: 'click', x: 500, y: 500 }),
					expect.any(AbortSignal),
				)
				expect(answers().map((a) => a.status)).toEqual(['succeeded', 'succeeded', 'succeeded'])
				voice.close()
			})
		})

		it('answers a click with no move before it, and sends nothing', async () => {
			const { voice, host, liveInput, send, click, answers } = clicking()
			send(click())
			await vi.advanceTimersByTimeAsync(200)
			expect(liveInput).not.toHaveBeenCalled()
			expect(host.turnIssue).toHaveBeenCalledWith('voiceNativeClickUnsent')
			expect(answers()).toEqual([
				expect.objectContaining({ status: 'failed', code: 'execution_failed' }),
			])
			voice.close()
		})

		it('places and answers a move that nothing follows, and keeps the next spoken command', async () => {
			const { voice, host, liveInput, send, move, answers } = clicking()
			send(move)
			await vi.advanceTimersByTimeAsync(200)
			expect(answers()).toEqual([
				{
					sessionId: session,
					commandId: 'move',
					status: 'succeeded',
					held: [],
				},
			])
			// The session's own pointer shows where the move went, and the app under it is told of it so
			// that it shows what it shows on hover. Nothing is pressed.
			expect(host.hover).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({ x: 500, y: 500 }),
			)
			expect(liveInput).toHaveBeenCalledExactlyOnceWith(
				{
					kind: 'move',
					x: 500,
					y: 500,
					modifiers: [],
					expiresAt: expect.any(Number),
				},
				expect.any(AbortSignal),
			)
			// The pointer stays where the move put it, for a scroll that comes later.
			send({
				op: 'ready',
				command_id: 'down',
				command: { type: 'computer.scroll', dy: -240 },
			})
			await vi.advanceTimersByTimeAsync(200)
			expect(liveInput).toHaveBeenCalledTimes(2)
			expect(liveInput).toHaveBeenLastCalledWith(
				expect.objectContaining({ kind: 'scroll', x: 500, y: 500 }),
				expect.any(AbortSignal),
			)
			expect(host.turnIssue).not.toHaveBeenCalledWith('voiceIntentPointerTimeout')
			voice.close()
		})

		it('clicks with the held keys and the button asked for', async () => {
			const { voice, liveInput, send, move, answers, inputs, kinds } = clicking()
			send({
				op: 'ready',
				command_id: 'hold',
				command: { type: 'computer.hold', key: 'cmd' },
			})
			send(move)
			send({
				op: 'ready',
				command_id: 'click',
				command: { type: 'computer.click', button: 'right' },
			})
			await vi.advanceTimersByTimeAsync(200)
			// The key goes down where the Mac is, and what follows names it, so that the helper refuses
			// that once the key was let go.
			expect(kinds()).toEqual(['hold', 'move', 'click'])
			const lease = (inputs()[0] as { lease?: number }).lease
			expect(liveInput).toHaveBeenLastCalledWith(
				{
					kind: 'click',
					x: 500,
					y: 500,
					button: 'right',
					modifiers: ['command'],
					holding: lease,
					expiresAt: expect.any(Number),
				},
				expect.any(AbortSignal),
			)
			expect(answers().at(-1)).toMatchObject({
				commandId: 'click',
				status: 'succeeded',
				held: ['cmd'],
			})
			voice.close()
		})

		it('sends a second click at the same place with no new move, for the helper to count as a double click', async () => {
			const { voice, send, move, click, answers, inputs } = clicking()
			send(move, click('first'), click('second'))
			await vi.advanceTimersByTimeAsync(200)
			expect(inputs()).toEqual([
				expect.objectContaining({ kind: 'click', x: 500, y: 500 }),
				expect.objectContaining({ kind: 'click', x: 500, y: 500 }),
			])
			expect(answers().map(({ commandId, status }) => [commandId, status])).toEqual([
				['move', 'succeeded'],
				['first', 'succeeded'],
				['second', 'succeeded'],
			])
			voice.close()
		})

		it('answers a click the helper will not press unnamed as failed, and says how to press it', async () => {
			const { voice, send, move, click, answers } = clicking({
				status: 'refused',
				cause: 'visual_label',
			})
			send(move, click())
			await vi.advanceTimersByTimeAsync(200)
			expect(answers()).toEqual([
				expect.objectContaining({ commandId: 'move', status: 'succeeded' }),
				expect.objectContaining({ status: 'failed', code: 'execution_failed' }),
			])
			const said =
				'This is a dialog, or a default or window button, so it is pressed by name: use select with its exact visible name.'
			expect(answers()[1]).toMatchObject({ output: said, reason: said })
			voice.close()
		})

		it('scrolls where the move put the pointer, with no horizontal distance', async () => {
			const { voice, host, send, move, answers, inputs } = clicking()
			send(move, {
				op: 'ready',
				command_id: 'down',
				command: { type: 'computer.scroll', dy: -240 },
			})
			send({
				op: 'ready',
				command_id: 'more',
				command: { type: 'computer.scroll', dy: -240 },
			})
			await vi.advanceTimersByTimeAsync(200)
			const scroll = {
				kind: 'scroll',
				x: 500,
				y: 500,
				dy: -240,
				dx: 0,
				modifiers: [],
			}
			expect(inputs()).toEqual([
				{ ...scroll, expiresAt: expect.any(Number) },
				{ ...scroll, expiresAt: expect.any(Number) },
			])
			expect(answers().map(({ commandId, status }) => [commandId, status])).toEqual([
				['move', 'succeeded'],
				['down', 'succeeded'],
				['more', 'succeeded'],
			])
			expect(host.turnIssue).toHaveBeenCalledWith('voiceNativeScrollSent')
			voice.close()
		})

		it.each([
			['accessibility_denied', 'voiceNativePermission', 'Accessibility is turned off'],
			['visual_secure', 'voiceNativeSecureInput', 'secure field has the keyboard'],
			['owner', 'voiceNativeCauseOwner', 'window meant for this'],
			['visual_owner', 'voiceNativeCauseOwner', 'window meant for this'],
			['visual_surface', 'voiceNativeCauseSurface', 'surface is protected'],
			['visual_label', 'voiceNativeCauseLabel', 'pressed by name'],
			['busy', 'voiceNativeCauseBusy', 'task or a drag is using the screen'],
			['something new: "text"', 'voiceNativeCauseOther', 'The target could not take the input.'],
		])('answers a refusal for %s as failed, and records why', async (cause, issue, said) => {
			const { voice, host, send, move, answers } = clicking({
				status: 'refused',
				cause,
			})
			send(move)
			send({
				op: 'ready',
				command_id: 'down',
				command: { type: 'computer.scroll', dy: -240 },
			})
			await vi.advanceTimersByTimeAsync(200)
			expect(answers().at(-1)).toMatchObject({
				commandId: 'down',
				status: 'failed',
				code: 'execution_failed',
			})
			// Fixed words only: nothing the engine wrote reaches the model.
			expect(answers().at(-1)?.output).toContain(said)
			expect(answers().at(-1)?.output).not.toContain('something new')
			expect(host.turnIssue).toHaveBeenCalledWith(issue)
			voice.close()
		})

		it('records a scroll the helper refused, and one it could not read', async () => {
			const { voice, host, send, move } = clicking({
				status: 'refused',
				cause: 'visual_owner',
			})
			send(move)
			send({
				op: 'ready',
				command_id: 'down',
				command: { type: 'computer.scroll', dy: -240 },
			})
			send({
				op: 'ready',
				command_id: 'bad',
				command: { type: 'computer.scroll', dx: 40 },
			})
			await vi.advanceTimersByTimeAsync(200)
			expect(host.turnIssue).toHaveBeenCalledWith('voiceNativeScrollRefused')
			expect(host.turnIssue).toHaveBeenCalledWith('voiceNativeInvalid')
			expect(host.turnIssue).not.toHaveBeenCalledWith('voiceNativeScrollSent')
			voice.close()
		})

		it.each([
			['a lost connection', new Error('The engine connection was lost.')],
			['an error reply after the request was written', new Error('Engine error.')],
		])(
			'answers a click that failed with %s as one to look at, never as unrun, and retires the old picture',
			async (_, error) => {
				const { voice, host, liveInput, send, move, click, answers } = clicking()
				liveInput.mockRejectedValueOnce(error)
				const retire = vi.spyOn(voice, 'effectObserved')
				send(move, click())
				await vi.advanceTimersByTimeAsync(200)
				expect(liveInput).toHaveBeenCalledOnce()
				expect(answers().map((a) => [a.commandId, a.status, a.code])).toEqual([
					['move', 'succeeded', undefined],
					['click', 'failed', 'execution_failed'],
				])
				expect(retire).toHaveBeenCalledOnce()
				expect(host.turnIssue).toHaveBeenCalledWith('voiceNativeClickUncertain')
				expect(host.turnIssue).toHaveBeenCalledWith('voiceNativeCauseNoReply')
				voice.close()
			},
		)

		it('answers a click the host refused before it asked the engine as failed', async () => {
			const { voice, host, answers, liveInput, send, move, click } = clicking()
			liveInput.mockRejectedValueOnce(new LiveInputNotSent('The shared screen changed.'))
			const retire = vi.spyOn(voice, 'effectObserved')
			send(move, click())
			await vi.advanceTimersByTimeAsync(200)
			expect(answers().at(-1)).toEqual({
				sessionId: session,
				commandId: 'click',
				status: 'failed',
				code: 'execution_failed',
				output: expect.any(String),
				reason: expect.any(String),
				held: [],
			})
			expect(answers().at(-1)?.output).not.toContain('screen changed')
			expect(retire).not.toHaveBeenCalled()
			expect(host.turnIssue).toHaveBeenCalledWith('voiceNativeClickUnsent')
			voice.close()
		})

		it('answers a click that may have gone out as one to look at, and retires the old picture', async () => {
			const { voice, host, liveInput, send, move, click, answers } = clicking({
				status: 'uncertain',
			})
			const retire = vi.spyOn(voice, 'effectObserved')
			send(move, click())
			await vi.advanceTimersByTimeAsync(200)
			// Nothing sends it again, and nothing says that it did not run.
			expect(liveInput).toHaveBeenCalledOnce()
			expect(answers().map((a) => [a.commandId, a.status, a.code])).toEqual([
				['move', 'succeeded', undefined],
				['click', 'failed', 'execution_failed'],
			])
			expect(retire).toHaveBeenCalledOnce()
			expect(host.turnIssue).toHaveBeenCalledWith('voiceNativeClickUncertain')
			voice.close()
		})
	})

	describe('a drag, made as its commands arrive', () => {
		const picture = { width: 1600, height: 900 }
		type Sent = { kind: string; lease?: number; drop?: boolean }
		type Reply = { status: string; cause?: string }
		/** `answer` says what the engine replies to one input; what it says nothing of went out. */
		function dragging(answer: (input: Sent) => Reply | undefined = () => undefined) {
			const clickResult = vi.fn()
			const liveInput = vi.fn(
				async (input: unknown, _signal?: AbortSignal): Promise<unknown> =>
					answer(input as Sent) ?? { status: 'sent' },
			)
			const f = harness(true, { clickResult, liveInput })
			const retire = vi.spyOn(f.voice, 'effectObserved')
			let seq = 0
			const capture = Date.now() + 2_208_988_800_000 - 10
			const send = (...updates: object[]) =>
				f.voice.receive({ type: 'computer.commands', batch_seq: ++seq, updates }, 1, picture)
			const moveTo = (id: string, x: object, y: object, ms?: number) => ({
				op: 'ready',
				command_id: id,
				input_video_capture_ntp_ms: capture,
				command: {
					type: 'computer.move',
					x,
					y,
					...(ms === undefined ? {} : { ms }),
				},
			})
			const to = (id: string, x: number, y: number, ms?: number) =>
				moveTo(id, { absolute: x }, { absolute: y }, ms)
			const native = (id: string, command: object) => ({
				op: 'ready',
				command_id: id,
				command,
			})
			const drag = (id = 'drag', button = 'left') => native(id, { type: 'computer.drag', button })
			const release = (id = 'release') => native(id, { type: 'computer.release' })
			const answers = () =>
				clickResult.mock.calls.map(([result]) => {
					const { timestamp, ...rest } = result
					return rest
				})
			const statuses = () =>
				answers().map(({ commandId, status, code }) => [commandId, status, ...(code ? [code] : [])])
			const inputs = () => liveInput.mock.calls.map(([input]) => input as Sent)
			const kinds = () => inputs().map(({ kind, drop }) => (drop ? 'drop' : kind))
			const settle = () => vi.advanceTimersByTimeAsync(200)
			return {
				...f,
				liveInput,
				retire,
				send,
				moveTo,
				to,
				native,
				drag,
				release,
				answers,
				statuses,
				inputs,
				kinds,
				settle,
			}
		}
		const ok = (commandId: string, held: string[] = []) => ({
			sessionId: session,
			commandId,
			status: 'succeeded',
			held,
		})
		const key = (id: string, name = 'a') => ({
			op: 'ready',
			command_id: id,
			command: { type: 'computer.press', key: name },
		})

		it('presses at the first point, moves with the button down and drops it at the release', async () => {
			const d = dragging()
			const { voice, host, retire, send, to, drag, release, answers, inputs, settle } = d
			send(to('start', 800, 450), drag(), to('end', 1200, 450, 300), release())
			await settle()
			const lease = inputs()[0]?.lease
			expect(lease).toEqual(expect.any(Number))
			const rest = { modifiers: [], expiresAt: expect.any(Number) }
			expect(inputs()).toEqual([
				{
					kind: 'hold',
					button: 'left',
					x: 500,
					y: 500,
					lease,
					opens: true,
					...rest,
				},
				{ kind: 'move', x: 750, y: 500, ms: 300, lease, ...rest },
				{ kind: 'release', lease, drop: true, ...rest },
			])
			expect(answers()).toEqual([
				ok('start'),
				ok('drag'),
				ok('end'),
				// The helper cannot see the app take a drop, so the model is not told that it did.
				{ ...ok('release'), output: expect.stringContaining('not certain') },
			])
			expect(host.turnIssue).toHaveBeenCalledWith('voiceNativeDragSent')
			expect(retire).toHaveBeenCalled()
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.failed).not.toHaveBeenCalled()
			voice.close()
		})

		it('drags through waypoints across packets with the held key and the button asked for', async () => {
			const d = dragging()
			const { voice, send, to, moveTo, native, drag, release, answers, inputs, settle } = d
			send(native('hold', { type: 'computer.hold', key: 'shift' }))
			send(to('start', 400, 450), {
				op: 'begin',
				command_id: 'drag',
				command_type: 'computer.drag',
			})
			send(drag('drag', 'right'))
			send(to('a', 800, 225))
			send(
				native('pause', { type: 'computer.sleep', ms: 400 }),
				moveTo('b', { relative: 400 }, { relative: 225 }),
			)
			await settle()
			// The pause holds the next leg back, with the button still down.
			expect(inputs().map((input) => input.kind)).toEqual(['hold', 'move', 'hold', 'move'])
			await vi.advanceTimersByTimeAsync(400)
			send(release())
			await settle()
			const lease = inputs()[0]?.lease
			const held = { modifiers: ['shift'], expiresAt: expect.any(Number) }
			expect(inputs().slice(2)).toEqual([
				expect.objectContaining({
					kind: 'hold',
					button: 'right',
					x: 250,
					y: 500,
					lease,
					...held,
				}),
				expect.objectContaining({
					kind: 'move',
					x: 500,
					y: 250,
					lease,
					...held,
				}),
				expect.objectContaining({
					kind: 'move',
					x: 750,
					y: 500,
					lease,
					...held,
				}),
				expect.objectContaining({ kind: 'release', lease, drop: true }),
			])
			expect(inputs()[2]).not.toHaveProperty('opens')
			expect(answers().map(({ commandId, held }) => [commandId, held])).toEqual([
				['hold', ['shift']],
				['start', ['shift']],
				['drag', ['shift']],
				['a', ['shift']],
				['pause', ['shift']],
				['b', ['shift']],
				// The release lets go of the held key too, as it always does.
				['release', []],
			])
			send(key('key'))
			await settle()
			expect(inputs().at(-1)).toEqual({
				kind: 'key',
				key: 'a',
				modifiers: [],
				expiresAt: expect.any(Number),
			})
			voice.close()
		})

		it.each(['the reply is interrupted', 'the person presses Escape', 'the picture stops'])(
			'lets the button go where the drag started when %s before its release',
			async (when) => {
				const d = dragging()
				const { voice, send, to, drag, release, statuses, kinds, settle } = d
				send(to('start', 800, 450), drag())
				await settle()
				if (when === 'the reply is interrupted') voice.receive({ type: 'computer.input.nack' })
				else if (when === 'the person presses Escape') voice.escapePressed(false)
				else voice.pictureGap(session)
				await settle()
				expect(kinds()).toEqual(['hold', 'release'])
				// The release that comes after it is a plain one, with nothing left to drop.
				send(release())
				await settle()
				expect(statuses().at(-1)).toEqual(['release', 'succeeded'])
				expect(kinds()).toEqual(['hold', 'release'])
				voice.close()
			},
		)

		it('keeps the button held through a spoken answer, and drops at the release after it', async () => {
			const d = dragging()
			const { voice, send, to, drag, release, kinds, settle } = d
			send(to('start', 800, 450), drag())
			await settle()
			send(
				{ op: 'begin', command_id: 'say', command_type: 'computer.text' },
				{
					op: 'ready',
					command_id: 'say',
					command: {
						type: 'computer.text',
						text: JSON.stringify({ kind: 'reply', text: 'Ankara.' }),
					},
				},
			)
			await settle()
			expect(kinds()).toEqual(['hold'])
			send(release())
			await settle()
			expect(kinds()).toEqual(['hold', 'drop'])
			voice.close()
		})

		it('takes a key with the button down, but no click, and then drops nothing', async () => {
			const d = dragging()
			const { voice, send, to, native, drag, release, statuses, inputs, kinds, settle } = d
			send(
				to('start', 800, 450),
				drag(),
				key('key'),
				native('click', { type: 'computer.click', button: 'left' }),
				release(),
			)
			await settle()
			expect(kinds()).toEqual(['hold', 'key', 'release'])
			expect(inputs()[1]).toMatchObject({
				key: 'a',
				holding: inputs()[0]?.lease,
			})
			expect(statuses()).toEqual([
				['start', 'succeeded'],
				['drag', 'succeeded'],
				['key', 'succeeded'],
				['click', 'failed', 'invalid_command'],
				['release', 'succeeded'],
			])
			voice.close()
		})

		it.each([
			['a second drag', { type: 'computer.drag', button: 'left' }],
			['typing', { type: 'computer.type', text: 'private' }],
			['a shortcut', { type: 'computer.hotkey', name: 'spotlight' }],
		])('refuses %s while the button is down', async (_, command) => {
			const d = dragging()
			const { voice, send, to, native, drag, statuses, kinds, settle } = d
			send(to('start', 800, 450), drag(), native('other', command))
			await settle()
			expect(statuses().at(-1)).toEqual(['other', 'failed', 'invalid_command'])
			expect(kinds()).toEqual(['hold', 'release'])
			voice.close()
		})

		it('sends nothing for a drag with no pointer', async () => {
			const d = dragging()
			const { voice, host, liveInput, send, drag, statuses, settle } = d
			send(drag('early'))
			await settle()
			expect(statuses()).toEqual([['early', 'failed', 'execution_failed']])
			expect(host.turnIssue).toHaveBeenCalledWith('voiceNativeDragUnsent')
			expect(liveInput).not.toHaveBeenCalled()
			voice.close()
		})

		it('drops nothing where a move leaves the picture', async () => {
			const d = dragging()
			const { voice, send, to, drag, release, statuses, kinds, settle } = d
			send(to('start', 800, 450), drag(), to('out', 1600, 450), release())
			await settle()
			expect(statuses()).toEqual([
				['start', 'succeeded'],
				['drag', 'succeeded'],
				['out', 'failed', 'execution_failed'],
				['release', 'succeeded'],
			])
			expect(kinds()).toEqual(['hold', 'release'])
			voice.close()
		})

		it('says why a move with the button down was refused, and drops nothing', async () => {
			const d = dragging((input) =>
				input.kind === 'move' ? { status: 'refused', cause: 'path' } : undefined,
			)
			const { voice, send, to, drag, release, answers, kinds, settle } = d
			send(to('start', 800, 450), drag(), to('end', 1200, 450), release())
			await settle()
			expect(answers().at(-2)).toEqual({
				sessionId: session,
				commandId: 'end',
				status: 'failed',
				code: 'execution_failed',
				output: expect.stringContaining('covers part of that path'),
				reason: expect.stringContaining('covers part of that path'),
				held: [],
			})
			expect(kinds()).toEqual(['hold', 'move', 'release'])
			voice.close()
		})

		it.each([
			[
				'the engine cannot tell how far it went',
				{ status: 'uncertain' },
				['failed', 'execution_failed'],
			],
			[
				'the person stopped it',
				{ status: 'uncertain', cause: 'drag_input' },
				['interrupted', 'user_input'],
			],
		])(
			'never sends a move again, or drops, when %s, and runs nothing after it',
			async (_, reply, end) => {
				const d = dragging((input) => (input.kind === 'move' ? reply : undefined))
				const { voice, host, retire, send, to, drag, release, statuses, kinds, settle } = d
				send(to('start', 800, 450), drag(), to('end', 1200, 450), release(), key('after'))
				await settle()
				expect(statuses()).toEqual([
					['start', 'succeeded'],
					['drag', 'succeeded'],
					['end', ...end],
					['release', 'succeeded'],
					['after', 'failed', 'execution_failed'],
				])
				expect(kinds()).toEqual(['hold', 'move', 'release'])
				expect(retire).toHaveBeenCalled()
				expect(host.turnIssue).toHaveBeenCalledWith('voiceNativeDragUncertain')
				voice.close()
			},
		)

		it.each(['an uncertain reply', 'a lost connection'])(
			'lifts a button that may be down after %s to its press, and presses it no second time',
			async (how) => {
				const d = dragging()
				const { voice, liveInput, send, to, drag, release, statuses, inputs, kinds, settle } = d
				if (how === 'a lost connection')
					liveInput.mockRejectedValueOnce(new Error('The engine connection was lost.'))
				else liveInput.mockResolvedValueOnce({ status: 'uncertain' })
				send(to('start', 800, 450), drag(), to('end', 1200, 450), release())
				await settle()
				expect(kinds()).toEqual(['hold', 'release'])
				expect(inputs()[1]?.lease).toBe(inputs()[0]?.lease)
				expect(statuses().slice(0, 2)).toEqual([
					['start', 'succeeded'],
					['drag', 'failed', 'execution_failed'],
				])
				expect(statuses().slice(2)).toEqual([
					['end', 'failed', 'execution_failed'],
					['release', 'succeeded'],
				])
				voice.close()
			},
		)

		it.each([
			['refused by the engine', { status: 'refused', cause: 'path' }, 'failed', 'execution_failed'],
			[
				'kept back for the person',
				{ status: 'refused', cause: 'visual_input' },
				'interrupted',
				'user_input',
			],
		])(
			'runs nothing after a press that was %s, though its release succeeds',
			async (_, reply, status, code) => {
				const d = dragging((input) => (input.kind === 'hold' ? reply : undefined))
				const { voice, send, to, drag, release, statuses, kinds, settle } = d
				send(
					to('start', 800, 450),
					drag(),
					to('end', 1200, 450),
					release(),
					key('delete', 'delete'),
				)
				await settle()
				expect(statuses()[1]).toEqual(['drag', status, code])
				expect(statuses().slice(2)).toEqual([
					['end', 'failed', 'execution_failed'],
					['release', 'succeeded'],
					['delete', 'failed', 'execution_failed'],
				])
				// Neither the move nor the key went out, and there is nothing to lift.
				expect(kinds()).toEqual(['hold'])
				voice.close()
			},
		)

		it('answers a press the host refused before it asked the engine as failed', async () => {
			const d = dragging()
			const { voice, liveInput, retire, send, to, drag, release, statuses, kinds, settle } = d
			liveInput.mockRejectedValueOnce(
				new LiveInputNotSent('Full access ended. Reopen Computer Use.'),
			)
			send(to('start', 800, 450), drag(), to('end', 1200, 450), release())
			await settle()
			expect(statuses()).toEqual([
				['start', 'succeeded'],
				['drag', 'failed', 'execution_failed'],
				['end', 'failed', 'execution_failed'],
				['release', 'succeeded'],
			])
			expect(retire).not.toHaveBeenCalled()
			expect(kinds()).toEqual(['hold'])
			voice.close()
		})

		it('presses nothing where the picture no longer shows the point', async () => {
			const d = dragging()
			const { voice, host, liveInput, send, to, drag, release, statuses, settle } = d
			host.locate.mockReturnValue({
				x: 0,
				y: 0,
				expiresAt: 0,
				screenId: session,
				current: () => false,
			})
			send(to('start', 800, 450), drag(), release(), key('delete', 'delete'))
			await settle()
			expect(statuses().slice(1)).toEqual([
				['drag', 'skipped', 'stale_context'],
				['release', 'succeeded'],
				['delete', 'skipped', 'stale_context'],
			])
			expect(liveInput).not.toHaveBeenCalled()
			voice.close()
		})

		/** The engine's reply to the next input of `kind` waits for `settle`. */
		function underWay(d: ReturnType<typeof dragging>, kind: string) {
			let settle: (reply: unknown) => void = () => {}
			let signal: AbortSignal | undefined
			d.liveInput.mockImplementation((input: unknown, sent?: AbortSignal) => {
				if ((input as Sent).kind !== kind) return Promise.resolve({ status: 'sent' })
				signal = sent
				return new Promise((resolve) => {
					settle = resolve
				})
			})
			return {
				settle: (reply: unknown) => settle(reply),
				aborted: () => signal?.aborted,
			}
		}

		it.each(['the person presses Escape', 'the reply is interrupted', 'the picture stops'])(
			'stops a move under way when %s, and lifts the button with no drop',
			async (when) => {
				const d = dragging()
				const { voice, send, to, drag, release, statuses, kinds, settle } = d
				const move = underWay(d, 'move')
				send(to('start', 800, 450), drag(), to('end', 1200, 450, 4000), release(), key('after'))
				await settle()
				expect(move.aborted()).toBe(false)
				if (when === 'the person presses Escape') voice.escapePressed(false)
				else if (when === 'the reply is interrupted') voice.receive({ type: 'computer.input.nack' })
				else voice.pictureGap(session)
				// The engine is told at once.
				expect(move.aborted()).toBe(true)
				move.settle({ status: 'uncertain', cause: 'drag_stopped' })
				await settle()
				// Part of it may have run: it is never answered as one that did not, and nothing is sent again.
				// Only what the person did is said to be theirs.
				const theirs = when === 'the person presses Escape'
				expect(statuses()[2]).toEqual(
					theirs ? ['end', 'interrupted', 'user_input'] : ['end', 'failed', 'execution_failed'],
				)
				expect(statuses().slice(3)).toEqual([
					['release', 'succeeded'],
					theirs ? ['after', 'interrupted', 'user_input'] : ['after', 'skipped', 'stale_context'],
				])
				expect(kinds()).toEqual(['hold', 'move', 'release'])
				voice.close()
			},
		)

		it('answers a move that reached its end before the stop did as succeeded', async () => {
			const d = dragging()
			const { voice, send, to, drag, statuses, settle } = d
			const move = underWay(d, 'move')
			send(to('start', 800, 450), drag(), to('end', 1200, 450))
			await settle()
			voice.escapePressed(false)
			move.settle({ status: 'sent' })
			await settle()
			expect(statuses().at(-1)).toEqual(['end', 'succeeded'])
			voice.close()
		})

		it('answers a press stopped before the button went down as stopped', async () => {
			const d = dragging()
			const { voice, send, to, drag, answers, kinds, settle } = d
			const press = underWay(d, 'hold')
			send(to('start', 800, 450), drag(), to('end', 1200, 450))
			await settle()
			voice.pictureGap(session)
			press.settle({ status: 'refused', cause: 'aborted' })
			await settle()
			expect(answers().slice(1)).toEqual([
				expect.objectContaining({
					commandId: 'drag',
					status: 'skipped',
					code: 'stale_context',
				}),
				expect.objectContaining({
					commandId: 'end',
					status: 'skipped',
					code: 'stale_context',
				}),
			])
			expect(kinds()).not.toContain('move')
			voice.close()
		})

		it('holds the button through a wait until its time before the next leg', async () => {
			const d = dragging()
			const { voice, send, to, native, drag, release, inputs, kinds, settle } = d
			send(
				to('start', 800, 450),
				drag(),
				to('a', 1000, 450, 300),
				native('wait', {
					type: 'computer.wait',
					timestamp: monotonicSeconds() + 1,
				}),
				to('b', 1200, 450),
				release(),
			)
			await settle()
			expect(kinds()).toEqual(['hold', 'move'])
			await vi.advanceTimersByTimeAsync(1000)
			expect(kinds()).toEqual(['hold', 'move', 'move', 'drop'])
			expect(inputs()[1]).toMatchObject({ ms: 300 })
			voice.close()
		})

		it('lets go of a held key at a release with no drag', async () => {
			const d = dragging()
			const { voice, send, native, statuses, inputs, kinds, settle } = d
			send(
				native('hold', { type: 'computer.hold', key: 'cmd' }),
				native('release', { type: 'computer.release' }),
			)
			send(key('key', 't'))
			await settle()
			expect(statuses()).toEqual([
				['hold', 'succeeded'],
				['release', 'succeeded'],
				['key', 'succeeded'],
			])
			expect(kinds()).toEqual(['hold', 'release', 'key'])
			expect(inputs()[2]).toEqual({
				kind: 'key',
				key: 't',
				modifiers: [],
				expiresAt: expect.any(Number),
			})
			voice.close()
		})

		it('lifts the button, with no drop, when the session closes on a drag', async () => {
			const d = dragging()
			const { voice, send, to, drag, statuses, kinds, settle } = d
			send(to('start', 800, 450), drag())
			await settle()
			voice.close()
			await vi.advanceTimersByTimeAsync(20_000)
			expect(kinds()).toEqual(['hold', 'release'])
			expect(statuses()).toEqual([
				['start', 'succeeded'],
				['drag', 'succeeded'],
			])
		})

		const spoken = [
			{ op: 'begin', command_id: 'say', command_type: 'computer.text' },
			{
				op: 'ready',
				command_id: 'say',
				command: {
					type: 'computer.text',
					text: JSON.stringify({ kind: 'reply', text: 'Ankara.' }),
				},
			},
		]

		it.each([
			['with them', false],
			['after the drag was already under way', true],
		])('drops and goes on when a spoken answer and the release come %s', async (_, later) => {
			const d = dragging()
			const { voice, send, to, drag, release, statuses, kinds, settle } = d
			const start = [to('start', 800, 450), drag(), to('end', 1200, 450)]
			const rest = [...spoken, release(), key('delete', 'delete')]
			if (later) {
				send(...start)
				await settle()
				send(...rest)
			} else send(...start, ...rest)
			await settle()
			expect(statuses().filter(([id]) => id !== 'say')).toEqual([
				['start', 'succeeded'],
				['drag', 'succeeded'],
				['end', 'succeeded'],
				['release', 'succeeded'],
				['delete', 'succeeded'],
			])
			// The answer takes nothing back: one drop, then the key, neither of them twice.
			expect(kinds()).toEqual(['hold', 'move', 'drop', 'key'])
			expect(voice.unfinished).toBe(false)
			voice.close()
		})

		it.each(['a typed question is being answered', 'there is no picture of the screen'])(
			'lifts a held button with no drop at a release while %s',
			async (when) => {
				const d = dragging()
				const { voice, send, to, drag, release, statuses, kinds, settle } = d
				send(to('start', 800, 450), drag(), to('end', 1200, 450))
				await settle()
				if (when === 'a typed question is being answered') {
					const asked = voice.ask('What time is it?')
					voice.receive({
						type: 'input.accepted',
						client_event_id: asked?.eventId,
						delivery: 'inference_transport',
					})
					expect(voice.view?.running).toBe(true)
				} else voice.awaitPicture()
				expect(kinds()).toEqual(['hold', 'move'])
				// The release comes with no picture of its own.
				if (when === 'a typed question is being answered') send(release())
				else
					voice.receive({
						type: 'computer.commands',
						batch_seq: 2,
						updates: [release()],
					})
				await settle()
				expect(kinds()).toEqual(['hold', 'move', 'release'])
				expect(statuses().at(-1)).toEqual(['release', 'failed', 'execution_failed'])
				voice.close()
			},
		)

		it.each([
			['the person had taken over', 'input', ['interrupted', 'user_input']],
			['the person pulled it', 'pointer', ['interrupted', 'user_input']],
			['the engine had let it go', 'idle', ['failed', 'execution_failed']],
		])('answers a release that finds %s', async (_, lost, answered) => {
			const d = dragging()
			const { voice, liveInput, send, to, drag, release, statuses, inputs, settle } = d
			send(to('start', 800, 450), drag())
			await settle()
			expect(inputs()).toHaveLength(1)
			liveInput.mockResolvedValueOnce({ status: 'sent', lost } as never)
			send(release())
			await settle()
			expect(statuses().at(-1)).toEqual(['release', ...answered])
			voice.close()
		})

		it.each([
			['idle', ['failed', 'execution_failed']],
			['target', ['failed', 'execution_failed']],
			['input', ['interrupted', 'user_input']],
			['pointer', ['interrupted', 'user_input']],
		])('runs nothing planned with a button the engine let go for %s', async (why, answered) => {
			const d = dragging()
			const { voice, send, to, drag, release, statuses, inputs, kinds, settle } = d
			send(to('start', 800, 450), drag())
			await settle()
			const lease = inputs()[0]?.lease as number
			const gone = { keys: 0, button: false, lost: why }
			// A notice of another lease ends nothing of this one.
			voice.heldNow(lease + 1, gone)
			send(to('end', 1200, 450))
			await settle()
			expect(kinds()).toEqual(['hold', 'move'])
			voice.heldNow(lease, gone)
			send(release(), key('after'))
			await settle()
			expect(kinds()).toEqual(['hold', 'move', 'release'])
			expect(statuses().slice(3)).toEqual([
				['release', ...answered],
				['after', 'failed', 'execution_failed'],
			])
			voice.close()
		})

		it.each([
			['the button', { type: 'computer.drag', button: 'left' }],
			['a key', { type: 'computer.hold', key: 'shift' }],
		])(
			'does not say a press of %s was skipped when it went out as the picture stopped',
			async (_, command) => {
				const d = dragging()
				const { voice, send, to, native, statuses, kinds, settle } = d
				const press = underWay(d, 'hold')
				if (command.type === 'computer.drag') send(to('start', 800, 450))
				send(native('press', command))
				await settle()
				voice.pictureGap(session)
				press.settle({ status: 'sent' })
				await settle()
				// A button that came up where it went down was a click: it is not asked for again.
				expect(statuses().at(-1)).toEqual(['press', 'failed', 'execution_failed'])
				// Asked for once more: the lift may have arrived before what it lifts.
				expect(kinds().filter((kind) => kind !== 'move')).toEqual(['hold', 'release', 'release'])
				voice.close()
			},
		)

		it('is not at rest while an input is still going out', async () => {
			const d = dragging()
			const { voice, send, settle } = d
			const press = underWay(d, 'key')
			send(key('key'))
			await settle()
			expect(voice.unfinished).toBe(true)
			press.settle({ status: 'sent' })
			await settle()
			expect(voice.unfinished).toBe(false)
			voice.close()
		})
	})

	describe('a result for each text command', () => {
		it('names the text command a task came from while the host starts it, and only then', () => {
			const { host, voice, receive, begin, ready } = harness(true, {
				clickResult: vi.fn(),
			})
			const seen: unknown[] = []
			host.dispatch.mockImplementation(() => {
				seen.push(voice.answeringCommand)
				return true
			})
			receive(1, begin('open'), ready('open', { kind: 'task', text: 'Open Notes.' }))
			expect(seen).toEqual([{ sessionId: session, commandId: 'open' }])
			expect(voice.answeringCommand).toBeUndefined()
			voice.close()
		})
		it('names a held command when the quiet boundary releases it', () => {
			const { host, voice, receive, begin, ready } = harness(true, {
				clickResult: vi.fn(),
			})
			const seen: unknown[] = []
			host.dispatch.mockImplementation(() => {
				seen.push(voice.answeringCommand)
				return true
			})
			const live = { speaking: 1, live: true }
			receive(live, begin('studio'), ready('studio', { kind: 'task', text: 'Launch Studio.' }))
			expect(host.dispatch).not.toHaveBeenCalled()
			voice.speechSettled(1, undefined, session)
			expect(seen).toEqual([{ sessionId: session, commandId: 'studio' }])
			voice.close()
		})
		it('answers a task the host refused at once as failed, since nothing ran', () => {
			const clickResult = vi.fn()
			const { host, voice, receive, begin, ready } = harness(true, {
				clickResult,
			})
			host.dispatch.mockReturnValue(false)
			receive(1, begin('open'), ready('open', { kind: 'task', text: 'Open Notes.' }))
			expect(clickResult).toHaveBeenCalledExactlyOnceWith({
				sessionId: session,
				commandId: 'open',
				status: 'failed',
				code: 'execution_failed',
			})
			voice.close()
		})
	})
	it.each([undefined, { speaking: 1 }, 1])(
		'keeps a complete launch across a status label without treating it as a boundary (%#)',
		(reading) => {
			const { host, voice, push } = harness()
			const app = { kind: 'task', text: 'Launch Studio.' }
			push({ speaking: 1, live: true }, app)
			voice.receive({ type: 'computer.label.updated', text: 'Working' }, reading)
			expect(host.dispatch).not.toHaveBeenCalled()
			voice.speechSettled({ speaking: 1, tail: true }, undefined, session)
			voice.speechSettled(1, undefined, session)
			expect(host.speechBoundary.mock.calls).toEqual([
				['voiceBoundaryPending'],
				['voiceBoundaryDrop'],
			])
			expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(app.text)
			voice.close()
		},
	)
	it.each(['turn', 'review', 'deadline', 'command', 'unknown', 'safety'])(
		'ignores a delayed boundary after a status update with %s',
		(reason) => {
			const { host, voice, push } = harness()
			push({ speaking: 1, live: true }, { kind: 'task', text: 'Launch Studio.' })
			vi.advanceTimersByTime(COMMAND_SETTLE_MS - 10)
			const type =
				reason === 'safety'
					? 'computer.safety.started'
					: reason === 'unknown'
						? 'other'
						: 'computer.label.updated'
			voice.receive(
				reason === 'command' ? { type, updates: [] } : { type },
				{ speaking: reason === 'turn' ? 2 : 1 },
				undefined,
				reason === 'review',
			)
			if (reason === 'safety')
				voice.receive({ type: 'computer.safety.finished', outcome: 'allowed' })
			if (reason === 'deadline') vi.advanceTimersByTime(10)
			voice.speechSettled(1, undefined, session)
			expect(host.dispatch).not.toHaveBeenCalled()
			voice.close()
		},
	)
	it.each([undefined, { speaking: 1 }])(
		'prevents an interrupted serial from being reused with a new command ID (%#)',
		(reading) => {
			const { host, voice, push } = harness()
			const app = { kind: 'task', text: 'Launch Studio.' }
			push({ speaking: 1, live: true }, app)
			voice.receive({ type: 'computer.input.nack' }, reading)
			voice.speechSettled(1, undefined, session)
			push({ speaking: 1, tail: true }, app)
			push(1, app)
			expect(host.dispatch).not.toHaveBeenCalled()
			push(2, app)
			expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(app.text)
			expect(host.failed).not.toHaveBeenCalled()
			voice.close()
		},
	)
	it.each([
		'weak begin',
		'weak end',
		'resumed',
		'newer begin',
		'correction',
		'cancelled',
		'nack',
		'question',
		'deadline',
		'later turn',
		'invalid turn',
		'busy',
		'changed target',
		'permission revoked',
		'closed',
		'declined',
		'remote event',
	])('does not replay a live launch after %s', (reason) => {
		const { host, voice, receive, begin, ready, push } = harness()
		const live = { speaking: 1, live: true }
		const weak = { speaking: 1 }
		receive(
			reason === 'weak begin' ? weak : reason === 'resumed' ? { ...live, tail: true } : live,
			begin('a'),
		)
		receive(
			reason === 'weak end' ? weak : live,
			ready('a', { kind: 'task', text: 'Launch Studio.' }),
		)
		if (reason === 'newer begin') receive(live, begin('next'))
		if (reason === 'correction') push(live, { kind: 'correct', text: 'Launch Other.' })
		if (reason === 'cancelled')
			voice.receive({ type: 'computer.command.cancelled', command_id: 'a' })
		if (reason === 'nack') voice.receive({ type: 'computer.input.nack' })
		if (reason === 'question') voice.ask('What time is it?')
		if (reason === 'deadline') {
			vi.advanceTimersByTime(COMMAND_SETTLE_MS)
			expect(host.turnIssue).toHaveBeenCalledExactlyOnceWith('voiceBoundaryExpired')
		}
		if (reason === 'later turn') voice.speechSettled(2, undefined, session)
		if (reason === 'invalid turn') voice.speechSettled('1', undefined, session)
		if (reason === 'busy') host.working.mockReturnValue(true)
		if (reason === 'changed target') Object.assign(host, { targetIssue: () => 'Changed' })
		if (reason === 'permission revoked') host.direct = false
		if (reason === 'closed') voice.close()
		if (reason === 'declined') host.dispatch.mockReturnValue(false)
		if (reason === 'remote event') voice.receive({ type: 'speechSettled', turn: 1 }, 1)
		expect(host.dispatch).not.toHaveBeenCalled()
		voice.speechSettled(1, undefined, session)
		host.working.mockReturnValue(false)
		host.direct = true
		voice.speechSettled(1, undefined, session)
		expect(host.dispatch).toHaveBeenCalledTimes(reason === 'declined' ? 1 : 0)
		expect(host.steer).not.toHaveBeenCalled()
		expect(voice.view?.approval).toBeUndefined()
		voice.close()
	})
	describe('a named selection at the end of speech', () => {
		const live = { speaking: 1, live: true }
		const tail = { ...live, tail: true }
		const picture = { width: 1600, height: 900 }
		const select = { kind: 'select', text: 'Calendar', at: '412,685' }
		const stamp = () => Date.now() + 2_208_988_800_000 - 10

		function selectionSession(extra?: Record<string, unknown>) {
			const { host, voice, begin, ready } = harness(true, extra)
			let seq = 0
			const send = (turn: unknown, size: typeof picture | undefined, ...updates: object[]) =>
				voice.receive({ type: 'computer.commands', batch_seq: ++seq, updates }, turn, size)
			const command = (id: string, value: unknown = select, capture = stamp()) => [
				{ ...begin(id), input_video_capture_ntp_ms: capture },
				{ ...ready(id, value), input_video_capture_ntp_ms: capture },
			]
			return { host, voice, send, command }
		}

		it.each([
			[true, true],
			[true, false],
			[false, true],
			[false, false],
		])(
			'queues a press behind a running task only without a flag (flagged: %s, placed: %s)',
			(flagged, placed) => {
				const { voice, host, send, command } = selectionSession()
				host.working.mockReturnValue(true)
				const value = {
					kind: 'select',
					text: 'Senden',
					...(placed ? { at: select.at } : {}),
					...(flagged ? { confirm: true } : {}),
				}
				send(1, picture, ...command('press', value))
				expect(host.steer).toHaveBeenCalledTimes(flagged ? 0 : 1)
				expect(host.dispatch).not.toHaveBeenCalled()
				voice.close()
			},
		)
		it('names the place of a marked press for as long as its card stands, and no other', () => {
			const { voice, send, command } = selectionSession()
			send(1, picture, ...command('press', { ...select, confirm: true }))
			expect(voice.asking).toHaveLength(1)
			voice.takeProposal(voice.view?.approval?.id ?? '', false)
			expect(voice.asking).toBeUndefined()
			voice.close()
		})

		it.each(['fresh', 'late', 'changed', 'much later'] as const)(
			'keeps a flagged press reviewable after its picture expires (%s)',
			(when) => {
				const { voice, host, send, command } = selectionSession()
				send(1, picture, ...command('press', { ...select, confirm: true }))
				const id = voice.view?.approval?.id ?? ''
				expect(id).toMatch(/^voice-proposal:/)
				expect(host.locate).toHaveBeenCalledOnce()
				// The picture lasts five seconds; the card stays until it is answered.
				const waited = { fresh: 0, late: 9_000, changed: 9_000, 'much later': 10 * 60_000 }[when]
				if (waited) vi.advanceTimersByTime(waited)
				if (when === 'changed') voice.effectObserved()
				// What the model sent has changed the screen: the card about it goes.
				expect(voice.view?.approval?.id).toBe(when === 'changed' ? undefined : id)
				const task = voice.takeProposal(id, true)
				if (when === 'fresh') {
					expect(task).toMatchObject({
						task: 'Click "Calendar".',
						point: { screenId: session },
					})
					expect(task).not.toHaveProperty('point.named')
				} else if (when === 'changed') expect(task).toBeUndefined()
				else {
					// Past its picture the spot is placed again, and the helper checks the name there.
					expect(task).toMatchObject({
						task: 'Click "Calendar".',
						point: { named: true },
					})
					expect(host.locate).toHaveBeenCalledTimes(2)
				}
				expect(voice.takeProposal(id, true)).toBeUndefined()
				expect(host.dispatch).not.toHaveBeenCalled()
				voice.close()
			},
		)

		const draft = { kind: 'draft', app: 'Notes', text: 'Hello', at: select.at }
		const draftBoundary = {
			stamp: 'a'.repeat(64),
			atEnd: true,
			boundary: 'word',
			pressed: true,
		}
		function draftSession(extra?: Record<string, unknown>) {
			const f = selectionSession(extra)
			const boundary = draftBoundary
			const focus = vi.fn().mockResolvedValue(boundary)
			const insert = vi.fn()
			f.host.prepareDraft.mockResolvedValue({
				insert,
				close: vi.fn(async () => {}),
			})
			Object.assign(f.host, { focusDraft: focus })
			return { ...f, focus, insert, boundary }
		}

		it.each([
			['draft', live],
			['prose', 1],
		] as const)(
			'waits for local quiet then verifies the field once for a complete %s',
			async (kind, first) => {
				const { voice, host, focus, send, command, boundary } = draftSession()
				const [begin, ready] = command('draft', { ...draft, kind })
				send(first, picture, begin)
				send(live, picture, ready)
				voice.receive({ type: 'computer.label.updated' }, { speaking: 1 })
				voice.speechSettled({ speaking: 1, tail: true }, picture, session)
				voice.speechSettled(1, picture, 'other')
				await vi.advanceTimersByTimeAsync(120)
				expect(host.speechBoundary).toHaveBeenCalledExactlyOnceWith('voiceBoundaryPending')
				expect(focus).not.toHaveBeenCalled()
				expect(host.dispatch).not.toHaveBeenCalled()
				voice.speechSettled(1, picture, session)
				voice.speechSettled(1, picture, session)
				await vi.advanceTimersByTimeAsync(0)
				expect(host.speechBoundary).toHaveBeenLastCalledWith('voiceBoundaryQuiet')
				expect(focus).toHaveBeenCalledExactlyOnceWith(
					'Notes',
					expect.objectContaining({ x: 412, y: 685, screenId: session }),
					expect.any(AbortSignal),
				)
				expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(
					'Type the draft in the focused text field without sending.',
					expect.objectContaining({
						draft: {
							app: 'Notes',
							text: kind === 'prose' ? ' Hello' : 'Hello',
							stamp: boundary.stamp,
						},
					}),
				)
				expect(host.steer).not.toHaveBeenCalled()
				expect(host.prepareClear).not.toHaveBeenCalled()
				voice.close()
			},
		)
		it.each([
			['pressed', true],
			['already had the keyboard', false],
		] as const)(
			'answers a refused draft task as failed only where nothing went out, else with what to look at: %s',
			async (_, pressed) => {
				const clickResult = vi.fn()
				const draftRoute = vi.fn()
				const { voice, host, focus, send, command } = draftSession({
					clickResult,
					draftRoute,
				})
				focus.mockResolvedValue({ ...draftBoundary, pressed })
				// A queued task, or a change of display or access, refuses the draft's task.
				host.dispatch.mockReturnValue(false)
				send(1, picture, ...command('draft', draft))
				await vi.advanceTimersByTimeAsync(200)
				expect(host.dispatch).toHaveBeenCalledOnce()
				const answers = clickResult.mock.calls
					.map(([result]) => result)
					.filter((result) => result.commandId === 'draft')
				if (pressed) {
					// The press went out: failed would say nothing ran, and invite the same click again.
					expect(answers).toEqual([
						{
							sessionId: session,
							commandId: 'draft',
							status: 'failed',
							code: 'execution_failed',
							output: unseen,
							reason: unseen,
						},
					])
					expect(draftRoute).not.toHaveBeenCalledWith('voiceDraftAnswered.failed')
				} else
					expect(answers).toEqual([
						{
							sessionId: session,
							commandId: 'draft',
							status: 'failed',
							code: 'execution_failed',
						},
					])
				voice.close()
			},
		)
		describe('a field the check cannot read', () => {
			const unreadable = Object.assign(new Error('no'), {
				code: 'draft_boundary_unverified',
			})
			const clicked = { status: 'sent', hwnd: 77, pid: 501 }
			const window = { hwnd: 77, pid: 501, app: 'Notes' }
			function typing(
				reply: (input: { kind: string }) => unknown = (input) =>
					input.kind === 'click' ? clicked : { status: 'sent' },
			) {
				const clickResult = vi.fn()
				const draftRoute = vi.fn()
				const f = draftSession({ clickResult, draftRoute })
				const liveInput = vi.fn(async (input: { kind: string }) => reply(input))
				Object.assign(f.host, { liveInput })
				const routes = () => draftRoute.mock.calls.map(([word]) => word)
				const answers = () =>
					clickResult.mock.calls
						.map(([result]) => result)
						.filter((result) => result.commandId === 'draft')
				return { ...f, liveInput, clickResult, draftRoute, routes, answers }
			}
			const failed = {
				sessionId: session,
				commandId: 'draft',
				status: 'failed',
				code: 'execution_failed',
			}
			/** Something may have gone out: never said to be unrun, so nothing invites it again. */
			const cut = {
				sessionId: session,
				commandId: 'draft',
				status: 'failed',
				code: 'execution_failed',
				output: unseen,
				reason: unseen,
			}
			/** The field the focus check found, with the window it is in. */
			const found = { ...draftBoundary, atEnd: false, hwnd: 77, pid: 501 }

			it('clicks the field with the virtual pointer, then types the text into the window it clicked', async () => {
				const { voice, host, focus, send, command, liveInput, clickResult, routes } = typing()
				focus.mockRejectedValue(unreadable)
				send(1, picture, ...command('draft', draft))
				await vi.advanceTimersByTimeAsync(200)
				expect(liveInput.mock.calls.map(([input]) => input)).toEqual([
					expect.objectContaining({
						kind: 'click',
						x: 412,
						y: 685,
						modifiers: [],
					}),
					expect.objectContaining({
						kind: 'text',
						text: 'Hello',
						modifiers: [],
						window,
					}),
				])
				expect(host.turnIssue).toHaveBeenCalledWith('voiceTextTyped')
				expect(host.dispatch).not.toHaveBeenCalled()
				expect(voice.view?.error).toBeUndefined()
				// The model learns the text went in, which confirms the typing command.
				expect(clickResult).toHaveBeenCalledExactlyOnceWith({
					sessionId: session,
					commandId: 'draft',
					status: 'succeeded',
					timestamp: expect.any(Number),
				})
				expect(routes()).toEqual([
					'voiceDraftFallbackClick',
					'voiceDraftClickSent',
					'voiceDraftAnswered.succeeded',
				])
				voice.close()
			})

			it('waits 80 ms after the click before the text', async () => {
				const { voice, focus, send, command, liveInput } = typing()
				focus.mockRejectedValue(unreadable)
				send(1, picture, ...command('draft', draft))
				await vi.advanceTimersByTimeAsync(0)
				expect(liveInput).toHaveBeenCalledOnce()
				await vi.advanceTimersByTimeAsync(79)
				expect(liveInput).toHaveBeenCalledOnce()
				await vi.advanceTimersByTimeAsync(1)
				expect(liveInput).toHaveBeenCalledTimes(2)
				voice.close()
			})

			it('types only the text when the field already has the keyboard but its end is unknown', async () => {
				const { voice, focus, send, command, liveInput } = typing()
				focus.mockResolvedValue({ ...found, pressed: false })
				send(1, picture, ...command('draft', { ...draft, kind: 'prose' }))
				await vi.advanceTimersByTimeAsync(200)
				// Only to the window that was checked.
				expect(liveInput.mock.calls.map(([input]) => input)).toEqual([
					expect.objectContaining({ kind: 'text', text: 'Hello', window }),
				])
				voice.close()
			})

			it('types nothing into a focused field whose window the check did not name', async () => {
				const { voice, host, focus, send, command, liveInput, answers } = typing()
				focus.mockResolvedValue({
					...draftBoundary,
					atEnd: false,
					pressed: false,
				})
				send(1, picture, ...command('draft', { ...draft, kind: 'prose' }))
				await vi.advanceTimersByTimeAsync(200)
				expect(liveInput).not.toHaveBeenCalled()
				expect(host.turnIssue).toHaveBeenCalledWith('voiceDraftClickUnbound')
				expect(answers()).toEqual([failed])
				voice.close()
			})

			it.each([
				[
					'refused',
					{ status: 'refused', cause: 'visual_input' },
					'voiceDraftClickRefused.visual_input',
				],
				[
					'refused by an unknown cause',
					{ status: 'refused', cause: 'private' },
					'voiceDraftClickRefused.other',
				],
				['uncertain', { status: 'uncertain' }, 'voiceDraftClickUncertain'],
				['sent without its window', { status: 'sent' }, 'voiceDraftClickUnbound'],
			])(
				'types nothing after a click that was %s, and never clicks again',
				async (_, reply, word) => {
					const { voice, host, focus, send, command, liveInput, routes, answers } = typing(
						() => reply,
					)
					focus.mockRejectedValue(unreadable)
					send(1, picture, ...command('draft', draft))
					await vi.advanceTimersByTimeAsync(5000)
					expect(liveInput).toHaveBeenCalledOnce()
					expect(host.turnIssue).toHaveBeenCalledWith(word)
					// Only a press that may have gone out is the person's to check.
					if (word === 'voiceDraftClickUncertain')
						expect(voice.view?.error).toMatch(/Nothing was typed/)
					else expect(voice.view?.error).toBeUndefined()
					expect(routes()).toContain(word)
					// Only a refused click certainly sent nothing; one that may have gone out is interrupted.
					if (reply.status === 'refused') {
						expect(answers()).toEqual([failed])
						expect(routes()).toContain('voiceDraftAnswered.failed')
					} else {
						expect(answers()).toEqual([cut])
						expect(routes()).toContain('voiceDraftUnanswered')
					}
					voice.close()
				},
			)

			it.each([
				['refused before the engine was asked', new LiveInputNotSent('The shared screen changed.')],
				['lost after it may have gone out', new Error('The engine connection was lost.')],
			])('answers a click that was %s as failed only when nothing went out', async (_, error) => {
				const { voice, focus, send, command, liveInput, routes, answers } = typing()
				liveInput.mockRejectedValueOnce(error)
				focus.mockRejectedValue(unreadable)
				send(1, picture, ...command('draft', draft))
				await vi.advanceTimersByTimeAsync(5000)
				expect(liveInput).toHaveBeenCalledOnce()
				const unsent = error instanceof LiveInputNotSent
				expect(answers()).toEqual(unsent ? [failed] : [cut])
				expect(routes()).toContain(
					unsent ? 'voiceDraftClickRefused.unsent' : 'voiceDraftClickUncertain',
				)
				voice.close()
			})

			it.each([
				[
					'refused',
					async () => ({ status: 'refused', cause: 'visual_owner' }),
					'voiceDraftTextRefused.visual_owner',
				],
				[
					'refused here',
					async () => Promise.reject(new LiveInputNotSent('x')),
					'voiceDraftTextRefused.unsent',
				],
				['lost', async () => Promise.reject(new Error('lost')), 'voiceTextUncertain'],
				['uncertain', async () => ({ status: 'uncertain' }), 'voiceTextUncertain'],
			])(
				'answers the draft as one to look at when its text was %s after a click that went out',
				async (_, text, word) => {
					const { voice, host, focus, send, command, liveInput, routes, answers } = typing()
					liveInput.mockImplementation(async (input: { kind: string }) =>
						input.kind === 'click' ? clicked : text(),
					)
					focus.mockRejectedValue(unreadable)
					send(1, picture, ...command('draft', draft))
					await vi.advanceTimersByTimeAsync(5000)
					expect(liveInput).toHaveBeenCalledTimes(2)
					expect(liveInput.mock.calls.filter(([input]) => input.kind === 'click')).toHaveLength(1)
					expect(host.turnIssue).toHaveBeenCalledWith(word)
					expect(answers()).toEqual([cut])
					expect(routes()).toContain('voiceDraftUnanswered')
					if (word.startsWith('voiceDraftTextRefused')) expect(routes()).toContain(word)
					voice.close()
				},
			)

			it.each([false, true])(
				'answers refused text in a focused field only when the check pressed nothing (pressed: %s)',
				async (pressed) => {
					const { voice, focus, send, command, liveInput, answers, routes } = typing(() => ({
						status: 'refused',
						cause: 'visual_secure',
					}))
					focus.mockResolvedValue({ ...found, pressed })
					send(1, picture, ...command('draft', { ...draft, kind: 'prose' }))
					await vi.advanceTimersByTimeAsync(200)
					expect(liveInput).toHaveBeenCalledOnce()
					expect(answers()).toEqual(pressed ? [cut] : [failed])
					expect(routes()).toContain('voiceDraftTextRefused.visual_secure')
					voice.close()
				},
			)

			it.each([
				['the engine names their input', 'visual_input'],
				['they are read using the computer', undefined],
			])('answers typing that stopped as theirs where %s', async (_, cause) => {
				const { voice, focus, send, command, liveInput, answers } = typing()
				liveInput.mockImplementation(async (input: { kind: string }) => {
					if (input.kind === 'click') return clicked
					if (!cause) voice.personBegan()
					return { status: 'uncertain', typed: 2, ...(cause ? { cause } : {}) }
				})
				focus.mockRejectedValue(unreadable)
				send(1, picture, ...command('draft', draft))
				await vi.advanceTimersByTimeAsync(5000)
				expect(liveInput).toHaveBeenCalledTimes(2)
				expect(answers()).toEqual([
					{
						sessionId: session,
						commandId: 'draft',
						status: 'interrupted',
						code: 'user_input',
					},
				])
				voice.close()
			})

			it('never presses again or types after a press that may have gone out', async () => {
				const { voice, host, focus, send, command, liveInput, clickResult, routes } = typing()
				focus.mockRejectedValue(
					Object.assign(new Error('no'), {
						code: 'draft_press_unconfirmed',
						check: 'focus_timeout',
					}),
				)
				send(1, picture, ...command('draft', draft))
				await vi.advanceTimersByTimeAsync(5000)
				expect(liveInput).not.toHaveBeenCalled()
				expect(clickResult).toHaveBeenCalledExactlyOnceWith(cut)
				expect(host.turnIssue).toHaveBeenCalledWith('voiceDraftPressUncertain')
				expect(routes()).toEqual([
					'voiceDraftCheck.focus_timeout',
					'voiceDraftPressUncertain',
					'voiceDraftUnanswered',
				])
				expect(voice.view?.error).toMatch(/Nothing was typed/)
				voice.close()
			})

			it('answers a window of another app as failed, and never clicks or types in its place', async () => {
				const { voice, host, focus, send, command, liveInput, routes, answers } = typing()
				focus.mockRejectedValue(
					Object.assign(new Error('no'), {
						code: 'draft_owner_mismatch',
						check: 'owner_name',
					}),
				)
				send(1, picture, ...command('draft', draft))
				await vi.advanceTimersByTimeAsync(5000)
				expect(liveInput).not.toHaveBeenCalled()
				expect(answers()).toEqual([failed])
				expect(host.turnIssue).toHaveBeenCalledWith('voiceDraftOwner')
				expect(routes()).toEqual([
					'voiceDraftCheck.owner_name',
					'voiceDraftOwner',
					'voiceDraftAnswered.failed',
				])
				expect(voice.view?.error).toBeUndefined()
				voice.close()
			})

			it.each([
				['target_changed', 'voiceDraftTarget', 'surface_changed'],
				['terminal_draft_unverified', 'voiceDraftFocusCheck', 'prompt_row'],
				['bad_request', 'voiceDraftInvalid', 'Private Words'],
			])(
				'answers a focus check that refused before any press (%s) as failed, with nothing sent',
				async (code, issue, check) => {
					const { voice, host, focus, send, command, liveInput, routes, answers } = typing()
					focus.mockRejectedValue(Object.assign(new Error('private'), { code, check }))
					send(1, picture, ...command('draft', draft))
					await vi.advanceTimersByTimeAsync(5000)
					expect(liveInput).not.toHaveBeenCalled()
					expect(host.turnIssue).toHaveBeenCalledWith(issue)
					expect(answers()).toEqual([failed])
					expect(routes()).toContain(
						`voiceDraftCheck.${check === 'Private Words' ? 'other' : check}`,
					)
					expect(routes()).toContain('voiceDraftAnswered.failed')
					expect(routes()).toContain(issue)
					expect(JSON.stringify(routes())).not.toContain('Private')
					voice.close()
				},
			)

			it.each(['Terminal', 'no Full access'])('keeps the checked path for %s', async (which) => {
				const { voice, host, focus, send, command, liveInput } = typing()
				focus.mockRejectedValue(unreadable)
				if (which === 'no Full access') Object.assign(host, { liveInput: undefined })
				send(
					1,
					picture,
					...command('draft', {
						...draft,
						app: which === 'Terminal' ? 'Terminal' : 'Notes',
					}),
				)
				voice.speechSettled(1, picture, session)
				await vi.advanceTimersByTimeAsync(200)
				expect(liveInput).not.toHaveBeenCalled()
				voice.close()
			})
		})

		it('requires a separate Terminal preview after matching quiet and never inserts on its own', async () => {
			const { voice, host, focus, send, command, insert, boundary } = draftSession()
			send(live, picture, ...command('draft', { ...draft, app: 'Terminal' }))
			expect(focus).not.toHaveBeenCalled()
			voice.speechSettled(1, picture, session)
			await vi.advanceTimersByTimeAsync(0)
			expect(host.prepareDraft).toHaveBeenCalledExactlyOnceWith(
				'Hello',
				expect.objectContaining({ screenId: session }),
				expect.any(AbortSignal),
				boundary.stamp,
				true,
			)
			expect(voice.view?.approval?.provider?.allow).toBe('Insert draft')
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(insert).not.toHaveBeenCalled()
			voice.close()
		})
		it.each([
			['on its own', false, { status: 'failed', code: 'execution_failed', output: unseen }],
			['after Escape', true, { status: 'interrupted', code: 'user_input' }],
		] as const)(
			'answers an insert that could not be confirmed %s by whether the person stopped it',
			async (_, pressed, answered) => {
				const clickResult = vi.fn()
				const { voice, send, command, insert } = draftSession({ clickResult })
				insert.mockImplementation(async () => {
					if (pressed) voice.escapePressed(false)
					return false
				})
				send(live, picture, ...command('draft', { ...draft, app: 'Terminal' }))
				voice.speechSettled(1, picture, session)
				await vi.advanceTimersByTimeAsync(0)
				voice.takeProposal(voice.view?.approval?.id ?? '', true)
				await vi.advanceTimersByTimeAsync(200)
				expect(insert).toHaveBeenCalledOnce()
				expect(
					clickResult.mock.calls
						.map(([result]) => result)
						.filter((result) => result.commandId === 'draft'),
				).toEqual([expect.objectContaining(answered)])
				voice.close()
			},
		)
		it.each([
			'timeout',
			'expired capture',
			'gap',
			'effect',
			'cancel',
			'new command',
			'new turn',
			'resized',
			'no size',
			'access',
			'busy',
			'target',
			'stop',
			'review',
			'closed',
		])(
			'discards a pending draft on %s and never releases it on a late quiet reading',
			async (reason) => {
				const { voice, host, focus, send, command } = draftSession()
				send(
					live,
					picture,
					...command('draft', draft, reason === 'expired capture' ? stamp() - 4900 : stamp()),
				)
				expect(host.speechBoundary).toHaveBeenCalledExactlyOnceWith('voiceBoundaryPending')
				if (reason === 'timeout') vi.advanceTimersByTime(COMMAND_SETTLE_MS)
				if (reason === 'expired capture') vi.advanceTimersByTime(100)
				if (reason === 'timeout' || reason === 'expired capture')
					expect(host.turnIssue).toHaveBeenCalledExactlyOnceWith('voiceBoundaryExpired')
				if (reason === 'gap') voice.pictureGap(session)
				if (reason === 'effect') voice.effectObserved()
				if (reason === 'cancel')
					voice.receive({
						type: 'computer.command.cancelled',
						command_id: 'draft',
					})
				if (reason === 'new command')
					send(2, picture, ...command('next', { kind: 'reply', text: 'Okay' }))
				if (reason === 'new turn') voice.speechSettled(2, picture, session)
				if (reason === 'resized') voice.speechSettled(1, { ...picture, width: 1200 }, session)
				if (reason === 'no size') voice.speechSettled(1, undefined, session)
				if (reason === 'access') host.direct = false
				if (reason === 'busy') host.working.mockReturnValue(true)
				if (reason === 'target') Object.assign(host, { targetIssue: () => 'Changed' })
				if (reason === 'stop') voice.skip()
				if (reason === 'review') voice.receive({ type: 'computer.label.updated' }, 1, picture, true)
				if (reason === 'closed') voice.close()
				voice.speechSettled(1, picture, session)
				host.direct = true
				host.working.mockReturnValue(false)
				voice.speechSettled(1, picture, session)
				await vi.advanceTimersByTimeAsync(10)
				send(1, picture, ...command('replay', draft))
				await vi.advanceTimersByTimeAsync(0)
				expect(focus).not.toHaveBeenCalled()
				expect(host.dispatch).not.toHaveBeenCalled()
				expect(host.prepareDraft).not.toHaveBeenCalled()
				expect(host.steer).not.toHaveBeenCalled()
				voice.close()
			},
		)
		it('aborts a delayed field check when a new command starts during handoff', async () => {
			const { voice, host, focus, send, command } = draftSession()
			send(live, picture, ...command('draft', draft))
			voice.speechSettled(1, picture, session)
			const signal = focus.mock.calls[0]?.[2] as AbortSignal
			expect(signal.aborted).toBe(false)
			send(2, picture, ...command('answer', { kind: 'reply', text: 'Okay' }))
			expect(signal.aborted).toBe(true)
			await vi.advanceTimersByTimeAsync(0)
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(voice.view?.result).toBe('Okay')
			voice.close()
		})
		it.each([
			'weak start',
			'weak finish',
			'changed turn',
			'no size',
			'busy at begin',
			'clear',
			'submit',
		])('does not hold a draft for %s', async (mode) => {
			const { voice, host, focus, send, command } = draftSession()
			const payload =
				mode === 'clear'
					? { kind: 'clearDraft', app: 'Notes', at: draft.at }
					: mode === 'submit'
						? { kind: 'task', text: 'Press Enter.' }
						: draft
			const [begin, ready] = command('draft', payload)
			host.working.mockReturnValue(mode === 'busy at begin')
			send(
				mode === 'weak start' ? { speaking: 1 } : live,
				mode === 'no size' ? undefined : picture,
				begin,
			)
			host.working.mockReturnValue(false)
			send(
				mode === 'weak finish'
					? { speaking: 1 }
					: mode === 'changed turn'
						? { ...live, speaking: 2 }
						: live,
				picture,
				ready,
			)
			voice.speechSettled(1, picture, session)
			await vi.advanceTimersByTimeAsync(0)
			expect(host.speechBoundary).not.toHaveBeenCalled()
			expect(focus).not.toHaveBeenCalled()
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.prepareClear).not.toHaveBeenCalled()
			voice.close()
		})

		it('rechecks the original point when the microphone settles after ready', () => {
			const { host, voice, send, command } = selectionSession()
			const [begin, ready] = command('calendar')
			send(live, picture, begin)
			voice.receive({ type: 'computer.label.updated' }, { speaking: 1 })
			send(live, picture, ready)
			voice.receive({ type: 'computer.label.updated' })
			vi.advanceTimersByTime(100)
			expect(host.dispatch).not.toHaveBeenCalled()
			voice.speechSettled(1, picture, session)
			voice.speechSettled(1, picture, session)
			expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(
				'Click "Calendar".',
				expect.objectContaining({ screenId: session, x: 412, y: 685 }),
			)
			expect(host.liveSelection).not.toHaveBeenCalled()
			expect(host.speechBoundary).toHaveBeenLastCalledWith('voiceBoundaryQuiet')
			voice.close()
		})
		it.each([
			[{ speaking: 1, tail: true }, true],
			[{ speaking: 1 }, false],
			[{ speaking: 1, tail: false }, false],
			[{ speaking: 2, tail: true }, false],
			[{ speaking: 1, live: true, tail: true }, false],
		] as const)(
			'requires the measured drop on the same turn for one selection (%#)',
			(drop, allowed) => {
				const { host, voice, send, command } = selectionSession()
				send(live, picture, ...command('calendar'))
				voice.speechSettled(drop, picture, session)
				voice.speechSettled(1, picture, session)
				expect(host.dispatch).toHaveBeenCalledTimes(allowed ? 1 : 0)
				if (allowed) expect(host.liveSelection).toHaveBeenCalledOnce()
				voice.close()
			},
		)
		it.each([
			'same',
			'tail',
			'different capture',
			'different size',
			'different turn',
			'no size',
			'gap',
		])('binds a route begun during speech to quiet on the same frame (%s)', (reason) => {
			const { host, voice, send, command } = selectionSession()
			const text = 'Launch Studio then click "People" then click "Ada".'
			const [begin, ready] = command('route', { kind: 'task', text })
			send(live, picture, begin)
			if (reason === 'gap') voice.pictureGap(session)
			if (reason === 'different capture') ready.input_video_capture_ntp_ms++
			const turn = reason === 'tail' ? tail : reason === 'different turn' ? 2 : 1
			const size = reason === 'different size' ? { ...picture, width: 1408 } : picture
			send(turn, reason === 'no size' ? undefined : size, ready)
			voice.speechSettled(1, picture, session)
			if (reason === 'same') expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(text)
			else expect(host.dispatch).not.toHaveBeenCalled()
			voice.close()
		})

		it('uses the latest complete named route instead of a superseded launch', () => {
			const { host, voice, send, command } = selectionSession()
			send(live, picture, ...command('early', { kind: 'task', text: 'Launch Studio.' }))
			vi.advanceTimersByTime(100)
			const text = 'Launch Studio then click "People" then click "Ada".'
			const [begin, ready] = command('route', { kind: 'task', text })
			send(live, picture, begin)
			send(live, picture, ready)
			voice.speechSettled({ speaking: 1, tail: true }, picture, session)
			expect(host.dispatch).not.toHaveBeenCalled()
			voice.speechSettled(1, picture, session)
			expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(text)
			expect(host.liveLaunch).not.toHaveBeenCalled()
			voice.close()
		})

		it.each(['Weiter', 'Kaydet', '送信', 'Delete'])(
			'reviews a flagged click or route that ends in speech and runs an unflagged one (%s)',
			(name) => {
				const route = {
					kind: 'navigate',
					start: 'launch',
					app: 'Studio',
					steps: ['Ada', name],
				}
				for (const value of [route, { ...select, text: name }])
					for (const confirm of [false, true]) {
						const { host, voice, send, command } = selectionSession()
						send(live, picture, ...command('goal', { ...value, confirm }))
						expect(host.dispatch).not.toHaveBeenCalled()
						voice.speechSettled(1, picture, session)
						expect(host.dispatch).toHaveBeenCalledTimes(confirm ? 0 : 1)
						if (confirm) expect(voice.view?.approval?.detail).toContain(`"${name}".`)
						else expect(voice.view?.approval).toBeUndefined()
						voice.close()
					}
			},
		)
		it('reviews a flagged sequence with all of its points and labels', () => {
			const { host, voice, send, command } = selectionSession()
			const steps = [
				{ text: 'Entwürfe', at: '100,100' },
				{ text: 'Löschen', at: '200,200', confirm: true },
			]
			send(1, picture, ...command('steps', { kind: 'sequence', steps }))
			const approval = voice.view?.approval
			expect(approval?.detail).toBe(
				'Click "Entwürfe". Click "Löschen".\nIt may send, delete or pay.',
			)
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(voice.takeProposal(approval?.id ?? '', true)).toMatchObject({
				task: 'Click "Entwürfe".\nClick "Löschen".',
				point: { x: 100, y: 100, following: [{ x: 200, y: 200 }] },
			})
			expect(host.dispatch).not.toHaveBeenCalled()
			voice.close()
		})

		it.each([
			{ kind: 'task', text: 'Press Enter.' },
			{ kind: 'draft', app: 'Notes', text: 'Hello', at: select.at },
			{ kind: 'select', text: 'Calendar' },
			{ ...select, text: '1' },
		])('a local quiet reading cannot promote a blocked $kind command ($#)', (value) => {
			const { host, voice, send, command } = selectionSession()
			send(live, picture, ...command('blocked', value))
			voice.speechSettled(1, picture, session)
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.prepareDraft).not.toHaveBeenCalled()
			expect(voice.view?.approval).toBeUndefined()
			voice.close()
		})

		it.each(['gap', 'effect', 'expired', 'lost picture', 'resized', 'changed point'])(
			'does not release a live selection with %s',
			(reason) => {
				const { host, voice, send, command } = selectionSession()
				let current = true
				host.locate.mockImplementation((at, expiresAt) => ({
					...at,
					screenId: session,
					expiresAt,
					current: () => current,
				}))
				const time = reason === 'expired' ? stamp() - 4900 : stamp()
				send(live, picture, ...command('calendar', select, time))
				if (reason === 'gap') voice.pictureGap(session)
				if (reason === 'effect') voice.effectObserved()
				if (reason === 'changed point') current = false
				vi.advanceTimersByTime(100)
				const size = reason === 'resized' ? { ...picture, width: 1200 } : picture
				voice.speechSettled(1, reason === 'lost picture' ? undefined : size, session)
				voice.speechSettled(1, picture, session)
				expect(host.dispatch).not.toHaveBeenCalled()
				voice.close()
			},
		)

		it.each([
			['live to tail', live, tail],
			['settled to tail', 1, tail],
			['live to settled', live, 1],
		] as const)('dispatches once at ready on one frame (%s)', (_, first, last) => {
			const { host, voice, send, command } = selectionSession()
			const [begin, ready] = command('calendar')
			send(first, picture, begin)
			expect(host.dispatch).not.toHaveBeenCalled()
			send(last, { ...picture }, ready)
			expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(
				'Click "Calendar".',
				expect.objectContaining({
					screenId: session,
					x: 412,
					y: 685,
					expiresAt: Date.now() + 4990,
				}),
			)
			vi.advanceTimersByTime(100)
			send(tail, picture, ...command('again'))
			vi.advanceTimersByTime(100)
			send(1, picture, ...command('settled'))
			vi.advanceTimersByTime(6000)
			expect(host.dispatch).toHaveBeenCalledOnce()
			expect(host.steer).not.toHaveBeenCalled()
			expect(host.failed).not.toHaveBeenCalled()
			voice.close()
		})

		it.each([
			['the next request', 2],
			['no utterance yet', undefined],
		])('keeps a selection begun on a finished request when it ends on %s', (_, turn) => {
			const { host, voice, send, command } = selectionSession()
			const [begin, ready] = command('calendar')
			send(1, picture, begin)
			send(turn, picture, ready)
			expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(
				'Click "Calendar".',
				expect.objectContaining({ screenId: session, x: 412, y: 685 }),
			)
			// The request it came from is spent: the same click under a new ID does not run again on it.
			vi.advanceTimersByTime(100)
			send(1, picture, ...command('again'))
			expect(host.dispatch).toHaveBeenCalledOnce()
			voice.close()
		})

		it.each(['gap', 'effect', 'resized', 'changed point', 'expired', 'spent request'])(
			'does not keep a selection begun on a finished request after %s',
			(reason) => {
				const { host, voice, send, command } = selectionSession()
				let current = true
				host.locate.mockImplementation((at, expiresAt) => ({
					...at,
					screenId: session,
					expiresAt,
					current: () => current,
				}))
				if (reason === 'spent request')
					send(1, picture, ...command('answer', { kind: 'reply', text: 'Okay' }))
				vi.advanceTimersByTime(100)
				const [begin, ready] = command('calendar')
				send(1, picture, begin)
				if (reason === 'gap') voice.pictureGap(session)
				if (reason === 'effect') voice.effectObserved()
				if (reason === 'changed point') current = false
				if (reason === 'expired') vi.advanceTimersByTime(6000)
				send(2, reason === 'resized' ? { ...picture, width: 1200 } : picture, ready)
				expect(host.dispatch).not.toHaveBeenCalled()
				voice.close()
			},
		)

		it('cannot use the residual audio of an answered question to make a selection', () => {
			const { host, voice, send, command } = selectionSession()
			send(tail, picture, ...command('answer', { kind: 'reply', text: 'Calendar is visible.' }))
			vi.advanceTimersByTime(180)
			send(tail, picture, ...command('stale'))
			vi.advanceTimersByTime(100)
			send(1, picture, ...command('late'))
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.completed).toHaveBeenCalledExactlyOnceWith('Calendar is visible.')
			voice.close()
		})

		it('drops a premature app name and admits the complete named route once over quieter background audio', () => {
			const { host, voice, send, command } = selectionSession()
			send(live, picture, ...command('early', { kind: 'task', text: 'Launch Studio.' }))
			expect(host.dispatch).not.toHaveBeenCalled()
			vi.advanceTimersByTime(200)
			const text = 'Launch Studio then click "People" then click "Ada".'
			send(tail, picture, ...command('goal', { kind: 'task', text }))
			expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(text)
			vi.advanceTimersByTime(200)
			send(1, picture, ...command('repeat', { kind: 'task', text }))
			expect(host.dispatch).toHaveBeenCalledOnce()
			expect(host.liveLaunch).not.toHaveBeenCalled()
			voice.close()
		})

		it.each([
			'early',
			'speech resumes',
			'expired',
			'interrupted',
			'different picture',
			'gap',
			'general',
			'no initial picture',
			'stale size',
			'turn changed',
		])('does not use a drop for a navigation goal after %s', (reason) => {
			const { host, voice, send, command } = selectionSession()
			const text =
				reason === 'general'
					? 'Click first and then the button.'
					: 'Launch Studio then click "People" then click "Ada".'
			const [begin, ready] = command('goal', { kind: 'task', text })
			send(
				reason === 'early' ? live : tail,
				reason === 'no initial picture' ? undefined : picture,
				begin,
			)
			if (reason === 'gap') voice.pictureGap(session)
			if (reason === 'interrupted') voice.receive({ type: 'computer.input.nack' })
			if (reason === 'expired') vi.advanceTimersByTime(6000)
			if (reason === 'different picture') ready.input_video_capture_ntp_ms++
			send(
				reason === 'speech resumes'
					? live
					: reason === 'turn changed'
						? { ...tail, speaking: 2 }
						: tail,
				reason === 'stale size' ? { ...picture, width: 1200 } : picture,
				ready,
			)
			vi.advanceTimersByTime(6000)
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.steer).not.toHaveBeenCalled()
			voice.close()
		})

		it('requires a new utterance and a newer picture after an app launch', () => {
			const { host, voice, send, command } = selectionSession()
			send(tail, picture, ...command('launch', { kind: 'task', text: 'Launch Work Chat.' }))
			expect(host.dispatch).toHaveBeenCalledExactlyOnceWith('Launch Work Chat.')
			const previous = stamp()
			voice.effectObserved()
			vi.advanceTimersByTime(100)
			send(tail, picture, ...command('spent'))
			send({ ...tail, speaking: 2 }, picture, ...command('old-picture', select, previous))
			expect(host.dispatch).toHaveBeenCalledOnce()
			vi.advanceTimersByTime(100)
			send({ ...tail, speaking: 3 }, picture, ...command('fresh'))
			expect(host.dispatch).toHaveBeenCalledTimes(2)
			expect(host.dispatch).toHaveBeenLastCalledWith(
				'Click "Calendar".',
				expect.objectContaining({ screenId: session, x: 412, y: 685 }),
			)
			expect(host.liveLaunch).toHaveBeenCalledOnce()
			expect(host.failed).not.toHaveBeenCalled()
			voice.close()
		})

		it.each([true, false])(
			'only accepts a fresh turn after recovery (initial picture %s)',
			(measured) => {
				const { host, voice, send, command } = selectionSession()
				const [begin, ready] = command('interrupted')
				send(live, measured ? picture : undefined, begin)
				voice.pictureGap(session)
				vi.advanceTimersByTime(100)
				send(tail, picture, ready)
				expect(host.issue).toHaveBeenCalledWith('screenFrameRetired')
				send(tail, picture, ...command('renamed'))
				vi.advanceTimersByTime(100)
				send(1, picture, ...command('renamed-settled'))
				expect(host.dispatch).not.toHaveBeenCalled()
				vi.advanceTimersByTime(100)
				const [start, finish] = command('fresh')
				send({ ...live, speaking: 2 }, picture, start)
				expect(host.dispatch).not.toHaveBeenCalled()
				send({ ...tail, speaking: 2 }, { ...picture }, finish)
				expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(
					'Click "Calendar".',
					expect.objectContaining({ screenId: session, x: 412, y: 685 }),
				)
				vi.advanceTimersByTime(100)
				send(2, picture, ...command('repeated'))
				expect(host.dispatch).toHaveBeenCalledOnce()
				expect(host.steer).not.toHaveBeenCalled()
				expect(host.failed).not.toHaveBeenCalled()
				voice.close()
			},
		)

		it.each([
			'no initial picture',
			'no final picture',
			'changed size',
			'pre-gap picture',
			'changed turn',
			'strong speech without a tail',
		])('rejects a post-gap selection with %s', (reason) => {
			const { host, voice, send, command } = selectionSession()
			const previous = stamp()
			voice.pictureGap(session)
			vi.advanceTimersByTime(100)
			const [begin, ready] = command(
				'calendar',
				select,
				reason === 'pre-gap picture' ? previous : stamp(),
			)
			send(live, reason === 'no initial picture' ? undefined : picture, begin)
			const size = reason === 'changed size' ? { ...picture, width: 1599 } : picture
			const turn = reason === 'changed turn' ? { ...tail, speaking: 2 } : tail
			send(
				reason === 'strong speech without a tail' ? live : turn,
				reason === 'no final picture' ? undefined : size,
				ready,
			)
			if (reason === 'strong speech without a tail')
				expect(host.turnIssue.mock.calls).toEqual([['voicePictureGap']])
			else expect(host.turnIssue).toHaveBeenCalledWith('voiceIntentFrame')
			vi.advanceTimersByTime(6000)
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.steer).not.toHaveBeenCalled()
			expect(host.failed).not.toHaveBeenCalled()
			voice.close()
		})

		it.each([
			['quiet', 0],
			['still speaking', 1],
		] as const)(
			'answers a selection on a current picture with no local turn as failed while %s',
			(_, speaking) => {
				const clickResult = vi.fn()
				const { host, voice, send, command } = selectionSession({
					clickResult,
				})
				voice.pictureGap(session)
				vi.advanceTimersByTime(100)
				// The picture is measured and current; only no turn of the microphone is bound to it.
				send(speaking ? { speaking } : undefined, picture, ...command('calendar'))
				expect(host.turnIssue).toHaveBeenCalledWith('voiceIntentTurn')
				expect(host.turnIssue).not.toHaveBeenCalledWith('voiceIntentFrame')
				expect(host.issue).toHaveBeenCalledWith('screenFrameNoTurn')
				expect(voice.view?.error).toBeUndefined()
				if (speaking) {
					expect(clickResult).not.toHaveBeenCalled()
					voice.speechSettled(1, undefined, session)
				}
				// Nothing ran, and the picture was current: failed, with no clock and no words.
				expect(clickResult).toHaveBeenCalledExactlyOnceWith({
					sessionId: session,
					commandId: 'calendar',
					status: 'failed',
					code: 'execution_failed',
				})
				expect(host.turnIssue).toHaveBeenCalledWith('voiceTextRefused')
				expect(host.dispatch).not.toHaveBeenCalled()
				voice.close()
			},
		)

		it('answers a selection on a stale picture as skipped, and puts nothing on the bar', () => {
			const clickResult = vi.fn()
			const { host, voice, send, command } = selectionSession({ clickResult })
			const previous = stamp()
			voice.pictureGap(session)
			vi.advanceTimersByTime(100)
			send(1, picture, ...command('calendar', select, previous))
			expect(host.turnIssue).toHaveBeenCalledWith('voiceIntentFrame')
			expect(voice.view?.error).toBeUndefined()
			expect(clickResult).toHaveBeenCalledExactlyOnceWith({
				sessionId: session,
				commandId: 'calendar',
				status: 'skipped',
				code: 'stale_context',
			})
			voice.close()
		})

		it('answers each command once, whichever path answers it', () => {
			const clickResult = vi.fn()
			const { voice } = selectionSession({ clickResult })
			const command = { sessionId: session, commandId: 'once' }
			const inner = voice as unknown as {
				answerCommand(command: object, status: string): void
				skipCommand(id: string, answer?: string): void
				answerNative(id: string, status: string, code?: string): boolean
			}
			inner.answerCommand(command, 'failed')
			inner.skipCommand('once')
			inner.skipCommand('once', 'failed')
			inner.answerNative('once', 'succeeded')
			inner.answerCommand(command, 'succeeded')
			expect(clickResult).toHaveBeenCalledOnce()
			voice.close()
		})

		it.each([
			['weak begin', { speaking: 1 }, tail],
			['weak ready', live, { speaking: 1 }],
			['ongoing speech', live, live],
			['another speech turn', live, { ...tail, speaking: 2 }],
			['another settled turn', live, 2],
			['unbound begin', undefined, tail],
			['unbound ready', live, undefined],
		] as const)('does not defer a selection after %s', (_, first, last) => {
			const { host, voice, send, command } = selectionSession()
			const [begin, ready] = command('calendar')
			send(first, picture, begin)
			send(last, picture, ready)
			voice.receive({ type: 'computer.inspect.started' }, 1, picture)
			vi.advanceTimersByTime(6000)
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.steer).not.toHaveBeenCalled()
			expect(host.failed).not.toHaveBeenCalled()
			voice.close()
		})

		it.each([
			'no initial picture',
			'no final picture',
			'different size',
			'different capture',
			'expired capture',
			'gap',
			'interruption',
			'busy at begin',
			'unsupported host',
		])('does not hand off the selection after %s', (reason) => {
			const { host, voice, send, command } = selectionSession()
			const [begin, ready] = command('calendar')
			if (reason === 'unsupported host') host.allowLiveNavigation = false
			if (reason === 'busy at begin') host.working.mockReturnValue(true)
			send(live, reason === 'no initial picture' ? undefined : picture, begin)
			host.working.mockReturnValue(false)
			if (reason === 'gap') voice.pictureGap(session)
			if (reason === 'interruption') voice.receive({ type: 'computer.input.nack' })
			if (reason === 'expired capture') vi.advanceTimersByTime(5000)
			if (reason === 'different capture') ready.input_video_capture_ntp_ms++
			const size = reason === 'different size' ? { ...picture, height: 901 } : picture
			send(tail, reason === 'no final picture' ? undefined : size, ready)
			vi.advanceTimersByTime(6000)
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.steer).not.toHaveBeenCalled()
			expect(host.failed).not.toHaveBeenCalled()
			voice.close()
		})

		it.each([
			{ ...select, text: '24' },
			{ kind: 'select', text: 'Calendar' },
			{ kind: 'task', text: 'Click "Calendar".' },
			{ kind: 'draft', app: 'Notes', text: 'Calendar', at: select.at },
			{
				kind: 'sequence',
				steps: [
					{ text: 'Calendar', at: select.at },
					{ text: 'New', at: '100,120' },
				],
			},
		])('keeps $kind outside the single named selection path ($#)', (value) => {
			const { host, voice, send, command } = selectionSession()
			send(tail, picture, ...command('other', value))
			voice.speechSettled(1, picture, session)
			vi.advanceTimersByTime(6000)
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.steer).not.toHaveBeenCalled()
			expect(host.prepareDraft).not.toHaveBeenCalled()
			expect(voice.view?.approval).toBeUndefined()
			expect(host.failed).not.toHaveBeenCalled()
			voice.close()
		})
	})
	it.each([
		'weak start',
		'stale end',
		'new speech',
		'timeout',
		'gap',
		'blocked',
		'unsupported',
		'busy',
		'review',
		'failed target',
	])('cannot start a live launch after %s', (reason) => {
		const { host, voice, receive, begin, ready } = harness()
		const live = { speaking: 1, live: true }
		const weak = { speaking: 1 }
		if (reason === 'unsupported') host.allowLiveNavigation = false
		if (reason === 'busy') host.working.mockReturnValue(true)
		receive(reason === 'weak start' ? weak : live, begin('a'))
		host.working.mockReturnValue(false)
		if (reason === 'gap') voice.pictureGap(session)
		if (reason === 'blocked') host.available.mockReturnValue(false)
		if (reason === 'timeout') vi.advanceTimersByTime(5100)
		if (reason === 'failed target') Object.assign(host, { targetIssue: () => 'Display changed' })
		const turn =
			reason === 'new speech' ? { speaking: 2, live: true } : reason === 'stale end' ? weak : live
		voice.receive(
			{
				type: 'computer.commands',
				batch_seq: 2,
				updates: [ready('a', { kind: 'task', text: 'Launch Work Chat.' })],
			},
			turn,
			undefined,
			reason === 'review',
		)
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(host.liveLaunch).not.toHaveBeenCalled()
		expect(host.steer).not.toHaveBeenCalled()
		voice.close()
	})
	it.each([
		'Launch Work Chat then click "Ada".',
		'Open Notes.',
		'Type "Launch Notes." in Chat.',
		'Launch Notes. Send.',
		'Launch One Two Three Four Five.',
		'Launch Notes',
		'Press Enter.',
	])('never admits a different kind of task during speech: %s', (text) => {
		const { host, voice, push } = harness()
		push({ speaking: 1, live: true }, { kind: 'task', text })
		voice.speechSettled(1, undefined, session)
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(host.liveLaunch).not.toHaveBeenCalled()
		voice.close()
	})
	it.each([
		'Launch Red and Blue.',
		'Launch Keep in Touch.',
		'Launch Ses ve Müzik.',
		'Launch Musik und Mehr.',
		'Launch カレンダー.',
		'Launch कैलेंडर.',
	])('takes everything after Launch as one app name in any language: %s', (text) => {
		const { host, voice, push } = harness()
		push({ speaking: 1, live: true }, { kind: 'task', text })
		expect(host.dispatch).not.toHaveBeenCalled()
		voice.speechSettled(1, undefined, session)
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(text)
		voice.close()
	})
	const route = { kind: 'navigate', app: 'Mail', confirm: true }
	const flagged = [
		['a launch route', { ...route, start: 'launch', steps: ['Entwürfe', 'Löschen'] }],
		['a one-step route', { ...route, start: 'launch', steps: ['送信'] }],
		['a route in the open app', { ...route, start: 'foreground', steps: ['Taslaklar', 'Sil'] }],
		['an unplaced click', { kind: 'select', text: 'Envoyer', confirm: true }],
		['a click sent as a task', { kind: 'task', text: 'Click "Gönder" in "Mail".', confirm: true }],
		['a task in words', { kind: 'task', text: 'Antworte Ada: bis morgen.', confirm: true }],
	] as const
	it.each(flagged)(
		'asks before %s that the peer flagged, and runs nothing by itself',
		(_, value) => {
			for (const choice of [true, false]) {
				const { host, voice, push } = harness()
				push(1, value)
				const approval = voice.view?.approval
				expect(approval).toMatchObject({
					title: 'Run this task?',
					once: false,
				})
				const [line, why, ...more] = approval?.detail?.split('\n') ?? []
				expect(why).toBe('It may send, delete or pay.')
				expect(more).toEqual([])
				expect(host.dispatch).not.toHaveBeenCalled()
				const task = voice.takeProposal(approval?.id ?? '', choice)
				// What runs is what the card said, without the line that says why it asked.
				expect(task).toBe(choice ? line : undefined)
				expect(voice.takeProposal(approval?.id ?? '', true)).toBeUndefined()
				push(1, value)
				expect(voice.view?.approval).toBeUndefined()
				expect(host.dispatch).not.toHaveBeenCalled()
				expect(host.steer).not.toHaveBeenCalled()
				voice.close()
			}
		},
	)
	it.each([
		...flagged,
		['a correction', { kind: 'correct', text: 'Click "Gönder".', confirm: true }] as const,
	])('never queues %s that the peer flagged behind running work', (_, value) => {
		const { host, voice, push } = harness()
		host.available.mockReturnValue(false)
		host.working.mockReturnValue(true)
		push(1, value)
		expect(host.steer).not.toHaveBeenCalled()
		expect(host.dispatch).not.toHaveBeenCalled()
		// Only a correction stops the running work. Nothing starts in its place.
		expect(host.interrupt).toHaveBeenCalledTimes(value.kind === 'correct' ? 1 : 0)
		expect(host.issue).toHaveBeenCalledExactlyOnceWith('screenTaskBlocked')
		expect(voice.voiceNote).toBeUndefined()
		voice.close()
	})
	it('keeps one card per step where the session reviews every action', () => {
		const { host, voice, push } = harness(false)
		push(1, flagged[0][1])
		expect(voice.view).toBeUndefined()
		push(2, flagged[1][1])
		expect(voice.view?.approval?.detail).toBe(
			'Launch Mail then click "送信".\nIt may send, delete or pay.',
		)
		expect(host.dispatch).not.toHaveBeenCalled()
		voice.close()
	})
	it('records repeated speech overlap silently without retaining or later replaying the blocked actions', () => {
		const { host, voice, push } = harness()
		const task = { kind: 'task', text: 'Open Work Chat.' }
		push({ speaking: 1 }, task)
		vi.advanceTimersByTime(200)
		push({ speaking: 1 }, task)
		expect(voice.view).toBeUndefined()
		vi.advanceTimersByTime(9680)
		push({ speaking: 2 }, task)
		expect(voice.view).toBeUndefined()
		expect(host.blockedAction.mock.calls.flat()).toEqual(Array(3).fill('voiceBlockedTask'))
		expect(host.turnIssue.mock.calls.flat()).toEqual(Array(3).fill('voiceTurnSpeaking'))
		vi.advanceTimersByTime(3200)
		expect(voice.view).toBeUndefined()
		expect(host.dispatch).not.toHaveBeenCalled()
		push(3, { kind: 'task', text: 'Open Notes.' })
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith('Open Notes.')
		voice.close()
	})
	it('keeps a real answer through repeated speculative actions', () => {
		const { host, voice, push } = harness()
		const task = { kind: 'task', text: 'Open Work Chat.' }
		push({ speaking: 1 }, task)
		vi.advanceTimersByTime(1800)
		push(1, { kind: 'reply', text: 'I can see the Dock.' })
		const previous = voice.view
		expect(previous?.result).toBe('I can see the Dock.')
		push({ speaking: 2 }, task)
		expect(voice.view).toBe(previous)
		vi.advanceTimersByTime(31_000)
		push({ speaking: 3 }, task)
		expect(voice.view).toBe(previous)
		expect(host.dispatch).not.toHaveBeenCalled()
		voice.close()
	})
	it('waits for a complete spoken shortcut and discards speculative input without a repeat prompt', () => {
		const { host, voice, push } = harness()
		push({ speaking: 1 }, { kind: 'task', text: 'Press Ctrl+U in the Work Chat app.' })
		expect(host.turnIssue).toHaveBeenCalledExactlyOnceWith('voiceTurnSpeaking')
		expect(voice.view).toBeUndefined()
		push({ speaking: 1 }, { kind: 'unrecognized', text: 'unfinished' })
		vi.advanceTimersByTime(4000)
		expect(voice.view).toBeUndefined()
		expect(host.dispatch).not.toHaveBeenCalled()
		const final = 'Press Cmd+F in the Work Chat app.'
		push(1, { kind: 'task', text: final })
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(final)
		expect(host.completed).not.toHaveBeenCalled()
		voice.close()
	})
	it('keeps the next answer after a task on no turn', () => {
		const { host, voice, receive, begin, ready, push } = harness()
		push(0, { kind: 'task', text: 'Open Notes.' })
		expect(voice.view).toBeUndefined()
		vi.advanceTimersByTime(100)
		receive(2, begin('next'))
		expect(voice.view).toBeUndefined()
		receive(2, ready('next', { kind: 'reply', text: 'New answer.' }))
		vi.advanceTimersByTime(3200)
		expect(voice.view?.result).toBe('New answer.')
		expect(host.dispatch).not.toHaveBeenCalled()
		voice.close()
	})
	it('distinguishes a missing, early, interrupted or spent turn without replaying a command', () => {
		const { host, voice, receive, push, begin, ready } = harness()
		const task = { kind: 'task', text: 'Open TextEdit.' }
		push(0, task)
		push({ speaking: 1 }, task)
		receive({ speaking: 1 }, begin('early'))
		receive(1, ready('early', task))
		expect(voice.view).toBeUndefined()
		receive(1, begin('late'))
		receive(2, ready('late', task))
		expect(voice.view).toBeUndefined()
		expect(host.dispatch).not.toHaveBeenCalled()
		push(2, task)
		push(2, task)
		expect(voice.view).toBeUndefined()
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(task.text)
		expect(host.turnIssue.mock.calls.flat()).toEqual([
			'voiceTurnUnbound',
			'voiceTurnSpeaking',
			'voiceTurnEarly',
			'voiceTurnChanged',
			'voiceTurnConsumed',
		])
		voice.close()
	})
	const earlyDraft = {
		kind: 'task',
		text: 'Type " merhaba" immediately after "selam" in Editor, preserving the existing text.',
	}
	const finalDraft = {
		kind: 'correct',
		text: 'Type " merhaba" immediately after "selam" in the message field of Editor, preserving the existing text. Do not send the message.',
	}
	it('only dispatches a matching complete unsent edit once after the speaker finishes', () => {
		vi.useFakeTimers()
		try {
			const { host, push } = harness()
			push({ speaking: 5 }, earlyDraft)
			expect(host.dispatch).not.toHaveBeenCalled()
			vi.advanceTimersByTime(2529)
			push(5, finalDraft)
			push(5, finalDraft)
			expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(finalDraft.text)
		} finally {
			vi.useRealTimers()
		}
	})
	it.each([
		'another turn',
		'app',
		'literal',
		'submit',
		'interrupted',
		'picture gap',
		'expired',
		'no preview',
	])('cannot promote a correction after %s', (reason) => {
		vi.useFakeTimers()
		try {
			const { host, push, voice } = harness()
			if (reason !== 'no preview') push({ speaking: 5 }, earlyDraft)
			if (reason === 'interrupted') voice.skip()
			if (reason === 'picture gap') voice.pictureGap(session)
			if (reason === 'expired') vi.advanceTimersByTime(6001)
			const text =
				reason === 'app'
					? finalDraft.text.replace('Editor', 'Other')
					: reason === 'literal'
						? finalDraft.text.replace('selam', 'hello')
						: reason === 'submit'
							? finalDraft.text.replace('Do not send', 'Send')
							: finalDraft.text
			push(reason === 'another turn' ? 6 : 5, { kind: 'correct', text })
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.steer).not.toHaveBeenCalled()
		} finally {
			vi.useRealTimers()
		}
	})
	it('keeps a voiced mark on one fresh picture, never invoking a tool', () => {
		const { host, voice, receive, begin, ready, push } = harness()
		const mark = {
			kind: 'mark',
			shape: 'arrow',
			at: '100,800',
			to: '330,271',
			color: 'cyan',
		}
		const send = (id: string, turn: number, age = 0) => {
			const input_video_capture_ntp_ms = Date.now() + 2_208_988_800_000 - age
			receive(
				turn,
				{ ...begin(id), input_video_capture_ntp_ms },
				{ ...ready(id, mark), input_video_capture_ntp_ms },
			)
		}
		send('old', 1, 6000)
		expect(host.mark).not.toHaveBeenCalled()
		expect(voice.view?.replyId).toBeUndefined()
		send('draw', 2, 30)
		const drawn = voice.view?.replyId
		expect(drawn).toEqual(expect.any(String))
		expect(voice.view?.result).toBeUndefined()
		send('same', 2, 20)
		send('replay', 3, 30)
		expect(host.mark).toHaveBeenCalledExactlyOnceWith(
			{ kind: 'arrow', x: 100, y: 800, x2: 330, y2: 271, color: 'cyan' },
			expect.any(Function),
		)
		push(4, { kind: 'mark', shape: 'clear' })
		expect(host.mark).toHaveBeenLastCalledWith('clear', expect.any(Function))
		expect(voice.view?.replyId).toEqual(expect.any(String))
		expect(voice.view?.replyId).not.toBe(drawn)
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(host.steer).not.toHaveBeenCalled()
		expect(host.completed).not.toHaveBeenCalled()
	})
	it('points without dispatching and binds a spoken label to an optional application', () => {
		const { host, push } = harness()
		push(1, { kind: 'point', text: '0,1000' })
		expect(host.point).toHaveBeenCalledExactlyOnceWith(0, 1000, expect.any(Function))
		expect(host.dispatch).not.toHaveBeenCalled()
		push(2, { kind: 'select', text: 'Öneriler', app: 'Editor' })
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith('Click "Öneriler" in "Editor".')
		push(3, { kind: 'select', text: 'Suggestion' })
		expect(host.dispatch).toHaveBeenLastCalledWith('Click "Suggestion".')
	})
	it.each([true, false])(
		'waits for the local drawing outcome before publishing it (%s)',
		async (shown) => {
			const { host, voice, push } = harness()
			let settle!: (visible: boolean) => void
			host.point.mockReturnValueOnce(
				new Promise((resolve) => {
					settle = resolve
				}),
			)
			push(1, { kind: 'point', text: '25,50' })
			expect(voice.view).toBeUndefined()
			settle(shown)
			await Promise.resolve()
			expect(voice.view).toEqual(
				// A point that did not show is not the person's to act on: the bar says nothing of it.
				shown ? { running: false, replyId: expect.any(String) } : undefined,
			)
			expect(host.dispatch).not.toHaveBeenCalled()
		},
	)
	it.each(['reply', 'task', 'picture gap'] as const)(
		'ignores a delayed drawing after a newer %s',
		async (next) => {
			const { host, voice, push } = harness(false)
			let settle!: (visible: boolean) => void
			host.point.mockReturnValueOnce(
				new Promise((resolve) => {
					settle = resolve
				}),
			)
			push(1, { kind: 'point', text: '25,50' })
			const current = host.point.mock.calls[0]?.[2]
			expect(current?.()).toBe(true)
			if (next === 'picture gap') voice.pictureGap(session)
			else push(2, { kind: next, text: 'Open TextEdit.' })
			const view = voice.view
			if (next !== 'picture gap')
				expect(view?.[next === 'reply' ? 'result' : 'approval']).toBeDefined()
			expect(current?.()).toBe(false)
			settle(next === 'reply')
			await Promise.resolve()
			expect(voice.view).toBe(view)
			expect(host.dispatch).not.toHaveBeenCalled()
		},
	)
	it('settles a displayed point without repeating the previous reply', () => {
		const { host, voice, push } = harness()
		push(1, { kind: 'reply', text: 'Here is the list.' })
		const replyId = voice.view?.replyId
		push(2, { kind: 'point', text: '25,50' })
		expect(voice.view).toEqual({ running: false, replyId: expect.any(String) })
		expect(voice.view?.replyId).not.toBe(replyId)
		expect(host.completed).toHaveBeenCalledExactlyOnceWith('Here is the list.')
		host.point.mockReturnValue(false)
		push(3, { kind: 'point', text: '25,50' })
		expect(voice.view).toBeUndefined()
	})
	it('preserves the reply boundary when the next utterance begins in the same packet', () => {
		const { voice, receive, begin, ready } = harness()
		receive(1, begin('one'))
		receive(2, ready('one', { kind: 'reply', text: 'First.' }), begin('two'))
		expect(voice.view?.result).toBe('First.')
		receive(2, ready('two', { kind: 'reply', text: 'Second.' }))
		expect(voice.view?.result).toBe('Second.')
	})

	it('presents a repeated answer once per numbered utterance, while retiring both command IDs', () => {
		const { host, voice, push, begin, ready, receive } = harness()
		const answer = { kind: 'reply', text: 'Home.' }
		push(1, answer)
		const first = voice.view?.replyId
		expect(first).toEqual(expect.any(String))
		vi.advanceTimersByTime(100)
		receive(1, begin('duplicate'), ready('duplicate', answer))
		expect(voice.view).toEqual({
			running: false,
			result: 'Home.',
			replyId: first,
		})
		expect(host.completed).toHaveBeenCalledExactlyOnceWith('Home.')
		push(2, answer)
		expect(voice.view?.result).toBe('Home.')
		expect(voice.view?.replyId).not.toBe(first)
		expect(host.completed).toHaveBeenCalledTimes(2)
		const shown = voice.view
		// A command id that comes again is ignored, and the session goes on.
		receive(2, begin('duplicate'), ready('duplicate', answer))
		expect(voice.view).toBe(shown)
		expect(host.completed).toHaveBeenCalledTimes(2)
		expect(host.failed).not.toHaveBeenCalled()
	})

	it('keeps distinct answer fragments and does not extend the stitching window on an echo', () => {
		const { host, voice, push } = harness()
		push(1, { kind: 'reply', text: 'Two' })
		push(1, { kind: 'reply', text: 'tabs.' })
		expect(voice.view?.result).toBe('Two tabs.')
		vi.advanceTimersByTime(600)
		push(1, { kind: 'reply', text: 'Two tabs.' })
		vi.advanceTimersByTime(100)
		push(1, { kind: 'reply', text: 'Home.' })
		expect(voice.view?.result).toBe('Home.')
		expect(host.completed).toHaveBeenCalledTimes(3)
		push(1, { kind: 'task', text: 'Open Maps' })
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(host.turnIssue).toHaveBeenCalledWith('voiceTurnConsumed')
	})

	it('shows follow-up answers during work and host release without steering or replacing the task', () => {
		const { host, voice, push } = harness()
		host.available.mockReturnValue(false)
		host.working.mockReturnValue(true)
		push(1, { kind: 'reply', text: 'Four.' })
		expect(voice.voiceNote?.text).toBe('Four.')
		const id = voice.voiceNote?.id
		expect(voice.view).toBeUndefined()
		host.available.mockReturnValue(true)
		push(2, { kind: 'clarify', text: 'Which one?' })
		expect(voice.voiceNote?.text).toBe('Which one?')
		expect(voice.voiceNote?.id).not.toEqual(id)
		expect(host.refresh).toHaveBeenCalledTimes(2)
		expect(host.completed).not.toHaveBeenCalled()
		expect(host.steer).not.toHaveBeenCalled()
		expect(host.dispatch).not.toHaveBeenCalled()
		voice.close()
		expect(voice.voiceNote).toBeUndefined()
	})

	it('runs each new action the person asks for while still speaking', () => {
		const { host, voice, push } = harness()
		const edge = { kind: 'task', text: 'Open Edge.' }
		push(1, edge)
		push(1, { kind: 'task', text: 'Click "Search".' })
		// The same action again on the same utterance is the model repeating itself.
		push(1, edge)
		expect(host.dispatch.mock.calls).toEqual([['Open Edge.'], ['Click "Search".']])
		expect(host.turnIssue).toHaveBeenCalledExactlyOnceWith('voiceTurnConsumed')
		voice.close()
	})

	it.each(['interrupted', 'picture gap', 'refused', 'held for approval'])(
		'keeps an utterance spent once it was %s',
		(how) => {
			const { host, voice, push } = harness()
			if (how === 'refused') host.dispatch.mockReturnValue(false)
			push(1, {
				kind: 'task',
				text: 'Open Edge.',
				...(how === 'held for approval' ? { confirm: true } : {}),
			})
			if (how === 'held for approval') voice.takeProposal(voice.view?.approval?.id ?? '', false)
			if (how === 'interrupted') voice.receive({ type: 'computer.input.nack' }, 1)
			if (how === 'picture gap') voice.pictureGap(session)
			host.dispatch.mockClear()
			push(1, { kind: 'task', text: 'Click "Search".' })
			expect(host.dispatch).not.toHaveBeenCalled()
			voice.close()
		},
	)

	it('preserves an independent named request streaming across a verified UI change', () => {
		const { host, voice, begin, ready, receive } = harness()
		host.working.mockReturnValue(true)
		host.available.mockReturnValue(false)
		receive(2, begin('next'))
		voice.effectObserved()
		host.working.mockReturnValue(false)
		host.available.mockReturnValue(true)
		receive(2, ready('next', { kind: 'task', text: 'Click "Overview".' }))
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith('Click "Overview".')
		expect(host.interrupt).not.toHaveBeenCalled()
		expect(host.failed).not.toHaveBeenCalled()
		voice.close()
	})
	it('takes a correction in the same breath once the task ran, and hears every stop', () => {
		const { host, push } = harness()
		host.available.mockReturnValue(false)
		host.working.mockReturnValue(true)
		push(1, { kind: 'task', text: 'Open Editor' })
		push(1, { kind: 'correct', text: 'Open Maps' })
		push(1, { kind: 'correct', text: 'Open Maps' })
		push(2, { kind: 'correct', text: 'Open Files' })
		push(3, { kind: 'stop', text: '' })
		push(3, { kind: 'stop', text: '' })
		expect(host.steer.mock.calls).toEqual([
			['Open Editor', false],
			['Open Maps', true],
			['Open Files', true],
		])
		// No stop is dropped for the utterance it counts to; stopping twice is harmless.
		expect(host.interrupt.mock.calls).toEqual([[true], [true]])
		expect(host.dispatch).not.toHaveBeenCalled()
	})
	it.each(['task', 'correct'] as const)(
		'drops a blocked request (%s) without retrying or replacing the task',
		(kind) => {
			const { voice, host, push } = harness()
			host.available.mockReturnValue(false)
			host.working.mockReturnValue(true)
			host.steer.mockReturnValue(false)
			push(1, { kind, text: 'Open Maps' })
			expect(host.issue).toHaveBeenCalledExactlyOnceWith('screenTaskBlocked')
			expect(voice.voiceNote).toBeUndefined()
			expect(voice.view).toBeUndefined()
			expect(host.refresh).not.toHaveBeenCalled()
			push(1, { kind, text: 'Open Maps' })
			expect(host.steer).toHaveBeenCalledOnce()
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.completed).not.toHaveBeenCalled()
			expect(host.interrupt).not.toHaveBeenCalled()
			host.steer.mockReturnValue(true)
			push(2, { kind, text: 'Open Files' })
			expect(host.steer).toHaveBeenLastCalledWith('Open Files', kind === 'correct')
			expect(voice.voiceNote).toBeUndefined()
		},
	)
	it('does not steer or grant a second task while a reviewed task is running', () => {
		const { voice, host, push } = harness(false)
		host.available.mockReturnValue(false)
		host.working.mockReturnValue(true)
		push(1, { kind: 'task', text: 'Open Maps' })
		expect(host.issue).toHaveBeenCalledExactlyOnceWith('screenTaskBlocked')
		expect(voice.voiceNote).toBeUndefined()
		expect(voice.view).toBeUndefined()
		expect(host.steer).not.toHaveBeenCalled()
		expect(host.dispatch).not.toHaveBeenCalled()
	})
	it('drains an interrupted partial without closing or resetting sequence numbers', () => {
		const { voice, host, begin, ready, receive, push } = harness()
		receive(1, begin('a'))
		voice.receive({ type: 'computer.input.nack' }, 1)
		expect(host.interrupt).toHaveBeenCalledOnce()
		receive(1, ready('a', { kind: 'task', text: 'Open Editor' }))
		expect(host.dispatch).not.toHaveBeenCalled()
		push(2, { kind: 'task', text: 'Open Maps' })
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith('Open Maps')
		expect(host.failed).not.toHaveBeenCalled()
	})
	it('drops a cancelled live launch without dispatching it or inheriting its voice evidence', () => {
		const { voice, host, begin, receive, push } = harness()
		const turn = { speaking: 1, live: true }
		receive(turn, begin('a'), { op: 'cancelled', command_id: 'a' })
		expect(host.interrupt).toHaveBeenCalledOnce()
		push({ speaking: 1 }, { kind: 'task', text: 'Launch Work Chat.' })
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(host.liveLaunch).not.toHaveBeenCalled()
		voice.close()
	})
	it('continues after a cancelled partial and never runs its command id', () => {
		const { voice, host, begin, ready, receive } = harness()
		receive(1, begin('a'), { op: 'cancelled', command_id: 'a' })
		expect(host.interrupt).toHaveBeenCalledOnce()
		expect(voice.signaled).toBe(true)
		receive(2, begin('a'), ready('a', { kind: 'task', text: 'Open Maps' }))
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(host.failed).not.toHaveBeenCalled()
	})
})

describe('native keyboard, wheel and timing commands', () => {
	function native(
		options: {
			direct?: boolean
			reply?: unknown
			working?: () => boolean
		} = {},
	) {
		const results: Record<string, unknown>[] = []
		const liveInput = vi.fn(async () => options.reply ?? { status: 'sent' })
		let settle: (() => void) | undefined
		const host = {
			available: vi.fn(() => true),
			direct: options.direct ?? true,
			refresh: vi.fn(),
			failed: vi.fn(),
			completed: vi.fn(),
			working: options.working ?? (() => false),
			idle: () =>
				new Promise<void>((resolve) => {
					settle = resolve
				}),
			clickResult: (result: Record<string, unknown>) => {
				const { timestamp, ...rest } = result
				// Only a command that succeeded has a clock.
				expect(typeof timestamp).toBe(result.status === 'succeeded' ? 'number' : 'undefined')
				results.push(rest)
			},
			liveInput,
		}
		const voice = new ScreenVoice(host as never)
		voice.attach(session)
		voice.receive(created)
		let seq = 0
		const packet = (dated: boolean, commands: object[]) =>
			voice.receive({
				type: 'computer.commands',
				batch_seq: ++seq,
				updates: commands.map((command, i) => ({
					op: 'ready',
					command_id: `c${seq}-${i}`,
					command,
					...(dated ? { input_video_capture_ntp_ms: Date.now() + 2_208_988_800_000 } : {}),
				})),
			})
		const send = (...commands: object[]) => packet(false, commands)
		/** Planned on a picture taken at `at`. */
		const sendAt = (at: number, ...commands: object[]) =>
			voice.receive({
				type: 'computer.commands',
				batch_seq: ++seq,
				updates: commands.map((command, i) => ({
					op: 'ready',
					command_id: `c${seq}-${i}`,
					command,
					input_video_capture_ntp_ms: at + 2_208_988_800_000,
				})),
			})
		/** Planned on a picture taken now, as the service dates what it sends. */
		const sendDated = (...commands: object[]) => packet(true, commands)
		const inputs = () =>
			(liveInput.mock.calls as unknown as [{ kind: string; lease?: number }][]).map(
				([input]) => input,
			)
		const kinds = () => inputs().map((input) => input.kind)
		return {
			voice,
			host,
			results,
			liveInput,
			send,
			sendAt,
			sendDated,
			inputs,
			kinds,
			idle: () => settle?.(),
		}
	}
	const ok = (commandId: string, held: string[] = []) => ({
		sessionId: session,
		commandId,
		status: 'succeeded',
		held,
	})

	it.each([
		['before anything was sent', 'none'],
		['while the first command is going out', 'confirmed'],
		['while the first command is going out unconfirmed', 'lost'],
	] as const)('takes typed words %s: what has not started is stale', async (_, going) => {
		const sent: (() => void)[] = []
		const { voice, host, results, liveInput, send } = native()
		host.liveInput.mockImplementation(
			() =>
				new Promise((resolve, reject) => {
					sent.push(() =>
						going === 'lost' ? reject(new Error('gone')) : resolve({ status: 'sent' }),
					)
				}),
		)
		send({ type: 'computer.press', key: 'tab' }, { type: 'computer.press', key: 'return' })
		if (going !== 'none') await vi.advanceTimersByTimeAsync(0)
		expect(voice.type('and close it')).toBeDefined()
		for (const resolve of sent) resolve()
		await vi.runAllTimersAsync()
		const first = {
			none: ['c1-0', 'skipped', 'stale_context'],
			confirmed: ['c1-0', 'succeeded', undefined],
			lost: ['c1-0', 'interrupted', 'user_input'],
		}[going]
		expect(results.map(({ commandId, status, code }) => [commandId, status, code])).toEqual([
			first,
			['c1-1', 'skipped', 'stale_context'],
		])
		expect(liveInput).toHaveBeenCalledTimes(going === 'none' ? 0 : 1)
	})

	it.each([
		['computer.task.activate', 0],
		['computer.task.finish', 1],
		['computer.task.dismiss', 1],
	])('answers %s without a turn, and an unknown task as not runnable', (type, settled) => {
		const { voice, host, results, liveInput } = native()
		voice.close()
		const link = {
			created: () => true,
			receive: vi.fn(),
			has: (id: unknown) => id === 3,
			settle: vi.fn(),
		}
		const remembering = new ScreenVoice(host as never)
		remembering.attach(session, link)
		remembering.receive(created)
		remembering.receive({
			type: 'computer.commands',
			batch_seq: 1,
			updates: [3, 4].map((task, i) => ({
				op: 'ready',
				command_id: `t-${i}`,
				command: { type, task_id: task },
			})),
		})
		expect(results).toEqual([
			{ sessionId: session, commandId: 't-0', status: 'succeeded', held: [] },
			{
				sessionId: session,
				commandId: 't-1',
				status: 'failed',
				code: 'invalid_command',
				held: [],
			},
		])
		expect(liveInput).not.toHaveBeenCalled()
		expect(link.settle.mock.calls).toEqual(settled ? [[3]] : [])
	})

	it('ends a text that is going out alone when the person types words', async () => {
		const sent: (() => void)[] = []
		const { voice, host, results, liveInput, send } = native()
		host.liveInput.mockImplementation(
			() =>
				new Promise((resolve) => {
					sent.push(() => resolve({ status: 'sent' }))
				}),
		)
		send({ type: 'computer.text', text: `${'a'.repeat(400)}\n` })
		await vi.advanceTimersByTimeAsync(1000)
		expect(liveInput).toHaveBeenCalledTimes(1)
		expect(voice.type('stop, not that')).toBeDefined()
		for (const resolve of sent) resolve()
		await vi.runAllTimersAsync()
		// Nothing of the rest goes out, the Return least of all.
		expect(liveInput).toHaveBeenCalledTimes(1)
		expect(results.map(({ status, code }) => [status, code])).toEqual([
			['interrupted', 'user_input'],
		])
	})

	it('holds a modifier down, sends the key with it, lets go, and answers every command', async () => {
		const { results, inputs, send } = native()
		send(
			{ type: 'computer.hold', key: 'cmd' },
			{ type: 'computer.press', key: 't' },
			{ type: 'computer.release' },
		)
		await vi.runAllTimersAsync()
		const lease = inputs()[0]?.lease
		const at = { expiresAt: expect.any(Number) }
		expect(inputs()).toEqual([
			{
				kind: 'hold',
				key: 'command',
				lease,
				opens: true,
				modifiers: [],
				...at,
			},
			// The key names what is held, so that the helper refuses it once that was let go.
			{ kind: 'key', key: 't', modifiers: ['command'], holding: lease, ...at },
			{ kind: 'release', lease, modifiers: [], ...at },
		])
		expect(results).toEqual([ok('c1-0', ['cmd']), ok('c1-1', ['cmd']), ok('c1-2')])
	})

	it.each([
		[{ type: 'computer.press', key: 'warp' }, 'invalid_command'],
		[{ type: 'computer.scroll', dy: -120, dx: 0 }, 'execution_failed'],
	])('answers %j as failed with its code and sends nothing', async (command, code) => {
		const { results, liveInput, send } = native()
		send(command)
		await vi.runAllTimersAsync()
		expect(liveInput).not.toHaveBeenCalled()
		expect(results).toEqual([
			{
				sessionId: session,
				commandId: 'c1-0',
				status: 'failed',
				code,
				held: [],
			},
		])
	})

	it.each([
		// An engine that only says it went out leaves unknown what it did: it is not sent again unasked.
		['did not say that the search opened', { status: 'sent' }, 'failed'],
		['says that the search opened', { status: 'sent', search: true }, 'succeeded'],
	])('answers the search shortcut as the engine %s', async (_, reply, status) => {
		const { results, liveInput, send } = native({ reply })
		send({ type: 'computer.hotkey', name: 'spotlight' })
		await vi.runAllTimersAsync()
		expect(liveInput).toHaveBeenCalledOnce()
		expect(results).toEqual([expect.objectContaining({ commandId: 'c1-0', status })])
	})

	it('ends the session on hangup once the commands before it are answered', async () => {
		const { host, results, liveInput, send } = native()
		send({ type: 'computer.press', key: 'tab' }, { type: 'computer.hangup' })
		await vi.runAllTimersAsync()
		expect(liveInput).toHaveBeenCalledOnce()
		expect(results).toEqual([ok('c1-0'), ok('c1-1')])
		expect(host.failed).toHaveBeenCalledExactlyOnceWith('ended')
	})

	it('answers a release with nothing held as done, since letting go sends nothing', async () => {
		const { results, liveInput, send } = native()
		send({ type: 'computer.release' })
		await vi.runAllTimersAsync()
		expect(liveInput).not.toHaveBeenCalled()
		expect(results).toEqual([ok('c1-0')])
	})

	it('lets go of held keys when the reply is interrupted, so the next key carries none', async () => {
		const { voice, results, inputs, kinds, send, sendDated } = native()
		send({ type: 'computer.hold', key: 'cmd' })
		await vi.runAllTimersAsync()
		expect(results).toEqual([ok('c1-0', ['cmd'])])
		voice.receive({ type: 'computer.input.nack' })
		await vi.advanceTimersByTimeAsync(10)
		sendDated({ type: 'computer.press', key: 'return' })
		await vi.runAllTimersAsync()
		expect(kinds()).toEqual(['hold', 'release', 'key'])
		expect(inputs()[2]).toEqual({
			kind: 'key',
			key: 'return',
			modifiers: [],
			expiresAt: expect.any(Number),
		})
		expect(results[1]).toEqual(ok('c2-0'))
	})

	it.each(['names no picture', 'was planned before the stop'])(
		'does not send a key that %s, right after a stop',
		async (which) => {
			const { voice, results, kinds, send, sendAt, sendDated } = native()
			sendDated({ type: 'computer.press', key: 'a' })
			await vi.runAllTimersAsync()
			const before = Date.now()
			await vi.advanceTimersByTimeAsync(10)
			voice.receive({ type: 'computer.input.nack' })
			await vi.advanceTimersByTimeAsync(10)
			if (which === 'names no picture') send({ type: 'computer.press', key: 'return' })
			else sendAt(before, { type: 'computer.press', key: 'return' })
			await vi.runAllTimersAsync()
			expect(kinds()).toEqual(['key'])
			expect(results[1]).toEqual(
				expect.objectContaining({
					commandId: 'c2-0',
					status: 'skipped',
					code: 'stale_context',
				}),
			)
		},
	)

	it('types into the search it opened, and nowhere once it may not have opened', async () => {
		const opened = native({ reply: { status: 'sent', search: true } })
		opened.send({ type: 'computer.hotkey', name: 'spotlight' })
		await vi.runAllTimersAsync()
		opened.send({ type: 'computer.type', text: 'calc' })
		await vi.runAllTimersAsync()
		expect(opened.inputs()[1]).toEqual(expect.objectContaining({ kind: 'text', search: true }))
		opened.voice.close()

		const unsure = native({ reply: { status: 'sent' } })
		unsure.sendDated({ type: 'computer.press', key: 'a' })
		await vi.runAllTimersAsync()
		const before = Date.now()
		await vi.advanceTimersByTimeAsync(10)
		unsure.send({ type: 'computer.hotkey', name: 'spotlight' })
		await vi.runAllTimersAsync()
		unsure.sendAt(before, { type: 'computer.type', text: 'calc' })
		await vi.runAllTimersAsync()
		expect(unsure.kinds()).toEqual(['key', 'hotkey'])
		expect(unsure.results.at(-1)).toEqual(
			expect.objectContaining({
				commandId: 'c3-0',
				status: 'skipped',
				code: 'stale_context',
			}),
		)
	})

	it('does not type unrestricted after the search no longer had the keyboard', async () => {
		const { voice, liveInput, send, inputs } = native({
			reply: { status: 'sent', search: true },
		})
		send({ type: 'computer.hotkey', name: 'spotlight' })
		await vi.runAllTimersAsync()
		liveInput.mockResolvedValue({ status: 'refused', cause: 'text_owner' })
		send({ type: 'computer.type', text: 'calc' })
		await vi.runAllTimersAsync()
		expect(inputs().slice(1)).toEqual([expect.objectContaining({ kind: 'text', search: true })])
		voice.close()
	})

	/** Longer than one piece, so that a second one has to follow the first. */
	const long = 'a'.repeat(400)
	const typed = (inputs: unknown[]) =>
		inputs.map((input) => (input as { text: string }).text).join('')

	it.each([
		['the person', 'visual_input', 'interrupted', 'user_input', 'voiceNativeCauseInput'],
		['the time limit', 'visual_frame', 'failed', 'execution_failed', 'voiceNativeCausePicture'],
		['another window', 'visual_owner', 'failed', 'execution_failed', 'voiceNativeCauseOwner'],
		['a password field', 'visual_secure', 'failed', 'execution_failed', 'voiceNativeSecureInput'],
		['a stop of ours', 'visual_stopped', 'failed', 'execution_failed', 'voiceNativeCauseStopped'],
		['nothing it names', undefined, 'failed', 'execution_failed', 'voiceNativeCauseNoReply'],
	])(
		'answers words that %s stopped partway by what stopped them, and names it',
		async (_, cause, status, code, word) => {
			const { host, results, send, liveInput } = native({
				reply: { status: 'uncertain', typed: 3, ...(cause ? { cause } : {}) },
			})
			const turnIssue = vi.fn()
			Object.assign(host, { turnIssue })
			send({ type: 'computer.type', text: 'private words' })
			await vi.runAllTimersAsync()
			expect(liveInput).toHaveBeenCalledOnce()
			expect(results).toEqual([
				expect.objectContaining({
					status,
					code,
					output: expect.stringContaining('3 characters of the text went out'),
				}),
			])
			expect(turnIssue.mock.calls.flat()).toEqual(
				expect.arrayContaining(['voiceNativeTextUncertain', word]),
			)
		},
	)

	it('keeps words going out when a task starts meanwhile', async () => {
		let working = false
		const { results, liveInput, send, inputs } = native({
			working: () => working,
		})
		liveInput.mockImplementation(async () => {
			working = true
			return { status: 'sent' }
		})
		send({ type: 'computer.type', text: long })
		await vi.runAllTimersAsync()
		expect(typed(inputs())).toBe(long)
		expect(results).toEqual([ok('c1-0')])
	})

	it('keeps words going out when the person speaks again, and sends nothing that follows them', async () => {
		const { voice, results, liveInput, send, inputs } = native()
		liveInput.mockImplementation(async () => {
			voice.requestBegan(true)
			return { status: 'sent' }
		})
		voice.requestUnanswered()
		send(
			{ type: 'computer.type', text: long },
			{ type: 'computer.press', key: 'return' },
			{ type: 'computer.type', text: 'more' },
		)
		await vi.runAllTimersAsync()
		expect(typed(inputs())).toBe(long)
		const stale = { status: 'skipped', code: 'stale_context' }
		expect(results).toEqual([
			ok('c1-0'),
			expect.objectContaining({ commandId: 'c1-1', ...stale }),
			expect.objectContaining({ commandId: 'c1-2', ...stale }),
		])
	})

	it('says when no words are going out any more', async () => {
		const { voice, liveInput, send } = native()
		expect(voice.textOut()).toBeUndefined()
		const out = vi.fn()
		liveInput.mockImplementation(async () => {
			void voice.textOut()?.then(out)
			expect(out).not.toHaveBeenCalled()
			return { status: 'sent' }
		})
		send({ type: 'computer.type', text: 'words' })
		await vi.runAllTimersAsync()
		expect(out).toHaveBeenCalledOnce()
		expect(voice.textOut()).toBeUndefined()
	})

	it('says only what surely went out where a later piece is not counted', async () => {
		const { results, liveInput, send } = native()
		liveInput.mockResolvedValueOnce({ status: 'sent' })
		liveInput.mockResolvedValue({ status: 'uncertain' })
		send({ type: 'computer.type', text: long })
		await vi.runAllTimersAsync()
		expect(results).toEqual([
			expect.objectContaining({
				status: 'failed',
				output: expect.stringMatching(
					/^At least \d+ characters of the text went out, and more may/,
				),
			}),
		])
	})

	it.each([
		['the picture stops', 'failed', 'execution_failed'],
		['the service takes the reply back', 'failed', 'execution_failed'],
		['the person presses Escape', 'interrupted', 'user_input'],
	])('answers words under way when %s as %s', async (when, status, code) => {
		const { voice, results, liveInput, send } = native()
		liveInput.mockImplementation(async () => {
			if (when === 'the picture stops') voice.pictureGap(session)
			else if (when === 'the person presses Escape') voice.escapePressed(false)
			else voice.receive({ type: 'computer.input.nack' })
			return { status: 'sent' }
		})
		send({ type: 'computer.type', text: long })
		await vi.runAllTimersAsync()
		expect(liveInput).toHaveBeenCalledOnce()
		expect(results).toEqual([
			expect.objectContaining({
				status,
				code,
				output: expect.stringContaining('characters of the text went out'),
			}),
		])
	})

	it.each([
		['the service takes the reply back', 'skipped', 'stale_context'],
		['the person presses Escape', 'interrupted', 'user_input'],
	])('answers a text still arriving when %s as %s', async (when, status, code) => {
		const { voice, results, liveInput } = native()
		const begin = {
			op: 'begin',
			command_id: 'cut',
			command_type: 'computer.text',
		}
		voice.receive({
			type: 'computer.commands',
			batch_seq: 1,
			updates: [begin],
		})
		if (when === 'the person presses Escape') voice.escapePressed(false)
		else voice.receive({ type: 'computer.input.nack' })
		const command = { type: 'computer.text', text: 'private words' }
		voice.receive({
			type: 'computer.commands',
			batch_seq: 2,
			updates: [{ op: 'ready', command_id: 'cut', command }],
		})
		await vi.runAllTimersAsync()
		expect(liveInput).not.toHaveBeenCalled()
		expect(results).toEqual([expect.objectContaining({ commandId: 'cut', status, code })])
	})

	it('runs a release the interrupted reply had queued, and nothing else of it', async () => {
		const { voice, results, liveInput, send } = native()
		send(
			{ type: 'computer.hold', key: 'shift' },
			{ type: 'computer.press', key: 'tab' },
			{ type: 'computer.release' },
		)
		voice.receive({ type: 'computer.input.nack' })
		await vi.runAllTimersAsync()
		expect(liveInput).not.toHaveBeenCalled()
		expect(results).toEqual([
			expect.objectContaining({
				commandId: 'c1-0',
				status: 'skipped',
				held: [],
			}),
			expect.objectContaining({
				commandId: 'c1-1',
				status: 'skipped',
				held: [],
			}),
			ok('c1-2'),
		])
	})

	it('runs nothing more of a packet once one command fails, and lets go of its holds', async () => {
		const { results, inputs, kinds, send, sendDated } = native()
		send(
			{ type: 'computer.hold', key: 'cmd' },
			{ type: 'computer.scroll', dy: -120, dx: 0 },
			{ type: 'computer.press', key: 'w' },
		)
		await vi.runAllTimersAsync()
		expect(kinds()).toEqual(['hold', 'release'])
		expect(results).toEqual([
			ok('c1-0', ['cmd']),
			expect.objectContaining({
				commandId: 'c1-1',
				status: 'failed',
				held: [],
			}),
			expect.objectContaining({
				commandId: 'c1-2',
				status: 'failed',
				code: 'execution_failed',
				held: [],
			}),
		])
		// The next packet starts afresh.
		await vi.advanceTimersByTimeAsync(10)
		sendDated({ type: 'computer.press', key: 'w' })
		await vi.runAllTimersAsync()
		expect(inputs().slice(2)).toEqual([
			{ kind: 'key', key: 'w', modifiers: [], expiresAt: expect.any(Number) },
		])
	})

	it.each([
		{ type: 'computer.sleep', ms: 20_000 },
		{ type: 'computer.wait', timestamp: 'later' },
	])(
		'ends %j when the reply is interrupted, so newer commands do not wait behind it',
		async (command) => {
			const { voice, results, liveInput, send, sendDated } = native()
			const wait =
				command.type === 'computer.wait'
					? { ...command, timestamp: performance.now() / 1000 + 20 }
					: command
			send(wait)
			await vi.advanceTimersByTimeAsync(1000)
			voice.receive({ type: 'computer.input.nack' })
			await vi.advanceTimersByTimeAsync(10)
			sendDated({ type: 'computer.press', key: 'a' })
			await vi.advanceTimersByTimeAsync(100)
			expect(results).toEqual([
				expect.objectContaining({
					commandId: 'c1-0',
					status: 'skipped',
					code: 'stale_context',
				}),
				ok('c2-0'),
			])
			expect(liveInput).toHaveBeenCalledOnce()
		},
	)

	it('drops what a picture gap kept from running as skipped and lets go of the holds', async () => {
		const { voice, results, kinds, send } = native()
		send(
			{ type: 'computer.hold', key: 'cmd' },
			{ type: 'computer.sleep', ms: 20_000 },
			{ type: 'computer.press', key: 'w' },
		)
		await vi.advanceTimersByTimeAsync(1000)
		expect(voice.pictureGap(session)).toBe(true)
		await vi.runAllTimersAsync()
		expect(kinds()).toEqual(['hold', 'release'])
		expect(results).toEqual([
			ok('c1-0', ['cmd']),
			expect.objectContaining({
				commandId: 'c1-1',
				status: 'skipped',
				code: 'stale_context',
				held: [],
			}),
			expect.objectContaining({
				commandId: 'c1-2',
				status: 'skipped',
				code: 'stale_context',
				held: [],
			}),
		])
	})

	it('interrupts what the reply was doing and lets go of its holds when the person presses Escape', async () => {
		const { voice, host, results, kinds, send, sendDated } = native()
		const turnIssue = vi.fn()
		Object.assign(host, { turnIssue })
		send(
			{ type: 'computer.hold', key: 'shift' },
			{ type: 'computer.sleep', ms: 20_000 },
			{ type: 'computer.press', key: 'tab' },
		)
		await vi.advanceTimersByTimeAsync(1000)
		voice.escapePressed(false)
		await vi.runAllTimersAsync()
		expect(kinds()).toEqual(['hold', 'release'])
		expect(results).toEqual([
			ok('c1-0', ['shift']),
			expect.objectContaining({
				commandId: 'c1-1',
				status: 'interrupted',
				held: [],
			}),
			expect.objectContaining({
				commandId: 'c1-2',
				status: 'interrupted',
				held: [],
			}),
		])
		expect(turnIssue).toHaveBeenCalledWith('voiceEscape')
		// The next reply runs as usual.
		await vi.advanceTimersByTimeAsync(10)
		sendDated({ type: 'computer.press', key: 'tab' })
		await vi.runAllTimersAsync()
		expect(kinds()).toEqual(['hold', 'release', 'key'])
	})

	it('turns only the drawn pointer, with nothing sent for it, and runs the commands after it', async () => {
		const { host, results, liveInput, send } = native()
		const turnPointer = vi.fn()
		Object.assign(host, { turnPointer })
		send({ type: 'computer.angle', degrees: 30 }, { type: 'computer.press', key: 'tab' })
		await vi.runAllTimersAsync()
		expect(results).toEqual([ok('c1-0'), ok('c1-1')])
		expect(turnPointer).toHaveBeenCalledExactlyOnceWith(30)
		expect(liveInput).toHaveBeenCalledOnce()
	})

	it('sends no key without Full access', async () => {
		const { results, liveInput, send } = native({ direct: false })
		send({ type: 'computer.press', key: 'enter' })
		await vi.runAllTimersAsync()
		expect(liveInput).not.toHaveBeenCalled()
		expect(results[0]).toMatchObject({
			status: 'failed',
			code: 'execution_failed',
		})
	})

	it.each([
		[
			{ status: 'refused', cause: 'visual_input' },
			{ status: 'interrupted', code: 'user_input' },
		],
		[
			{ status: 'refused', cause: 'owner' },
			{ status: 'failed', code: 'execution_failed' },
		],
		[
			{ status: 'refused', cause: 'frame' },
			{ status: 'skipped', code: 'stale_context' },
		],
	])('reports a refusal before sending (%j) in service codes', async (reply, expected) => {
		const { results, send } = native({ reply })
		send({ type: 'computer.press', key: 'enter' })
		await vi.runAllTimersAsync()
		// Why, in fixed words, only where the command failed: the other codes say it themselves.
		const why =
			expected.status === 'failed' ? { output: expect.any(String), reason: expect.any(String) } : {}
		expect(results).toEqual([
			{
				sessionId: session,
				commandId: 'c1-0',
				held: [],
				...expected,
				...why,
			},
		])
	})

	it('answers a key that may have gone out as failed with what to look at', async () => {
		const { results, liveInput, send } = native({
			reply: { status: 'uncertain' },
		})
		send({ type: 'computer.press', key: 'enter' })
		await vi.runAllTimersAsync()
		expect(liveInput).toHaveBeenCalledOnce()
		expect(results).toEqual([
			{
				sessionId: session,
				commandId: 'c1-0',
				status: 'failed',
				code: 'execution_failed',
				output: unseen,
				reason: unseen,
				held: [],
			},
		])
	})

	it('waits for a running click before the key that follows it, and times a sleep', async () => {
		let working = true
		const { results, liveInput, send, idle } = native({
			working: () => working,
		})
		send({ type: 'computer.press', key: 'enter' }, { type: 'computer.sleep', ms: 500 })
		await vi.advanceTimersByTimeAsync(100)
		expect(liveInput).not.toHaveBeenCalled()
		working = false
		idle()
		await vi.advanceTimersByTimeAsync(0)
		expect(liveInput).toHaveBeenCalledOnce()
		await vi.advanceTimersByTimeAsync(400)
		expect(results).toEqual([ok('c1-0')])
		await vi.advanceTimersByTimeAsync(100)
		expect(results).toEqual([ok('c1-0'), ok('c1-1')])
	})

	it('runs nothing queued after the session closes', async () => {
		const { voice, results, liveInput, send } = native({ working: () => true })
		send({ type: 'computer.press', key: 'enter' })
		voice.close()
		await vi.runAllTimersAsync()
		expect(liveInput).not.toHaveBeenCalled()
		expect(results).toEqual([])
	})
})

describe('text commands that never ran', () => {
	function skipping() {
		const results: Record<string, unknown>[] = []
		const host = {
			direct: true,
			issue: vi.fn(),
			turnIssue: vi.fn(),
			blockedAction: vi.fn(),
			available: vi.fn(() => true),
			working: vi.fn(() => false),
			dispatch: vi.fn(() => true),
			interrupt: vi.fn(),
			refresh: vi.fn(),
			failed: vi.fn(),
			completed: vi.fn(),
			clickResult: (result: Record<string, unknown>) => {
				// Only a command that ran has a clock, and none of these has words for the model.
				if (result.status !== 'succeeded') expect(result).not.toHaveProperty('timestamp')
				expect(result).not.toHaveProperty('output')
				results.push(result)
			},
		}
		const voice = new ScreenVoice(host as never)
		voice.attach(session)
		voice.receive(created)
		let seq = 0
		const push = (turn: number | { speaking: number }, value: unknown) => {
			const id = `t${++seq}`
			voice.receive(
				{
					type: 'computer.commands',
					batch_seq: seq,
					updates: [
						{ op: 'begin', command_id: id, command_type: 'computer.text' },
						{
							op: 'ready',
							command_id: id,
							command: { type: 'computer.text', text: JSON.stringify(value) },
						},
					],
				},
				turn,
			)
			return id
		}
		return { voice, host, results, push }
	}
	const skipped = (commandId: string) => ({
		sessionId: session,
		commandId,
		status: 'skipped',
		code: 'stale_context',
	})
	const ran = (commandId: string) => ({
		sessionId: session,
		commandId,
		status: 'succeeded',
		timestamp: expect.any(Number),
	})
	const task = { kind: 'task', text: 'Open Notes.' }

	it('answers a task cut off by speech once the speaker stops, after a reply that does not replace it', () => {
		const { voice, host, results, push } = skipping()
		const first = push({ speaking: 1 }, task)
		expect(host.turnIssue).toHaveBeenCalledWith('voiceTurnSpeaking')
		expect(results).toEqual([])
		// Always recorded: the answer is held, then sent.
		expect(host.issue).toHaveBeenCalledWith('skipHeld')
		expect(host.issue).not.toHaveBeenCalledWith('skipFlushed')
		const said = push(1, { kind: 'reply', text: 'One moment.' })
		// The reply ran, so it is answered at once, ahead of what was held.
		expect(results).toEqual([ran(said), skipped(first)])
		expect(host.turnIssue).toHaveBeenCalledWith('voiceTextSkipped')
		expect(host.issue).toHaveBeenCalledWith('skipFlushed')
		expect(host.issue).not.toHaveBeenCalledWith('skipDropped')
		push(2, task)
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith('Open Notes.')
		voice.close()
	})

	it('answers a held command as stale once the model has sent the action again, so it runs once', () => {
		const { voice, host, results, push } = skipping()
		const first = push({ speaking: 1 }, task)
		push(1, task)
		expect(host.dispatch).toHaveBeenCalledExactlyOnceWith('Open Notes.')
		// Always recorded, so a log tells a withdrawn request from one that was sent.
		expect(host.issue.mock.calls.flat().filter((word) => word.startsWith('skip'))).toEqual([
			'skipHeld',
			'skipDropped',
		])
		vi.advanceTimersByTime(5000)
		// Nothing of it ran: it is stale, and the newer one stands in its place.
		expect(results).toEqual([
			{
				sessionId: session,
				commandId: first,
				status: 'skipped',
				code: 'stale_context',
			},
		])
		voice.close()
	})

	it('answers when the meter reports quiet, or after a short wait if the speaker keeps talking', () => {
		const settled = skipping()
		const first = settled.push({ speaking: 1 }, task)
		settled.voice.speechSettled(1, undefined, 'another session')
		expect(settled.results).toEqual([])
		settled.voice.speechSettled(1, undefined, session)
		expect(settled.results).toEqual([skipped(first)])
		settled.voice.close()

		const talking = skipping()
		const second = talking.push({ speaking: 1 }, task)
		vi.advanceTimersByTime(2499)
		expect(talking.results).toEqual([])
		vi.advanceTimersByTime(1)
		expect(talking.results).toEqual([skipped(second)])
		vi.advanceTimersByTime(10_000)
		expect(talking.results).toHaveLength(1)
		talking.voice.close()
	})

	it('answers a command it could not read at once when nobody is speaking, as one to change', async () => {
		const { voice, host, results, push } = skipping()
		const id = push(1, { kind: 'unrecognized', text: 'private' })
		// It takes its turn among the commands of the reply.
		await vi.advanceTimersByTimeAsync(0)
		// Nothing about the picture refused it: sent again from a new picture, it would be refused again.
		expect(results).toEqual([
			{
				sessionId: session,
				commandId: id,
				status: 'failed',
				code: 'invalid_command',
				held: [],
			},
		])
		expect(host.turnIssue).toHaveBeenCalledWith('voiceTextInvalid')
		expect(host.dispatch).not.toHaveBeenCalled()
		voice.close()
	})

	it('never asks again for an utterance that was already acted on', () => {
		const { voice, host, results, push } = skipping()
		push(1, task)
		push(1, task)
		expect(host.dispatch).toHaveBeenCalledOnce()
		expect(host.turnIssue).toHaveBeenCalledWith('voiceTurnConsumed')
		expect(results).toEqual([])
		voice.close()
	})

	it('holds the answer while a newer command is still streaming', () => {
		const { voice, results, push } = skipping()
		const first = push({ speaking: 1 }, task)
		const reply = JSON.stringify({ kind: 'reply', text: 'One moment.' })
		voice.receive(
			{
				type: 'computer.commands',
				batch_seq: 2,
				updates: [{ op: 'begin', command_id: 'next', command_type: 'computer.text' }],
			},
			1,
		)
		vi.advanceTimersByTime(2500)
		expect(results).toEqual([])
		voice.receive(
			{
				type: 'computer.commands',
				batch_seq: 3,
				updates: [
					{
						op: 'ready',
						command_id: 'next',
						command: { type: 'computer.text', text: reply },
					},
				],
			},
			1,
		)
		expect(results).toEqual([ran('next'), skipped(first)])
		voice.close()
	})

	it('forgets a held answer when the session closes', () => {
		const { voice, host, results, push } = skipping()
		push({ speaking: 1 }, task)
		voice.close()
		expect(host.issue).toHaveBeenCalledWith('skipDropped')
		vi.advanceTimersByTime(5000)
		expect(results).toEqual([])
	})
})
