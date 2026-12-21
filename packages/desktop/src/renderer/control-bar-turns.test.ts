import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	SCREEN_VOICE_HEALTH_STAGES,
	VOICE_RESPONSE_WINDOW_MS,
} from '../shared/control-bar-voice.js'
import {
	MicrophoneTurns,
	ScreenVoiceFeedback,
	prepareMicrophoneObserver,
} from './control-bar-turns.js'
it('separates two requests over a steady low background without treating the background as a request', () => {
	const health = vi.fn()
	const turns = new MicrophoneTurns(health)
	let at = 0
	const sample = (level: number) => {
		at += 32
		turns.sample(level, at)
	}
	const background = () => sample(at % 64 ? 0.0053 : 0.0051)
	for (let i = 0; i < 40; i++) {
		background()
		expect(turns.recent(at, 'command')).toBeUndefined()
	}
	expect(health.mock.calls.filter(([stage]) => stage === 'noiseAdapted')).toHaveLength(1)
	let previous = 0
	for (let request = 0; request < 2; request++) {
		for (const level of [0.025, 0.04, 0.019, 0.029]) sample(level)
		expect(turns.recent(at, 'command')).toBeUndefined()
		expect(health).toHaveBeenLastCalledWith('speechActive')
		background()
		background()
		expect(turns.recent(at, 'command')).toBeUndefined()
		expect(health).toHaveBeenLastCalledWith('quietPending')
		background()
		const command = turns.recent(at, 'command')
		expect(command).toBeGreaterThan(previous)
		expect(health).toHaveBeenLastCalledWith('quietReady')
		previous = command ?? 0
		for (let i = 0; i < 18; i++) background()
		expect(turns.recent(at, 'command')).toBe(command)
	}
})

function backgroundMeter() {
	const health = vi.fn()
	const turns = new MicrophoneTurns(health)
	let at = 0
	const sample = (rms: number) => {
		at += 32
		return turns.sample(rms, at)
	}
	return { health, sample, command: (delay = 0) => turns.recent(at + delay, 'command') }
}

it('learns a steady low background through brief dips without granting a turn for the noise', () => {
	const { health, sample, command } = backgroundMeter()
	for (let i = 0; i < 60; i++) {
		sample(i % 6 === 5 ? 0.0028 : i % 2 ? 0.0056 : 0.0051)
		expect(command()).toBeUndefined()
	}
	expect(health.mock.calls.filter(([stage]) => stage === 'noiseAdapted')).toHaveLength(1)
	for (const rms of [0.022, 0.032, 0.019, 0.035, 0.0053, 0.0052]) sample(rms)
	expect(command()).toBeUndefined()
	expect(health).toHaveBeenLastCalledWith('quietPending')
	sample(0.0055)
	expect(command()).toBeGreaterThan(0)
	expect(command(101)).toBeUndefined()
})

it('does not treat a background rebound after a slight volume dip as another request', () => {
	const { sample, command } = backgroundMeter()
	for (let i = 0; i < 24; i++) sample(0.005)
	for (const rms of [0.022, 0.032, 0.019, 0.035, 0.0053, 0.0052, 0.0052]) sample(rms)
	const turn = command()
	expect(turn).toBeGreaterThan(0)
	for (let i = 0; i < 16; i++) sample(0.0039)
	for (let i = 0; i < 8; i++) {
		expect(sample(0.005)).toBe(false)
		expect(command()).toBe(turn)
	}
	for (let i = 0; i < 210; i++) sample(0.005)
	expect(command()).toBeUndefined()
	// Genuine quiet lowers the learned limit again.
	for (let i = 0; i < 16; i++) sample(0.001)
	expect(sample(0.005)).toBe(true)
})

it('requires clear speech to start a turn above a learned background', () => {
	const { sample, command } = backgroundMeter()
	for (let i = 0; i < 24; i++) sample(i % 6 === 5 ? 0.0028 : 0.005)
	for (const rms of [0.0074, 0.0076, 0.0075, 0.0074, 0.005, 0.005, 0.005]) {
		sample(rms)
		expect(command()).toBeUndefined()
	}
	for (const rms of [0.012, 0.011, 0.014, 0.005, 0.005, 0.005]) sample(rms)
	expect(command()).toBeGreaterThan(0)
})

it('never learns a loud passage, an unstable tail or a sparse stream as silence', () => {
	for (const [low, high, step] of [
		[0.02, 0.02, 32],
		[0.0041, 0.0078, 32],
		[0.005, 0.005, 104],
	]) {
		const health = vi.fn()
		const turns = new MicrophoneTurns(health)
		for (let i = 1; i <= 60; i++) {
			turns.sample(i % 2 ? low : high, i * step)
			expect(turns.recent(i * step, 'command')).toBeUndefined()
		}
		expect(health).not.toHaveBeenCalledWith('noiseAdapted')
	}
})

it('does not carry a noise estimate past interruption, or mistake late meter data for speech', () => {
	const health = vi.fn()
	const turns = new MicrophoneTurns(health)
	for (let i = 1; i <= 20; i++) turns.sample(0.005, i * 32)
	turns.interrupt(650)
	for (let i = 1; i <= 4; i++) turns.sample(0.005, 650 + i * 32)
	expect(turns.recent(778, 'command')).toBeUndefined()
	expect(health).toHaveBeenLastCalledWith('speechActive')
	expect(turns.recent(880, 'command')).toBeUndefined()
	expect(health).toHaveBeenLastCalledWith('meterStale')
	expect(turns.recent(8000, 'command')).toBeUndefined()
	expect(health).toHaveBeenLastCalledWith('speechExpired')
})

