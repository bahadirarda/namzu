import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { loadConfig } from '../../../config/load.js'
import { DECISION_POINT_IDS } from '../../../config/schema.js'
import { buildDecisionProviderConfig, maybeCreateDecisionModel } from '../model.js'
import { createPickAdvisor } from '../pick.js'
import { type DecisionLogEntry, createDecisionPoints } from '../points.js'
import { decisionPrivacyNote, draftToConnection, testDecisionConnection } from '../setup.js'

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
				{ provider: 'local', url: 'http://127.0.0.1:1', model: 'm' },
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
		const s = server('{"choice":2}', '2', { '2': 0.9, '1': 0.06, '3': 0.04 })
		const model = maybeCreateDecisionModel(
			{ provider: 'local', url: 'http://127.0.0.1:1', model: 'm' },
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
		expect(prompt).toContain('2. e2 Button "Cancel"')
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
