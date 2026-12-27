/**
 * A conversation on a named account is asked with that account's key, at that account's address,
 * wherever it is asked: the head, every fallback, the menus and the log.
 *
 * `query` is stubbed to hand back the providers a turn was given; each is then really asked, and a
 * local stand-in records which key reached which address.
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LLMProvider, LogRecord } from '@namzu/sdk'

import { type StandInService, startStandInService } from '../../__fixtures__/stand-in-service.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { openCliAccounts } from '../../integrations/accounts/open.js'
import { accountOnlyProviders } from '../../integrations/providers/account-detected.js'
import type { DetectedProvider, Preferences } from '../../integrations/providers/index.js'
import { PROVIDER_REGISTRY, type ProviderId } from '../../integrations/providers/registry.js'
import { installCliLogging } from '../../logging.js'

const queryCalls: Array<{
	provider: LLMProvider
	model: string
	fallbackProviders?: readonly { provider: LLMProvider; model?: string }[]
}> = []

vi.mock('@namzu/sdk', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@namzu/sdk')>()
	return {
		...actual,
		query: (params: (typeof queryCalls)[number]) => {
			queryCalls.push(params)
			return (async function* () {})()
		},
	}
})

vi.mock('../../integrations/subagents/runtime.js', () => ({
	createSubagentRuntime: async () => ({
		gatewayForTurn: async () => ({}) as never,
		completionInboxForTurn: async () => new (await import('@namzu/sdk')).CompletionInbox(),
		releaseTurn: async () => {},
		liveChildSessionIds: () => new Set<string>(),
		agentTool: {
			name: 'Agent',
			description: 'stub',
			inputSchema: { type: 'object', properties: {} },
			execute: async () => ({ success: true, output: '' }),
		},
		waitForTaskTool: {
			name: 'wait_for_task',
			description: 'stub',
			inputSchema: { type: 'object', properties: {} },
			execute: async () => ({ success: true, output: '' }),
		},
		allowedAgentIds: [],
	}),
}))

let workDir: string
let home: string
let service: StandInService

beforeEach(async () => {
	queryCalls.length = 0
	workDir = mkdtempSync(join(tmpdir(), 'namzu-account-work-'))
	home = mkdtempSync(join(tmpdir(), 'namzu-account-home-'))
	vi.stubEnv('NAMZU_HOME', home)
	for (const name of [
		'ANTHROPIC_API_KEY',
		'ANTHROPIC_AUTH_TOKEN',
		'ANTHROPIC_BASE_URL',
		'OPENAI_API_KEY',
		'OPENAI_BASE_URL',
	]) {
		vi.stubEnv(name, '')
	}
	service = await startStandInService()
	vi.stubGlobal('fetch', service.fetch)
})

afterEach(async () => {
	vi.unstubAllGlobals()
	vi.unstubAllEnvs()
	await service.close()
	removeTempDir(workDir)
	removeTempDir(home)
})

function addAccount(provider: ProviderId, label: string, key: string, baseUrl?: string): string {
	return openCliAccounts().registry.add({
		provider,
		label,
		kind: 'api-key',
		apiKey: key,
		...(baseUrl ? { baseUrl } : {}),
	}).id
}

function usual(id: ProviderId, apiKey = `usual-${id}-key`): DetectedProvider {
	return {
		entry: PROVIDER_REGISTRY[id],
		source: { kind: 'env', envName: 'SYNTHETIC' },
		apiKey,
		alternatives: [],
	}
}

async function ask(provider: LLMProvider, model: string | undefined): Promise<void> {
	try {
		for await (const _ of provider.chatStream({
			model: model ?? '',
			messages: [{ role: 'user', content: 'hi' }],
		} as never)) {
			// The stand-in refuses every request: only what it was sent matters.
		}
	} catch {
		// Refused, as meant.
	}
}

/** Run one turn and ask the head and each fallback it was given; what each sent, in chain order. */
async function chainRequests(prefs: Preferences, detected: DetectedProvider[]) {
	const { createAgentSession } = await import('../agent.js')
	const session = await createAgentSession(prefs, detected, { cwd: workDir })
	expect(session.hasProvider, session.errorHint ?? '').toBe(true)
	for await (const _ of session.send([])) {
		// drain
	}
	const turn = queryCalls.at(-1)
	const members = [
		{ provider: turn?.provider as LLMProvider, model: turn?.model },
		...(turn?.fallbackProviders ?? []),
	]
	service.requests.length = 0
	const sent = []
	for (const member of members) {
		const before = service.requests.length
		await ask(member.provider, member.model)
		sent.push(service.requests.slice(before))
	}
	await session.close()
	return sent.map((requests) => ({
		to: requests[0]?.to,
		credentials: [...new Set(requests.flatMap((request) => request.credentials))],
	}))
}