it('keeps the turn visible for interruption but withholds automation during ongoing input', () => {
	const turns = new MicrophoneTurns()
	for (const at of [32, 64, 96]) turns.sample(0.04, at)
	expect(turns.recent(96)).toBe(1)
	expect(turns.recent(96, 'command')).toBeUndefined()
	for (const at of [128, 160, 160, 128]) turns.sample(0, at)
	expect(turns.recent(160, 'command')).toBeUndefined()
	turns.sample(0, 192)
	expect(turns.recent(192, 'command')).toBe(1)
	expect(turns.recent(320, 'command')).toBeUndefined()
	turns.sample(0.04, 352)
	expect(turns.recent(352, 'command')).toBeUndefined()
	turns.interrupt(360)
	for (const at of [390, 422, 454]) turns.sample(0, at)
	expect(turns.recent(454, 'command')).toBeUndefined()
})

it('invalidates a settled command when speech resumes in the same short pause', () => {
	const turns = new MicrophoneTurns()
	for (const at of [32, 64, 96]) turns.sample(0.04, at)
	for (const at of [128, 160, 192]) turns.sample(0, at)
	const begin = turns.recent(192, 'command')
	expect(begin).toBe(1)
	for (const at of [224, 256, 288, 320]) {
		turns.sample(0.04, at)
		expect(turns.recent(at, 'command')).toBeUndefined()
	}
	expect(turns.recent(320)).toBe(2)
	for (const at of [352, 384]) turns.sample(0, at)
	expect(turns.recent(384, 'command')).toBeUndefined()
	turns.sample(0, 416)
	const ready = turns.recent(416, 'command')
	expect(ready).not.toBe(begin)
	expect(ready).toBe(2)
	expect(turns.recent(416, 'command')).toBe(ready)
})

it('keeps uninterrupted speech on one serial if no command used the pause', () => {
	const turns = new MicrophoneTurns()
	for (const at of [32, 64, 96]) turns.sample(0.04, at)
	for (const at of [128, 160, 192]) turns.sample(0, at)
	expect(turns.recent(192)).toBe(1)
	for (const at of [224, 256, 288]) turns.sample(0.04, at)
	for (const at of [320, 352, 384]) turns.sample(0, at)
	expect(turns.recent(384, 'command')).toBe(1)
})

it('does not combine sparse meter readings into a second turn on a short pause', () => {
	const turns = new MicrophoneTurns()
	for (const at of [32, 64, 96]) turns.sample(0.04, at)
	for (const at of [128, 160, 192]) turns.sample(0, at)
	expect(turns.recent(192, 'command')).toBe(1)
	for (const at of [224, 352, 480]) turns.sample(0.04, at)
	for (const at of [512, 544, 576]) turns.sample(0, at)
	expect(turns.recent(576, 'command')).toBe(1)
})

it.each([[0.04], [0.04, 0.04], [0.04, 0, 0.04, 0, 0.04], [0.005, 0.005, 0.005, 0.005]])(
	'never issues a second serial for a short or quiet tail (%#)',
	(...tail) => {
		const turns = new MicrophoneTurns()
		let at = 0
		const sample = (level: number) => {
			at += 32
			turns.sample(level, at)
		}
		for (const level of [0.04, 0.04, 0.04, 0, 0, 0]) sample(level)
		expect(turns.recent(at, 'command')).toBe(1)
		for (const level of [...tail, 0, 0, 0]) sample(level)
		expect(turns.recent(at, 'command')).toBe(1)
	},
)

describe('foreground speech over residual audio', () => {
	function stream() {
		const meter = new MicrophoneTurns()
		let at = 0
		const feed = (...levels: number[]) => {
			for (const rms of levels) {
				at += 32
				meter.sample(rms, at)
			}
		}
		return {
			feed,
			read: (age = 0) => meter.commandTurn(at + age),
			quiet: () => meter.recent(at, 'command'),
			reset: () => meter.interrupt(at),
		}
	}
	const words = [0.091, 0.103, 0.082, 0.078]
	const background = [0.012, 0.009, 0.013, 0.015, 0.014, 0.008]

	it('separates two requests while keeping the residual signal out of the settled path', () => {
		const { feed, read, quiet } = stream()
		feed(...words, ...background.slice(0, 5))
		expect(read()).toEqual({ speaking: 1, live: true })
		feed(background[5])
		expect(read()).toEqual({ speaking: 1, live: true, tail: true })
		expect(quiet()).toBeUndefined()
		for (let i = 0; i < 12; i++) feed(...background)
		expect(read()).toEqual({ speaking: 1, tail: true })
		for (let i = 0; i < 22; i++) feed(...background)
		expect(read()).toEqual({ speaking: 1 })
		feed(...words, ...background)
		expect(read()).toEqual({ speaking: 2, live: true, tail: true })
		expect(quiet()).toBeUndefined()
	})

	it('does not revive expired contrast after renewed audio or a worklet gap', () => {
		const { feed, read } = stream()
		feed(...words, ...Array(60).fill(0.009))
		expect(read()).toEqual({ speaking: 1, tail: true })
		expect(read(110)).toEqual({ speaking: 1 })
		feed(0.032, ...background)
		expect(read()).not.toMatchObject({ tail: true })
	})

	it('allows a low rebound after genuine quiet without restoring a live launch', () => {
		const { feed, read } = stream()
		feed(...words, 0, 0, 0)
		expect(read()).toBe(1)
		feed(...background)
		expect(read()).toEqual({ speaking: 1, tail: true })
		feed(...words)
		expect(read()).toEqual({ speaking: 2, live: true })
	})

	it('does not double-count a quieter resumption before a stronger rise', () => {
		const { feed, read } = stream()
		feed(...words, 0, 0, 0)
		expect(read()).toBe(1)
		feed(...background, ...background, ...background, 0.03, 0.03, 0.03)
		expect(read()).toEqual({ speaking: 2, live: true })
		feed(...words)
		expect(read()).toEqual({ speaking: 2, live: true })
	})

	it('counts a gradual rise back above the foreground level only once', () => {
		const { feed, read } = stream()
		feed(...words, 0, 0, 0)
		expect(read()).toBe(1)
		feed(...background, ...background, ...background, 0.03, 0.03, 0.06)
		expect(read()).toEqual({ speaking: 2, live: true })
		feed(0.06, 0.06)
		expect(read()).toEqual({ speaking: 2, live: true })
		feed(0.06, ...background)
		expect(read()).toEqual({ speaking: 2, live: true, tail: true })
	})

	it('rejects a missing, isolated or expired peak, an interrupted drop and an equally strong speaker', () => {
		for (const levels of [
			background,
			[0.25, ...background],
			[...words, ...background, 0.065],
			[...words, ...Array(10).fill(0.035)],
			[...words, ...Array(200).fill(0.009)],
		]) {
			const { feed, read } = stream()
			feed(...levels)
			expect(read()).not.toMatchObject({ tail: true })
		}
		const { feed, read, reset } = stream()
		feed(...words, ...background)
		expect(read(101)).toEqual({ speaking: 1 })
		reset()
		feed(...background)
		expect(read()).toEqual({ speaking: 2 })
	})
})

