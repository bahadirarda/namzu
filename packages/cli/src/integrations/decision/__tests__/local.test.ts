import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { loadConfig } from '../../../config/load.js'
import { DECISION_POINT_IDS } from '../../../config/schema.js'
import { readConnection, writeConnection } from '../connection.js'
import { buildDecisionProviderConfig, maybeCreateDecisionModel } from '../model.js'
import { createPickAdvisor } from '../pick.js'
import { type DecisionLogEntry, createDecisionPoints } from '../points.js'
import {
	decisionPrivacyNote,
	draftToConnection,
	isThisComputer,
	testDecisionConnection,
} from '../setup.js'

function load(user: string) {
	const home = mkdtempSync(join(tmpdir(), 'namzu-home-'))
	mkdirSync(join(home, '.namzu'), { recursive: true })
	writeFileSync(join(home, '.namzu', 'config.yaml'), user)
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-cwd-'))
	return loadConfig({
		home,
		cwd,
		env: {},
		managedPath: join(cwd, 'managed.json'),
	})
}

const block = 'decision:\n  provider: local\n  url: http://127.0.0.1:11434\n  model: tiny\n'

/** A server that answers every question with the given content and answer-token probabilities. */
function server(content: string, token?: string, alts?: Record<string, number>) {
	const bodies: any[] = []
	const f = (async (_url: string, init: RequestInit) => {
		bodies.push(JSON.parse(String(init.body)))
		const choice: Record<string, unknown> = { message: { content } }
		if (token && alts) {
			const before = content.slice(0, content.indexOf(token))
			choice.logprobs = {
				content: [
					{ token: before, logprob: 0, top_logprobs: [] },
					{
						token,
						logprob: 0,
						top_logprobs: Object.entries(alts).map(([t, p]) => ({
							token: t,
							logprob: Math.log(p),
						})),
					},
				],
			}
		}
		return new Response(JSON.stringify({ choices: [choice] }), { status: 200 })
	}) as unknown as typeof fetch
	return { f, bodies }
}

describe('decision config with provider local', () => {
	it('reads a local block with its points and timeout', () => {
		const cfg = load(`${block}  timeoutMs: 400\n  points:\n    notify: on\n`)
		expect(cfg.decision).toEqual({
			provider: 'local',
			url: 'http://127.0.0.1:11434',
			model: 'tiny',
			timeoutMs: 400,
			points: { notify: 'on' },
		})
	})

	it('needs a model and refuses settings that belong to other providers', () => {
		expect(() => load('decision:\n  provider: local\n  url: http://127.0.0.1:1\n')).toThrow(
			/model/u,
		)
		expect(() => load(`${block}  endpoint: https://x\n`)).toThrow(/endpoint/u)
		expect(() => load(`${block}  timeoutMs: 0\n`)).toThrow(/timeoutMs/u)
	})

	it('accepts every decision point', () => {
		for (const point of DECISION_POINT_IDS) {
			expect(load(`${block}  points:\n    ${point}: shadow\n`).decision).toMatchObject({
				provider: 'local',
				points: { [point]: 'shadow' },
			})
		}
	})
})