const chain = (...providers: Preferences['providers'][number][]): Preferences => ({
	version: 3,
	providers,
	subagents: { active: [] },
	allowCapabilityMismatch: true,
})

describe('the key a chain sends', () => {
	it('asks a fallback pinned to an account with that account, not the usual sign-in', async () => {
		const work = addAccount('anthropic', 'work', 'work-key')
		const sent = await chainRequests(
			chain(
				{ id: 'openai', model: 'gpt-4o' },
				{ id: 'anthropic', model: 'claude-sonnet-4-5', account: work },
			),
			[usual('openai'), usual('anthropic')],
		)
		expect(sent).toEqual([
			{ to: 'https://api.openai.com', credentials: ['usual-openai-key'] },
			{ to: 'https://api.anthropic.com', credentials: ['work-key'] },
		])
	})

	it('serves a pinned fallback that has no usual sign-in at all', async () => {
		const work = addAccount('openai', 'work', 'work-key')
		const sent = await chainRequests(
			chain(
				{ id: 'anthropic', model: 'claude-sonnet-4-5' },
				{ id: 'openai', model: 'gpt-4o', account: work },
			),
			[usual('anthropic')],
		)
		expect(sent[1]).toEqual({ to: 'https://api.openai.com', credentials: ['work-key'] })
	})

	it('keeps the head account for a later member on its provider, and two accounts apart', async () => {
		const first = addAccount('openai', 'first', 'first-key')
		const second = addAccount('openai', 'second', 'second-key')
		const sent = await chainRequests(
			chain(
				{ id: 'openai', model: 'gpt-4o', account: first },
				{ id: 'openai', model: 'gpt-4.1' },
				{ id: 'openai', model: 'gpt-4o-mini', account: second },
			),
			[usual('openai')],
		)
		expect(sent.map((member) => member.credentials)).toEqual([
			['first-key'],
			['first-key'],
			['second-key'],
		])
	})

	it('keeps a head on the usual sign-in there, whatever a fallback on its provider is pinned to', async () => {
		const work = addAccount('anthropic', 'work', 'work-key')
		const sent = await chainRequests(
			chain(
				{ id: 'anthropic', model: 'claude-sonnet-4-5' },
				{ id: 'anthropic', model: 'claude-haiku-4-5', account: work },
			),
			[usual('anthropic')],
		)
		expect(sent.map((member) => member.credentials)).toEqual([
			['usual-anthropic-key'],
			['work-key'],
		])
	})

	it('leaves out a fallback whose account is gone, and never asks the usual sign-in for it', async () => {
		const { createAgentSession } = await import('../agent.js')
		const session = await createAgentSession(
			chain(
				{ id: 'openai', model: 'gpt-4o' },
				{ id: 'anthropic', model: 'claude-sonnet-4-5', account: 'anthropic:gone' },
			),
			[usual('openai'), usual('anthropic')],
			{ cwd: workDir },
		)
		for await (const _ of session.send([])) {
			// drain
		}
		expect(queryCalls.at(-1)).not.toHaveProperty('fallbackProviders')
		await session.close()
	})
})

