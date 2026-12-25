import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScreenVoiceEvents } from './screen-voice-events.js'

const capturedAt = 1_800_000_000_000
const stamp = capturedAt + 2_208_988_800_000
const picture = { size: { width: 2720, height: 900 }, turn: 1 }
const move = {
	op: 'ready',
	command_id: 'c1',
	input_video_capture_ntp_ms: stamp,
	command: { type: 'computer.move', x: { absolute: 2140 }, y: { absolute: 610 } },
}
const click = {
	op: 'ready',
	command_id: 'c2',
	input_video_capture_ntp_ms: stamp,
	command: { type: 'computer.click', button: 'left' },
}
const begin = {
	op: 'begin',
	command_id: 'c3',
	command_type: 'computer.text',
	input_video_capture_ntp_ms: stamp,
}
const text = '{"kind":"target","text":"Vento"}'
const delta = { op: 'delta', command_id: 'c3', field: 'text', append: text }
const ready = {
	op: 'ready',
	command_id: 'c3',
	input_video_capture_ntp_ms: stamp,
	command: { type: 'computer.text', text },
}
const stream = [move, click, begin, delta, ready]
const expected = {
	kind: 'task',
	task: 'Click "Vento".',
	at: { x: 787, y: 678, pixel: { x: 2140, y: 610, ...picture.size } },
	capturedAt,
}

function fixture(voice = true) {
	const result = vi.fn()
	const failed = vi.fn()
	const unrecognized = vi.fn()
	const events = new ScreenVoiceEvents({
		id: 'test',
		result,
		failed,
		unrecognized,
		interrupted: voice ? vi.fn() : undefined,
	})
	events.receive({ type: 'session.created', session: { id: 'test' } })
	let seq = 0
	const send = (updates: unknown[], context?: typeof picture) =>
		events.receive({ type: 'computer.commands', batch_seq: ++seq, updates }, context)
	return { events, result, failed, unrecognized, send }
}

// Each of four gaps independently either ends a batch or stays within it.
const partitions = Array.from({ length: 1 << (stream.length - 1) }, (_, mask) => {
	const packets: unknown[][] = []
	for (const [i, update] of stream.entries()) {
		if (!i || mask & (1 << (i - 1))) packets.push([])
		packets[packets.length - 1].push(update)
	}
	return { packets, shape: packets.map((packet) => packet.length).join('+') }
})

beforeEach(() => {
	vi.useFakeTimers()
	vi.setSystemTime(capturedAt + 100)
})
afterEach(() => vi.useRealTimers())