it('distinguishes fresh sustained microphone activity from quiet, stale and single impulses', () => {
	const turns = new MicrophoneTurns()
	for (const at of [50, 100, 150]) turns.sample(0.001, at)
	expect(turns.recent(150)).toBeUndefined()
	turns.sample(0.1, 200)
	expect(turns.recent(200)).toBeUndefined()
	for (const at of [800, 850, 900, 950]) turns.sample(0.03, at)
	expect(turns.recent(1200)).toBe(1)
	expect(turns.recent(5480)).toBe(1)
	expect(turns.recent(6951)).toBeUndefined()
	for (const at of [7000, 7050, 7100]) turns.sample(0.06, at)
	expect(turns.recent(7300)).toBe(2)
})

it('invalidates an old turn immediately when a separate utterance starts', () => {
	const turns = new MicrophoneTurns()
	for (const at of [100, 132, 164]) turns.sample(0.03, at)
	expect(turns.recent(164)).toBe(1)
	turns.sample(0.03, 850)
	expect(turns.recent(850)).toBeUndefined()
	turns.sample(0.03, 882)
	turns.sample(0.03, 914)
	expect(turns.recent(914)).toBe(2)
})

describe('a short sound after a finished request', () => {
	const spoken = (blocks: number) => {
		const health = vi.fn()
		const turns = new MicrophoneTurns(health)
		for (const at of [100, 132, 164]) turns.sample(0.03, at)
		for (let i = 0; i < blocks; i++) turns.sample(0.03, 850 + i * 32)
		const end = 850 + (blocks - 1) * 32
		return { turns, health, quiet: (n: number) => turns.sample(0, end + n * 32), end }
	}

	it.each([1, 2])('suspends the request and gives it back after %s blocks', (blocks) => {
		const { turns, quiet, end } = spoken(blocks)
		expect(turns.commandTurn(end)).toBeUndefined()
		quiet(1)
		quiet(2)
		expect(turns.commandTurn(end + 64)).toBeUndefined()
		quiet(3)
		expect(turns.commandTurn(end + 96)).toBe(1)
	})

	it('never gives it back once the sound is a request of its own', () => {
		const { turns, quiet, end } = spoken(3)
		for (const n of [1, 2, 3]) quiet(n)
		expect(turns.commandTurn(end + 96)).toBe(2)
	})

	it('keeps the age of the request, not of the sound', () => {
		const { turns, health } = spoken(1)
		for (let at = 882; at <= 6164; at += 32) turns.sample(0, at)
		expect(turns.commandTurn(6164)).toBe(1)
		expect(turns.commandTurn(6165)).toBeUndefined()
		expect(health).toHaveBeenLastCalledWith('speechExpired')
	})

	it('forgets it after a missing picture, a question or an interruption', () => {
		for (const end of ['retire', 'interrupt'] as const) {
			const { turns, quiet, end: at } = spoken(1)
			turns[end](at)
			for (const n of [1, 2, 3]) quiet(n)
			expect(turns.recent(at + 96)).toBeUndefined()
			expect(turns.commandTurn(at + 96)).toBeUndefined()
		}
	})
})