describe('a local decision model in the points', () => {
	it('builds the provider config and keeps a key only when its variable is set', () => {
		const cfg = {
			provider: 'local',
			url: 'http://127.0.0.1:1',
			model: 'm',
			apiKeyEnv: 'K',
		} as const
		expect(buildDecisionProviderConfig(cfg, { K: 'secret' })).toMatchObject({
			provider: 'local',
			model: 'm',
			apiKey: 'secret',
		})
		expect(buildDecisionProviderConfig(cfg, {})).not.toHaveProperty('apiKey')
	})

	it('answers every yes/no point through the same gate', async () => {
		for (const point of ['notify', 'memory', 'skill'] as const) {
			const s = server('{"answer":"yes"}', 'yes', { yes: 0.8, no: 0.2 })
			const model = maybeCreateDecisionModel(
				{ provider: 'local', url: 'http://127.0.0.1:1', model: 'm', wire: 'chat' },
				{},
				{ fetch: s.f },
			)
			const points = createDecisionPoints({
				model,
				modes: { [point]: 'on' },
				log: () => {},
			})
			const p = await points.ask({
				point,
				state: 'text',
				instructions: 'worth it?',
				rule: false,
			})
			expect(p).toBeCloseTo(0.8)
		}
	})

	it('chooses a control for the pick advisor, by the description of each option', async () => {
		const s = server('{"choice":"B"}', 'B', { b: 0.9, a: 0.06, c: 0.04 })
		const model = maybeCreateDecisionModel(
			{ provider: 'local', url: 'http://127.0.0.1:1', model: 'm', wire: 'chat' },
			{},
			{ fetch: s.f },
		)
		const entries: DecisionLogEntry[] = []
		const points = createDecisionPoints({
			model,
			modes: { pick: 'on' },
			log: (e) => entries.push(e),
		})
		const advice = await createPickAdvisor(points)?.pick({
			intent: 'abandon this',
			candidates: [
				{ ref: 'e1', description: 'Button "Save"' },
				{ ref: 'e2', description: 'Button "Cancel"' },
				{ ref: 'e3', description: 'Edit "Name"' },
			],
		})
		expect(advice?.ranked[0]).toEqual({
			ref: 'e2',
			confidence: expect.closeTo(0.9, 5),
		})
		const prompt = s.bodies[0].messages.map((m: any) => m.content).join('\n')
		expect(prompt).toContain('B. e2 Button "Cancel"')
	})

	it('falls back (no answer) when the local server is down', async () => {
		const down = (async () => {
			throw new TypeError('fetch failed')
		}) as unknown as typeof fetch
		const model = maybeCreateDecisionModel(
			{ provider: 'local', url: 'http://127.0.0.1:1', model: 'm' },
			{},
			{ fetch: down },
		)
		const points = createDecisionPoints({
			model,
			modes: { notify: 'on' },
			log: () => {},
		})
		expect(
			await points.ask({ point: 'notify', state: 's', instructions: 'q', rule: false }),
		).toBeUndefined()
	})
})

describe('connecting a local decision model', () => {
	it('the connection test works and a refusal is explained', async () => {
		const ok = server('{"answer":"yes"}', 'yes', { yes: 0.9, no: 0.1 })
		const result = await testDecisionConnection(
			{ provider: 'local', url: 'http://127.0.0.1:1', model: 'm' },
			{},
			{ fetch: ok.f },
		)
		expect(result.ok).toBe(true)
		const bad = server('Sure!')
		const failed = await testDecisionConnection(
			{ provider: 'local', url: 'http://127.0.0.1:1', model: 'm' },
			{},
			{ fetch: bad.f },
		)
		expect(failed.ok).toBe(false)
	})

	it('loads the model before it times the test, so a slow first answer does not fail it', async () => {
		const ok = server('{"answer":"yes"}', 'yes', { yes: 0.9, no: 0.1 })
		const result = await testDecisionConnection(
			{ provider: 'local', url: 'http://127.0.0.1:1', model: 'm' },
			{},
			{ fetch: ok.f },
		)
		expect(result.ok).toBe(true)
		// One request to load it, one for the timed question.
		expect(ok.bodies.length).toBeGreaterThanOrEqual(2)
	})

	it('a draft needs an address and a model', () => {
		expect(
			draftToConnection({
				kind: 'local',
				url: 'http://127.0.0.1:1',
				model: 'm',
			}),
		).toEqual({
			provider: 'local',
			url: 'http://127.0.0.1:1',
			model: 'm',
		})
		expect(draftToConnection({ kind: 'local', url: 'http://127.0.0.1:1' })).toBeUndefined()
	})

	it('says the excerpts go to OpenAI for an OpenAI connection', () => {
		expect(decisionPrivacyNote({ provider: 'openai' } as never)).toMatch(/sent to OpenAI/u)
	})

	it('says nothing leaves the computer for a local address, and not for another one', () => {
		const here = decisionPrivacyNote({
			provider: 'local',
			url: 'http://localhost:1234',
			model: 'm',
		})
		expect(here).toMatch(/nothing leaves/iu)
		const there = decisionPrivacyNote({
			provider: 'local',
			url: 'http://192.168.1.9:1',
			model: 'm',
		})
		expect(there).not.toMatch(/nothing leaves/iu)
		expect(decisionPrivacyNote({ provider: 'http', url: 'http://127.0.0.1:1' })).not.toMatch(
			/nothing leaves/iu,
		)
	})
})

