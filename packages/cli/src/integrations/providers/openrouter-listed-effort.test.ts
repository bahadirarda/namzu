/**
 * The levels OpenRouter lists for one model, followed through every place that
 * holds them: the session's menu (also when the list is late or failed once), the
 * answer the desktop app reads, the kept list, fallbacks and sub-agents.
 *
 * The driver is the real one; the service is a fake fetch with a made-up list.
 */

import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OpenRouterProvider } from '@namzu/openrouter'
import type { ChatCompletionParams, ReasoningEffort } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { describeProviderReasoning } from '../../tui/agent.js'
import { prepareDelegatedEffort } from '../subagents/model-effort.js'
import { resolveProviderReasoning } from './composer-settings.js'
import { type DetectedProvider, PROVIDER_REGISTRY, type Preferences } from './index.js'
import { defaultModelListingCache } from './model-listing-cache.js'
import { onlyNamedEffort, openSessionEffort } from './session-effort.js'

const MODEL = 'acme/flash-1'
const BACKUP = 'acme/backup-1'

const row = (id: string, levels: readonly string[], standard: string) => ({
	id,
	name: id,
	context_length: 100_000,
	supported_parameters: ['reasoning', 'reasoning_effort', 'tools'],
	reasoning: { supported_efforts: levels, default_effort: standard, default_enabled: true },
})

const LISTING = {
	data: [row(MODEL, ['max', 'high', 'low', 'none'], 'high'), row(BACKUP, ['high', 'low'], 'high')],
}

/** `listing` answers each `/models` read in turn; every chat body is kept. */
function service(listing: () => Response | Promise<Response> = () => Response.json(LISTING)) {
	const chat: Record<string, unknown>[] = []
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: unknown, init?: RequestInit) => {
			if (String(url).endsWith('/models')) return listing()
			chat.push(JSON.parse(String(init?.body)))
			return new Response(
				`data: ${JSON.stringify({
					id: 'gen-1',
					choices: [{ index: 0, delta: { content: 'done' }, finish_reason: 'stop' }],
				})}\n\ndata: [DONE]\n\n`,
				{ headers: { 'Content-Type': 'text/event-stream' } },
			)
		}),
	)
	return { chat }
}

const driver = () => new OpenRouterProvider({ apiKey: 'not-a-real-key' })

async function send(
	provider: { chatStream: OpenRouterProvider['chatStream'] },
	model: string,
	effort: ReasoningEffort,
): Promise<void> {
	const params: ChatCompletionParams = {
		model,
		messages: [{ role: 'user', content: 'go' }],
		effort,
	}
	for await (const _ of provider.chatStream(params)) {
		// drained
	}
}

let home: string

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-listed-effort-'))
	vi.stubEnv('HOME', home)
	vi.stubEnv('NAMZU_HOME', join(home, 'namzu'))
})

afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
	vi.unstubAllEnvs()
	removeTempDir(home)
})

describe('the levels OpenRouter lists', () => {
	it('reach a session whose list arrives after it opened', async () => {
		// The listing bound is a timer: it must not decide this test.
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		let answer: (response: Response) => void = () => {}
		service(
			() =>
				new Promise<Response>((resolve) => {
					answer = resolve
				}),
		)
		const session = await openSessionEffort([{ provider: driver(), model: MODEL }], {
			deferred: true,
			signal: new AbortController().signal,
		})
		expect(session.levels).toBeUndefined()
		expect(session.unknown).toBe('loading')

		answer(Response.json(LISTING))
		await session.settled

		expect(session.levels).toEqual(['none', 'low', 'high', 'max'])
		expect(session.defaultLevel).toBe('high')
		expect(session.unknown).toBeUndefined()
	})

	it('reach a session whose list failed once, when it is asked again', async () => {
		let reads = 0
		service(() => (++reads === 1 ? new Response('down', { status: 503 }) : Response.json(LISTING)))
		const session = await openSessionEffort([{ provider: driver(), model: MODEL }], {
			signal: new AbortController().signal,
		})
		expect(session.unknown).toBe('unread')

		await session.reread()

		expect(session.levels).toEqual(['none', 'low', 'high', 'max'])
		expect(session.unknown).toBeUndefined()
	})

	it('are what the desktop app is answered, from a kept list when the service is down', async () => {
		// The person's own Namzu home, with no override.
		vi.stubEnv('NAMZU_HOME', '')
		const preferences: Preferences = {
			version: 3,
			providers: [{ id: 'openrouter', model: MODEL }],
			subagents: { active: [] },
		}
		const detected: readonly DetectedProvider[] = [
			{
				entry: PROVIDER_REGISTRY.openrouter,
				source: { kind: 'env', envName: 'OPENROUTER_API_KEY' },
				apiKey: 'not-a-real-key',
				alternatives: [],
			} as DetectedProvider,
		]
		service()
		const menu = { effortLevels: ['none', 'low', 'high', 'max'], effortDefault: 'high' }
		expect(await describeProviderReasoning(preferences, detected)).toMatchObject(menu)

		// The list is kept behind the answer; a write queued after that one lands after it.
		await defaultModelListingCache()?.write('after', [{ id: 'later', name: 'later' }], 0)
		expect(existsSync(join(home, '.namzu', 'model-listings.json'))).toBe(true)

		service(() => new Response('down', { status: 503 }))
		expect(await describeProviderReasoning(preferences, detected)).toMatchObject(menu)
	})

	it('narrow the menu to what a fallback takes too, and send it no other level', async () => {
		const sent = service()
		const fallback = driver()
		const answer = await resolveProviderReasoning([
			{ provider: driver(), model: MODEL },
			{ provider: fallback, model: BACKUP },
		])
		expect(answer.effortLevels).toEqual(['low', 'high'])
		expect(answer.effortUncounted).toBeUndefined()

		await send(onlyNamedEffort(fallback), BACKUP, 'max')
		expect(sent.chat[0]).not.toHaveProperty('reasoning')
	})

	it('lower a sub-agent level the model does not list', async () => {
		const sent = service()
		const child = driver()
		await prepareDelegatedEffort(child, MODEL)
		await send(child, MODEL, 'medium')
		expect(sent.chat[0]?.reasoning).toEqual({ effort: 'low' })
	})
})