describe('a soft run counted before the background is known', () => {
	// Audio-clock times only: one 32 ms worklet block per sample, no timers.
	function meter() {
		const health = vi.fn()
		const turns = new MicrophoneTurns(health)
		let at = 0
		const feed = (...levels: number[]) => {
			for (const rms of levels) {
				at += 32
				turns.sample(rms, at)
			}
		}
		const words = () => health.mock.calls.map(([word]) => word)
		return { turns, health, feed, now: () => at, words }
	}
	// A soft request: clear, but never a strong block.
	const request = [0.012, 0.013, 0.011, 0.012, 0.012]
	// Over a second of quiet, so a later sound starts a run of its own.
	const pause = Array(40).fill(0)
	// A steady sound around the fixed threshold, such as a fan or a room's hum.
	const hum = (blocks: number) =>
		Array.from(
			{ length: blocks },
			(_, i) => [0.0042, 0.0045, 0.0039, 0.0044, 0.0043, 0.0041][i % 6],
		)
	const serialOf = (turn: number | { speaking: number } | undefined) =>
		typeof turn === 'object' ? turn.speaking : turn

	it('keeps a finished request when the background it counted is learnt', () => {
		const { turns, health, feed, now, words } = meter()
		feed(...request)
		const end = now()
		// Reading the request itself does not keep it from coming back.
		expect(turns.recent(end)).toBe(1)
		feed(...pause, ...hum(16), 0, 0, 0)
		expect(words()).toEqual(
			expect.arrayContaining(['finishedReplaced', 'speechRestored', 'noiseAdapted']),
		)
		expect(words()).not.toContain('speechRetracted')
		expect(turns.recent(now(), 'command')).toBe(1)
		expect(health).toHaveBeenLastCalledWith('quietReady')
		expect(turns.commandTurn(now())).toBe(1)
		// The request keeps its own age, not that of the sound after it.
		while (now() - end <= VOICE_RESPONSE_WINDOW_MS) feed(0)
		expect(turns.recent(now(), 'command')).toBeUndefined()
		expect(health).toHaveBeenLastCalledWith('speechExpired')
		// The withdrawn serial was never seen, so the next request takes the next number.
		feed(0.03, 0.04, 0.035, 0, 0, 0)
		expect(turns.recent(now(), 'command')).toBe(2)
	})

	it.each(['observe', 'command', 'commandTurn', 'retire'] as const)(
		'never gives the request back once a read returned the run (%s)',
		(read) => {
			const { turns, feed, now, words } = meter()
			feed(...request, ...pause, ...hum(4))
			let served: number | undefined
			if (read === 'observe') served = turns.recent(now())
			else if (read === 'commandTurn') served = serialOf(turns.commandTurn(now()))
			else if (read === 'retire') served = turns.retire(now())
			else {
				// A short pause inside the run settles it for a command.
				feed(0, 0, 0)
				served = turns.recent(now(), 'command')
			}
			expect(served).toBe(2)
			feed(...hum(16), 0, 0, 0)
			expect(words()).toEqual(expect.arrayContaining(['speechRetracted', 'noiseAdapted']))
			expect(words()).not.toContain('speechRestored')
			expect(turns.recent(now())).toBeUndefined()
			expect(turns.commandTurn(now())).toBeUndefined()
			feed(0.03, 0.04, 0.035, 0, 0, 0)
			expect(turns.recent(now(), 'command')).toBe(3)
		},
	)

	it('never returns a smaller serial than one it returned before', () => {
		// A fixed pseudo-random mix of requests, soft runs, pauses, gaps and reads.
		let seed = 0x5eed
		const random = () => {
			seed = (seed + 0x6d2b79f5) | 0
			let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296
		}
		const health = vi.fn()
		for (let round = 0; round < 60; round++) {
			const turns = new MicrophoneTurns(health)
			let at = 0
			let highest = 0
			const check = (value: number | { speaking: number } | undefined) => {
				const serial = serialOf(value)
				if (serial === undefined) return
				expect(serial).toBeGreaterThanOrEqual(highest)
				highest = serial
			}
			for (let step = 0; step < 80; step++) {
				const pick = random()
				const blocks = 1 + Math.floor(random() * 14)
				const levels =
					pick < 0.2
						? Array(blocks).fill(0.02 + random() * 0.05)
						: pick < 0.45
							? hum(blocks)
							: pick < 0.6
								? Array(blocks).fill(0.008 + random() * 0.006)
								: Array(blocks).fill(random() * 0.003)
				// Now and then the worklet skips a few blocks, or the stream is interrupted.
				if (random() < 0.08) at += 96 + Math.floor(random() * 400)
				if (random() < 0.02) turns.interrupt(at)
				for (const rms of levels) {
					at += 32
					turns.sample(rms, at)
					const read = random()
					if (read < 0.05) check(turns.recent(at))
					else if (read < 0.1) check(turns.recent(at, 'command'))
					else if (read < 0.13) check(turns.commandTurn(at))
					else if (read < 0.14) check(turns.retire(at))
				}
			}
		}
		// The mix took runs back both before and after a read returned them.
		const words = health.mock.calls.map(([word]) => word)
		expect(words).toContain('speechRestored')
		expect(words).toContain('speechRetracted')
	})

	it('never makes a turn of a steady fan alone', () => {
		for (const fan of [
			hum(320),
			Array.from({ length: 320 }, (_, i) => (i % 2 ? 0.0053 : 0.0051)),
		]) {
			for (const reads of ['command', 'commandTurn'] as const) {
				const { turns, now, feed, words } = meter()
				for (const rms of fan) {
					feed(rms)
					if (reads === 'command') expect(turns.recent(now(), 'command')).toBeUndefined()
					else expect(typeof turns.commandTurn(now())).not.toBe('number')
				}
				expect(turns.recent(now())).toBeUndefined()
				expect(turns.commandTurn(now())).toBeUndefined()
				expect(words()).toContain('speechRetracted')
				expect(words()).not.toContain('speechRestored')
				expect(words()).not.toContain('finishedReplaced')
			}
		}
	})

	it('reports only words the diagnostics accept', () => {
		for (const word of ['finishedReplaced', 'speechRetracted', 'speechRestored'] as const)
			expect(SCREEN_VOICE_HEALTH_STAGES).toContain(word)
	})
})

