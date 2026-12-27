import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
	DecisionModelView,
	DecisionSetupCheck,
	DecisionSetupStart,
} from '../shared/decision-model-protocol.js'
import {
	SETUP_POLL_MS,
	type SetupChatBridge,
	SetupChatController,
	type SetupChatHost,
	setupFailureOf,
	setupRecipeFor,
	setupSendOptions,
	startSetupConversation,
} from './setup-chat-controller.js'

const START: DecisionSetupStart = {
	job: 'engine-job',
	recipe: 'decision-local',
	title: 'Set up the local decision model',
	message: 'Set up a small local model.\nRules: ask me before every command.',
	permissionMode: 'prompt',
	workingLine: 'Setting up in a conversation…',
	model: { id: 'kev-4b', label: 'Kev 4B' },
	// Unlike the engine's real numbers on purpose: the controller follows what the engine sends.
	idleGraceMs: 21_000,
	maxWatchMs: 600_000,
}
const SETUP_IDLE_GRACE_MS = START.idleGraceMs
const SETUP_MAX_WATCH_MS = START.maxWatchMs

const READY: DecisionSetupCheck = {
	state: 'ready',
	ok: true,
	text: 'Ready: Kev 4B on this computer, answers in about 50 ms.',
}
const WAITING: DecisionSetupCheck = { state: 'waiting', ok: false, text: '' }

