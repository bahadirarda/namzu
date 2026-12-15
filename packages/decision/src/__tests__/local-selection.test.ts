import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	DecisionError,
	LOCAL_CHAT_MEMORY_MS,
	LocalDecisionModel,
	createDecisionTool,
	isLocalAddress,
	normalizeDecisionAddress,
} from '../index.js'
import type { DecisionModel } from '../index.js'

const url = 'http://127.0.0.1:11434'
const wireOk = { answers: { q: { noul: 0.7 } } }
const chatOk = {
	choices: [{ message: { content: '{"answer":"yes"}' } }],
}
const isWire = (u: string) => u.endsWith('/v1/systemone')

function fake(route: (u: string, n: number) => Response | Promise<Response> | Error) {
	const urls: string[] = []
	const f = (async (input: string) => {
		urls.push(String(input))
		const out = await route(String(input), urls.length)
		if (out instanceof Error) throw out
		return out
	}) as unknown as typeof fetch
	return { urls, f }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

afterEach(() => vi.useRealTimers())

describe('wire selection', () => {
	it('one malformed answer from a real decision server does not switch to chat', async () => {
		const s = fake((u) => (isWire(u) ? json({ answers: { q: { noul: 'x' } } }) : json(chatOk)))
		const model = new LocalDecisionModel({ url, model: 'm', fetch: s.f })
		await expect(model.yesno('s', 'q')).rejects.toMatchObject({ code: 'invalid' })
		expect(s.urls.every(isWire)).toBe(true)
		expect(model.activeWire).toBeUndefined()
	})

	it('a body with no answers object is the not-the-wire signal', async () => {
		const s = fake((u) => (isWire(u) ? json({ hello: 1 }) : json(chatOk)))
		const model = new LocalDecisionModel({ url, model: 'm', fetch: s.f })
		await model.yesno('s', 'q')
		expect(model.activeWire).toBe('chat')
	})

	it('a learnt decision wire that later answers 404 is selected again', async () => {
		let wireUp = true
		const s = fake((u) => (isWire(u) ? (wireUp ? json(wireOk) : json({}, 404)) : json(chatOk)))
		const model = new LocalDecisionModel({ url, model: 'm', fetch: s.f })
		await model.yesno('s', 'q')
		expect(model.activeWire).toBe('decision')
		wireUp = false
		await model.yesno('s', 'q')
		expect(model.activeWire).toBe('chat')
	})

	it('a learnt chat expires after five minutes', async () => {
		vi.useFakeTimers()
		let wireUp = false
		const s = fake((u) => (isWire(u) ? (wireUp ? json(wireOk) : json({}, 404)) : json(chatOk)))
		const model = new LocalDecisionModel({ url, model: 'm', fetch: s.f })
		await model.yesno('s', 'q')
		expect(model.activeWire).toBe('chat')
		wireUp = true
		vi.setSystemTime(Date.now() + LOCAL_CHAT_MEMORY_MS + 1)
		await model.yesno('s', 'q')
		expect(model.activeWire).toBe('decision')
	})

	it('concurrent first questions and warm share one selection', async () => {
		const s = fake((u) => (isWire(u) ? json(wireOk) : json(chatOk)))
		const model = new LocalDecisionModel({ url, model: 'm', fetch: s.f })
		await Promise.all([model.yesno('s', 'q'), model.yesno('s', 'q'), model.warm()])
		expect(s.urls).toHaveLength(3)
		expect(s.urls.filter((u) => !isWire(u))).toHaveLength(0)
		// the first question is the only probe: the others waited for it
		const probes = new LocalDecisionModel({ url, model: 'm', fetch: s.f })
		s.urls.length = 0
		let first = true
		const slow = fake(async (u) => {
			if (first) {
				first = false
				await Promise.resolve()
			}
			return isWire(u) ? json({}, 404) : json(chatOk)
		})
		const m2 = new LocalDecisionModel({ url, model: 'm', fetch: slow.f })
		await Promise.all([m2.yesno('s', 'q'), m2.yesno('s', 'q'), m2.yesno('s', 'q')])
		expect(slow.urls.filter(isWire)).toHaveLength(1)
		void probes
	})

	it('a hung decision probe falls back to chat on the same question', async () => {
		vi.useFakeTimers()
		const f = ((input: string, init: RequestInit) =>
			isWire(String(input))
				? new Promise((_, reject) =>
						init.signal?.addEventListener('abort', () =>
							reject(new DOMException('aborted', 'AbortError')),
						),
					)
				: Promise.resolve(json(chatOk))) as unknown as typeof fetch
		const model = new LocalDecisionModel({ url, model: 'm', timeoutMs: 400, fetch: f })
		const asked = model.yesno('s', 'q')
		await vi.advanceTimersByTimeAsync(400)
		await expect(asked).resolves.toMatchObject({ p: expect.any(Number) })
		expect(model.activeWire).toBe('chat')
	})

	it('a timeout with no working chat remembers nothing', async () => {
		vi.useFakeTimers()
		const f = ((_i: string, init: RequestInit) =>
			new Promise((_, reject) =>
				init.signal?.addEventListener('abort', () =>
					reject(new DOMException('aborted', 'AbortError')),
				),
			)) as unknown as typeof fetch
		const model = new LocalDecisionModel({ url, model: 'm', timeoutMs: 400, fetch: f })
		const asked = expect(model.yesno('s', 'q')).rejects.toMatchObject({ code: 'timeout' })
		await vi.advanceTimersByTimeAsync(1000)
		await asked
		expect(model.activeWire).toBeUndefined()
	})
})

describe('addresses', () => {
	it('refuses userinfo and a query string as a config error', async () => {
		for (const bad of ['http://user:pw@127.0.0.1:1', 'http://127.0.0.1:1/?a=b', '127.0.0.1:1?x']) {
			expect(normalizeDecisionAddress(bad)).toBeUndefined()
			const model = new LocalDecisionModel({ url: bad, model: 'm', fetch: fake(() => json({})).f })
			await expect(model.yesno('s', 'q')).rejects.toMatchObject({ code: 'config' })
		}
		const model = new LocalDecisionModel({
			url: 'http://u:p@127.0.0.1:1',
			model: 'm',
			fetch: fake(() => json({})).f,
		})
		await expect(model.yesno('s', 'q')).rejects.toThrow(/user name or password/)
	})

	it('only localhost, 127.0.0.0/8 and ::1 are this computer', () => {
		expect(isLocalAddress('http://foo.localhost')).toBe(false)
		expect(isLocalAddress('http://127.9.9.9')).toBe(true)
		expect(isLocalAddress('http://[::1]:1')).toBe(true)
		expect(isLocalAddress('localhost:1')).toBe(true)
	})
})

describe('transport', () => {
	it('says a redirect was refused', async () => {
		const s = fake(() => new TypeError('fetch failed', { cause: new Error('unexpected redirect') }))
		const model = new LocalDecisionModel({ url, model: 'm', wire: 'chat', fetch: s.f })
		await expect(model.yesno('s', 'q')).rejects.toThrow(/redirect/)
	})

	it('caps the body at 1 MB', async () => {
		const big = `{"pad":"${'x'.repeat(1_100_000)}"}`
		const s = fake(() => new Response(big, { status: 200 }))
		const model = new LocalDecisionModel({ url, model: 'm', wire: 'chat', fetch: s.f })
		await expect(model.yesno('s', 'q')).rejects.toMatchObject({ code: 'invalid' })
	})
})

describe('the decide tool and calibration', () => {
	const stub = (over: Partial<DecisionModel>) =>
		({
			yesno: async () => ({ p: 0.9 }),
			choice: async () => ({ option: 'a', probabilities: { a: 1, b: 0 } }),
			score: async () => ({ level: 0, probabilities: [1, 0] }),
			...over,
		}) as DecisionModel

	it('an uncalibrated judgement is not handed to the agent', async () => {
		const ctx = {} as any
		const t1 = createDecisionTool(stub({ yesno: async () => ({ p: 0.6, calibrated: false }) }))
		const t2 = createDecisionTool(
			stub({
				choice: async () =>
					({ option: 'a', probabilities: { a: 0.6, b: 0.4 }, calibrated: false }) as never,
			}),
		)
		const t3 = createDecisionTool(
			stub({ score: async () => ({ level: 0, probabilities: [0.6, 0.4], calibrated: false }) }),
		)
		const r1 = await t1.execute({ kind: 'yesno', context: 's', question: 'q' }, ctx)
		const r2 = await t2.execute(
			{ kind: 'choice', context: 's', question: 'q', options: ['a', 'b'] },
			ctx,
		)
		const r3 = await t3.execute(
			{ kind: 'score', context: 's', question: 'q', levels: ['a', 'b'] },
			ctx,
		)
		for (const r of [r1, r2, r3]) {
			expect(r.success).toBe(true)
			expect(r.output).toBe('No calibrated judgement; decide with your own reasoning.')
			expect(r.data).toBeUndefined()
		}
		void DecisionError
	})
})