it('requires fresh, distinct samples after an interruption', () => {
	const turns = new MicrophoneTurns()
	for (const at of [100, 132, 164]) turns.sample(0.1, at)
	turns.interrupt(220)
	for (const at of [132, 164, 196, 220, 252, 252, 252, 284]) turns.sample(0.1, at)
	expect(turns.recent(284)).toBeUndefined()
	turns.sample(0.1, 316)
	expect(turns.recent(316)).toBe(2)
})

afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

it('shows sustained input once, waits for quiet, and briefly reports a missing reply', () => {
	vi.useFakeTimers()
	const show = vi.fn()
	const meter = new ScreenVoiceFeedback(() => true, show)
	for (let i = 0; i < 32; i++) {
		meter.sample(0.002, performance.now())
		vi.advanceTimersByTime(32)
	}
	for (const level of [0.2, 0.1, 0.001, 0.002, 0, 0.2]) {
		meter.sample(level, performance.now())
		vi.advanceTimersByTime(32)
	}
	expect(show).not.toHaveBeenCalled()
	expect(vi.getTimerCount()).toBe(0)
	for (let i = 0; i < 500; i++) {
		vi.advanceTimersByTime(32)
		meter.sample(0.02, performance.now())
	}
	expect(show).toHaveBeenCalledExactlyOnceWith('audio')
	expect(vi.getTimerCount()).toBe(1)
	vi.advanceTimersByTime(499)
	expect(show).toHaveBeenCalledOnce()
	vi.advanceTimersByTime(1)
	expect(show).toHaveBeenLastCalledWith('waiting')
	vi.advanceTimersByTime(5999)
	expect(show).toHaveBeenCalledTimes(2)
	vi.advanceTimersByTime(1)
	expect(show).toHaveBeenLastCalledWith('unanswered')
	vi.advanceTimersByTime(60_000)
	expect(show.mock.calls).toEqual([['audio'], ['waiting'], ['unanswered'], [undefined]])
	expect(vi.getTimerCount()).toBe(0)
})

it('drives local wave heights with measured input, without granting a turn or inventing activity', () => {
	vi.useFakeTimers()
	const draw = vi.fn()
	const show = vi.fn()
	const meter = new ScreenVoiceFeedback(() => true, show, undefined, draw)
	for (const at of [0, 32, 64]) meter.sample(0.005, at)
	expect(draw).not.toHaveBeenCalled()
	meter.sample(0.005, 96)
	meter.sample(0.02, 128)
	meter.sample(0.5, 160)
	meter.sample(0, 192)
	expect(draw.mock.calls).toEqual([[0.25], [0.5], [1], [0]])
	expect(show).toHaveBeenCalledExactlyOnceWith('audio')
	meter.reset()
	expect(vi.getTimerCount()).toBe(0)
})

it('distinguishes low input only after a sustained weak signal goes unanswered', () => {
	vi.useFakeTimers()
	const show = vi.fn()
	const meter = new ScreenVoiceFeedback(() => true, show)
	const speak = (rms: number) => {
		for (let i = 0; i < 8; i++) {
			vi.advanceTimersByTime(32)
			meter.sample(rms, performance.now())
		}
	}
	speak(0.003)
	expect(show).not.toHaveBeenCalled()
	speak(0.005)
	expect(show).toHaveBeenCalledExactlyOnceWith('audio')
	vi.advanceTimersByTime(6499)
	expect(show).toHaveBeenLastCalledWith('waiting')
	vi.advanceTimersByTime(1)
	expect(show).toHaveBeenLastCalledWith('low')
	speak(0.02)
	vi.advanceTimersByTime(6500)
	expect(show).toHaveBeenLastCalledWith('unanswered')
	speak(0.005)
	meter.reset()
	vi.advanceTimersByTime(6500)
	expect(show).toHaveBeenLastCalledWith(undefined)
	expect(vi.getTimerCount()).toBe(0)
})

it('replaces an outstanding wait on new speech and suppresses the tail of a settled turn', () => {
	vi.useFakeTimers()
	const show = vi.fn()
	let available = true
	const meter = new ScreenVoiceFeedback(() => available, show)
	const speak = () => {
		for (let i = 0; i < 6; i++) {
			vi.advanceTimersByTime(32)
			meter.sample(0.04, performance.now())
		}
	}
	speak()
	vi.advanceTimersByTime(6000)
	speak()
	vi.advanceTimersByTime(800)
	expect(show.mock.calls).toEqual([['audio'], ['waiting'], ['audio'], ['waiting']])
	meter.reset()
	speak()
	meter.reset()
	speak()
	expect(show.mock.calls.slice(4)).toEqual([[undefined], ['audio'], [undefined]])
	expect(vi.getTimerCount()).toBe(0)
	vi.advanceTimersByTime(1000)
	available = false
	speak()
	available = true
	speak()
	expect(vi.getTimerCount()).toBe(0)
	vi.advanceTimersByTime(1000)
	speak()
	vi.advanceTimersByTime(500)
	available = false
	vi.advanceTimersByTime(6000)
	expect(show).not.toHaveBeenCalledWith('unanswered')
	expect(show).toHaveBeenLastCalledWith(undefined)
	expect(vi.getTimerCount()).toBe(0)
})

