import { describe, expect, it } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import type { GlowRun } from './computer-glow.js'
import { type PillHost, RUN_GRACE_MS, WorkingPill } from './working-pill.js'

/** A pill with a clock the test turns by hand. */
function setup() {
	const runs: GlowRun[] = []
	const timers = new Map<number, { at: number; fn: () => void }>()
	let now = 0
	let next = 1
	const host: PillHost = {
		create: () => ({ show: () => undefined, destroy: () => undefined }),
		stop: () => undefined,
		answer: () => undefined,
		own: () => false,
		run: (state) => runs.push(state),
		setTimer: (fn, ms) => {
			const id = next++
			timers.set(id, { at: now + ms, fn })
			return id
		},
		clearTimer: (handle) => {
			timers.delete(handle as number)
		},
	}
	return {
		pill: new WorkingPill(host),
		runs,
		advance(ms: number) {
			now += ms
			for (const [id, t] of [...timers])
				if (t.at <= now) {
					timers.delete(id)
					t.fn()
				}
		},
	}
}

const step = (label: string): DesktopEvent => ({
	kind: 'update',
	projectId: 'p',
	sessionId: 's1',
	update: {
		kind: 'tool_call',
		toolCallId: `t-${label}`,
		title: 'computer_use',
		status: 'pending',
		view: { kind: 'generic', label },
	},
})
const turnEnded: DesktopEvent = {
	kind: 'update',
	projectId: 'p',
	sessionId: 's1',
	update: { kind: 'turn_ended', stopReason: 'end_turn' },
}

describe('the working pill follows the run', () => {
	it('is active from the first computer step, waits between steps, and ends with the turn', () => {
		const { pill, runs, advance } = setup()
		pill.observe(step('Click left at (1, 2)'))
		expect(runs).toEqual(['active'])
		advance(RUN_GRACE_MS - 1)
		expect(runs).toEqual(['active'])
		advance(1)
		expect(runs).toEqual(['active', 'waiting'])
		pill.observe(step('Type text'))
		expect(runs).toEqual(['active', 'waiting', 'active'])
		pill.observe(turnEnded)
		expect(runs).toEqual(['active', 'waiting', 'active', 'idle'])
		// A grace that was running does not bring the run back after the turn.
		advance(10_000)
		expect(runs.at(-1)).toBe('idle')
	})

	it('says nothing more while steps keep coming', () => {
		const { pill, runs, advance } = setup()
		pill.observe(step('a'))
		advance(1_000)
		pill.observe(step('b'))
		advance(1_000)
		pill.observe(step('c'))
		expect(runs).toEqual(['active'])
	})

	it('ends when the pill is closed', () => {
		const { pill, runs } = setup()
		pill.observe(step('a'))
		pill.close()
		expect(runs).toEqual(['active', 'idle'])
	})
})