/** What the decision wire answers, for a yes/no question and for a choice. */
function wireServer(answer: unknown, status = 200) {
	const calls: { url: string; body: any; init: RequestInit }[] = []
	const f = (async (url: string, init: RequestInit) => {
		calls.push({ url: String(url), body: JSON.parse(String(init.body)), init })
		return new Response(JSON.stringify(status === 200 ? { answers: { q: answer } } : answer), {
			status,
		})
	}) as unknown as typeof fetch
	return { f, calls }
}

describe('the CLI builds a working local model from config, on either wire', () => {
	it('the decision wire: a configured block answers every point through /v1/systemone', async () => {
		const s = wireServer({ noul: 0.9 })
		const model = maybeCreateDecisionModel(
			{ provider: 'local', url: '127.0.0.1:11434', model: 'dec', wire: 'decision' },
			{},
			{ fetch: s.f },
		)
		const points = createDecisionPoints({ model, modes: { notify: 'on' }, log: () => {} })
		const p = await points.ask({ point: 'notify', state: 'text', instructions: 'q?', rule: false })
		expect(p).toBeCloseTo(0.9)
		expect(s.calls[0]?.url).toBe('http://127.0.0.1:11434/v1/systemone')
		expect(s.calls[0]?.body.model).toBe('dec')
	})

	it('the decision wire answers a choice for the pick advisor', async () => {
		const s = wireServer({
			choice: 'e2 Button "Cancel"',
			probabilities: { 'e1 Button "Save"': 0.1, 'e2 Button "Cancel"': 0.9 },
		})
		const model = maybeCreateDecisionModel(
			{ provider: 'local', url: 'http://127.0.0.1:1', model: 'm', wire: 'decision' },
			{},
			{ fetch: s.f },
		)
		const points = createDecisionPoints({ model, modes: { pick: 'on' }, log: () => {} })
		const advice = await createPickAdvisor(points)?.pick({
			intent: 'abandon this',
			candidates: [
				{ ref: 'e1', description: 'Button "Save"' },
				{ ref: 'e2', description: 'Button "Cancel"' },
			],
		})
		expect(advice?.ranked[0]).toEqual({ ref: 'e2', confidence: expect.closeTo(0.9, 5) })
	})

	it('auto: a server without the decision wire is asked on the chat wire', async () => {
		const urls: string[] = []
		const f = (async (url: string, init: RequestInit) => {
			urls.push(String(url))
			if (String(url).endsWith('/v1/systemone')) return new Response('{}', { status: 404 })
			JSON.parse(String(init.body))
			return new Response(
				JSON.stringify({
					choices: [
						{
							message: { content: '{"answer":"yes"}' },
							logprobs: {
								content: [
									{ token: '{"answer":"', logprob: 0, top_logprobs: [] },
									{
										token: 'yes',
										logprob: 0,
										top_logprobs: [
											{ token: 'yes', logprob: Math.log(0.8) },
											{ token: 'no', logprob: Math.log(0.2) },
										],
									},
								],
							},
						},
					],
				}),
				{ status: 200 },
			)
		}) as unknown as typeof fetch
		const model = maybeCreateDecisionModel(
			{ provider: 'local', url: 'localhost:11434', model: 'g' },
			{},
			{ fetch: f },
		)
		const points = createDecisionPoints({ model, modes: { skill: 'on' }, log: () => {} })
		const p = await points.ask({ point: 'skill', state: 's', instructions: 'q?', rule: true })
		expect(p).toBeCloseTo(0.8)
		expect(urls).toEqual([
			'http://localhost:11434/v1/systemone',
			'http://localhost:11434/v1/chat/completions',
		])
	})

	it('passes the wire from the config to the driver', () => {
		expect(
			buildDecisionProviderConfig(
				{ provider: 'local', url: 'http://127.0.0.1:1', model: 'm', wire: 'chat' },
				{},
			),
		).toMatchObject({ wire: 'chat' })
	})

	it('a refused connection is no answer, and the log says error', async () => {
		const down = (async () => {
			throw new TypeError('fetch failed')
		}) as unknown as typeof fetch
		const entries: DecisionLogEntry[] = []
		const model = maybeCreateDecisionModel(
			{ provider: 'local', url: 'http://127.0.0.1:1', model: 'm' },
			{},
			{ fetch: down },
		)
		const points = createDecisionPoints({
			model,
			modes: { memory: 'on' },
			log: (e) => entries.push(e),
		})
		expect(
			await points.ask({ point: 'memory', state: 's', instructions: 'q', rule: true }),
		).toBeUndefined()
		expect(entries[0]?.outcome).toBe('error')
	})
})