function make(
	over: Partial<SetupChatBridge> = {},
	hostOver: Partial<SetupChatHost> = {},
	turn: { running: boolean; error?: string } = { running: true },
) {
	const bridge: Partial<SetupChatBridge> = {
		decisionSetup: vi.fn(async () => START),
		checkDecisionSetup: vi.fn(async () => WAITING),
		answerDecisionOffer: vi.fn(async () => {}),
		...over,
	}
	const state = { turn, visible: true }
	const host: SetupChatHost = {
		startConversation: vi.fn(async () => 'session-1'),
		openConversation: vi.fn(),
		turn: () => state.turn,
		visible: () => state.visible,
		...hostOver,
	}
	const controller = new SetupChatController(bridge, host)
	return { controller, bridge, host, state }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('the button rules', () => {
	const view = (over: Partial<DecisionModelView> = {}): DecisionModelView => ({
		place: 'off',
		points: { notify: 'off', memory: 'off', skill: 'off', pick: 'off', goal: 'off' },
		switchedOff: false,
		setupRecipe: 'decision-local',
		...over,
	})
	const bridge = { decisionSetup: vi.fn(), checkDecisionSetup: vi.fn() } as Partial<SetupChatBridge>

	it('shows when the engine names the recipe and nothing is connected', () => {
		expect(setupRecipeFor(view(), bridge)).toBe('decision-local')
	})
	it('hides when the engine names no recipe (a server found, Off chosen, too small a computer)', () => {
		expect(setupRecipeFor(view({ setupRecipe: undefined }), bridge)).toBeUndefined()
	})
	it('hides after the kill switch, with a model connected, and on an engine that cannot do it', () => {
		expect(setupRecipeFor(view({ switchedOff: true }), bridge)).toBeUndefined()
		expect(setupRecipeFor(view({ place: 'local' }), bridge)).toBeUndefined()
		expect(setupRecipeFor(view({ place: 'api' }), bridge)).toBeUndefined()
		expect(setupRecipeFor(view(), {})).toBeUndefined()
		expect(setupRecipeFor(null, bridge)).toBeUndefined()
	})
})

describe('starting', () => {
	it('opens the conversation with the prepared message, then works and polls the engine', async () => {
		const { controller, host, bridge } = make()
		await controller.start('decision-local')
		expect(bridge.decisionSetup).toHaveBeenCalledWith('decision-local')
		expect(host.startConversation).toHaveBeenCalledWith(START)
		expect(controller.state.value).toMatchObject({
			kind: 'working',
			sessionId: 'session-1',
			text: 'Setting up in a conversation…',
		})
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		expect(bridge.checkDecisionSetup).toHaveBeenCalledWith({
			recipe: 'decision-local',
			model: 'kev-4b',
			job: 'engine-job',
		})
		controller.dispose()
	})

	it('the offer card asks again tomorrow if it is left unfinished; Settings writes nothing; never writes never', async () => {
		const card = make()
		await card.controller.start('decision-local', { remember: true })
		expect(card.bridge.answerDecisionOffer).toHaveBeenCalledWith('later')
		expect(card.bridge.answerDecisionOffer).not.toHaveBeenCalledWith('never')
		card.controller.dispose()
		const settings = make()
		await settings.controller.start('decision-local')
		expect(settings.bridge.answerDecisionOffer).not.toHaveBeenCalled()
		settings.controller.dispose()
	})

	it('a second click while it works does not open a second conversation', async () => {
		const { controller, host } = make()
		await controller.start('decision-local')
		await controller.start('decision-local')
		expect(host.startConversation).toHaveBeenCalledTimes(1)
		controller.dispose()
	})

	it('an engine that cannot do it says so, and the offer changes nothing', async () => {
		const { controller, host } = make({ decisionSetup: vi.fn(async () => null) })
		await controller.start('decision-local')
		expect(host.startConversation).not.toHaveBeenCalled()
		expect(controller.state.value).toMatchObject({
			kind: 'failed',
			text: 'Setup did not finish: This version of Namzu cannot set this up here. Nothing was changed in Namzu.',
		})
	})

	it('a conversation that did not open is a failure that changes nothing', async () => {
		const { controller } = make({}, { startConversation: vi.fn(async () => undefined) })
		await controller.start('decision-local')
		expect(controller.state.value.kind).toBe('failed')
		expect((controller.state.value as { text: string }).text).toContain(
			'Nothing was changed in Namzu.',
		)
	})
})

describe('noticing success from the engine read', () => {
	it('keeps waiting while the engine says waiting, then says the one result line and stops asking', async () => {
		const answers: DecisionSetupCheck[] = [WAITING, WAITING, READY]
		const check = vi.fn(async () => answers.shift() ?? READY)
		const { controller } = make({ checkDecisionSetup: check })
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 2)
		expect(controller.state.value.kind).toBe('working')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		expect(controller.state.value).toEqual({
			kind: 'done',
			ok: true,
			text: 'Ready: Kev 4B on this computer, answers in about 50 ms.',
			sessionId: 'session-1',
		})
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 5)
		expect(check).toHaveBeenCalledTimes(3)
	})

	it('shows the uncalibrated line as it came, and a connected model as done', async () => {
		const unc = make({
			checkDecisionSetup: vi.fn(async () => ({
				state: 'uncalibrated' as const,
				ok: true,
				text: 'Kev 4B is connected. It answers, but gives no probabilities, so only the click choice will use it.',
			})),
		})
		await unc.controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		expect(unc.controller.state.value).toMatchObject({ kind: 'done' })
		expect((unc.controller.state.value as { text: string }).text).toContain(
			'It answers, but gives no probabilities',
		)
	})

	it('does not read the agent: only the engine check decides, whatever the turn says', async () => {
		const { controller, bridge } = make({}, {}, { running: false })
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 3)
		// The turn ended with no error and no time has passed: still waiting, no failure asked for.
		expect(controller.state.value.kind).toBe('working')
		expect(bridge.checkDecisionSetup).toHaveBeenCalledWith({
			recipe: 'decision-local',
			model: 'kev-4b',
			job: 'engine-job',
		})
		controller.dispose()
	})

	it('does not poll while the page is hidden; Check it looks at once', async () => {
		const { controller, bridge, state } = make()
		await controller.start('decision-local')
		state.visible = false
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 4)
		expect(bridge.checkDecisionSetup).not.toHaveBeenCalled()
		await controller.checkNow()
		expect(bridge.checkDecisionSetup).toHaveBeenCalledTimes(1)
		state.visible = true
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		expect(bridge.checkDecisionSetup).toHaveBeenCalledTimes(2)
		controller.dispose()
	})

	it('asks one question at a time, even when the engine is slow', async () => {
		let release: (value: DecisionSetupCheck) => void = () => {}
		const check = vi.fn(
			() =>
				new Promise<DecisionSetupCheck>((resolve) => {
					release = resolve
				}),
		)
		const { controller } = make({ checkDecisionSetup: check })
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 4)
		expect(check).toHaveBeenCalledTimes(1)
		release(READY)
		await vi.advanceTimersByTimeAsync(0)
		expect(controller.state.value.kind).toBe('done')
	})
})

