import { describe, expect, it } from 'vitest'

import type { HITLDecisionRequest, ToolCallSummary } from '../../../types/hitl/index.js'
import type { CheckpointId, TurnId } from '../../../types/ids/index.js'
import { generateSessionId } from '../../../utils/id.js'
import {
	type ReviewMode,
	type ToolReviewAnswer,
	createReviewHandler,
	mustAskPerson,
} from '../review-policy.js'

/**
 * A call a predicate rule sent to review with `personOnlyAsk` is a question only a person can
 * answer. A remembered "approve all", a hook's allow and a skill's grant do not answer it; only
 * `bypass` does, and with nobody to ask the call is refused with the rule's own sentence.
 */

const SENTENCE = 'Needs a person. Write the script with the write tool, then run it by itself.'

const call = (extra: Partial<ToolCallSummary> = {}): ToolCallSummary => ({
	id: 'c1',
	name: 'bash',
	input: { command: 'cat > a.py <<EOF\nEOF\npython a.py' },
	isDestructive: false,
	authorization: {
		decision: 'review',
		explicitReview: true,
		askRule: true,
		personOnly: SENTENCE,
	},
	...extra,
})

const request = (toolCalls: ToolCallSummary[]): HITLDecisionRequest => ({
	sessionId: generateSessionId(),
	type: 'tool_review',
	turnId: 'f8223c92-2ebb-4961-8f5c-51dffd77693e' as TurnId,
	checkpointId: '82267e66-99cd-4ee0-8a15-b8108f6fce73' as CheckpointId,
	toolCalls,
})

async function run(
	mode: ReviewMode,
	options: { prompt: boolean; approveAll?: boolean; call?: ToolCallSummary },
) {
	let asked = 0
	const handler = createReviewHandler({
		mode,
		exempt: () => false,
		remembered: { all: options.approveAll === true },
		...(mode === 'classify'
			? {
					classifier: {
						review: async () => ({ verdict: 'allow' as const, stage: 1 as const, latencyMs: 0 }),
						denials: { consecutive: 0, total: 0 },
						reset: () => {},
					},
				}
			: {}),
		...(options.prompt
			? {
					prompt: async (): Promise<ToolReviewAnswer> => {
						asked += 1
						return { kind: 'approve' }
					},
				}
			: {}),
	})
	return { outcome: await handler(request([options.call ?? call()])), asked }
}

describe('a question only a person can answer', () => {
	for (const mode of ['prompt', 'accept-edits', 'auto', 'classify'] as const) {
		it(`is put to the person in ${mode}, even after an earlier "approve all"`, async () => {
			const { outcome, asked } = await run(mode, { prompt: true, approveAll: true })
			expect(asked).toBe(1)
			expect(outcome.action).toBe('approve_tools')
		})

		it(`is refused in ${mode} with the rule's sentence when nobody can be asked`, async () => {
			const { outcome, asked } = await run(mode, { prompt: false, approveAll: true })
			expect(asked).toBe(0)
			expect(outcome).toMatchObject({ action: 'reject_tools', feedback: SENTENCE })
		})
	}

	it('is not answered by a hook that allowed the call, or by a skill that granted it', async () => {
		const granted = call({ hookGrant: { reason: 'ok' }, skillGrant: { skill: 'x' } })
		const { outcome, asked } = await run('prompt', { prompt: true, call: granted })
		expect(asked).toBe(1)
		expect(outcome.action).toBe('approve_tools')
		const refused = await run('prompt', { prompt: false, call: granted })
		expect(refused.outcome).toMatchObject({ action: 'reject_tools', feedback: SENTENCE })
	})

	for (const mode of ['plan', 'strict'] as const) {
		it(`is refused by ${mode} without a question`, async () => {
			const { outcome, asked } = await run(mode, { prompt: true })
			expect(asked).toBe(0)
			expect(outcome.action).toBe('reject_tools')
		})
	}

	it('is answered by bypass itself, with or without a person', async () => {
		for (const prompt of [true, false]) {
			const { outcome, asked } = await run('bypass', { prompt })
			expect(asked).toBe(0)
			expect(outcome).toEqual({ action: 'approve_tools' })
		}
	})

	it('is a question no standing answer covers, in every mode but bypass', () => {
		expect(mustAskPerson(call())).toBe(true)
		expect(mustAskPerson(call(), 'classify')).toBe(true)
		expect(mustAskPerson(call(), 'bypass')).toBe(false)
	})

	it('leaves an ordinary rule question as it was: bypass still keeps it', () => {
		const ordinary = call({
			authorization: { decision: 'review', explicitReview: true, askRule: true },
		})
		expect(mustAskPerson(ordinary, 'bypass')).toBe(true)
	})
})