it('restores only the meter on sustained input after a reply without a long pause', () => {
	vi.useFakeTimers()
	const show = vi.fn()
	const draw = vi.fn()
	const read = vi.fn()
	const meter = new ScreenVoiceFeedback(() => true, show, read, draw)
	const speak = (count: number) => {
		for (let i = 0; i < count; i++) {
			vi.advanceTimersByTime(32)
			meter.sample(0.04, performance.now())
		}
	}
	speak(4)
	expect(read).toHaveBeenCalledOnce()
	meter.reset()
	show.mockClear()
	read.mockClear()
	speak(7)
	expect(show).not.toHaveBeenCalled()
	expect(draw).toHaveBeenLastCalledWith(0)
	speak(1)
	expect(draw.mock.lastCall?.[0]).toBeGreaterThan(0)
	speak(200)
	expect(show).toHaveBeenCalledExactlyOnceWith('audio')
	expect(vi.getTimerCount()).toBe(1)
	vi.advanceTimersByTime(12_000)
	expect(show.mock.calls).toEqual([['audio'], [undefined]])
	expect(draw).toHaveBeenLastCalledWith(0)
	expect(read).not.toHaveBeenCalled()
	expect(vi.getTimerCount()).toBe(0)
	speak(4)
	vi.advanceTimersByTime(500)
	expect(show).toHaveBeenLastCalledWith('waiting')
	expect(read).toHaveBeenCalledOnce()
	meter.reset()
})

it('requires fresh clear input after a blocked interval and ignores repeated short tails', () => {
	vi.useFakeTimers()
	let available = false
	const show = vi.fn()
	const meter = new ScreenVoiceFeedback(() => available, show)
	const sample = (level: number, count = 1) => {
		for (let i = 0; i < count; i++) {
			vi.advanceTimersByTime(32)
			meter.sample(level, performance.now())
		}
	}
	sample(0.04, 20)
	available = true
	for (const level of [0.005, 0, 0.006, 0]) {
		sample(0.04, 7)
		sample(level)
	}
	sample(0.005, 60)
	sample(0.04, 7)
	expect(show).not.toHaveBeenCalled()
	expect(vi.getTimerCount()).toBe(0)
	sample(0.04)
	expect(show).toHaveBeenCalledExactlyOnceWith('audio')
	available = false
	sample(0.04)
	vi.advanceTimersByTime(10_000)
	expect(show.mock.calls).toEqual([['audio'], [undefined]])
	expect(vi.getTimerCount()).toBe(0)
})

const first = { id: 'one', at: 0, packets: 10, bytes: 420, energy: 0.1 }

it.each([
	[{ ...first, at: 1600, packets: 20, bytes: 610 }, 'sent'],
	[{ ...first, at: 1600, energy: 0.4 }, 'stalled'],
	[{ ...first, at: 1600 }, 'waiting'],
	[{ ...first, at: 1600, packets: 1, bytes: 80 }, 'waiting'],
	[{ ...first, id: 'two', at: 1600, packets: 20, bytes: 610 }, 'waiting'],
	[{ ...first, at: 200, energy: 0.4 }, 'waiting'],
	[undefined, 'waiting'],
] as const)('checks transport without acknowledging a reply (%o)', async (last, expected) => {
	vi.useFakeTimers()
	const show = vi.fn()
	const read = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(last)
	const meter = new ScreenVoiceFeedback(() => true, show, read)
	for (const at of [0, 32, 64, 96]) meter.sample(0.1, at)
	await vi.advanceTimersByTimeAsync(1500)
	expect(read).toHaveBeenCalledTimes(2)
	expect(show).toHaveBeenLastCalledWith(expected)
	await vi.advanceTimersByTimeAsync(9000)
	expect(show).toHaveBeenLastCalledWith(undefined)
	expect(vi.getTimerCount()).toBe(0)
})

it('ignores delayed sender stats after settling or starting another utterance', async () => {
	vi.useFakeTimers()
	const show = vi.fn()
	let release!: (value: typeof first) => void
	const pending = new Promise<typeof first>((resolve) => {
		release = resolve
	})
	const read = vi
		.fn()
		.mockResolvedValue(first)
		.mockResolvedValueOnce(first)
		.mockReturnValueOnce(pending)
	const meter = new ScreenVoiceFeedback(() => true, show, read)
	for (const at of [0, 32, 64, 96]) meter.sample(0.1, at)
	await vi.advanceTimersByTimeAsync(1600)
	meter.reset()
	for (const at of [1600, 1632, 1664, 1696]) meter.sample(0.1, at)
	await vi.advanceTimersByTimeAsync(500)
	release({ ...first, at: 2000, bytes: 900, packets: 45 })
	await vi.advanceTimersByTimeAsync(0)
	expect(show).toHaveBeenLastCalledWith('waiting')
	meter.reset()
	expect(vi.getTimerCount()).toBe(0)
})

function fakeMeter(
	feedback?: ScreenVoiceFeedback,
	onBuffer?: (quiet: boolean) => void,
	silent?: () => void,
) {
	let loaded!: () => void
	const ready = new Promise<void>((resolve) => {
		loaded = resolve
	})
	const port = {
		onmessage: undefined as ((event: { data: number[] }) => void) | undefined,
		close: vi.fn(),
	}
	const node = { port, disconnect: vi.fn() }
	const source = { connect: vi.fn(), disconnect: vi.fn() }
	const mic = Object.assign(new EventTarget(), { readyState: 'live', enabled: true, muted: false })
	const context = Object.assign(new EventTarget(), {
		state: 'running',
		currentTime: 0,
		resume: vi.fn(async () => {}),
		close: vi.fn(async () => {}),
		createMediaStreamSource: vi.fn(() => source),
		audioWorklet: { addModule: vi.fn(async () => {}) },
	})
	vi.stubGlobal('document', { baseURI: 'file:///namzu/' })
	vi.stubGlobal('AudioContext', function FakeAudioContext() {
		return context
	})
	vi.stubGlobal('MediaStream', function FakeMediaStream() {})
	vi.stubGlobal('AudioWorkletNode', function FakeAudioWorkletNode() {
		loaded()
		return node
	})
	const lifetime = new AbortController()
	const attach = prepareMicrophoneObserver(lifetime.signal, feedback, undefined, onBuffer, silent)
	const connect = () => attach?.(mic as unknown as MediaStreamTrack)
	return { context, lifetime, mic, connect, source, node, port, ready }
}