describe('failure', () => {
	it('a turn that ended with an error asks the engine for the failure line, and shows it', async () => {
		const check = vi.fn(async (request: { giveUp?: string }) =>
			request.giveUp
				? {
						state: 'failed' as const,
						ok: false,
						text: `Setup did not finish: ${request.giveUp}. Nothing was changed in Namzu.`,
					}
				: WAITING,
		)
		const { controller } = make(
			{ checkDecisionSetup: check },
			{},
			{ running: false, error: 'winget is not installed' },
		)
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		expect(check).toHaveBeenCalledWith({
			recipe: 'decision-local',
			model: 'kev-4b',
			job: 'engine-job',
			giveUp: 'winget is not installed',
		})
		expect(controller.state.value).toMatchObject({
			kind: 'failed',
			sessionId: 'session-1',
			text: 'Setup did not finish: winget is not installed. Nothing was changed in Namzu.',
		})
	})

	const gaveUp = (bridge: Partial<SetupChatBridge>) =>
		(bridge.checkDecisionSetup as ReturnType<typeof vi.fn>).mock.calls.some(
			([request]) => (request as { giveUp?: string }).giveUp,
		)

	it('a conversation idle after its last reply, with the model still missing, ends the job after a short grace', async () => {
		const { controller, bridge, state } = make({}, {}, { running: true })
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 2)
		expect(gaveUp(bridge)).toBe(false)
		state.turn = { running: false }
		await vi.advanceTimersByTimeAsync(SETUP_IDLE_GRACE_MS - SETUP_POLL_MS * 2)
		expect(gaveUp(bridge)).toBe(false)
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 3)
		expect(bridge.checkDecisionSetup).toHaveBeenLastCalledWith({
			recipe: 'decision-local',
			model: 'kev-4b',
			job: 'engine-job',
			giveUp: 'the conversation ended before the model was installed',
		})
		controller.dispose()
	})

	it('a conversation that started again before the grace ran out is not given up on', async () => {
		const { controller, bridge, state } = make({}, {}, { running: true })
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		state.turn = { running: false }
		await vi.advanceTimersByTimeAsync(SETUP_IDLE_GRACE_MS - SETUP_POLL_MS * 2)
		state.turn = { running: true }
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		state.turn = { running: false }
		await vi.advanceTimersByTimeAsync(SETUP_IDLE_GRACE_MS - SETUP_POLL_MS * 2)
		expect(gaveUp(bridge)).toBe(false)
		controller.dispose()
	})

	it('a turn still running is given up on only at thirty minutes, with the failure line', async () => {
		const { controller, bridge } = make({}, {}, { running: true })
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_MAX_WATCH_MS - SETUP_POLL_MS * 2)
		expect(gaveUp(bridge)).toBe(false)
		expect(controller.state.value.kind).toBe('working')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 3)
		expect(bridge.checkDecisionSetup).toHaveBeenLastCalledWith({
			recipe: 'decision-local',
			model: 'kev-4b',
			job: 'engine-job',
			giveUp: 'the model did not appear within 30 minutes',
		})
		controller.dispose()
	})

	it('the watch ends at thirty minutes whatever the engine answers: no check runs after it', async () => {
		const check = vi.fn(async (request: { giveUp?: string }) => ({
			state: 'failed' as const,
			ok: false,
			text: `Setup did not finish: ${request.giveUp}. Nothing was changed in Namzu.`,
		}))
		const { controller } = make({ checkDecisionSetup: check }, {}, { running: true })
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_MAX_WATCH_MS + SETUP_POLL_MS)
		expect(controller.state.value.kind).toBe('failed')
		const calls = check.mock.calls.length
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 20)
		expect(check).toHaveBeenCalledTimes(calls)
	})

	it('Cancel stops the watch: no check runs afterwards', async () => {
		const { controller, bridge } = make()
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		const calls = (bridge.checkDecisionSetup as ReturnType<typeof vi.fn>).mock.calls.length
		controller.dismiss()
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 10)
		// Only the one cancel note to the engine follows; no further look.
		expect(bridge.checkDecisionSetup).toHaveBeenCalledTimes(calls + 1)
		expect(bridge.checkDecisionSetup).toHaveBeenLastCalledWith(
			expect.objectContaining({ cancel: true }),
		)
		expect(controller.state.value.kind).toBe('idle')
	})

	it('Cancel tells the engine to save nothing for that job, and its late answer is ignored', async () => {
		let answer: ((value: DecisionSetupCheck) => void) | undefined
		const check = vi.fn(
			(request: { cancel?: boolean }) =>
				new Promise<DecisionSetupCheck>((resolve) => {
					if (request.cancel) resolve(WAITING)
					else answer = resolve
				}),
		)
		const { controller } = make({ checkDecisionSetup: check })
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		const job = (check.mock.calls[0]?.[0] as { job?: string }).job
		expect(job).toBe('engine-job')
		controller.dismiss()
		expect(check).toHaveBeenLastCalledWith({
			recipe: 'decision-local',
			model: 'kev-4b',
			job,
			cancel: true,
		})
		answer?.(READY)
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		expect(controller.state.value.kind).toBe('idle')
	})

	it('a conversation the person closed ends the watch quietly', async () => {
		const present = { value: true }
		const { controller, bridge } = make({}, { present: () => present.value })
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		present.value = false
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		expect(controller.state.value.kind).toBe('idle')
		const calls = (bridge.checkDecisionSetup as ReturnType<typeof vi.fn>).mock.calls.length
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 10)
		expect(bridge.checkDecisionSetup).toHaveBeenCalledTimes(calls)
	})

	it('a conversation not yet in the list is not mistaken for a closed one', async () => {
		const { controller } = make({}, { present: () => false })
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 3)
		expect(controller.state.value.kind).toBe('working')
		controller.dispose()
	})

	it('a look that failed on the way does not claim nothing was changed', async () => {
		const { controller } = make(
			{
				checkDecisionSetup: vi.fn(async () => {
					throw new Error('The engine did not answer')
				}),
			},
			{},
			{ running: false, error: 'x' },
		)
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		const text = (controller.state.value as { text: string }).text
		expect(controller.state.value.kind).toBe('failed')
		expect(text).not.toContain('Nothing was changed')
		expect(text).toContain('Settings')
	})

	it('failure never writes "never ask again" and Try again opens a new conversation', async () => {
		const { controller, bridge, host } = make(
			{
				checkDecisionSetup: vi.fn(async () => ({
					state: 'failed' as const,
					ok: false,
					text: 'Setup did not finish: x. Nothing was changed in Namzu.',
				})),
			},
			{},
			{ running: false, error: 'x' },
		)
		await controller.start('decision-local', { remember: true })
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		expect(controller.state.value.kind).toBe('failed')
		expect(bridge.answerDecisionOffer).not.toHaveBeenCalledWith('never')
		await controller.tryAgain()
		expect(host.startConversation).toHaveBeenCalledTimes(2)
		expect(controller.state.value.kind).toBe('working')
		controller.dispose()
	})

	it('Open the conversation brings that conversation forward; Close leaves the line', async () => {
		const { controller, host } = make()
		await controller.start('decision-local')
		controller.openConversation()
		expect(host.openConversation).toHaveBeenCalledWith('session-1')
		controller.dismiss()
		expect(controller.state.value.kind).toBe('idle')
		controller.dispose()
	})
})

