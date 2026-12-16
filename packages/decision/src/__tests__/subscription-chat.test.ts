import { describe, expect, it, vi } from 'vitest'
import {
	DecisionError,
	SubscriptionChatDecisionModel,
	type SubscriptionCompleteRequest,
	type SubscriptionCompleteResult,
	createDecisionModel,
} from '../index.js'

type Handler = (
	request: SubscriptionCompleteRequest,
) => SubscriptionCompleteResult | Promise<SubscriptionCompleteResult>

function model(handler: Handler, timeoutMs?: number) {
	const calls: SubscriptionCompleteRequest[] = []
	const complete = async (request: SubscriptionCompleteRequest) => {
		calls.push(request)
		return handler(request)
	}
	return {
		calls,
		model: new SubscriptionChatDecisionModel({ complete, ...(timeoutMs ? { timeoutMs } : {}) }),
	}
}

const reply = (answers: Record<string, unknown>): SubscriptionCompleteResult => ({
	text: JSON.stringify({ answers }),
})

describe('SubscriptionChatDecisionModel', () => {
	it('maps a yes with each confidence bucket to a fixed p and says it is self-reported', async () => {
		for (const [confidence, p] of [
			['high', 0.9],
			['medium', 0.7],
			['low', 0.55],
		] as const) {
			const { model: m } = model(() => reply({ q1: { answer: 'yes', confidence } }))
			expect(await m.yesno('s', 'is it?')).toEqual({ p, calibrated: 'self-reported' })
		}
		const { model: no } = model(() => reply({ q1: { answer: 'no', confidence: 'high' } }))
		const answer = await no.yesno('s', 'is it?')
		expect(answer.p).toBeCloseTo(0.1)
		expect(answer.calibrated).toBe('self-reported')
	})

	it('sends the passage, the question, the criteria and a strict schema with enums', async () => {
		const { model: m, calls } = model(() => reply({ q1: { answer: 'yes', confidence: 'high' } }))
		await m.yesno('the passage', 'Is it urgent?', { criteria: 'It names a deadline.' })
		expect(calls).toHaveLength(1)
		expect(calls[0]?.user).toContain('the passage')
		expect(calls[0]?.user).toContain('Is it urgent?')
		expect(calls[0]?.user).toContain('It names a deadline.')
		const schema = calls[0]?.schema as any
		expect(schema.properties.answers.properties.q1.properties.answer.enum).toEqual(['yes', 'no'])
		expect(schema.properties.answers.properties.q1.properties.confidence.enum).toEqual([
			'low',
			'medium',
			'high',
		])
		expect(schema.properties.answers.required).toEqual(['q1'])
	})

	it('puts the questions of one moment about the same text into one call', async () => {
		const { model: m, calls } = model(() =>
			reply({
				q1: { answer: 'yes', confidence: 'high' },
				q2: { choice: 'B', confidence: 'high' },
				q3: { level: 'C', confidence: 'medium' },
			}),
		)
		const [a, b, c] = await Promise.all([
			m.yesno('same', 'one?'),
			m.choice('same', 'which?', ['red', 'blue']),
			m.score('same', 'how much?', ['none', 'some', 'lots']),
		])
		expect(calls).toHaveLength(1)
		expect(a.p).toBe(0.9)
		expect(b.option).toBe('blue')
		expect(c.level).toBe(2)
		expect(Object.keys((calls[0]?.schema as any).properties.answers.properties)).toEqual([
			'q1',
			'q2',
			'q3',
		])
	})

	it('does not join questions about different text', async () => {
		const { model: m, calls } = model(() => reply({ q1: { answer: 'yes', confidence: 'high' } }))
		await Promise.all([m.yesno('one text', 'q?'), m.yesno('another text', 'q?')])
		expect(calls).toHaveLength(2)
	})

	it('choice names options by letter, maps the answer back and spreads the rest', async () => {
		const { model: m, calls } = model(() => reply({ q1: { choice: 'c', confidence: 'high' } }))
		const answer = await m.choice('s', 'which?', ['red', 'green', 'blue'])
		expect(calls[0]?.user).toContain('A: red')
		expect(calls[0]?.user).toContain('C: blue')
		expect(
			(calls[0]?.schema as any).properties.answers.properties.q1.properties.choice.enum,
		).toEqual(['A', 'B', 'C'])
		expect(answer.option).toBe('blue')
		expect(answer.probabilities.blue).toBeCloseTo(0.9)
		expect(answer.probabilities.red).toBeCloseTo(0.05)
		expect(answer.calibrated).toBe('self-reported')
		expect(answer.confidence).toBeGreaterThan(0)
	})

	it('score returns the index the model named', async () => {
		const { model: m } = model(() => reply({ q1: { level: 'B', confidence: 'medium' } }))
		const answer = await m.score('s', 'how?', ['a', 'b', 'c'])
		expect(answer.level).toBe(1)
		expect(answer.score).toBe(1)
		expect(answer.probabilities).toHaveLength(3)
		expect(answer.calibrated).toBe('self-reported')
	})

	it('names levels by letter and reads a ten-level answer as the tenth, never as level 1', async () => {
		const levels = Array.from({ length: 10 }, (_, i) => `level ${i}`)
		const text = '{"answers":{"q1":{"level":"J","confidence":"high"}}}'
		const { model: m, calls } = model(() => ({
			text,
			logprobs: [
				{ token: '{"answers":{"q1":{"level":"', logprob: 0 },
				{
					token: 'J',
					logprob: Math.log(0.8),
					top: [
						{ token: 'J', logprob: Math.log(0.8) },
						{ token: 'A', logprob: Math.log(0.2) },
					],
				},
				{ token: '","confidence":"high"}}}', logprob: 0 },
			],
		}))
		const answer = await m.score('s', 'how?', levels)
		const schema = (calls[0]?.schema as any).properties.answers.properties.q1.properties.level
		expect(schema.enum).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'])
		expect(calls[0]?.user).toContain('J: level 9')
		expect(answer.level).toBe(9)
		expect(answer.calibrated).toBe('logprobs')
		expect(answer.probabilities[9]).toBeCloseTo(0.8)
		expect(answer.probabilities[0]).toBeCloseTo(0.2)
	})

	it('reads more levels than letters as self-reported, even when probabilities come back', async () => {
		const levels = Array.from({ length: 30 }, (_, i) => `level ${i}`)
		const text = '{"answers":{"q1":{"level":"AB","confidence":"high"}}}'
		const { model: m } = model(() => ({
			text,
			logprobs: [
				{ token: '{"answers":{"q1":{"level":"A', logprob: 0, top: [{ token: 'A', logprob: 0 }] },
				{ token: 'B","confidence":"high"}}}', logprob: 0 },
			],
		}))
		const answer = await m.score('s', 'how?', levels)
		expect(answer.calibrated).toBe('self-reported')
		expect(answer.level).toBe(27)
	})

	it('refuses a choice with too few or too many options', async () => {
		const { model: m, calls } = model(() => reply({}))
		await expect(m.choice('s', 'q', ['only'])).rejects.toBeInstanceOf(DecisionError)
		await expect(
			m.choice(
				's',
				'q',
				Array.from({ length: 256 }, (_, i) => `o${i}`),
			),
		).rejects.toBeInstanceOf(DecisionError)
		expect(calls).toHaveLength(0)
	})

	it('names 255 options with distinct labels', async () => {
		const options = Array.from({ length: 255 }, (_, i) => `option ${i}`)
		const { model: m, calls } = model(() => reply({ q1: { choice: 'AB', confidence: 'high' } }))
		const answer = await m.choice('s', 'q', options)
		const labels = (calls[0]?.schema as any).properties.answers.properties.q1.properties.choice
			.enum as string[]
		expect(new Set(labels).size).toBe(255)
		expect(labels[26]).toBe('AA')
		expect(answer.option).toBe('option 27')
	})

	it('uses the token probabilities when the route returns them, and marks the answer logprobs', async () => {
		const text = '{"answers":{"q1":{"answer":"yes","confidence":"high"}}}'
		const { model: m } = model(() => ({
			text,
			logprobs: [
				{ token: '{"answers":{"q1":{"answer":"', logprob: 0 },
				{
					token: 'yes',
					logprob: Math.log(0.6),
					top: [
						{ token: 'yes', logprob: Math.log(0.6) },
						{ token: 'no', logprob: Math.log(0.2) },
					],
				},
				{ token: '","confidence":"high"}}}', logprob: 0 },
			],
		}))
		const answer = await m.yesno('s', 'q?')
		expect(answer.calibrated).toBe('logprobs')
		expect(answer.p).toBeCloseTo(0.75)
	})

	it('falls back to the buckets when the token probabilities do not match the text', async () => {
		const { model: m } = model(() => ({
			text: JSON.stringify({ answers: { q1: { answer: 'yes', confidence: 'medium' } } }),
			logprobs: [{ token: 'something else', logprob: 0 }],
		}))
		expect(await m.yesno('s', 'q?')).toEqual({ p: 0.7, calibrated: 'self-reported' })
	})

	it('rejects malformed answers, an unknown option and a missing key, each on its own', async () => {
		const bad = model(() => ({ text: 'not json at all' }))
		await expect(bad.model.yesno('s', 'q?')).rejects.toThrow(/not valid JSON/)
		const odd = model(() => reply({ q1: { answer: 'maybe', confidence: 'high' } }))
		await expect(odd.model.yesno('s', 'q?')).rejects.toThrow(/yes or no/)
		const noConfidence = model(() => reply({ q1: { answer: 'yes' } }))
		await expect(noConfidence.model.yesno('s', 'q?')).rejects.toThrow(/confidence/)
		const partial = model(() =>
			reply({ q1: { answer: 'yes', confidence: 'high' }, q2: { choice: 'Z', confidence: 'high' } }),
		)
		const [ok, broken] = await Promise.allSettled([
			partial.model.yesno('same', 'a?'),
			partial.model.choice('same', 'b?', ['x', 'y']),
		])
		expect(ok.status).toBe('fulfilled')
		expect(broken.status).toBe('rejected')
		const missing = model(() => reply({}))
		await expect(missing.model.yesno('s', 'q?')).rejects.toThrow(/left a question out/)
	})

	it('reads an answer wrapped in a code fence', async () => {
		const { model: m } = model(() => ({
			text: `\`\`\`json\n${JSON.stringify({ answers: { q1: { answer: 'no', confidence: 'low' } } })}\n\`\`\``,
		}))
		expect((await m.yesno('s', 'q?')).p).toBeCloseTo(0.45)
	})

	it('gives up at the deadline and aborts the call', async () => {
		vi.useFakeTimers()
		try {
			let seen: AbortSignal | undefined
			const { model: m } = model((request) => {
				seen = request.signal
				return new Promise<SubscriptionCompleteResult>(() => {})
			}, 4_000)
			const pending = m.yesno('s', 'q?')
			const assertion = expect(pending).rejects.toMatchObject({ code: 'timeout' })
			await vi.advanceTimersByTimeAsync(4_001)
			await assertion
			expect(seen?.aborted).toBe(true)
		} finally {
			vi.useRealTimers()
		}
	})

	it('carries a 429 as a DecisionError with the status', async () => {
		const { model: m } = model(() => {
			throw Object.assign(new Error('slow down'), { status: 429 })
		})
		await expect(m.yesno('s', 'q?')).rejects.toMatchObject({
			name: 'DecisionError',
			status: 429,
			code: 'rate_limited',
		})
	})

	it('never copies what the provider said into the error', async () => {
		const { model: m } = model(() => {
			throw Object.assign(new Error('account acct_123 for jane@example.com is over quota'), {
				status: 500,
			})
		})
		const failure = (await m.yesno('s', 'q?').catch((error: unknown) => error)) as Error
		expect(failure).toBeInstanceOf(DecisionError)
		expect(failure.message).toBe('The decision call failed')
		expect(failure.message).not.toMatch(/acct_|jane/)
		const safe = model(() => {
			throw Object.assign(new Error('secret text'), { safeReason: 'The sign-in is out of date' })
		})
		await expect(safe.model.yesno('s', 'q?')).rejects.toThrow('The sign-in is out of date')
	})

	it('stops one question on its own signal without failing the others', async () => {
		const controller = new AbortController()
		const { model: m } = model(() => reply({ q1: { answer: 'yes', confidence: 'high' } }))
		const first = m.yesno('same', 'a?', { signal: controller.signal })
		const second = m.yesno('same', 'b?')
		controller.abort(new Error('stop'))
		await expect(first).rejects.toThrow('stop')
		expect((await second).p).toBe(0.9)
	})

	it('is built by createDecisionModel and holds no credential', async () => {
		const complete = vi.fn(async () => reply({ q1: { answer: 'yes', confidence: 'high' } }))
		const built = createDecisionModel({ provider: 'subscription', complete })
		expect((await built.yesno('s', 'q?')).p).toBe(0.9)
		expect(complete).toHaveBeenCalledTimes(1)
	})
})
