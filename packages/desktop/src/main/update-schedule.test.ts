import { describe, expect, it } from 'vitest'
import {
	type CheckReport,
	type CheckTrigger,
	type ScheduleClock,
	UpdateSchedule,
	backoffBaseMs,
	backoffMaxMs,
	backoffMs,
	firstCheckDelayMs,
	minCheckGapMs,
	nudgeMinAgeMs,
	pollIntervalMs,
	watchNetwork,
} from './update-schedule.js'

/** A clock the test moves by hand: no real time is involved. */
function fakeClock() {
	let time = 1_000_000
	let timers: { at: number; run: () => void; id: number }[] = []
	let next = 0
	const clock: ScheduleClock = {
		now: () => time,
		after: (ms, run) => {
			const id = next++
			timers.push({ at: time + ms, run, id })
			return () => {
				timers = timers.filter((t) => t.id !== id)
			}
		},
	}
	async function advance(ms: number): Promise<void> {
		const target = time + ms
		for (;;) {
			const due = timers.filter((t) => t.at <= target).sort((a, b) => a.at - b.at)[0]
			if (!due) break
			timers = timers.filter((t) => t.id !== due.id)
			time = Math.max(time, due.at)
			due.run()
			for (let i = 0; i < 10; i++) await Promise.resolve()
		}
		time = target
	}
	return { clock, advance, pending: () => timers.length }
}

function build(results: CheckReport[] = []) {
	const f = fakeClock()
	const runs: CheckTrigger[] = []
	const lines: string[] = []
	const schedule = new UpdateSchedule({
		clock: f.clock,
		run: async (trigger) => {
			runs.push(trigger)
			return results.shift() ?? { outcome: 'ok', detail: 'no newer version' }
		},
		record: (line) => lines.push(line),
	})
	return { ...f, schedule, runs, lines }
}

describe('the update schedule constants', () => {
	it('are the documented timings', () => {
		expect(firstCheckDelayMs).toBe(30_000)
		expect(pollIntervalMs).toBe(15 * 60_000)
		expect(nudgeMinAgeMs).toBe(5 * 60_000)
		expect(minCheckGapMs).toBe(60_000)
		expect(backoffBaseMs).toBe(2 * 60_000)
		expect(backoffMaxMs).toBe(60 * 60_000)
	})

	it('backs off 2, 4, 8, 16, 32 minutes and then stays at an hour', () => {
		expect([1, 2, 3, 4, 5, 6, 7, 20].map((n) => backoffMs(n) / 60_000)).toEqual([
			2, 4, 8, 16, 32, 60, 60, 60,
		])
	})
})

