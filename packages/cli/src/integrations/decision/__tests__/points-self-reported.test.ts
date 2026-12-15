import type { DecisionCalibration, DecisionModel } from '@namzu/decision'
import type { PromoteMemory } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'

import type { DecisionPointId } from '../../../config/schema.js'
import type { RoutingConfig } from '../../../config/schema.js'
import { gateMemoryPromotion } from '../memory.js'
import { type DecisionLogEntry, createDecisionPoints, mayAct } from '../points.js'
import { ROUTING_BIG_QUESTION, ROUTING_FAST_QUESTION, routeModel } from '../routing.js'
import { skillProposalStands } from '../skill.js'

function model(p: number, calibrated: DecisionCalibration | undefined): DecisionModel {
	return {
		yesno: vi.fn(async () => ({ p, ...(calibrated !== undefined ? { calibrated } : {}) })),
		choice: vi.fn(async (_s: string, _q: string, options: readonly string[]) => ({
			option: options[0] as string,
			probabilities: Object.fromEntries(
				options.map((o, i) => [o, i === 0 ? p : (1 - p) / (options.length - 1)]),
			),
			...(calibrated !== undefined ? { calibrated } : {}),
		})),
		score: vi.fn(),
	} as unknown as DecisionModel
}

function setup(
	point: DecisionPointId,
	p: number,
	calibrated: DecisionCalibration | undefined,
	provider?: string,
) {
	const entries: DecisionLogEntry[] = []
	const points = createDecisionPoints({
		model: model(p, calibrated),
		modes: { [point]: 'on' },
		...(provider ? { provider } : {}),
		log: (entry) => entries.push(entry),
	})
	return { points, entries }
}

const ask = (point: DecisionPointId) => ({ point, state: 's', instructions: 'q?', rule: true })

describe('a named confidence acts only where the point allows, and only at high', () => {
	for (const point of ['notify', 'skill', 'goal'] as const) {
		it(`${point}: acts on a high yes and a high no, not on medium or low`, async () => {
			expect(await setup(point, 0.9, 'self-reported').points.ask(ask(point))).toBe(0.9)
			expect(await setup(point, 0.1, 'self-reported').points.ask(ask(point))).toBeCloseTo(0.1)
			expect(await setup(point, 0.7, 'self-reported').points.ask(ask(point))).toBeUndefined()
			expect(await setup(point, 0.3, 'self-reported').points.ask(ask(point))).toBeUndefined()
			expect(await setup(point, 0.55, 'self-reported').points.ask(ask(point))).toBeUndefined()
		})
	}

	it('memory: never acts on a named confidence, even a high one, but still records it', async () => {
		const { points, entries } = setup('memory', 0.1, 'self-reported')
		expect(await points.ask(ask('memory'))).toBeUndefined()
		expect(entries[0]).toMatchObject({ point: 'memory', p: 0.1, calibrated: 'self-reported' })
	})

	it('memory: a confident no from a named confidence does not stop the write', async () => {
		const { points } = setup('memory', 0.1, 'self-reported')
		const promote = vi.fn(async () => undefined) as unknown as PromoteMemory
		await gateMemoryPromotion(
			promote,
			points,
		)({
			sessionId: 's' as never,
			turnId: 't' as never,
			task: 'Fix the login redirect',
			decisions: ['Keep the cookie httpOnly'],
			discoveries: [],
			userRequirements: [],
			failures: [],
			environment: [],
			files: [],
			evicted: {},
		})
		expect(promote).toHaveBeenCalledTimes(1)
	})

	it('memory: an answer read from token probabilities does act', async () => {
		const { points } = setup('memory', 0.1, 'logprobs')
		expect(await points.ask(ask('memory'))).toBeCloseTo(0.1)
	})

	it('pick never acts on a named confidence', async () => {
		expect(await setup('pick', 0.9, 'self-reported').points.ask(ask('pick'))).toBeUndefined()
	})

	it('a named confidence on a choice acts only at high and where allowed', async () => {
		const options = ['a', 'b', 'c']
		const high = setup('notify', 0.9, 'self-reported')
		expect(
			(await high.points.choose({ point: 'notify', state: 's', instructions: 'q', options }))
				?.ranked[0],
		).toMatchObject({ option: 'a' })
		const medium = setup('notify', 0.7, 'self-reported')
		expect(
			await medium.points.choose({ point: 'notify', state: 's', instructions: 'q', options }),
		).toBeUndefined()
		const memory = setup('memory', 0.9, 'self-reported')
		expect(
			await memory.points.choose({ point: 'memory', state: 's', instructions: 'q', options }),
		).toBeUndefined()
	})

	it('skill: a high no withdraws the proposal, a medium no does not', async () => {
		const high = setup('skill', 0.1, 'self-reported')
		expect(await skillProposalStands(high.points, { request: 'r', tools: [], steps: 3 })).toBe(
			false,
		)
		const medium = setup('skill', 0.3, 'self-reported')
		expect(await skillProposalStands(medium.points, { request: 'r', tools: [], steps: 3 })).toBe(
			true,
		)
	})

	it('the points that act keep acting on an answer with no calibration, as before', async () => {
		expect(await setup('memory', 0.1, undefined).points.ask(ask('memory'))).toBeCloseTo(0.1)
		expect(await setup('pick', 0.9, undefined).points.ask(ask('pick'))).toBe(0.9)
	})

	it('mayAct states the policy per point', () => {
		expect(mayAct('notify', 'self-reported', 0.9)).toBe(true)
		expect(mayAct('notify', 'self-reported', 0.7)).toBe(false)
		expect(mayAct('memory', 'self-reported', 0.9)).toBe(false)
		expect(mayAct('memory', 'logprobs', 0.5)).toBe(true)
		expect(mayAct('pick', false, 0.9)).toBe(false)
	})
})

