import { describe, expect, it } from 'vitest'
import { COMPUTER_USE_REQUEST } from '../shared/computer-protocol.js'
import type { DesktopEvent } from '../shared/protocol.js'
import type { GlowRun } from './computer-glow.js'
import type { ComputerRun } from './computer-stop-menu.js'
import { type PillHost, type PillView, RUN_GRACE_MS, WorkingPill } from './working-pill.js'

/** A pill with a clock the test turns by hand. */
function setup(
	own: (app: string) => boolean = () => false,
	inline = false,
	showDisplayGlow?: (sessionId: string) => boolean,
) {
	const runs: GlowRun[] = []
	const views: PillView[] = []
	const lists: ComputerRun[][] = []
	const stopped: string[] = []
	const timers = new Map<number, { at: number; fn: () => void }>()
	let now = 0
	let next = 1
	const host: PillHost = {
		inline: (view) => {
			if (inline) views.push(view)
			return inline
		},
		create: () => ({ show: (view) => views.push(view), destroy: () => undefined }),
		stop: (id) => {
			stopped.push(id)
		},
		answer: () => undefined,
		own,
		run: (state) => runs.push(state),
		showDisplayGlow,
		runs: (list) => lists.push(list),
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
		views,
		lists,
		stopped,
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

const step = (
	label: string,
	sessionId = 's1',
	status: 'pending' | 'completed' | 'failed' = 'pending',
): DesktopEvent => ({
	kind: 'update',
	projectId: 'p',
	sessionId,
	update: {
		kind: 'tool_call',
		toolCallId: `t-${label}`,
		title: 'computer_use',
		status,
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
	it.each(['completed', 'failed'] as const)(
		'does not refresh inline activity on a %s call or reopen it after the turn',
		(status) => {
			const { pill, runs, views, advance } = setup(undefined, true)
			pill.observe(step('Click'))
			advance(RUN_GRACE_MS - 1)
			pill.observe(step('Click', 's1', status))
			advance(1)
			expect(views.at(-1)).toMatchObject({ step: 'Click', waiting: true })
			pill.observe(step('Type text'))
			expect(views.at(-1)).toMatchObject({ step: 'Typing' })
			expect(views.at(-1)).not.toHaveProperty('waiting')
			pill.observe(turnEnded)
			pill.observe(step('Type text', 's1', status))
			advance(RUN_GRACE_MS)
			expect(runs).toEqual(['active', 'waiting', 'active', 'idle'])
			expect(pill.view()).toBeUndefined()
		},
	)

	it('redraws on the quiet transition and on the next step even when the label repeats', () => {
		const { pill, views, advance } = setup()
		pill.observe(step('Click'))
		advance(RUN_GRACE_MS - 1)
		expect(views).toHaveLength(1)
		expect(views[0]).not.toHaveProperty('waiting')
		advance(1)
		expect(views.at(-1)).toMatchObject({ step: 'Click', waiting: true })
		pill.observe(step('Click'))
		expect(views).toHaveLength(3)
		expect(views.at(-1)).not.toHaveProperty('waiting')
		pill.observe(turnEnded)
		advance(RUN_GRACE_MS)
		expect(views).toHaveLength(3)
	})

	it('does not show the quiet state while waiting for a person', () => {
		const { pill, views, advance } = setup()
		pill.observe(step('Click'))
		pill.observe({
			kind: 'permission',
			request: {
				id: 'question',
				sessionId: 's1',
				projectId: 'p',
				calls: [
					{ id: 'c', name: 'computer_use', input: { type: 'screenshot' }, isDestructive: false },
				],
			},
		})
		advance(RUN_GRACE_MS)
		expect(views.at(-1)?.approval?.requestId).toBe('question')
		expect(views.at(-1)).not.toHaveProperty('waiting')
	})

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

	it('keeps the private panel active before it knows the app without glowing on the display', () => {
		let reserved = true
		const { pill, runs, views, advance } = setup(undefined, true, () => !reserved)
		pill.observe({
			kind: 'prompt',
			sessionId: 'private',
			prompt: `${COMPUTER_USE_REQUEST}Open OpenCode`,
		})
		pill.observe(step('Finding an app', 'private'))
		expect(views.at(-1)).toMatchObject({ app: 'your computer', sessionId: 'private' })
		pill.observe({
			kind: 'computer-frame',
			sessionId: 'private',
			frame: { app: 'OpenCode' },
		} as DesktopEvent)
		advance(RUN_GRACE_MS)
		expect(views.at(-1)).toMatchObject({ app: 'OpenCode', waiting: true })
		reserved = false
		pill.observe(step('Checking the app', 'private'))
		expect(runs).toEqual([])
	})

	it('updates the display glow when the visible activity switches between conversations', () => {
		const { pill, runs } = setup(undefined, false, (id) => id !== 'private')
		pill.observe(step('Click'))
		pill.observe(step('Open an application', 'private'))
		expect(runs).toEqual(['active', 'idle'])
		pill.observe({ ...turnEnded, sessionId: 'private' })
		expect(runs).toEqual(['active', 'idle', 'active'])
		pill.observe(turnEnded)
		expect(runs).toEqual(['active', 'idle', 'active', 'idle'])
	})

	it('ends when the pill is closed', () => {
		const { pill, runs } = setup()
		pill.observe(step('a'))
		pill.close()
		expect(runs).toEqual(['active', 'idle'])
	})
})

describe('the working pill lists the runs for the Stop entries', () => {
	it('lists a conversation from its first computer step until the turn ends, and stops it', () => {
		const { pill, lists, stopped } = setup()
		pill.observe(step('Click'))
		pill.observe(step('Type'))
		expect(lists).toEqual([[{ sessionId: 's1', app: 'your computer' }]])
		pill.stopRun('s1')
		expect(stopped).toEqual(['s1'])
		pill.observe(turnEnded)
		expect(lists.at(-1)).toEqual([])
		// A conversation that is not using the computer is not stopped from the menu.
		pill.stopRun('s1')
		expect(stopped).toEqual(['s1'])
	})

	it('does not list work inside Namzu itself, which has no pill either', () => {
		const { pill, lists, stopped } = setup((app) => app === 'Namzu')
		pill.observe(step('a'))
		pill.observe({
			kind: 'computer-frame',
			sessionId: 's1',
			frame: { app: 'Namzu' },
		} as DesktopEvent)
		expect(lists.at(-1)).toEqual([])
		pill.stopRun('s1')
		expect(stopped).toEqual([])
	})

	it('lists several conversations, the newest first', () => {
		const { pill, lists } = setup()
		pill.observe(step('a'))
		pill.observe(step('b', 's2'))
		expect(lists.at(-1)?.map((run) => run.sessionId)).toEqual(['s2', 's1'])
	})
})

it('shows an explicit screen request immediately, including helper startup and pause, without quoting the draft', () => {
	const { pill, advance, views, stopped } = setup()
	const sessionId = 'screen'
	const prompt = { kind: 'prompt', sessionId, prompt: 'Private task' } as const
	pill.observe(prompt)
	expect(views).toHaveLength(0)
	pill.observe({ ...prompt, prompt: COMPUTER_USE_REQUEST + prompt.prompt })
	expect(pill.view()?.step).toBe('Preparing screen task')
	const activity = { kind: 'activity', sessionId, at: 2 } as const
	pill.observe({ ...activity, phase: 'computer-start' })
	advance(RUN_GRACE_MS)
	expect(pill.view()).toEqual({
		sessionId,
		step: 'Starting the computer helper',
		app: 'your computer',
	})
	pill.observe({ ...activity, phase: 'computer-paused', line: 'Private app' })
	advance(RUN_GRACE_MS)
	expect(pill.view()).toEqual({ sessionId, step: 'Paused for you', app: 'your computer' })
	pill.observe({ ...activity, phase: 'preparing' })
	expect(pill.view()?.step).toBe('Working on screen')
	expect(JSON.stringify(views)).not.toContain('Private')
	pill.stopRun(sessionId)
	expect(stopped).toEqual([sessionId])
	pill.observe({ kind: 'prompt-unsent', sessionId, messageId: 'x' })
	expect(pill.view()).toBeUndefined()
})
