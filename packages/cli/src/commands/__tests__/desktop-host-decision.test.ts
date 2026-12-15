import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { userConfigPath } from '../../config/user-config.js'
import type { FoundServer } from '../../integrations/decision/local-setup.js'
import { createDecisionMethods, decisionTestText } from '../desktop-host-decision.js'

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-decision-host-'))
	vi.stubEnv('NAMZU_HOME', home)
	vi.stubEnv('NAMZU_NETWORK', 'off')
})
afterEach(() => {
	vi.unstubAllEnvs()
	rmSync(home, { recursive: true, force: true })
})

const OLLAMA: FoundServer = {
	runtime: 'ollama',
	label: 'Ollama',
	url: 'http://127.0.0.1:11434',
	models: [{ name: 'kev:4b-q4_K_M' }, { name: 'llama3:8b' }],
}

function methods(over: Parameters<typeof createDecisionMethods>[0] = {}) {
	return createDecisionMethods({
		env: { ...process.env, NAMZU_HOME: home },
		discover: async () => [OLLAMA],
		gpu: async () => 12,
		...over,
	})
}

it('starts off, lists the curated models for this machine and marks the recommended ones', async () => {
	const answer = (await methods()['namzu/decision/read']({})) as {
		place: string
		points: Record<string, string>
		local: {
			servers: unknown[]
			models: { id: string; recommended: boolean; installedName?: string; downloadOn?: string }[]
		}
	}
	expect(answer.place).toBe('off')
	expect(answer.points.notify).toBe('off')
	const kev = answer.local.models.find((model) => model.id === 'kev-4b')
	expect(kev?.recommended).toBe(true)
	expect(kev?.installedName).toBe('kev:4b-q4_K_M')
	expect(answer.local.models.find((model) => model.id === 'pplx-decider-flash')?.downloadOn).toBe(
		'http://127.0.0.1:11434',
	)
	expect(answer.local.models.find((model) => model.id === 'clef-flash')).toMatchObject({
		recommended: false,
	})
})

it('connects a model on this computer, keeps a point the person changed, and turns it off', async () => {
	const host = methods()
	const local = (await host['namzu/decision/set']({
		place: 'local',
		url: 'http://127.0.0.1:11434',
		model: 'kev:4b-q4_K_M',
	})) as { place: string; connection: { label: string }; points: Record<string, string> }
	expect(local.place).toBe('local')
	expect(local.connection.label).toBe('On this computer: kev:4b-q4_K_M (Ollama)')
	expect(local.points.pick).toBe('on')
	const changed = (await host['namzu/decision/set']({ point: 'pick', mode: 'off' })) as {
		points: Record<string, string>
	}
	expect(changed.points.pick).toBe('off')
	const again = (await host['namzu/decision/set']({
		place: 'local',
		url: 'http://127.0.0.1:11434',
		model: 'llama3:8b',
	})) as { points: Record<string, string> }
	expect(again.points.pick).toBe('off')
	const off = (await host['namzu/decision/set']({ place: 'off' })) as { place: string }
	expect(off.place).toBe('off')
	expect(readFileSync(userConfigPath({ env: { NAMZU_HOME: home } }), 'utf8')).not.toContain(
		'decision',
	)
})

it('refuses an address that is not this computer for a local model', async () => {
	await expect(
		methods()['namzu/decision/set']({ place: 'local', url: 'https://example.com', model: 'm' }),
	).rejects.toThrow('Choose a server on this computer.')
})

it('saves an API key to the private store and never returns it', async () => {
	const host = methods()
	const answer = await host['namzu/decision/set']({
		place: 'api',
		kind: 'openrouter',
		model: 'vendor/model',
		key: 'fake-secret-value',
	})
	expect(JSON.stringify(answer)).not.toContain('fake-secret-value')
	expect((answer as { place: string; connection: { hasKey: boolean } }).place).toBe('api')
	expect((answer as { connection: { hasKey: boolean } }).connection.hasKey).toBe(true)
	expect(readFileSync(userConfigPath({ env: { NAMZU_HOME: home } }), 'utf8')).not.toContain(
		'fake-secret-value',
	)
	expect(existsSync(join(home, 'decision-connection.json'))).toBe(true)
})

it('refuses a switch for a point it does not know and an unknown field', async () => {
	const host = methods()
	await expect(host['namzu/decision/set']({ point: 'notify', mode: 'on' })).rejects.toThrow(
		'Connect a decision model first.',
	)
	await expect(host['namzu/decision/set']({ point: 'nope', mode: 'on' })).rejects.toThrow()
	await expect(host['namzu/decision/set']({ place: 'off', extra: 1 })).rejects.toThrow(
		'unknown field',
	)
})

it('says how the test went in plain words, including the no-probabilities case', async () => {
	expect(decisionTestText({ ok: true, ms: 120 })).toBe('Connected · 120 ms')
	expect(decisionTestText({ ok: true, ms: 120, uncalibrated: true })).toContain('no probabilities')
	expect(decisionTestText({ ok: false, reason: 'no answer within 3 s' })).toBe(
		'Not connected: no answer within 3 s',
	)
	const test = vi.fn(async () => ({ ok: true as const, ms: 40, uncalibrated: true as const }))
	const host = methods({ test })
	expect(await host['namzu/decision/test']({})).toMatchObject({ ok: false })
	await host['namzu/decision/set']({
		place: 'local',
		url: 'http://127.0.0.1:11434',
		model: 'kev:4b-q4_K_M',
	})
	expect(await host['namzu/decision/test']({})).toEqual({
		ok: true,
		uncalibrated: true,
		text: 'Connected, but this server returns no probabilities, so decisions stay with the rules.',
	})
})

it('downloads only after a yes, only through Ollama found here, and reports the real size', async () => {
	const pull = vi.fn(
		async (_url: string, _tag: string, deps?: { onProgress?: (p: unknown) => void }) => {
			deps?.onProgress?.({ status: 'pulling', totalBytes: 812e6, completedBytes: 1 })
			return { ok: true as const }
		},
	)
	const host = methods({ pull: pull as never })
	await expect(
		host['namzu/decision/get']({ id: 'pplx-decider-flash', url: OLLAMA.url, confirmed: false }),
	).rejects.toThrow('needs your yes')
	expect(pull).not.toHaveBeenCalled()
	await expect(
		host['namzu/decision/get']({
			id: 'pplx-decider-flash',
			url: 'http://127.0.0.1:9',
			confirmed: true,
		}),
	).rejects.toThrow('Ollama is not answering')
	await expect(
		host['namzu/decision/get']({ id: 'clef-flash', url: OLLAMA.url, confirmed: true }),
	).rejects.toThrow('cannot download')
	const done = await host['namzu/decision/get']({
		id: 'pplx-decider-flash',
		url: OLLAMA.url,
		confirmed: true,
	})
	expect(pull).toHaveBeenCalledWith(OLLAMA.url, 'pplx-decider-flash', expect.anything())
	expect(done).toMatchObject({ ok: true, text: 'Downloaded Perplexity Decider Flash (812 MB).' })
})
