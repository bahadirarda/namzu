import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	DecisionError,
	LOCAL_UNCALIBRATED_P,
	LocalDecisionModel,
	createDecisionModel,
	localChatUrl,
	localSystemOneUrl,
} from '../index.js'

interface Call {
	url: string
	init: RequestInit
	body: any
}

type Alt = Record<string, number>

/** A chat-completions reply whose answer token carries the given alternatives (probabilities). */
function reply(content: string, answerToken?: string, alts?: Alt) {
	const choice: Record<string, unknown> = {
		message: { role: 'assistant', content },
	}
	if (answerToken !== undefined && alts) {
		const before = content.slice(0, content.indexOf(answerToken))
		choice.logprobs = {
			content: [
				{ token: before, logprob: 0, top_logprobs: [] },
				{
					token: answerToken,
					logprob: Math.log(alts[answerToken] ?? 1),
					top_logprobs: Object.entries(alts).map(([token, p]) => ({
						token,
						logprob: Math.log(p),
					})),
				},
				{
					token: content.slice(before.length + answerToken.length),
					logprob: 0,
					top_logprobs: [],
				},
			],
		}
	}
	return { choices: [choice] }
}

function fake(status: number, payload: unknown) {
	const calls: Call[] = []
	const f = (async (url: string, init: RequestInit) => {
		calls.push({ url: String(url), init, body: JSON.parse(String(init.body)) })
		return new Response(JSON.stringify(payload), { status })
	}) as unknown as typeof fetch
	return { calls, f }
}

const url = 'http://127.0.0.1:11434'

afterEach(() => {
	vi.useRealTimers()
})

describe('LocalDecisionModel request shape', () => {
	it('yesno posts one non-streaming chat request with a yes/no schema, and the criteria in the prompt', async () => {
		const { calls, f } = fake(200, reply('{"answer":"yes"}', 'yes', { yes: 0.9, no: 0.1 }))
		const model = new LocalDecisionModel({ wire: 'chat', url, model: 'tiny', fetch: f })
		const r = await model.yesno('the text', 'Is it done?', {
			criteria: 'Yes when finished.',
		})
		expect(r.p).toBeCloseTo(0.9)
		expect(r.calibrated).toBeUndefined()
		const c = calls[0]!
		expect(c.url).toBe(`${url}/v1/chat/completions`)
		expect(c.body.model).toBe('tiny')
		expect(c.body.temperature).toBe(0)
		expect(c.body.stream).toBe(false)
		expect(c.body.max_tokens).toBeLessThanOrEqual(16)
		expect(c.body.logprobs).toBe(true)
		expect(c.body.top_logprobs).toBeGreaterThan(1)
		expect(c.body.response_format.type).toBe('json_schema')
		expect(c.body.response_format.json_schema.strict).toBe(true)
		expect(c.body.response_format.json_schema.schema.properties.answer.enum).toEqual(['yes', 'no'])
		const prompt = c.body.messages.map((m: any) => m.content).join('\n')
		expect(prompt).toContain('Is it done?')
		expect(prompt).toContain('Yes when finished.')
		expect(prompt).toContain(JSON.stringify('the text'))
		expect((c.init.headers as Record<string, string>).Authorization).toBeUndefined()
	})

	it('sends a bearer token only when a key is configured', async () => {
		const { calls, f } = fake(200, reply('{"answer":"no"}'))
		await new LocalDecisionModel({ wire: 'chat', url, model: 'm', apiKey: 'k', fetch: f }).yesno(
			's',
			'q',
		)
		expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer k')
	})

	it('choice lists every option with its id and text, and the schema enum is the set of ids', async () => {
		const { calls, f } = fake(200, reply('{"choice":"B"}', 'B', { b: 0.7, a: 0.2, c: 0.1 }))
		const options = ['e1 Button "Save"', 'e2 Button "Cancel"', 'e3 Edit "Name"'] as const
		const r = await new LocalDecisionModel({ wire: 'chat', url, model: 'm', fetch: f }).choice(
			'window',
			'Which control?',
			options,
		)
		const c = calls[0]!
		expect(c.body.response_format.json_schema.schema.properties.choice.enum).toEqual([
			'A',
			'B',
			'C',
		])
		const prompt = c.body.messages.map((m: any) => m.content).join('\n')
		expect(prompt).toContain('A. e1 Button "Save"')
		expect(prompt).toContain('B. e2 Button "Cancel"')
		expect(prompt).toContain('C. e3 Edit "Name"')
		expect(r.option).toBe('e2 Button "Cancel"')
		expect(r.probabilities['e2 Button "Cancel"']).toBeCloseTo(0.7)
		expect(r.probabilities['e1 Button "Save"']).toBeCloseTo(0.2)
		expect(r.confidence).toBeGreaterThan(0)
		expect(r.calibrated).toBeUndefined()
	})

	it('score asks for a level in the range and takes the expectation over the levels', async () => {
		const { calls, f } = fake(200, reply('{"level":1}', '1', { '1': 0.5, '2': 0.5 }))
		const r = await new LocalDecisionModel({ wire: 'chat', url, model: 'm', fetch: f }).score(
			's',
			'size?',
			['trivial', 'small', 'large'],
		)
		expect(calls[0]!.body.response_format.json_schema.schema.properties.level.enum).toEqual([
			0, 1, 2,
		])
		expect(r.level).toBe(1)
		expect(r.probabilities).toEqual([0, 0.5, 0.5])
		expect(r.score).toBeCloseTo(1.5)
	})

	it('adds the path to an address, once', () => {
		expect(localChatUrl('http://h:1')).toBe('http://h:1/v1/chat/completions')
		expect(localChatUrl('http://h:1/')).toBe('http://h:1/v1/chat/completions')
		expect(localChatUrl('http://h:1/v1')).toBe('http://h:1/v1/chat/completions')
		expect(localChatUrl('http://h:1/v1/chat/completions')).toBe('http://h:1/v1/chat/completions')
		expect(localSystemOneUrl('http://h:1/v1/systemone')).toBe('http://h:1/v1/systemone')
	})
})

