import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { loadConfig } from '../../../config/load.js'
import {
	connectionAddress,
	decisionPlaceLabel,
	readBoundDecisionKey,
	readConnection,
	readDecisionKey,
	saveOpenAiModel,
	writeConnection,
} from '../connection.js'
import { buildDecisionProviderConfig, maybeCreateDecisionModel } from '../model.js'
import { OPENAI_DECISION_ADDRESS, findOpenAiKey, openAiKeyNotice } from '../openai.js'
import { draftToConnection, saveConnection, testDecisionConnection } from '../setup.js'

const answer = (p = 0.8) =>
	new Response(JSON.stringify({ answers: [{ type: 'predicate', name: 'q0', probability: p }] }))

function scratch() {
	const home = mkdtempSync(join(tmpdir(), 'namzu-openai-decision-'))
	mkdirSync(join(home, '.namzu'), { recursive: true })
	return { home, opts: { home, env: {} as NodeJS.ProcessEnv } }
}

describe('findOpenAiKey', () => {
	it('prefers the variable, then the saved openai key, and never returns the key', () => {
		expect(findOpenAiKey({ OPENAI_API_KEY: 'sk-a' }, undefined, () => 'sk-b')).toEqual({
			source: 'env',
			env: 'OPENAI_API_KEY',
		})
		const stored = findOpenAiKey({}, undefined, (id) => (id === 'openai' ? 'sk-b' : null))
		expect(stored).toEqual({ source: 'store' })
		expect(JSON.stringify(stored)).not.toContain('sk-b')
		expect(findOpenAiKey({}, undefined, () => null)).toBeUndefined()
		expect(
			findOpenAiKey({}, undefined, () => {
				throw new Error('locked')
			}),
		).toBeUndefined()
	})

	it('says where the key came from without showing it', () => {
		expect(openAiKeyNotice({ source: 'env', env: 'OPENAI_API_KEY' })).toContain('OPENAI_API_KEY')
		expect(openAiKeyNotice({ source: 'store' })).toContain('not copied')
	})
})

describe('buildDecisionProviderConfig for openai', () => {
	const block = { provider: 'openai', model: 'gpt-x' } as const
	const key = (cfg: ReturnType<typeof buildDecisionProviderConfig>) => {
		if (cfg.provider !== 'openai' || typeof cfg.apiKey !== 'function') throw new Error('openai')
		return cfg.apiKey()
	}

	it('uses the key variable the provider reads, then the key saved for the provider', async () => {
		const env: NodeJS.ProcessEnv = { OPENAI_API_KEY: 'sk-env' }
		const cfg = buildDecisionProviderConfig(block, env, {
			readOpenAiKey: () => 'sk-store',
			readStoredKey: () => null,
		})
		expect(cfg).toMatchObject({ provider: 'openai', model: 'gpt-x' })
		expect(await key(cfg)).toBe('sk-env')
		env.OPENAI_API_KEY = ''
		expect(await key(cfg)).toBe('sk-store')
	})

	it('reads only the named variable when apiKeyEnv is set', async () => {
		const cfg = buildDecisionProviderConfig(
			{ ...block, apiKeyEnv: 'MINE' },
			{ MINE: 'sk-mine', OPENAI_API_KEY: 'sk-env' },
			{ readOpenAiKey: () => 'sk-store', readStoredKey: () => null },
		)
		expect(await key(cfg)).toBe('sk-mine')
		const unset = buildDecisionProviderConfig(
			{ ...block, apiKeyEnv: 'MINE' },
			{ OPENAI_API_KEY: 'sk-env' },
			{ readOpenAiKey: () => 'sk-store', readStoredKey: () => 'sk-bound' },
		)
		expect(() => key(unset)).toThrow(/No OpenAI API key/)
	})

	it('falls back to the key saved for this connection, and says so when there is none', async () => {
		const bound = buildDecisionProviderConfig(
			block,
			{},
			{
				readOpenAiKey: () => null,
				readStoredKey: (address) => (address === OPENAI_DECISION_ADDRESS ? 'sk-bound' : null),
			},
		)
		expect(await key(bound)).toBe('sk-bound')
		const none = buildDecisionProviderConfig(
			block,
			{},
			{ readOpenAiKey: () => null, readStoredKey: () => null },
		)
		expect(() => key(none)).toThrow(/No OpenAI API key/)
	})
})

describe('the model id the driver settled on', () => {
	it('is handed to the host through onModelChange', () => {
		const saved: string[] = []
		const cfg = buildDecisionProviderConfig(
			{ provider: 'openai' },
			{},
			{ saveModel: (m) => saved.push(m), readStoredKey: () => null },
		)
		if (cfg.provider !== 'openai') throw new Error('openai')
		cfg.onModelChange?.('gpt-5.6-luna')
		expect(saved).toEqual(['gpt-5.6-luna'])
	})

	it('does not let a failing save break the decision', () => {
		const cfg = buildDecisionProviderConfig(
			{ provider: 'openai' },
			{},
			{
				saveModel: () => {
					throw new Error('read-only')
				},
				readStoredKey: () => null,
			},
		)
		if (cfg.provider !== 'openai') throw new Error('openai')
		expect(() => cfg.onModelChange?.('gpt-5.6-luna')).not.toThrow()
	})

	it('is written into the saved OpenAI connection and nowhere else', () => {
		const { opts } = scratch()
		saveOpenAiModel('gpt-5.6-luna', opts)
		expect(readConnection(opts)).toBeUndefined()
		writeConnection({ provider: 'openai', apiKeyEnv: 'OPENAI_API_KEY' }, opts)
		saveOpenAiModel('gpt-5.6-luna', opts)
		expect(readConnection(opts)).toEqual({
			provider: 'openai',
			apiKeyEnv: 'OPENAI_API_KEY',
			model: 'gpt-5.6-luna',
		})
		writeConnection({ provider: 'http', url: 'https://x.example/d' }, opts)
		saveOpenAiModel('gpt-5.6-luna', opts)
		expect(readConnection(opts)).toEqual({ provider: 'http', url: 'https://x.example/d' })
	})
})