describe('one named control from a live pointer stream', () => {
	it.each(['1. Avenir', '1. Denedim, kayıtlara bak', '١'])(
		'binds the full numbered name %s to the move and click, even across packets',
		(label) => {
			const { result, send, unrecognized, failed } = fixture()
			const body = JSON.stringify({ kind: 'target', text: label })
			send([move, click, begin, { ...delta, append: body.slice(0, 4) }], picture)
			expect(result).not.toHaveBeenCalled()
			send(
				[
					{ ...delta, append: body.slice(4) },
					{ ...ready, command: { ...ready.command, text: body } },
				],
				picture,
			)
			expect(result).toHaveBeenCalledExactlyOnceWith(
				{ ...expected, task: `Click "${label}".` },
				'c2',
			)
			expect(unrecognized).not.toHaveBeenCalled()
			expect(failed).not.toHaveBeenCalled()
		},
	)
	it('reports a rejected label without logging the target or executing a partial click', () => {
		const { result, send, unrecognized, failed } = fixture()
		const body = JSON.stringify({ kind: 'target', text: '1. Private\n2. Extra' })
		send([move, click, begin, { ...ready, command: { ...ready.command, text: body } }], picture)
		expect(unrecognized).toHaveBeenCalledExactlyOnceWith('voiceIntentLabel')
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
	})
	it.each([1, 2, 3, 4])('drains a video gap after update %i without losing sync', (cut) => {
		const { events, result, failed, send } = fixture()
		send(stream.slice(0, cut), picture)
		events.pictureGap()
		send(stream.slice(cut), picture)
		expect(result).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
		expect(events.idle).toBe(true)
		send([
			{ ...begin, command_id: 'stop' },
			{
				...ready,
				command_id: 'stop',
				command: { type: 'computer.text', text: '{"kind":"stop","text":""}' },
			},
		])
		expect(result).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'stop' }))
	})
	it('requires a newer local picture even for a standalone selection after a gap', () => {
		const { events, result, failed, send } = fixture()
		events.pictureGap()
		vi.advanceTimersByTime(200)
		const select = (command_id: string, input_video_capture_ntp_ms: number) => [
			{ ...begin, command_id, input_video_capture_ntp_ms },
			{
				...ready,
				command_id,
				input_video_capture_ntp_ms,
				command: { type: 'computer.text', text: '{"kind":"select","text":"Vento","at":"787,678"}' },
			},
		]
		send(select('old', stamp), picture)
		send(select('no-sender', stamp + 200))
		expect(result).not.toHaveBeenCalled()
		send(select('restored', stamp + 250), picture)
		expect(result).toHaveBeenCalledExactlyOnceWith({
			...expected,
			at: { x: 787, y: 678 },
			capturedAt: capturedAt + 250,
		})
		expect(failed).not.toHaveBeenCalled()
	})
	it.each(partitions)(
		'publishes only the complete named selection across batches $shape',
		({ packets }) => {
			const { events, result, failed, send } = fixture()
			for (const packet of packets) {
				expect(result).not.toHaveBeenCalled()
				send(packet, { ...picture, size: { ...picture.size } })
			}
			expect(failed).not.toHaveBeenCalled()
			expect(result).toHaveBeenCalledExactlyOnceWith(expected, 'c2')
			expect(events.idle).toBe(true)
			expect(vi.getTimerCount()).toBe(0)
			events.close()
		},
	)

	it.each([1, 2, 3, 4])(
		'never publishes the first %i updates or continues them after close',
		(count) => {
			const { events, result, send } = fixture()
			send(stream.slice(0, count), picture)
			expect(events.idle).toBe(false)
			expect(result).not.toHaveBeenCalled()
			events.close()
			send(stream.slice(count), picture)
			expect(result).not.toHaveBeenCalled()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it('never promotes an unmatched or malformed pointer pair to a target', () => {
		for (const prefix of [
			[],
			[click],
			[move],
			[click, move],
			[{ ...move, command: { ...move.command, extra: 1 } }, click],
			[move, { ...click, command: { ...click.command, count: 2 } }],
			[move, { ...click, command_id: move.command_id }],
		]) {
			const { events, result, send } = fixture()
			if (prefix.length) send(prefix, picture)
			send([begin, delta, ready], picture)
			expect(result).not.toHaveBeenCalled()
			events.close()
		}
	})

	it('ignores a click that is sent twice, and publishes the named target once', () => {
		const { events, result, failed, send } = fixture()
		send([move, click, click], picture)
		send([begin, delta, ready], picture)
		expect(result).toHaveBeenCalledExactlyOnceWith(expected, 'c2')
		expect(failed).not.toHaveBeenCalled()
		events.close()
	})

	it('rejects additional fields on the named target command itself', () => {
		const { events, result, send } = fixture()
		send([move, click, begin, delta], picture)
		send([{ ...ready, command: { ...ready.command, action: 'launch' } }], picture)
		expect(result).not.toHaveBeenCalled()
		events.close()
	})

	it('never uses a second target name with different text from the streamed label', () => {
		const { events, result, send } = fixture()
		send([move, click, begin, { ...delta, append: text.slice(0, 10) }], picture)
		send([{ ...delta, append: text.slice(10).replace('Vento', 'Other') }, ready], picture)
		expect(result).not.toHaveBeenCalled()
		events.close()
	})

	it.each([
		{ kind: 'task', text: 'Open Mail.' },
		{ kind: 'select', text: 'Vento', at: '0,0' },
		{ kind: 'reply', text: 'Vento' },
		{ kind: 'target', text: 'Vento', app: 'Mail' },
		{ kind: 'target', text: 'Vento', at: '0,0' },
		{ kind: 'target', text: 'Vento', pixel: { x: 0, y: 0, ...picture.size } },
		{ kind: 'target', text: 'Vento" then type "' },
	])(
		'never substitutes another intent, extra field or unsafe label for the target (%#)',
		(body) => {
			const { events, result, send } = fixture()
			const value = JSON.stringify(body)
			send([move, click], picture)
			send(
				[
					begin,
					{ ...delta, append: value },
					{ ...ready, command: { ...ready.command, text: value } },
				],
				picture,
			)
			expect(result).not.toHaveBeenCalled()
			events.close()
		},
	)

	it('requires the same verified turn and display dimensions at every boundary', () => {
		for (const changed of [
			undefined,
			{ ...picture, turn: 2 },
			{ ...picture, size: { ...picture.size, width: 2700 } },
			{ ...picture, size: { ...picture.size, height: 901 } },
		]) {
			for (const boundary of [1, 2, 3, 4]) {
				const { events, result, send } = fixture()
				for (const [i, update] of stream.entries())
					send([update], i === boundary ? changed : picture)
				expect(result).not.toHaveBeenCalled()
				events.close()
			}
		}
	})

	it.each([0, 1, 2, 4])('requires matching capture times including update %i', (at) => {
		const { events, result, send } = fixture()
		send(
			stream.map((update, i) =>
				at === i ? { ...update, input_video_capture_ntp_ms: stamp + 1 } : update,
			),
			picture,
		)
		expect(result).not.toHaveBeenCalled()
		events.close()
	})

	it('reserves every id after publication, even if the next picture is fresh', () => {
		for (const repeated of ['c1', 'c2', 'c3']) {
			const { events, result, failed, send } = fixture()
			send(stream, picture)
			send(
				stream.map((update) => ({
					...update,
					command_id: update.command_id === repeated ? repeated : `new-${update.command_id}`,
					...('input_video_capture_ntp_ms' in update
						? { input_video_capture_ntp_ms: stamp + 1 }
						: {}),
				})),
				{ ...picture, turn: 2 },
			)
			expect(result).toHaveBeenCalledExactlyOnceWith(expected, 'c2')
			// The repeated id is left out: nothing runs twice, and the session goes on.
			expect(failed).not.toHaveBeenCalled()
			events.close()
		}
	})

	it('cannot reuse a claimed picture through a new turn and entirely new command ids', () => {
		const { events, result, send } = fixture()
		send(stream, picture)
		send(
			stream.map((update) => ({ ...update, command_id: `next-${update.command_id}` })),
			{
				...picture,
				turn: 2,
			},
		)
		expect(result).toHaveBeenCalledExactlyOnceWith(expected, 'c2')
		events.close()
	})

	it.each(['nack', 'review', 'cancel', 'timeout', 'stale frame'])(
		'invalidates an unfinished selection on %s',
		(reason) => {
			for (const count of [1, 2, 3, 4]) {
				const { events, result, failed, send } = fixture()
				send(stream.slice(0, count), picture)
				if (reason === 'nack') events.receive({ type: 'computer.input.nack' })
				if (reason === 'cancel') events.receive({ type: 'computer.command.cancelled' })
				if (reason === 'review') {
					events.receive({ type: 'computer.safety.started' })
					events.receive({ type: 'computer.safety.finished', outcome: 'allowed' })
				}
				if (reason === 'timeout') {
					vi.advanceTimersByTime(15_000)
					expect(failed).not.toHaveBeenCalled()
					expect(events.idle).toBe(true)
					expect(vi.getTimerCount()).toBe(0)
				}
				if (reason === 'stale frame') vi.advanceTimersByTime(5000)
				send(stream.slice(count), picture)
				if (reason === 'timeout' || reason === 'stale frame') {
					const fresh = Date.now() + 2_208_988_800_000
					send(
						stream.map((update) =>
							'input_video_capture_ntp_ms' in update
								? { ...update, input_video_capture_ntp_ms: fresh }
								: update,
						),
						{ ...picture, turn: 2 },
					)
				}
				expect(result).not.toHaveBeenCalled()
				events.close()
				expect(vi.getTimerCount()).toBe(0)
				vi.setSystemTime(capturedAt + 100)
			}
		},
	)

	it('never uses a pointer from a typed question or a voice event lacking local picture evidence', () => {
		for (const voice of [true, false]) {
			const { events, result, send } = fixture(voice)
			send([move, click], voice ? undefined : picture)
			send([begin, delta, ready], picture)
			expect(result).not.toHaveBeenCalled()
			events.close()
		}
	})
})
