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

	it('never swaps a model id the person set', async () => {
		const { calls, f } = fake(notFound)
		await expect(
			new OpenAiDecisionModel({ apiKey: KEY, model: 'my-ft-model', fetch: f }).yesno('s', 'i'),
		).rejects.toMatchObject({ status: 404 })
		expect(calls.map((c) => c.body.model)).toEqual(['my-ft-model'])
	})

	it('reports the id that worked through onModelChange', async () => {
		const { f } = fake(notFound, ok([{ type: 'predicate', name: 'q0', probability: 0.3 }]))
		const seen: string[] = []
		await new OpenAiDecisionModel({
			apiKey: KEY,
			fetch: f,
			onModelChange: (m) => seen.push(m),
		}).yesno('s', 'i')
		expect(seen).toEqual([OPENAI_ALTERNATE_MODEL])
	})

	it('waits after a 429 for the Retry-After seconds, then asks again', async () => {
		let t = 1000
		const calls: number[] = []
		const f = (async () => {
			calls.push(t)
			return calls.length === 1
				? new Response('{}', { status: 429, headers: { 'retry-after': '30' } })
				: new Response(
						JSON.stringify({ answers: [{ type: 'predicate', name: 'q0', probability: 0.4 }] }),
					)
		}) as unknown as typeof fetch
		const model = new OpenAiDecisionModel({ apiKey: KEY, fetch: f, now: () => t })
		await expect(model.yesno('s', 'i')).rejects.toMatchObject({ status: 429 })
		t += 29_000
		await expect(model.yesno('s', 'i')).rejects.toMatchObject({ code: 'cooldown' })
		expect(calls).toHaveLength(1)
		t += 2_000
		expect(await model.yesno('s', 'i')).toEqual({ p: 0.4 })
	})

	it('waits five minutes after a 429 without Retry-After', async () => {
		let t = 0
		const { calls, f } = fake({ status: 429, json: {} })
		const model = new OpenAiDecisionModel({ apiKey: KEY, fetch: f, now: () => t })
		await model.yesno('s', 'i').catch(() => {})
		t = 299_000
		await model.yesno('s', 'i').catch(() => {})
		expect(calls).toHaveLength(1)
		t = 301_000
		await model.yesno('s', 'i').catch(() => {})
		expect(calls).toHaveLength(2)
	})

	it('stops after a 401 until the key changes', async () => {
		let key = 'sk-one'
		const { calls, f } = fake({ status: 401, json: {} })
		const model = new OpenAiDecisionModel({ apiKey: () => key, fetch: f })
		await model.yesno('s', 'i').catch(() => {})
		await expect(model.yesno('s', 'i')).rejects.toMatchObject({ code: 'cooldown', status: 401 })
		expect(calls).toHaveLength(1)
		key = 'sk-two'
		await model.yesno('s', 'i').catch(() => {})
		expect(calls).toHaveLength(2)
	})

	it('fails the whole call when a later chunk fails, so no shifted list is read', async () => {
		const total = OPENAI_MAX_QUESTIONS + 2
		let n = 0
		const f = (async (_u: string, init: RequestInit) => {
			if (n++ === 1) return new Response('{}', { status: 500 })
			const body = JSON.parse(String(init.body))
			return new Response(
				JSON.stringify({
					answers: body.questions.map((q: any) => ({
						type: 'predicate',
						name: q.name,
						probability: 0.5,
					})),
				}),
			)
		}) as unknown as typeof fetch
		const err = await new OpenAiDecisionModel({ apiKey: KEY, fetch: f })
			.decide(
				's',
				Array.from({ length: total }, () => ({ kind: 'yesno' as const, instructions: 'q' })),
			)
			.catch((e) => e)
		expect(err).toBeInstanceOf(DecisionError)
		expect(err.status).toBe(500)
		expect(err.answered).toBeUndefined()
	})

	/** A fetch whose replies are released by hand, so two calls can be held in flight at once. */
	function held() {
		const calls: { model: string; release: (r: Response | Error) => void }[] = []
		const f = ((_u: string, init: RequestInit) =>
			new Promise<Response>((resolve, reject) => {
				calls.push({
					model: JSON.parse(String(init.body)).model,
					release: (r) => (r instanceof Error ? reject(r) : resolve(r)),
				})
			})) as unknown as typeof fetch
		return { calls, f }
	}
	const notFoundResponse = () => new Response(JSON.stringify(notFound.json), { status: 404 })
	const answerResponse = () =>
		new Response(JSON.stringify({ answers: [{ type: 'predicate', name: 'q0', probability: 0.6 }] }))
	const tick = async () => {
		for (let i = 0; i < 20; i++) await Promise.resolve()
	}

	it('makes a second 404 wait for the switch in flight, then use the id it settled on', async () => {
		const { calls, f } = held()
		const seen: string[] = []
		const model = new OpenAiDecisionModel({
			apiKey: KEY,
			fetch: f,
			onModelChange: (m) => seen.push(m),
		})
		const a = model.yesno('s', 'i')
		const b = model.yesno('s', 'i')
		await tick()
		calls[0]!.release(notFoundResponse())
		await tick()
		// A is now asking with the other id; B's 404 arrives while that is in flight.
		expect(calls.map((c) => c.model)).toEqual([
			OPENAI_DOCS_MODEL,
			OPENAI_DOCS_MODEL,
			OPENAI_ALTERNATE_MODEL,
		])
		calls[1]!.release(notFoundResponse())
		await tick()
		expect(calls).toHaveLength(3)
		calls[2]!.release(answerResponse())
		await tick()
		expect(calls.map((c) => c.model)).toEqual([
			OPENAI_DOCS_MODEL,
			OPENAI_DOCS_MODEL,
			OPENAI_ALTERNATE_MODEL,
			OPENAI_ALTERNATE_MODEL,
		])
		calls[3]!.release(answerResponse())
		expect(await a).toEqual({ p: 0.6 })
		expect(await b).toEqual({ p: 0.6 })
		expect(seen).toEqual([OPENAI_ALTERNATE_MODEL])
	})

	it('retries once with the settled id when a 404 arrives after the switch finished', async () => {
		const { calls, f } = held()
		const model = new OpenAiDecisionModel({ apiKey: KEY, fetch: f })
		const a = model.yesno('s', 'i')
		const b = model.yesno('s', 'i')
		await tick()
		calls[0]!.release(notFoundResponse())
		await tick()
		calls[2]!.release(answerResponse())
		expect(await a).toEqual({ p: 0.6 })
		calls[1]!.release(notFoundResponse())
		await tick()
		expect(calls.map((c) => c.model)).toEqual([
			OPENAI_DOCS_MODEL,
			OPENAI_DOCS_MODEL,
			OPENAI_ALTERNATE_MODEL,
			OPENAI_ALTERNATE_MODEL,
		])
		calls[3]!.release(answerResponse())
		expect(await b).toEqual({ p: 0.6 })
	})

	it('clears the switch when the other id cannot be reached, so a later call tries again', async () => {
		const { calls, f } = held()
		const model = new OpenAiDecisionModel({ apiKey: KEY, fetch: f })
		const a = model.yesno('s', 'i').catch((e) => e)
		const b = model.yesno('s', 'i').catch((e) => e)
		await tick()
		calls[0]!.release(notFoundResponse())
		await tick()
		calls[1]!.release(notFoundResponse())
		await tick()
		calls[2]!.release(new Error('offline'))
		await tick()
		expect(await a).toMatchObject({ code: 'network' })
		expect(await b).toMatchObject({ status: 404 })
		// Nothing settled: a later call asks the first id, gets 404 and tries the other again.
		const c = model.yesno('s', 'i')
		await tick()
		expect(calls.map((x) => x.model).slice(3)).toEqual([OPENAI_DOCS_MODEL])
		calls[3]!.release(notFoundResponse())
		await tick()
		expect(calls[4]!.model).toBe(OPENAI_ALTERNATE_MODEL)
		calls[4]!.release(answerResponse())
		expect(await c).toEqual({ p: 0.6 })
	})

	it('caps a long Retry-After at fifteen minutes', async () => {
		let t = 0
		let n = 0
		const long = (async () => {
			n++
			return new Response('{}', { status: 429, headers: { 'retry-after': '86400' } })
		}) as unknown as typeof fetch
		const model = new OpenAiDecisionModel({ apiKey: KEY, fetch: long, now: () => t })
		await model.yesno('s', 'i').catch(() => {})
		t = 899_000
		await model.yesno('s', 'i').catch(() => {})
		expect(n).toBe(1)
		t = 901_000
		await model.yesno('s', 'i').catch(() => {})
		expect(n).toBe(2)
	})

	it.each(['-30', 'soon', ''])(
		'treats Retry-After %j as the five-minute default',
		async (value) => {
			let t = 0
			let n = 0
			const f = (async () => {
				n++
				return new Response('{}', { status: 429, headers: { 'retry-after': value } })
			}) as unknown as typeof fetch
			const model = new OpenAiDecisionModel({ apiKey: KEY, fetch: f, now: () => t })
			await model.yesno('s', 'i').catch(() => {})
			t = 299_000
			await model.yesno('s', 'i').catch(() => {})
			expect(n).toBe(1)
			t = 301_000
			await model.yesno('s', 'i').catch(() => {})
			expect(n).toBe(2)
		},
	)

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