describe('LocalDecisionModel probabilities', () => {
	it('reads a quoted answer token and sums repeated spellings', async () => {
		const { f } = fake(200, reply('{"answer":"yes"}', 'yes', { '"yes': 0.3, yes: 0.3, no: 0.4 }))
		const r = await new LocalDecisionModel({ wire: 'chat', url, model: 'm', fetch: f }).yesno(
			's',
			'q',
		)
		expect(r.p).toBeCloseTo(0.6)
	})

	it('marks the answer as not calibrated when the server returns no token probabilities', async () => {
		const yes = fake(200, reply('{"answer":"yes"}'))
		const a = await new LocalDecisionModel({ wire: 'chat', url, model: 'm', fetch: yes.f }).yesno(
			's',
			'q',
		)
		expect(a).toEqual({ p: LOCAL_UNCALIBRATED_P, calibrated: false })
		const no = fake(200, reply('{"answer":"no"}'))
		const b = await new LocalDecisionModel({ wire: 'chat', url, model: 'm', fetch: no.f }).yesno(
			's',
			'q',
		)
		expect(b.p).toBeCloseTo(1 - LOCAL_UNCALIBRATED_P)
		expect(b.calibrated).toBe(false)
		const choice = fake(200, reply('{"choice":"A"}'))
		const c = await new LocalDecisionModel({
			wire: 'chat',
			url,
			model: 'm',
			fetch: choice.f,
		}).choice('s', 'q', ['a', 'b'])
		expect(c.option).toBe('a')
		expect(c.calibrated).toBe(false)
		expect(c.probabilities.a).toBeCloseTo(LOCAL_UNCALIBRATED_P)
		expect(c.probabilities.b).toBeCloseTo(1 - LOCAL_UNCALIBRATED_P)
		const score = fake(200, reply('{"level":0}'))
		const s = await new LocalDecisionModel({ wire: 'chat', url, model: 'm', fetch: score.f }).score(
			's',
			'q',
			['a', 'b'],
		)
		expect(s.calibrated).toBe(false)
		expect(s.level).toBe(0)
	})
})