it('settles speech over a learned background without reopening feedback on the rebound', async () => {
	vi.useFakeTimers()
	const show = vi.fn()
	const feedback = new ScreenVoiceFeedback(() => true, show)
	const { context, lifetime, connect, port, ready } = fakeMeter(feedback)
	await ready
	const recent = connect()
	let at = 0
	const sample = (level: number) => {
		at += 32
		vi.advanceTimersByTime(32)
		context.currentTime = at / 1000
		port.onmessage?.({ data: [level, context.currentTime] })
	}
	for (const rms of [0.022, 0.032, 0.019, 0.035]) sample(rms)
	expect(recent?.('command')).toEqual({ speaking: 1, live: true })
	for (let i = 0; i < 32; i++) sample(i % 6 === 5 ? 0.0028 : 0.005)
	expect(recent?.('command')).toBe(1)
	for (let i = 0; i < 16; i++) sample(0.0039)
	for (let i = 0; i < 8; i++) sample(0.005)
	expect(show.mock.calls).toEqual([['audio'], ['waiting']])
	expect(recent?.('command')).toBe(1)
	for (const rms of [0.024, 0.023, 0.022, 0.025]) sample(rms)
	expect(show).toHaveBeenLastCalledWith('audio')
	expect(recent?.('command')).toEqual({ speaking: 2, live: true })
	lifetime.abort()
})

it('marks only fresh strong input as live, including the first two quiet blocks', async () => {
	const { context, lifetime, connect, port, ready } = fakeMeter()
	await ready
	const recent = connect()
	const sample = (level: number) => {
		context.currentTime += 0.032
		port.onmessage?.({ data: [level, context.currentTime] })
	}
	for (const level of [0.01, 0.01, 0.01, 0.02, 0.02]) sample(level)
	expect(recent?.('command')).toEqual({ speaking: 1 })
	sample(0.02)
	expect(recent?.()).toBe(1)
	expect(recent?.('command')).toEqual({ speaking: 1, live: true })
	for (let i = 0; i < 2; i++) {
		sample(0)
		expect(recent?.('command')).toEqual({ speaking: 1, live: true })
	}
	sample(0)
	expect(recent?.('command')).toBe(1)
	// A resumed turn may not inherit strong evidence from the previous serial.
	for (const level of [0.02, 0.02]) {
		sample(level)
		expect(recent?.('command')).toEqual({ speaking: 1 })
	}
	sample(0.01)
	expect(recent?.('command')).toEqual({ speaking: 2 })
	for (const level of [0.02, 0.02, 0.02]) sample(level)
	expect(recent?.('command')).toEqual({ speaking: 2, live: true })
	context.currentTime += 0.101
	expect(recent?.('command')).toEqual({ speaking: 2 })
	sample(0.02)
	expect(recent?.('command')).toEqual({ speaking: 2 })
	lifetime.abort()
})

it('requires independent strong evidence after mute, suspension or a new serial', async () => {
	const { context, mic, lifetime, connect, port, ready } = fakeMeter()
	await ready
	const recent = connect()
	const sample = (level: number) => {
		context.currentTime += 0.032
		port.onmessage?.({ data: [level, context.currentTime] })
	}
	for (const level of [0.03, 0.04, 0.02]) sample(level)
	expect(recent?.('command')).toEqual({ speaking: 1, live: true })
	mic.muted = true
	mic.dispatchEvent(new Event('mute'))
	expect(recent?.('command')).toBeUndefined()
	mic.muted = false
	mic.dispatchEvent(new Event('unmute'))
	for (const level of [0.01, 0.02, 0.02]) sample(level)
	expect(recent?.('command')).toEqual({ speaking: 2 })
	sample(0.02)
	expect(recent?.('command')).toEqual({ speaking: 2, live: true })
	context.dispatchEvent(new Event('statechange'))
	expect(recent?.('command')).toBeUndefined()
	for (const level of [0.02, 0.02, 0.02]) sample(level)
	expect(recent?.('command')).toEqual({ speaking: 3, live: true })
	context.currentTime += 0.4
	for (const level of [0.01, 0.01, 0.01]) sample(level)
	expect(recent?.('command')).toEqual({ speaking: 4 })
	lifetime.abort()
})

it('keeps strong evidence through a brief pause and soft tail without letting noise renew it', () => {
	const turns = new MicrophoneTurns()
	for (const at of [32, 64, 96]) turns.sample(0.03, at)
	const live = { speaking: 1, live: true }
	turns.sample(0, 128)
	turns.sample(0, 160)
	expect(turns.commandTurn(170)).toEqual(live)
	turns.sample(0.009, 192)
	expect(turns.commandTurn(192)).toEqual(live)
	for (let at = 224; at <= 1504; at += 32) turns.sample(0.01, at)
	expect(turns.commandTurn(1504)).toEqual(live)
	turns.sample(0.01, 1536)
	expect(turns.commandTurn(1536)).toEqual({ speaking: 1 })
	turns.sample(0.03, 1568)
	expect(turns.commandTurn(1568)).toEqual({ speaking: 1 })
})