describe('why a turn went badly', () => {
	it('names the turn error, else the last failed tool, else nothing', () => {
		expect(setupFailureOf(undefined)).toEqual({})
		expect(setupFailureOf({ error: 'The model stopped.' })).toEqual({ error: 'The model stopped.' })
		expect(
			setupFailureOf({
				tools: {
					a: { title: 'Run command', status: 'failed', view: { label: 'winget: not found' } },
					b: { title: 'Read file', status: 'completed' },
				},
			}),
		).toEqual({ error: 'Run command: winget: not found' })
		expect(setupFailureOf({ tools: { a: { title: 'Run command', status: 'failed' } } })).toEqual({
			error: 'Run command failed',
		})
		expect(setupFailureOf({ tools: { b: { title: 'Read file', status: 'completed' } } })).toEqual(
			{},
		)
	})
})

describe('the conversation is always ask-first', () => {
	it('forces prompt whatever the default is, and adds nothing else', () => {
		for (const mode of ['bypass', 'classify', 'accept-edits', 'auto', 'plan', 'strict', 'prompt']) {
			const options = setupSendOptions(
				{ permissionMode: mode, effort: 'high', hypermode: true },
				{ permissionMode: 'prompt' },
			)
			expect(options).toEqual({ permissionMode: 'prompt', effort: 'high', hypermode: true })
			expect(Object.keys(options).sort()).toEqual(['effort', 'hypermode', 'permissionMode'])
		}
		expect(setupSendOptions({}, { permissionMode: 'prompt' })).toEqual({ permissionMode: 'prompt' })
	})
})