describe('the openai connection', () => {
	it('is saved with no key copied when Namzu already has one', () => {
		const { opts } = scratch()
		expect(draftToConnection({ kind: 'openai', keyEnv: 'OPENAI_API_KEY' })).toEqual({
			provider: 'openai',
			apiKeyEnv: 'OPENAI_API_KEY',
		})
		saveConnection({ kind: 'openai' }, opts)
		expect(readConnection(opts)).toEqual({ provider: 'openai' })
		expect(readDecisionKey(opts)).toBeNull()
		expect(connectionAddress({ provider: 'openai' })).toBe(OPENAI_DECISION_ADDRESS)
	})

	it('saves a typed key privately, bound to the OpenAI address, and keeps it out of the config', () => {
		const { opts, home } = scratch()
		saveConnection({ kind: 'openai', key: 'sk-typed', model: 'gpt-x' }, opts)
		expect(readBoundDecisionKey(OPENAI_DECISION_ADDRESS, opts)).toBe('sk-typed')
		expect(readBoundDecisionKey('https://other.example/v1', opts)).toBeNull()
		expect(readFileSync(join(home, '.namzu', 'config.yaml'), 'utf8')).not.toContain('sk-typed')
		expect(readFileSync(join(home, '.namzu', 'decision-connection.json'), 'utf8')).not.toContain(
			'sk-typed',
		)
	})

	it('loads from the config with its points, and refuses an unknown setting', () => {
		const { opts, home } = scratch()
		const cwd = mkdtempSync(join(tmpdir(), 'cwd-'))
		writeConnection({ provider: 'openai', model: 'gpt-x', timeoutMs: 4000 }, opts)
		writeFileSync(join(home, '.namzu', 'config.yaml'), 'decision: true\n')
		expect(loadConfig({ ...opts, cwd }).decision).toMatchObject({
			provider: 'openai',
			model: 'gpt-x',
			timeoutMs: 4000,
			points: { notify: 'on' },
		})
		writeFileSync(
			join(home, '.namzu', 'config.yaml'),
			'decision:\n  provider: openai\n  url: https://x\n',
		)
		expect(() => loadConfig({ ...opts, cwd })).toThrow(/url/)
	})

	it('has its own plain label', () => {
		expect(decisionPlaceLabel({ provider: 'openai' })).toBe('Through an API: OpenAI (your API key)')
		expect(decisionPlaceLabel({ provider: 'openai', model: 'm' })).toContain('(m)')
	})
})

describe('testing an openai connection', () => {
	it('asks the OpenAI endpoint with the key in the Authorization header only', async () => {
		const calls: { url: string; init: RequestInit }[] = []
		const result = await testDecisionConnection(
			{ provider: 'openai' },
			{ OPENAI_API_KEY: 'sk-secret' },
			{
				fetch: (async (url: string, init: RequestInit) => {
					calls.push({ url, init })
					return answer()
				}) as unknown as typeof fetch,
				readOpenAiKey: () => null,
				readStoredKey: () => null,
			},
		)
		expect(result.ok).toBe(true)
		expect(calls[0]?.url).toBe('https://api.openai.com/v1/decisions')
		expect((calls[0]?.init.headers as Record<string, string>).Authorization).toBe(
			'Bearer sk-secret',
		)
		expect(String(calls[0]?.init.body)).not.toContain('sk-secret')
	})

	it('says the key was refused on a 401 and names a missing key', async () => {
		const refused = await testDecisionConnection(
			{ provider: 'openai' },
			{ OPENAI_API_KEY: 'sk-bad' },
			{
				fetch: (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch,
				readOpenAiKey: () => null,
				readStoredKey: () => null,
			},
		)
		expect(refused).toMatchObject({ ok: false })
		expect(refused.ok === false && refused.reason).toContain('refused the key')
		let reached = false
		const missing = await testDecisionConnection(
			{ provider: 'openai' },
			{},
			{
				fetch: (async () => {
					reached = true
					return answer()
				}) as unknown as typeof fetch,
				readOpenAiKey: () => null,
				readStoredKey: () => null,
			},
		)
		expect(reached).toBe(false)
		expect(missing.ok === false && missing.reason).toContain('No OpenAI API key')
	})

	it('is a real model the tool can mount', () => {
		expect(
			maybeCreateDecisionModel({ provider: 'openai' }, {}, { readOpenAiKey: () => null }),
		).toBeDefined()
	})
})
