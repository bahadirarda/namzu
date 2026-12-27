import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { GoalState, GoalView } from '../shared/goal-protocol.js'
import { GoalDriver } from './goal-driver.js'

/**
 * When the app asks for a goal's next turn, and when it does not: the engine decides whether the
 * turn may run, the app only must never ask over a reply, a waiting message or a Stop.
 */

const goal = (over: Partial<GoalView> = {}): GoalView => ({
	objective: 'Make the tests pass',
	phase: 'active',
	continuing: true,
	rounds: 1,
	tokensUsed: 10,
	...over,
})

function harness(first: GoalView | null = goal()) {
	const engine = {
		answer: { goal: first } as Record<string, unknown>,
		calls: [] as { method: string; action?: unknown }[],
		runtimeSessionId: 'runtime',
		async request(method: string, params: Record<string, unknown>) {
			engine.calls.push({ method, ...(params.action ? { action: params.action } : {}) })
			if (params.action === 'halt')
				engine.answer = {
					goal: { ...(engine.answer.goal as GoalView), continuing: false },
				}
			return engine.answer
		},
	}
	const host = {
		standing: 'idle' as 'idle' | 'running' | 'held',
		woken: 0,
		told: [] as GoalState[],
	}
	const driver = new GoalDriver({
		engine: () => engine,
		standing: () => host.standing,
		wake: () => host.woken++,
		changed: (_sessionId, state) => host.told.push(state),
	})
	return { driver, engine, host }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('asks for the next turn when a reply ends and nothing is waiting', async () => {
	const { driver, host } = harness()
	await driver.replyEnded('s', true, false)
	expect(host.woken).toBe(1)
})

it('asks for nothing after a reply that was stopped or failed', async () => {
	const { driver, host } = harness()
	await driver.replyEnded('s', false, false)
	expect(host.woken).toBe(0)
})

it('does not ask again straight away for a goal turn that ran no new round', async () => {
	const { driver, engine, host } = harness()
	await driver.replyEnded('s', true, false)
	await driver.replyEnded('s', true, true)
	expect(host.woken).toBe(1)
	engine.answer = { goal: goal({ rounds: 2 }) }
	await driver.replyEnded('s', true, true)
	expect(host.woken).toBe(2)
})

it('asks for nothing while a reply runs', async () => {
	const { driver, host } = harness()
	host.standing = 'running'
	await driver.replyEnded('s', true, false)
	await vi.advanceTimersByTimeAsync(60_000)
	expect(host.woken).toBe(0)
})

it.each([
	['something of the person’s goes first', 'held', false],
	['running agents hold it', 'idle', true],
] as const)('looks again while %s, and asks once it is free', async (_name, standing, waiting) => {
	const { driver, engine, host } = harness()
	host.standing = standing
	engine.answer = { goal: goal(), ...(waiting ? { waiting: true } : {}) }
	await driver.replyEnded('s', true, false)
	await vi.advanceTimersByTimeAsync(20_000)
	expect(host.woken).toBe(0)
	host.standing = 'idle'
	engine.answer = { goal: goal() }
	await vi.advanceTimersByTimeAsync(5_000)
	expect(host.woken).toBe(1)
	await vi.advanceTimersByTimeAsync(20_000)
	expect(host.woken).toBe(1)
})

it('a Stop withdraws the goal and ends the looking', async () => {
	const { driver, engine, host } = harness()
	host.standing = 'held'
	await driver.replyEnded('s', true, false)
	await driver.stopped('s')
	host.standing = 'idle'
	await vi.advanceTimersByTimeAsync(60_000)
	expect(engine.calls.map((call) => call.action).filter(Boolean)).toEqual(['halt'])
	expect(host.woken).toBe(0)
	expect(host.told.at(-1)?.goal?.continuing).toBe(false)
})

it('asks about a saved goal that is not going on, once, until it is answered', async () => {
	const { driver, host } = harness(goal({ phase: 'paused', continuing: false }))
	expect(await driver.read('s')).toMatchObject({ offerResume: true })
	expect(await driver.read('s')).toMatchObject({ offerResume: true })
	driver.dismiss('s')
	expect(await driver.read('s')).not.toHaveProperty('offerResume')
	// Opening a conversation never starts its goal.
	expect(host.woken).toBe(0)
})

it.each([
	['is going on', goal()],
	['is complete', goal({ phase: 'complete', continuing: false })],
	['does not exist', null],
])('asks nothing about a goal that %s', async (_name, first) => {
	const { driver } = harness(first)
	expect(await driver.read('s')).not.toHaveProperty('offerResume')
})

it('a goal set while nothing runs starts at once', async () => {
	const { driver, host } = harness()
	const accepted = vi.fn()
	await driver.change('s', 'line', 'Make the tests pass', accepted)
	expect(accepted).toHaveBeenCalledOnce()
	expect(host.woken).toBe(1)
})

it.each([
	['asks to replace an unfinished goal', { confirmReplace: true }],
	['is refused', { refused: 'No.' }],
])('neither accepts nor starts a command that %s', async (_name, extra) => {
	const { driver, engine, host } = harness()
	engine.answer = { goal: goal({ continuing: false }), ...extra }
	const accepted = vi.fn()
	await driver.change('s', 'line', 'Another goal', accepted)
	expect(accepted).not.toHaveBeenCalled()
	expect(host.woken).toBe(0)
})

it('has no goals where the conversation has no engine for them', async () => {
	const driver = new GoalDriver({
		engine: () => undefined,
		standing: () => 'idle',
		wake: () => {
			throw new Error('must not wake')
		},
		changed: () => {},
	})
	expect(await driver.read('s')).toEqual({ supported: false, goal: null })
	expect((await driver.change('s', 'line', 'x')).refused).toMatch(/not available/)
})