it('reports only fresh live buffers without treating silence as speech or forwarding samples', async () => {
	const first = vi.fn()
	const { context, lifetime, mic, connect, port, ready } = fakeMeter(undefined, first)
	await ready
	const recent = connect()
	context.currentTime = 2
	port.onmessage?.({ data: [0, 0.2] })
	port.onmessage?.({ data: [0, 2.1] })
	port.onmessage?.({ data: [-1, 1.8] })
	port.onmessage?.({ data: [Number.NaN, 1.8] })
	mic.muted = true
	port.onmessage?.({ data: [0, 1.81] })
	expect(first).not.toHaveBeenCalled()
	mic.muted = false
	for (const seconds of [1.9, 1.93, 1.96]) port.onmessage?.({ data: [0, seconds] })
	expect(first.mock.calls).toEqual([[true], [true], [true]])
	expect(recent?.()).toBeUndefined()
	lifetime.abort()
})

it('reports prolonged exact zeros only once and does not equate quiet input, gaps or mute to silence', async () => {
	const silent = vi.fn()
	const { context, lifetime, mic, connect, port, ready } = fakeMeter(undefined, undefined, silent)
	await ready
	const recent = connect()
	const sample = (level = 0) => {
		context.currentTime += 0.032
		port.onmessage?.({ data: [level, context.currentTime] })
	}
	for (let i = 0; i < 160; i++) sample(0.00001)
	for (let i = 0; i < 90; i++) sample()
	context.currentTime += 1
	for (let i = 0; i < 90; i++) sample()
	mic.dispatchEvent(new Event('mute'))
	for (let i = 0; i < 90; i++) sample()
	expect(silent).not.toHaveBeenCalled()
	for (let i = 0; i < 210; i++) sample()
	expect(silent.mock.calls).toEqual([[]])
	expect(recent?.()).toBeUndefined()
	lifetime.abort()
})

it('clears feedback on stream interruption or abort and ignores delayed meter data', async () => {
	vi.useFakeTimers()
	const show = vi.fn()
	const feedback = new ScreenVoiceFeedback(() => true, show)
	const { context, lifetime, mic, connect, port, ready } = fakeMeter(feedback)
	await ready
	const recent = connect()
	const levels = (start: number) => {
		for (const offset of [0, 0.032, 0.064, 0.096])
			port.onmessage?.({ data: [0.02, start + offset] })
	}
	context.currentTime = 2
	levels(0)
	expect(show).not.toHaveBeenCalled()
	levels(1.9)
	expect(show).toHaveBeenLastCalledWith('audio')
	expect(recent?.()).toBe(2)
	mic.muted = true
	mic.dispatchEvent(new Event('mute'))
	expect(show).toHaveBeenLastCalledWith(undefined)
	expect(vi.getTimerCount()).toBe(0)
	mic.muted = false
	mic.dispatchEvent(new Event('unmute'))
	context.currentTime = 3
	levels(2.9)
	vi.advanceTimersByTime(500)
	expect(show).toHaveBeenLastCalledWith('waiting')
	lifetime.abort()
	expect(show).toHaveBeenLastCalledWith(undefined)
	expect(vi.getTimerCount()).toBe(0)
})

it('preloads a meter without a media source and invalidates old speech after mute or suspension', async () => {
	const { context, lifetime, mic, connect, source, node, port, ready } = fakeMeter()
	expect(context.audioWorklet.addModule).toHaveBeenCalledOnce()
	await ready
	expect(context.createMediaStreamSource).not.toHaveBeenCalled()
	const recent = connect()
	expect(source.connect).toHaveBeenCalledExactlyOnceWith(node)
	context.currentTime = 0.2
	for (const seconds of [0.1, 0.132, 0.164]) port.onmessage?.({ data: [0.1, seconds] })
	expect(recent?.()).toBe(1)
	mic.muted = true
	mic.dispatchEvent(new Event('mute'))
	expect(recent?.()).toBeUndefined()
	mic.muted = false
	mic.dispatchEvent(new Event('unmute'))
	expect(recent?.()).toBeUndefined()
	context.currentTime = 0.4
	for (const seconds of [0.3, 0.332, 0.364]) port.onmessage?.({ data: [0.1, seconds] })
	expect(recent?.()).toBe(2)
	context.dispatchEvent(new Event('statechange'))
	expect(recent?.()).toBeUndefined()
	lifetime.abort()
	expect(context.close).toHaveBeenCalledOnce()
	expect(source.disconnect).toHaveBeenCalledOnce()
	expect(port.close).toHaveBeenCalledOnce()
})

it('releases an unconnected worklet when negotiation was cancelled', async () => {
	const { context, lifetime, connect, source } = fakeMeter()
	lifetime.abort()
	await Promise.resolve()
	expect(connect()).toBeUndefined()
	expect(context.close).toHaveBeenCalledOnce()
	expect(context.createMediaStreamSource).not.toHaveBeenCalled()
	expect(source.connect).not.toHaveBeenCalled()
})

it('also connects exactly once if the microphone is ready first', async () => {
	const { connect, ready, source, node, lifetime } = fakeMeter()
	connect()
	expect(source.connect).not.toHaveBeenCalled()
	await ready
	expect(source.connect).toHaveBeenCalledExactlyOnceWith(node)
	expect(connect()).toBeUndefined()
	lifetime.abort()
})
