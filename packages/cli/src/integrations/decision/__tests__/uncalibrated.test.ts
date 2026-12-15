import type { PromoteMemory } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'

import { gateMemoryPromotion } from '../memory.js'
import { createPickAdvisor } from '../pick.js'
import { type DecisionLogEntry, createDecisionPoints } from '../points.js'
import { skillProposalStands } from '../skill.js'

/** A model whose every answer is a stand-in: it looks like a confident no, and says it is not measured. */
const standIn = {
	yesno: async () => ({ p: 0.02, calibrated: false }),
	choice: async (_s: string, _q: string, options: readonly string[]) => ({
		option: options[0],
		probabilities: Object.fromEntries(options.map((o, i) => [o, i === 0 ? 0.95 : 0.05])),
		calibrated: false,
	}),
	score: async () => ({ level: 0, probabilities: [1, 0], calibrated: false }),
} as never

function setup(point: 'memory' | 'notify' | 'skill' | 'pick') {
	const entries: DecisionLogEntry[] = []
	const points = createDecisionPoints({
		model: standIn,
		modes: { [point]: 'on' },
		log: (e) => entries.push(e),
	})
	return { points, entries }
}

describe('an uncalibrated answer drives nothing', () => {
	it('memory: a stand-in "no" does not stop the write', async () => {
		const { points, entries } = setup('memory')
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
		expect(entries[0]).toMatchObject({ point: 'memory', outcome: 'uncalibrated' })
		expect(entries[0]).not.toHaveProperty('p')
	})

	it('notify: the answer is no answer, and the log says why', async () => {
		const { points, entries } = setup('notify')
		const p = await points.ask({ point: 'notify', state: 's', instructions: 'q', rule: true })
		expect(p).toBeUndefined()
		expect(entries[0]).toMatchObject({ point: 'notify', outcome: 'uncalibrated' })
	})

	it('skill: a stand-in "no" does not withdraw the proposal', async () => {
		const { points, entries } = setup('skill')
		expect(await skillProposalStands(points, { request: 'r', tools: ['a'], steps: 3 })).toBe(true)
		expect(entries[0]).toMatchObject({ point: 'skill', outcome: 'uncalibrated' })
	})

	it('pick: a stand-in ranking gives no advice', async () => {
		const { points, entries } = setup('pick')
		const advice = await createPickAdvisor(points)?.pick({
			intent: 'abandon this',
			candidates: [
				{ ref: 'e1', description: 'Button "Save"' },
				{ ref: 'e2', description: 'Button "Cancel"' },
			],
		})
		expect(advice).toBeUndefined()
		expect(entries[0]).toMatchObject({ point: 'pick', outcome: 'uncalibrated', options: 2 })
		expect(entries[0]).not.toHaveProperty('agreed')
	})

	it('a calibrated answer still acts', async () => {
		const points = createDecisionPoints({
			model: { yesno: async () => ({ p: 0.9 }) } as never,
			modes: { notify: 'on' },
			log: () => {},
		})
		expect(await points.ask({ point: 'notify', state: 's', instructions: 'q', rule: true })).toBe(
			0.9,
		)
	})

	it('shadow mode logs the uncalibrated outcome too, and returns nothing', async () => {
		const entries: DecisionLogEntry[] = []
		const points = createDecisionPoints({
			model: standIn,
			modes: { notify: 'shadow' },
			log: (e) => entries.push(e),
		})
		expect(
			await points.ask({ point: 'notify', state: 's', instructions: 'q', rule: true }),
		).toBeUndefined()
		expect(entries[0]?.outcome).toBe('uncalibrated')
	})
})