describe('LocalDecisionModel failures', () => {
	const model = (payload: unknown, status = 200) =>
		new LocalDecisionModel({ wire: 'chat', url, model: 'm', fetch: fake(status, payload).f })

	it('fails on malformed JSON in the content', async () => {
		await expect(model(reply('{"answer":')).yesno('s', 'q')).rejects.toBeInstanceOf(DecisionError)
	})

	it('fails on a server that ignores response_format and answers in prose', async () => {
		await expect(model(reply('Yes, I think so.')).yesno('s', 'q')).rejects.toMatchObject({
			code: 'invalid',
		})
	})

	it('fails on an answer outside the offered set', async () => {
		await expect(model(reply('{"choice":"Z"}')).choice('s', 'q', ['a', 'b'])).rejects.toMatchObject(
			{
				code: 'invalid',
			},
		)
		await expect(model(reply('{"answer":"maybe"}')).yesno('s', 'q')).rejects.toBeInstanceOf(
			DecisionError,
		)
		await expect(model(reply('{"level":5}')).score('s', 'q', ['a', 'b'])).rejects.toBeInstanceOf(
			DecisionError,
		)
	})

	it('fails on a refusal', async () => {
		const refused = {
			choices: [{ message: { content: null, refusal: 'no' } }],
		}
		await expect(model(refused).yesno('s', 'q')).rejects.toMatchObject({
			code: 'refused',
		})
	})

	it('carries the status and message of a 500', async () => {
		await expect(
			model({ error: { message: 'boom', code: 'x' } }, 500).yesno('s', 'q'),
		).rejects.toMatchObject({
			status: 500,
			message: 'boom',
			code: 'x',
		})
		await expect(model('nope', 500).yesno('s', 'q')).rejects.toMatchObject({
			status: 500,
		})
	})

	it('a reply with no choices is a failure, not a throw of another kind', async () => {
		await expect(model({}).yesno('s', 'q')).rejects.toBeInstanceOf(DecisionError)
	})

	it('times out after timeoutMs with a DecisionError', async () => {
		vi.useFakeTimers()
		const hang = ((_url: string, init: RequestInit) =>
			new Promise((_, reject) => {
				init.signal?.addEventListener('abort', () =>
					reject(new DOMException('aborted', 'AbortError')),
				)
			})) as unknown as typeof fetch
		const asked = new LocalDecisionModel({
			wire: 'chat',
			url,
			model: 'm',
			timeoutMs: 400,
			fetch: hang,
		}).yesno('s', 'q')
		const settled = expect(asked).rejects.toMatchObject({
			name: 'DecisionError',
			code: 'timeout',
		})
		await vi.advanceTimersByTimeAsync(400)
		await settled
	})

	it('passes the caller abort through as the abort, not as a timeout', async () => {
		const hang = ((_url: string, init: RequestInit) =>
			new Promise((_, reject) => {
				init.signal?.addEventListener('abort', () =>
					reject(new DOMException('aborted', 'AbortError')),
				)
			})) as unknown as typeof fetch
		const controller = new AbortController()
		const asked = new LocalDecisionModel({ wire: 'chat', url, model: 'm', fetch: hang }).yesno(
			's',
			'q',
			{
				signal: controller.signal,
			},
		)
		controller.abort()
		await expect(asked).rejects.toMatchObject({ name: 'AbortError' })
	})
})

describe('LocalDecisionModel.warm', () => {
	it('sends one tiny request and says whether the server answered', async () => {
		const ok = fake(200, reply('ok'))
		expect(
			await new LocalDecisionModel({ wire: 'chat', url, model: 'm', fetch: ok.f }).warm(),
		).toBe(true)
		expect(ok.calls).toHaveLength(1)
		expect(ok.calls[0]!.body.max_tokens).toBe(1)
		const bad = fake(500, {})
		expect(
			await new LocalDecisionModel({ wire: 'chat', url, model: 'm', fetch: bad.f }).warm(),
		).toBe(false)
	})
})

describe('createDecisionModel', () => {
	it('builds the local driver', async () => {
		const { calls, f } = fake(200, reply('{"answer":"yes"}'))
		const model = createDecisionModel({
			provider: 'local',
			wire: 'chat',
			url,
			model: 'm',
			fetch: f,
		})
		await model.yesno('s', 'q')
		expect(calls).toHaveLength(1)
	})
})
