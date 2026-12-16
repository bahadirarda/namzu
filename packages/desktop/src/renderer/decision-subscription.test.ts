import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type {
	DecisionModelTestResult,
	DecisionModelView,
	DecisionSubscriptionView,
} from '../shared/decision-model-protocol.js'
import { readDecisionModel } from '../shared/decision-model-protocol.js'
import { ComputerUseDecisionOfferCard } from './computer-use-decision-offer-card.js'
import {
	ComputerUseDecisionOfferController,
	type OfferBridge,
} from './computer-use-decision-offer-controller.js'
import { subscriptionResultLine } from './computer-use-decision-offer-model.js'
import { DECISION_PLACE_LABELS, availablePlaces, privacyLine } from './decision-model-model.js'
import { DecisionModelSection } from './decision-model-section.js'
import type { DecisionModelControls } from './use-decision-model.js'

const PRIVACY =
	'Short excerpts of your chats are sent to your ChatGPT plan to answer quick questions about them.'
const PLAN: DecisionSubscriptionView = { route: 'codex', label: 'ChatGPT plan', privacy: PRIVACY }

const points = { notify: 'off', memory: 'off', skill: 'off', pick: 'off', goal: 'off' } as const

function raw(over: Record<string, unknown> = {}) {
	return { place: 'off', points, switchedOff: false, ...over }
}

describe('what the engine says about subscriptions', () => {
	it('reads the signed-in list, and nothing when an older engine sends none', () => {
		const some = readDecisionModel(
			raw({ subscriptions: [PLAN, PLAN, { route: 'other', label: 'x' }] }),
		)
		expect(some?.subscriptions).toEqual([PLAN])
		expect(readDecisionModel(raw())?.subscriptions).toBeUndefined()
		expect(readDecisionModel(raw({ subscriptions: [] }))?.subscriptions).toEqual([])
	})

	it('reads the connected subscription as a place and a connection', () => {
		const view = readDecisionModel(
			raw({
				place: 'subscription',
				connection: {
					kind: 'subscription',
					label: 'Through your ChatGPT plan',
					address: 'subscription:codex',
					hasKey: false,
				},
				subscriptions: [PLAN],
			}),
		)
		expect(view?.place).toBe('subscription')
		expect(view?.connection).toMatchObject({ kind: 'subscription', address: 'subscription:codex' })
	})
})

describe('a pause is shown for the conversation asked about', () => {
	const connection = {
		kind: 'subscription',
		label: 'Through your ChatGPT plan',
		address: 'subscription:codex',
		hasKey: false,
	}
	const line =
		'Quick decisions paused for this session (the plan has no room, trying again in 9 min)'
	it('reads the line the engine sends for a subscription, and drops it for any other connection', () => {
		const paused = readDecisionModel(
			raw({ place: 'subscription', connection: { ...connection, paused: line } }),
		)
		expect(paused?.connection?.paused).toBe(line)
		const other = readDecisionModel(
			raw({
				place: 'local',
				connection: { kind: 'local', label: 'On this computer', hasKey: false, paused: line },
			}),
		)
		expect(other?.connection?.paused).toBeUndefined()
	})
	it('shows the line under the connection, and nothing when there is none', () => {
		const base = {
			place: 'subscription',
			points,
			switchedOff: false,
			subscriptions: [PLAN],
		} as DecisionModelView
		const withLine = renderToStaticMarkup(
			createElement(DecisionModelSection, {
				control: controls({ ...base, connection: { ...connection, paused: line } } as never),
			}),
		)
		expect(withLine).toContain(line)
		const without = renderToStaticMarkup(
			createElement(DecisionModelSection, { control: controls({ ...base, connection } as never) }),
		)
		expect(without).not.toContain('paused for this session')
	})
})

describe('the place choice', () => {
	const base = (over: Partial<DecisionModelView>) =>
		({ place: 'off', points, switchedOff: false, ...over }) as DecisionModelView
	it('shows "Through your subscription" first, only when the engine lists one signed in', () => {
		expect(availablePlaces(base({ subscriptions: [PLAN] }))).toEqual(['subscription', 'api', 'off'])
		expect(availablePlaces(base({ subscriptions: [] }))).toEqual(['api', 'off'])
		expect(availablePlaces(base({}))).toEqual(['api', 'off'])
		expect(DECISION_PLACE_LABELS.subscription).toBe('Through your subscription')
	})
	it('says what is sent, in the engine words', () => {
		expect(privacyLine('subscription', PRIVACY)).toBe(PRIVACY)
		expect(privacyLine('subscription')).toMatch(/sent to your subscription/)
	})
})

function controls(
	view: DecisionModelView,
	over: Partial<DecisionModelControls> = {},
): DecisionModelControls {
	return {
		view,
		place: view.place,
		loading: false,
		busy: false,
		testing: false,
		reload: vi.fn(),
		choosePlace: vi.fn(),
		change: vi.fn(async () => true),
		runTest: vi.fn(),
		get: vi.fn(),
		cancelGet: vi.fn(),
		...over,
	} as unknown as DecisionModelControls
}