describe('OpenAI answer calibration', () => {
	const choice = (answer: unknown) =>
		new OpenAiDecisionModel({
			apiKey: KEY,
			fetch: fake(ok([{ type: 'choice', name: 'q0', ...(answer as object) }])).f,
		}).choice('s', 'i', ['A', 'B'])

	it('marks a choice uncalibrated when the named option is not the most probable', async () => {
		expect(await choice({ choice: 'A', probabilities: { A: 0.1, B: 0.9 } })).toMatchObject({
			calibrated: false,
		})
	})

	it('marks a choice uncalibrated when the probabilities do not sum to about 1', async () => {
		expect(await choice({ choice: 'A', probabilities: { A: 0.2 } })).toMatchObject({
			calibrated: false,
		})
	})

	it('keeps a consistent choice calibrated', async () => {
		const r = await choice({ choice: 'A', probabilities: { A: 0.7, B: 0.3 } })
		expect(r.calibrated).toBeUndefined()
		expect(r.option).toBe('A')
	})

	it('marks a score uncalibrated when the probabilities do not sum to about 1', async () => {
		const r = await new OpenAiDecisionModel({
			apiKey: KEY,
			fetch: fake(ok([{ type: 'score', name: 'q0', probabilities: { 0: 0.1, 1: 0.1 } }])).f,
		}).score('s', 'i', ['lo', 'hi'])
		expect(r.calibrated).toBe(false)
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