describe('a base URL variable and a named account', () => {
	it('sends the account key to the vendor, not to the variable’s gateway or with its token', async () => {
		vi.stubEnv('ANTHROPIC_BASE_URL', 'https://gateway.example')
		vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'environment-token')
		const work = addAccount('anthropic', 'work', 'work-key')
		const sent = await chainRequests(
			chain({ id: 'anthropic', model: 'claude-sonnet-4-5', account: work }),
			[usual('anthropic')],
		)
		expect(sent).toEqual([{ to: 'https://api.anthropic.com', credentials: ['work-key'] }])
	})

	it('sends it to the account’s own address, without the variable’s token', async () => {
		vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'environment-token')
		const work = addAccount('anthropic', 'work', 'work-key', 'https://own.example')
		const sent = await chainRequests(
			chain({ id: 'anthropic', model: 'claude-sonnet-4-5', account: work }),
			[],
		)
		expect(sent).toEqual([{ to: 'https://own.example', credentials: ['work-key'] }])
	})

	it('does the same for OpenAI', async () => {
		vi.stubEnv('OPENAI_BASE_URL', 'https://gateway.example/v1')
		const work = addAccount('openai', 'work', 'work-key')
		const sent = await chainRequests(chain({ id: 'openai', model: 'gpt-4o', account: work }), [])
		expect(sent).toEqual([{ to: 'https://api.openai.com', credentials: ['work-key'] }])
	})

	it('still moves the usual sign-in’s requests where the variables say', async () => {
		vi.stubEnv('ANTHROPIC_BASE_URL', 'https://gateway.example')
		vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'environment-token')
		const sent = await chainRequests(chain({ id: 'anthropic', model: 'claude-sonnet-4-5' }), [
			usual('anthropic'),
		])
		expect(sent).toEqual([{ to: 'https://gateway.example', credentials: ['environment-token'] }])
	})

	it('keeps a saved key on the vendor when the variable has no key of its own', async () => {
		vi.stubEnv('ANTHROPIC_BASE_URL', 'https://gateway.example')
		const sent = await chainRequests(chain({ id: 'anthropic', model: 'claude-sonnet-4-5' }), [
			usual('anthropic'),
		])
		expect(sent).toEqual([
			{ to: 'https://api.anthropic.com', credentials: ['usual-anthropic-key'] },
		])
	})
})

describe('a Google account with its own address', () => {
	it('sends its key there and nothing to Google, for a reply and for the model list', async () => {
		const own = addAccount('google', 'own', 'own-key', 'https://own.example')
		const sent = await chainRequests(
			chain({ id: 'google', model: 'gemini-2.5-flash', account: own }),
			[usual('google')],
		)
		expect(sent).toEqual([{ to: 'https://own.example', credentials: ['own-key'] }])

		const { describeProviderModels } = await import('../agent.js')
		const [detected] = await accountOnlyProviders([], [own])
		service.requests.length = 0
		await describeProviderModels('google', detected as DetectedProvider, undefined, {
			cache: null,
		})
		expect(service.requests).toEqual([
			{ to: 'https://own.example', path: '/v1beta/models', credentials: ['own-key'] },
		])
	})
})

describe('menus without a usual sign-in', () => {
	it('list the account’s provider and ask it with the account', async () => {
		const work = addAccount('anthropic', 'work', 'work-key', 'https://own.example')
		const added = await accountOnlyProviders([usual('openai')], [work, 'anthropic:gone'])
		expect(added.map((item) => [item.entry.id, item.account, item.source.kind])).toEqual([
			['anthropic', work, 'stored-api-key'],
		])

		const { describeProviderReasoning } = await import('../agent.js')
		const answer = await describeProviderReasoning(
			chain({ id: 'anthropic', model: 'claude-newer-than-this-build', account: work }),
			[],
		)
		expect(answer.notice ?? '').not.toContain('Set up the selected provider')
		expect(service.requests.flatMap((request) => request.credentials)).not.toContain(
			'usual-anthropic-key',
		)
	})

	it('add nothing where there is a usual sign-in', async () => {
		const work = addAccount('openai', 'work', 'work-key')
		expect(await accountOnlyProviders([usual('openai')], [work])).toEqual([])
	})
})

describe('the log', () => {
	it('does not keep the name of an account that has to sign in again', async () => {
		const records: LogRecord[] = []
		installCliLogging({ emit: (record) => records.push(record) }, 'debug')
		const accounts = openCliAccounts()
		const account = accounts.registry.add({
			provider: 'codex',
			label: 'quietname',
			kind: 'codex-home',
		})
		const { createAgentSession } = await import('../agent.js')
		const session = await createAgentSession(chain({ id: 'codex', account: account.id }), [], {
			cwd: workDir,
		})
		expect(session.errorHint).toContain('quietname needs to be signed in again')
		expect(records.length).toBeGreaterThan(0)
		expect(JSON.stringify(records)).not.toContain('quietname')
		installCliLogging({ emit: () => {} }, 'silent')
	})
})