describe('the section', () => {
	it('lists the signed-in plan with what is sent and a Use button, then marks it in use', () => {
		const idle = {
			place: 'subscription',
			points,
			switchedOff: false,
			subscriptions: [PLAN],
		} as DecisionModelView
		const html = renderToStaticMarkup(
			createElement(DecisionModelSection, { control: controls(idle) }),
		)
		expect(html).toContain('Through your subscription')
		expect(html).toContain('ChatGPT plan')
		expect(html).toContain(PRIVACY)
		expect(html).toContain('Small calls, no extra key, no download.')
		expect(html).toContain('>Use<')
		const used = {
			...idle,
			connection: {
				kind: 'subscription',
				label: 'Through your ChatGPT plan',
				address: 'subscription:codex',
				hasKey: false,
			},
		} as DecisionModelView
		const usedHtml = renderToStaticMarkup(
			createElement(DecisionModelSection, { control: controls(used) }),
		)
		expect(usedHtml).toContain('In use')
		expect(usedHtml).not.toContain('Choose the control to click')
	})
	it('keeps the click-choice point for every other place', () => {
		const local = {
			place: 'api',
			points,
			switchedOff: false,
			connection: { kind: 'http', label: 'x', hasKey: false },
		} as DecisionModelView
		const html = renderToStaticMarkup(
			createElement(DecisionModelSection, { control: controls(local) }),
		)
		expect(html).toContain('Choose the control to click')
	})
})

function offer(subscriptions?: DecisionSubscriptionView[], test?: DecisionModelTestResult) {
	const initial = {
		place: 'off',
		points,
		switchedOff: false,
		setupRecipe: 'decision-local',
		...(subscriptions ? { subscriptions } : {}),
	} as DecisionModelView
	const bridge: Partial<OfferBridge> = {
		decisionOffer: vi.fn(async () => ({ due: true })),
		answerDecisionOffer: vi.fn(async () => {}),
		decisionModel: vi.fn(async () => initial),
		changeDecisionModel: vi.fn(async () => initial),
		testDecisionModel: vi.fn(
			async () => test ?? { ok: true, uncalibrated: false, text: 'Connected · answered in 1.8 s' },
		),
		decisionSetup: vi.fn(async () => null),
		checkDecisionSetup: vi.fn(async () => ({ state: 'waiting' as const, ok: false, text: '' })),
		onEvent: () => () => {},
	}
	return { bridge, controller: new ComputerUseDecisionOfferController(bridge) }
}

describe('the offer when a subscription is signed in', () => {
	it('asks the plan question with no machine check, and the old question without a plan', async () => {
		const withPlan = offer([PLAN])
		await withPlan.controller.consider()
		const stage = withPlan.controller.state.stage
		expect(stage).toMatchObject({ kind: 'ask', subscription: PLAN })
		const html = renderToStaticMarkup(
			createElement(ComputerUseDecisionOfferCard, {
				stage,
				controller: withPlan.controller,
				onOpenSettings: () => {},
			}),
		)
		expect(html).toContain('Use your ChatGPT plan for quick decisions?')
		expect(html).toContain('Small calls, no extra key, no download.')
		expect(html).toContain(PRIVACY)
		expect(html).toContain('On this computer instead')
		expect(html).not.toContain('Yes, check this computer')
		expect(html).not.toContain('Set it up for me')
		expect(html).not.toContain('downloads')
		expect(withPlan.bridge.decisionModel).not.toHaveBeenCalledWith(
			expect.objectContaining({ otherGpu: true }),
		)

		const without = offer(undefined)
		await without.controller.consider()
		const plain = renderToStaticMarkup(
			createElement(ComputerUseDecisionOfferCard, {
				stage: without.controller.state.stage,
				controller: without.controller,
				onOpenSettings: () => {},
			}),
		)
		expect(plain).toContain('Computer use can be quicker')
		expect(plain).toContain('Yes, check this computer')
		expect(plain).toContain('Set it up for me')
		expect(plain).not.toContain('ChatGPT plan')
	})

	it('Yes connects the plan with one confirm, tests it and says how fast it answered', async () => {
		const { controller, bridge } = offer([PLAN])
		await controller.consider()
		await controller.useSubscription()
		expect(bridge.changeDecisionModel).toHaveBeenCalledWith({
			place: 'subscription',
			route: 'codex',
		})
		expect(bridge.testDecisionModel).toHaveBeenCalledTimes(1)
		expect(controller.state.stage).toEqual({
			kind: 'done',
			ok: true,
			text: 'Quick decisions now go through your ChatGPT plan. answered in 1.8 s.',
		})
		expect(bridge.answerDecisionOffer).toHaveBeenCalledWith('later')
	})

	it('a failed test is said plainly and computer use goes on as before', async () => {
		const { controller } = offer([PLAN], {
			ok: false,
			uncalibrated: false,
			text: 'Not connected: no answer within 5 s',
		})
		await controller.consider()
		await controller.useSubscription()
		const stage = controller.state.stage
		expect(stage.kind === 'done' && stage.ok).toBe(false)
		expect(stage.kind === 'done' && stage.text).toContain('did not answer: no answer within 5 s')
		expect(stage.kind === 'done' && stage.text).toContain('Computer use works as before')
		expect(subscriptionResultLine('ChatGPT plan', { ok: false, text: 'x' }).ok).toBe(false)
	})
})
