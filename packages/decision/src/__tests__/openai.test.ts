import { describe, expect, it } from 'vitest'
import {
	DecisionError,
	OPENAI_ALTERNATE_MODEL,
	OPENAI_DOCS_MODEL,
	OPENAI_MAX_QUESTIONS,
	OpenAiDecisionModel,
	createDecisionModel,
	createDecisionTool,
} from '../index.js'

interface Call {
	url: string
	init: RequestInit
	body: any
}

type Reply = { status?: number; json?: unknown; text?: string } | (() => Promise<Response>)

function fake(...replies: Reply[]) {
	const calls: Call[] = []
	let n = 0
	const f = (async (url: string, init: RequestInit) => {
		calls.push({ url: String(url), init, body: JSON.parse(String(init.body)) })
		const r = replies[Math.min(n++, replies.length - 1)]!
		if (typeof r === 'function') return r()
		return new Response(r.text ?? JSON.stringify(r.json), { status: r.status ?? 200 })
	}) as unknown as typeof fetch
	return { calls, f }
}

const KEY = 'sk-test-secret-123'
const ok = (answers: unknown[]) => ({ json: { answers } })

describe('OpenAiDecisionModel request shape', () => {
	it('posts a predicate for yesno with the key only in the Authorization header', async () => {
		const { calls, f } = fake(ok([{ type: 'predicate', name: 'q0', probability: 0.8 }]))
		const model = new OpenAiDecisionModel({ apiKey: KEY, fetch: f })
		expect(await model.yesno('the state', 'Is it?')).toEqual({ p: 0.8 })
		const c = calls[0]!
		expect(c.url).toBe('https://api.openai.com/v1/decisions')
		expect(c.init.method).toBe('POST')
		expect(c.init.redirect).toBe('error')
		expect((c.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`)
		expect(JSON.stringify(c.body)).not.toContain(KEY)
		expect(c.body).toEqual({
			model: OPENAI_DOCS_MODEL,
			input: 'the state',
			questions: [{ type: 'predicate', name: 'q0', instructions: 'Is it?' }],
		})
	})

	it('folds the yes criteria into the instructions', async () => {
		const { calls, f } = fake(ok([{ type: 'predicate', name: 'q0', probability: 0.5 }]))
		await new OpenAiDecisionModel({ apiKey: KEY, fetch: f }).yesno('s', 'Is it?', {
			criteria: 'it is red',
		})
		expect(calls[0]!.body.questions[0].instructions).toBe(
			'Is it?\n\nThe answer is yes when: it is red',
		)
		expect(calls[0]!.body.questions[0].criteria).toBeUndefined()
	})

	it('posts a choice with value choices and returns real probabilities', async () => {
		const { calls, f } = fake(
			ok([
				{
					type: 'choice',
					name: 'q0',
					choice: 'b',
					probabilities: { a: 0.1, b: 0.9 },
					confidence: 0.7,
				},
			]),
		)
		const r = await new OpenAiDecisionModel({ apiKey: KEY, fetch: f }).choice('s', 'Which?', [
			'a',
			'b',
		])
		expect(calls[0]!.body.questions[0]).toEqual({
			type: 'choice',
			name: 'q0',
			instructions: 'Which?',
			choices: [{ value: 'a' }, { value: 'b' }],
		})
		expect(r).toEqual({ option: 'b', probabilities: { a: 0.1, b: 0.9 }, confidence: 0.7 })
		expect(r.calibrated).toBeUndefined()
	})

	it('flags a choice that carries no probabilities as not calibrated', async () => {
		const { f } = fake(ok([{ type: 'choice', name: 'q0', choice: 'a' }]))
		const r = await new OpenAiDecisionModel({ apiKey: KEY, fetch: f }).choice('s', 'Which?', [
			'a',
			'b',
		])
		expect(r).toEqual({ option: 'a', probabilities: { a: 1, b: 0 }, calibrated: false })
	})

	it('posts a score with labelled levels and reads probabilities by index', async () => {
		const { calls, f } = fake(
			ok([{ type: 'score', name: 'q0', probabilities: { '0': 0.1, '1': 0.2, '2': 0.7 } }]),
		)
		const r = await new OpenAiDecisionModel({ apiKey: KEY, fetch: f }).score('s', 'How?', [
			'low',
			'mid',
			'high',
		])
		expect(calls[0]!.body.questions[0].levels).toEqual([
			{ label: 'low' },
			{ label: 'mid' },
			{ label: 'high' },
		])
		expect(r.level).toBe(2)
		expect(r.probabilities).toEqual([0.1, 0.2, 0.7])
		expect(r.score).toBeCloseTo(1.6)
		expect(r.calibrated).toBeUndefined()
	})

	it('flags a bare predicate verdict as not calibrated', async () => {
		const { f } = fake(ok([{ type: 'predicate', name: 'q0', value: true }]))
		expect(await new OpenAiDecisionModel({ apiKey: KEY, fetch: f }).yesno('s', 'i')).toEqual({
			p: 1,
			calibrated: false,
		})
	})
})

describe('OpenAiDecisionModel answers and batching', () => {
	const specs = (n: number) =>
		Array.from({ length: n }, (_, i) => ({ kind: 'yesno' as const, instructions: `q ${i}` }))

	it('matches answers by name, not by position', async () => {
		const { f } = fake(
			ok([
				{ type: 'predicate', name: 'q1', probability: 0.9 },
				{ type: 'predicate', name: 'q0', probability: 0.1 },
			]),
		)
		const out = await new OpenAiDecisionModel({ apiKey: KEY, fetch: f }).decide('s', specs(2))
		expect(out).toEqual([{ p: 0.1 }, { p: 0.9 }])
	})

	it('fails with missing-answer when a name has no answer', async () => {
		const { f } = fake(ok([{ type: 'predicate', name: 'q0', probability: 0.1 }]))
		await expect(
			new OpenAiDecisionModel({ apiKey: KEY, fetch: f }).decide('s', specs(2)),
		).rejects.toMatchObject({ code: 'missing-answer' })
	})

	it('names a refusal', async () => {
		const { f } = fake(ok([{ type: 'refusal', name: 'q0', reason: 'unsafe' }]))
		await expect(
			new OpenAiDecisionModel({ apiKey: KEY, fetch: f }).yesno('s', 'i'),
		).rejects.toMatchObject({
			code: 'refusal',
		})
	})

	it('rejects a body that is not the decision wire', async () => {
		const { f } = fake({ json: { answers: { q: {} } } })
		await expect(
			new OpenAiDecisionModel({ apiKey: KEY, fetch: f }).yesno('s', 'i'),
		).rejects.toMatchObject({
			code: 'not-decision-wire',
		})
	})

	it('splits more than 400 questions into requests with unique names', async () => {
		const total = OPENAI_MAX_QUESTIONS + 5
		const f = (async (_url: string, init: RequestInit) => {
			const body = JSON.parse(String(init.body))
			return new Response(
				JSON.stringify({
					answers: body.questions.map((q: { name: string }) => ({
						type: 'predicate',
						name: q.name,
						probability: 0.5,
					})),
				}),
			)
		}) as unknown as typeof fetch
		const sizes: number[] = []
		const names = new Set<string>()
		const spy = (async (url: string, init: RequestInit) => {
			const body = JSON.parse(String(init.body))
			sizes.push(body.questions.length)
			for (const q of body.questions) names.add(q.name)
			return (f as any)(url, init)
		}) as unknown as typeof fetch
		const out = await new OpenAiDecisionModel({ apiKey: KEY, fetch: spy }).decide('s', specs(total))
		expect(sizes).toEqual([OPENAI_MAX_QUESTIONS, 5])
		expect(names.size).toBe(total)
		expect(out).toHaveLength(total)
	})
})

describe('OpenAiDecisionModel failures', () => {
	const notFound = {
		status: 404,
		json: { error: { message: 'The model `x` does not exist', code: 'model_not_found' } },
	}

	it('falls back to the other model id once on a 404 naming the model, then keeps it', async () => {
		const { calls, f } = fake(notFound, ok([{ type: 'predicate', name: 'q0', probability: 0.3 }]))
		const model = new OpenAiDecisionModel({ apiKey: KEY, fetch: f })
		expect(await model.yesno('s', 'i')).toEqual({ p: 0.3 })
		expect(calls.map((c) => c.body.model)).toEqual([OPENAI_DOCS_MODEL, OPENAI_ALTERNATE_MODEL])
		await model.yesno('s', 'i')
		expect(calls[2]!.body.model).toBe(OPENAI_ALTERNATE_MODEL)
	})

	it('goes the other way when the configured id is the alternate', async () => {
		const { calls, f } = fake(notFound, ok([{ type: 'predicate', name: 'q0', probability: 0.3 }]))
		await new OpenAiDecisionModel({ apiKey: KEY, model: OPENAI_ALTERNATE_MODEL, fetch: f }).yesno(
			's',
			'i',
		)
		expect(calls.map((c) => c.body.model)).toEqual([OPENAI_ALTERNATE_MODEL, OPENAI_DOCS_MODEL])
	})

	it('asks only twice when both ids are not found', async () => {
		const { calls, f } = fake(notFound)
		await expect(
			new OpenAiDecisionModel({ apiKey: KEY, fetch: f }).yesno('s', 'i'),
		).rejects.toMatchObject({
			status: 404,
		})
		expect(calls).toHaveLength(2)
	})

	it('does not fall back on a 404 that is not about the model', async () => {
		const { calls, f } = fake({ status: 404, json: { error: { message: 'Not found' } } })
		await expect(
			new OpenAiDecisionModel({ apiKey: KEY, fetch: f }).yesno('s', 'i'),
		).rejects.toMatchObject({
			status: 404,
		})
		expect(calls).toHaveLength(1)
	})

	it('reports 401 and 429 with their status and never the key', async () => {
		for (const status of [401, 429]) {
			const { f } = fake({ status, json: { error: { message: `bad ${KEY} here` } } })
			const err = await new OpenAiDecisionModel({ apiKey: KEY, fetch: f })
				.yesno('s', 'i')
				.catch((e) => e)
			expect(err).toBeInstanceOf(DecisionError)
			expect(err.status).toBe(status)
			expect(err.message).not.toContain(KEY)
		}
	})

	it('names the deadline when no answer comes', async () => {
		const hang = (async (_u: string, init: RequestInit) =>
			new Promise<Response>((_, reject) => {
				init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
			})) as unknown as typeof fetch
		const err = await new OpenAiDecisionModel({ apiKey: KEY, fetch: hang, timeoutMs: 5 })
			.yesno('s', 'i')
			.catch((e) => e)
		expect(err).toMatchObject({ code: 'timeout' })
	})

	it('lets the caller abort pass through as it is', async () => {
		const hang = (async (_u: string, init: RequestInit) =>
			new Promise<Response>((_, reject) => {
				init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
			})) as unknown as typeof fetch
		const ctl = new AbortController()
		const pending = new OpenAiDecisionModel({ apiKey: KEY, fetch: hang, timeoutMs: 60_000 })
			.yesno('s', 'i', { signal: ctl.signal })
			.catch((e) => e)
		ctl.abort(new Error('stop'))
		const err = await pending
		expect(err).not.toBeInstanceOf(DecisionError)
		expect(err.message).toBe('stop')
	})

	it('refuses a redirect', async () => {
		const redirect = (async () => {
			throw new TypeError('fetch failed', { cause: new Error('unexpected redirect') })
		}) as unknown as typeof fetch
		const err = await new OpenAiDecisionModel({ apiKey: KEY, fetch: redirect })
			.yesno('s', 'i')
			.catch((e) => e)
		expect(err).toMatchObject({ code: 'network' })
	})
})

describe('openai provider', () => {
	it('is built by createDecisionModel and reads a key function at each call', async () => {
		const keys = ['k1', 'k2']
		const { calls, f } = fake(ok([{ type: 'predicate', name: 'q0', probability: 0.5 }]))
		const model = createDecisionModel({
			provider: 'openai',
			apiKey: () => keys.shift() ?? '',
			baseUrl: 'https://example.test/v1/',
			fetch: f,
		})
		await model.yesno('s', 'i')
		await model.yesno('s', 'i')
		expect(calls[0]!.url).toBe('https://example.test/v1/decisions')
		expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer k1')
		expect((calls[1]!.init.headers as Record<string, string>).Authorization).toBe('Bearer k2')
	})

	it('stays fail-open inside the decide tool', async () => {
		const { f } = fake({ status: 401, json: {} })
		const tool = createDecisionTool(new OpenAiDecisionModel({ apiKey: KEY, fetch: f }))
		const r = await tool.execute(
			{ kind: 'yesno', question: 'q', context: 'c' } as never,
			{} as never,
		)
		expect(r.success).toBe(true)
		expect(r.output).toContain('unavailable')
	})
})