describe('the update schedule', () => {
	it('checks 30 seconds after start and then every 15 minutes', async () => {
		const t = build()
		t.schedule.start()
		await t.advance(firstCheckDelayMs - 1)
		expect(t.runs).toEqual([])
		await t.advance(1)
		expect(t.runs).toEqual(['first'])
		await t.advance(pollIntervalMs - 1)
		expect(t.runs).toEqual(['first'])
		await t.advance(1)
		expect(t.runs).toEqual(['first', 'poll'])
		await t.advance(pollIntervalMs)
		expect(t.runs).toEqual(['first', 'poll', 'poll'])
	})

	it('ignores a nudge before the first check', async () => {
		const t = build()
		t.schedule.start()
		t.schedule.nudge('focus')
		await t.advance(10_000)
		expect(t.runs).toEqual([])
	})

	it('answers a nudge only when the last check is five minutes old', async () => {
		const t = build()
		t.schedule.start()
		await t.advance(firstCheckDelayMs)
		t.schedule.nudge('focus')
		await t.advance(nudgeMinAgeMs - 1)
		t.schedule.nudge('resume')
		expect(t.runs).toEqual(['first'])
		await t.advance(1)
		t.schedule.nudge('online')
		await t.advance(0)
		expect(t.runs).toEqual(['first', 'online'])
		// The nudge moved the next poll a full interval out.
		await t.advance(pollIntervalMs - 1)
		expect(t.runs).toEqual(['first', 'online'])
		await t.advance(1)
		expect(t.runs).toEqual(['first', 'online', 'poll'])
	})

	it('never starts two checks within a minute', async () => {
		const t = build()
		t.schedule.start()
		await t.advance(firstCheckDelayMs)
		t.schedule.noteManual({ outcome: 'ok' })
		// A manual check just ran: a nudge after four minutes is refused, a poll waits its interval.
		await t.advance(4 * 60_000)
		t.schedule.nudge('focus')
		expect(t.runs).toEqual(['first'])
	})

	it('backs off after errors, resets after a success, and makes nudges wait', async () => {
		const t = build([
			{ outcome: 'error', detail: 'http 503' },
			{ outcome: 'error', detail: 'http 503' },
			{ outcome: 'ok' },
		])
		t.schedule.start()
		await t.advance(firstCheckDelayMs)
		expect(t.runs).toHaveLength(1)
		// Past the five-minute nudge age but inside the 2 minute back-off? 2 min < 5 min, so wait it out first.
		await t.advance(backoffMs(1) - 1)
		expect(t.runs).toHaveLength(1)
		await t.advance(1)
		expect(t.runs).toHaveLength(2)
		// Second failure: 4 minutes.
		await t.advance(backoffMs(2) - 1)
		t.schedule.nudge('focus')
		expect(t.runs).toHaveLength(2)
		await t.advance(1)
		expect(t.runs).toHaveLength(3)
		// Success: back to the 15 minute poll.
		await t.advance(pollIntervalMs - 1)
		expect(t.runs).toHaveLength(3)
		await t.advance(1)
		expect(t.runs).toHaveLength(4)
	})

	it('a nudge inside a back-off waits for it', async () => {
		const t = build([
			{ outcome: 'error' },
			{ outcome: 'error' },
			{ outcome: 'error' },
			{ outcome: 'error' },
		])
		t.schedule.start()
		await t.advance(firstCheckDelayMs)
		await t.advance(backoffMs(1))
		await t.advance(backoffMs(2))
		await t.advance(backoffMs(3))
		expect(t.runs).toHaveLength(4)
		// The fourth failure set a 16 minute back-off; five minutes later a focus does nothing.
		await t.advance(nudgeMinAgeMs + 1)
		t.schedule.nudge('focus')
		expect(t.runs).toHaveLength(4)
	})

	it('treats a thrown check as an error and keeps going', async () => {
		const f = fakeClock()
		let calls = 0
		const schedule = new UpdateSchedule({
			clock: f.clock,
			run: async () => {
				calls += 1
				if (calls === 1) throw new Error('boom')
				return { outcome: 'ok' }
			},
		})
		schedule.start()
		await f.advance(firstCheckDelayMs)
		await f.advance(backoffMs(1))
		expect(calls).toBe(2)
	})

	it('stops cleanly', async () => {
		const t = build()
		t.schedule.start()
		t.schedule.stop()
		expect(t.pending()).toBe(0)
		await t.advance(pollIntervalMs)
		expect(t.runs).toEqual([])
	})

	it('writes one line per check without any address', async () => {
		const t = build([{ outcome: 'error', detail: 'code ERR_UPDATER_NETWORK' }])
		t.schedule.start()
		await t.advance(firstCheckDelayMs)
		expect(t.lines).toEqual(['first: code ERR_UPDATER_NETWORK; error, 1 in a row; next in 120 s'])
	})
})

describe('watching the network', () => {
	it('calls back once when the network returns', () => {
		let online = true
		let tick: () => void = () => undefined
		let returns = 0
		watchNetwork({
			isOnline: () => online,
			every: (_ms, run) => {
				tick = run
				return () => undefined
			},
			onReturn: () => {
				returns += 1
			},
		})
		tick()
		online = false
		tick()
		expect(returns).toBe(0)
		online = true
		tick()
		tick()
		expect(returns).toBe(1)
	})
})