describe('a model found after the person connected something else', () => {
	const FOUND: DecisionSetupCheck = {
		state: 'found',
		ok: true,
		text: 'Found Kev 4B on this computer. Use it?',
	}

	it('stops the watch and asks; nothing is connected until the person says Use it', async () => {
		const check = vi.fn(async (request: { use?: boolean }) => (request.use ? READY : FOUND))
		const { controller } = make({ checkDecisionSetup: check })
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		expect(controller.state.value).toMatchObject({
			kind: 'found',
			text: 'Found Kev 4B on this computer. Use it?',
		})
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 10)
		expect(check).toHaveBeenCalledTimes(1)
		expect(check.mock.calls.some(([request]) => (request as { use?: boolean }).use)).toBe(false)
		await controller.useFound()
		expect(check).toHaveBeenLastCalledWith({
			recipe: 'decision-local',
			model: 'kev-4b',
			job: 'engine-job',
			use: true,
		})
		expect(controller.state.value).toMatchObject({ kind: 'done', text: READY.text })
	})

	it('Close leaves it as it is', async () => {
		const { controller, bridge } = make({ checkDecisionSetup: vi.fn(async () => FOUND) })
		await controller.start('decision-local')
		await vi.advanceTimersByTimeAsync(SETUP_POLL_MS)
		controller.dismiss()
		expect(bridge.checkDecisionSetup).toHaveBeenLastCalledWith(
			expect.objectContaining({ job: 'engine-job', cancel: true }),
		)
		expect(controller.state.value.kind).toBe('idle')
	})
})

describe('the setup conversation is opened ask-first', () => {
	function deps(settings: { permissionMode: string; effort: string }) {
		const calls: string[] = []
		const seen: Record<string, unknown> = {}
		return {
			calls,
			seen,
			deps: {
				ready: true,
				settings,
				open: async () => {
					calls.push('open')
					return 'session-1'
				},
				save: async (_id: string, options: unknown) => {
					calls.push('save')
					seen.save = options
				},
				route: async () => {
					calls.push('route')
				},
				send: async (_id: string, _message: string, options: unknown) => {
					calls.push('send')
					seen.send = options
				},
				titleLater: () => {
					calls.push('title')
				},
			},
		}
	}

	it('saves and sends with prompt when the default is Full access, and makes no other call', async () => {
		const { deps: d, calls, seen } = deps({ permissionMode: 'bypass', effort: 'high' })
		await expect(startSetupConversation(START, d)).resolves.toBe('session-1')
		expect(seen.save).toEqual({ permissionMode: 'prompt', effort: 'high' })
		expect(seen.send).toEqual({ permissionMode: 'prompt', effort: 'high' })
		// No allowlist step of any kind: only the conversation's own open, save, route, send, title.
		expect(calls).toEqual(['open', 'save', 'route', 'send', 'title'])
	})

	it('does not open anything while no model is chosen for conversations', async () => {
		const { deps: d, calls } = deps({ permissionMode: 'bypass', effort: 'high' })
		await expect(startSetupConversation(START, { ...d, ready: false })).rejects.toThrow(
			'Choose a model',
		)
		expect(calls).toEqual([])
	})
})