describe('pick does not use the subscription route at all', () => {
	it('is off, and asks nothing, whatever the config says', async () => {
		const { points } = setup('pick', 0.9, 'self-reported', 'subscription')
		const m = (points as unknown as { mode: (p: DecisionPointId) => string }).mode
		expect(m('pick')).toBe('off')
		expect(await points.ask(ask('pick'))).toBeUndefined()
	})

	it('the other points stay as configured', () => {
		const { points } = setup('notify', 0.9, 'self-reported', 'subscription')
		expect(points.mode('notify')).toBe('on')
	})
})

describe('auto routing on a named confidence', () => {
	const config: RoutingConfig = {
		default: { provider: 'a', model: 'default' },
		tiers: { fast: { provider: 'b', model: 'fast' }, big: { provider: 'c', model: 'big' } },
	}
	function answering(pFast: number, pBig: number, calibrated: DecisionCalibration): DecisionModel {
		return {
			yesno: vi.fn(async (_s: string, question: string) => ({
				p:
					question === ROUTING_FAST_QUESTION
						? pFast
						: question === ROUTING_BIG_QUESTION
							? pBig
							: 0.5,
				calibrated,
			})),
			choice: vi.fn(),
			score: vi.fn(async () => ({ level: 0, probabilities: [1, 0, 0, 0], calibrated })),
		} as unknown as DecisionModel
	}
	it('leaves the default tier on a medium answer and takes the fast tier on a high one', async () => {
		expect(
			(await routeModel({ task: 't', config }, { model: answering(0.7, 0.3, 'self-reported') }))
				.tier,
		).toBe('default')
		expect(
			(await routeModel({ task: 't', config }, { model: answering(0.9, 0.1, 'self-reported') }))
				.tier,
		).toBe('fast')
		expect(
			(await routeModel({ task: 't', config }, { model: answering(0.1, 0.9, 'self-reported') }))
				.tier,
		).toBe('big')
	})
	it('does not size a task by a four-level rating a model named with a confidence word', async () => {
		const r = await routeModel(
			{ task: 't', config: { ...config, strategy: 'score' } },
			{ model: answering(0.9, 0.1, 'self-reported') },
		)
		expect(r.tier).toBe('default')
	})
})
