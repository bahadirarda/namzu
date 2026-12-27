import { beforeEach, expect, it, vi } from 'vitest'
import type { GoalAnswer, GoalState } from '../shared/goal-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { useConversationGoal } from './goal.js'

// The hook's own handlers, with the engine's answer given when the test says so. No DOM.
const hooks = vi.hoisted(() => ({
	refs: [] as { current: unknown }[],
	refIndex: 0,
	states: [] as unknown[],
	stateIndex: 0,
	setups: [] as (() => unknown)[],
}))
vi.mock('react', async (original) => ({
	...(await original<typeof import('react')>()),
	useRef(initial: unknown) {
		const index = hooks.refIndex++
		hooks.refs[index] ??= { current: initial }
		return hooks.refs[index]
	},
	useState(initial: unknown) {
		const index = hooks.stateIndex++
		if (!(index in hooks.states)) hooks.states[index] = initial
		return [
			hooks.states[index],
			(value: unknown) => {
				hooks.states[index] = typeof value === 'function' ? value(hooks.states[index]) : value
			},
		]
	},
	useCallback: (value: unknown) => value,
	useEffect(setup: () => unknown) {
		hooks.setups.push(setup)
	},
}))

beforeEach(() => {
	hooks.refs = []
	hooks.states = []
	hooks.setups = []
})

it('sets one goal for an Enter pressed again while the first is on its way', async () => {
	const answers: ((answer: GoalAnswer) => void)[] = []
	const changeGoal = vi.fn(() => new Promise<GoalAnswer>((resolve) => answers.push(resolve)))
	const read: GoalState = { supported: true, goal: null }
	const api = {
		onEvent: () => () => {},
		readGoal: () => Promise.resolve(read),
		changeGoal,
	} as unknown as DesktopApi
	const render = () => {
		hooks.refIndex = 0
		hooks.stateIndex = 0
		hooks.setups = []
		return useConversationGoal(api, 'conversation', true, { current: undefined })
	}
	render()
	for (const setup of hooks.setups) setup()
	await Promise.resolve()

	const accept = vi.fn()
	render().composer?.onSubmit('Make the tests pass', accept)
	// Drawn again in between, as the box is while a worktree is made.
	render().composer?.onSubmit('Make the tests pass', accept)
	expect(changeGoal).toHaveBeenCalledTimes(1)

	answers[0]?.({ goal: null })
	await vi.waitFor(() => expect(accept).toHaveBeenCalledOnce())
	// Answered, the same words can be asked for again.
	render().composer?.onSubmit('Make the tests pass', accept)
	expect(changeGoal).toHaveBeenCalledTimes(2)
})