describe('the address of a local decision model', () => {
	it('is read the same way by the config, the connection and the setup flow', () => {
		for (const [typed, expected] of [
			['127.0.0.1:11434', 'http://127.0.0.1:11434'],
			['localhost:11434', 'http://localhost:11434'],
			['http://x/v1/', 'http://x'],
			['https://x', 'https://x'],
		] as const) {
			expect(
				load(`decision:\n  provider: local\n  url: ${typed}\n  model: m\n`).decision,
			).toMatchObject({ url: expected })
			expect(draftToConnection({ kind: 'local', url: typed, model: 'm' })).toMatchObject({
				url: expected,
			})
		}
		expect(isThisComputer('127.0.0.1:11434')).toBe(true)
		expect(isThisComputer('localhost:11434')).toBe(true)
		expect(isThisComputer('https://x')).toBe(false)
	})

	it('a saved connection is read back with its address normalised and its wire kept', () => {
		const home = mkdtempSync(join(tmpdir(), 'namzu-conn-'))
		writeConnection(
			{ provider: 'local', url: '127.0.0.1:11434', model: 'm', wire: 'decision' },
			{ home },
		)
		expect(readConnection({ home })).toEqual({
			provider: 'local',
			url: 'http://127.0.0.1:11434',
			model: 'm',
			wire: 'decision',
		})
	})

	it('refuses an address that is not http or https, and a bad wire', () => {
		expect(() => load('decision:\n  provider: local\n  url: ftp://x\n  model: m\n')).toThrow(/url/u)
		expect(() => load(`${block}  wire: grpc\n`)).toThrow(/wire/u)
		expect(load(`${block}  wire: chat\n`).decision).toMatchObject({ wire: 'chat' })
	})

	it('refuses a key for a plain http address that is not on this computer', () => {
		const http = 'decision:\n  provider: local\n  model: m\n  apiKeyEnv: K\n'
		expect(() => load(`${http}  url: http://192.168.1.9:11434\n`)).toThrow(/apiKeyEnv/u)
		expect(() => load(`${http}  url: 192.168.1.9:11434\n`)).toThrow(/apiKeyEnv/u)
		expect(load(`${http}  url: https://gpu.example.com\n`).decision).toMatchObject({
			apiKeyEnv: 'K',
		})
		expect(load(`${http}  url: http://localhost:11434\n`).decision).toMatchObject({
			apiKeyEnv: 'K',
		})
	})
})
