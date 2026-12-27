/** Model changes commit a usable replacement without erasing unrelated preferences. */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { openCliAccounts } from '../../integrations/accounts/open.js'
import {
	type DetectedProvider,
	PROVIDER_REGISTRY,
	type Preferences,
} from '../../integrations/providers/index.js'
import {
	preferencesPath,
	readPreferences,
	writePreferences,
} from '../../integrations/providers/preferences.js'
import { fakeAgentSession } from '../__fixtures__/agent-session.js'
import type { AgentEvent, AgentSession } from '../agent.js'
import { type Screen, renderToScreen } from './support/screen.js'

const original: Preferences = {
	version: 3,
	providers: [
		{ id: 'openai', model: 'model-current' },
		{ id: 'deepseek', model: 'fallback-pin' },
	],
	subagents: { active: ['reviewer-instance'] },
	allowCapabilityMismatch: true,
}
const detected: readonly DetectedProvider[] = ['openai', 'deepseek', 'anthropic'].map((id) => ({
	entry: PROVIDER_REGISTRY[id as 'openai' | 'deepseek' | 'anthropic'],
	source: { kind: 'env', envName: 'FIXTURE_KEY' },
	apiKey: 'not-a-real-key',
	alternatives: [],
}))
let home = ''
let saveError: Error | undefined
let temporaryCredential = false
/** Providers this machine has no usual sign-in for. */
let withoutSignIn: readonly string[] = []
let activate: (prefs: Preferences) => Promise<AgentSession>
const constructed: Preferences[] = []
const sentBy: string[] = []
const closeOld = vi.fn(async () => {})
const closeCandidate = vi.fn(async () => {})
const screens: Screen[] = []

function session(model: string, close = closeOld): AgentSession {
	return fakeAgentSession({
		providerSummary: 'fixture-provider',
		modelSummary: model,
		close,
		send: async function* (): AsyncIterable<AgentEvent> {
			sentBy.push(model)
			yield { kind: 'done', stopReason: 'end_turn' }
		},
	})
}

vi.mock('../../integrations/trust/store.js', () => ({
	isTrusted: () => true,
	trustDir: () => {},
}))
vi.mock('../../integrations/updates.js', () => ({
	checkUpdates: async () => [],
}))
vi.mock('../../user-commands/store.js', () => ({
	discoverUserCommands: () => [],
}))
vi.mock('../../integrations/sessions/store.js', () => ({
	// The /resume and /abandon paths ask for the parked turn first; none here.
	activeConversationTurn: async () => undefined,
	openSessions: async () => ({
		tenantId: '29b3a0cc-469e-4536-8e4d-ac3301a586a6',
	}),
	startConversation: async () => '535454a0-3284-474e-80c6-c0c73b5d8eb5',
	requireWritableConversation: async () => {},
	appendMessages: async () => {},
	listRecent: async () => [],
	loadConversation: async () => [],
}))
vi.mock('../../integrations/providers/index.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../../integrations/providers/index.js')>()
	return {
		...actual,
		writePreferences: (prefs: Preferences) => {
			if (saveError) throw saveError
			actual.writePreferences(prefs, home)
		},
	}
})
vi.mock('../agent.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../agent.js')>()
	return {
		...actual,
		verifyCredential: async () => ({ kind: 'verified' as const }),
		probeAgentSession: async () => {
			const saved = readPreferences(home)
			if (saved.status !== 'ok') throw new Error('Fixture preferences were not readable')
			return {
				preferences: saved.prefs,
				detected: temporaryCredential
					? detected.map((provider) =>
							provider.entry.id === 'openai'
								? { ...provider, source: { kind: 'session' as const } }
								: provider,
						)
					: detected.filter((provider) => !withoutSignIn.includes(provider.entry.id)),
				needsRepickReason: null,
			}
		},
		describeProviderModels: async () => ({
			kind: 'ok' as const,
			models: [
				{ id: 'model-current', name: 'Current model' },
				{ id: 'model-next', name: 'Next model' },
			],
		}),
		createAgentSession: async (prefs: Preferences) => {
			constructed.push(prefs)
			return constructed.length === 1 ? session('model-current') : activate(prefs)
		},
	}
})

const { App } = await import('../App.js')

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-model-selection-'))
	writePreferences(original, home)
	saveError = undefined
	temporaryCredential = false
	withoutSignIn = []
	// The accounts and the preferences file the app reads are this test's own.
	vi.stubEnv('NAMZU_HOME', join(home, '.namzu'))
	constructed.length = 0
	sentBy.length = 0
	closeOld.mockClear()
	closeCandidate.mockClear()
	activate = async (prefs) => session(prefs.providers[0]?.model ?? '', closeCandidate)
})
afterEach(async () => {
	for (const screen of screens.splice(0)) await screen.unmount()
	vi.unstubAllEnvs()
	rmSync(home, { recursive: true, force: true })
})

async function until(screen: Screen, predicate: () => boolean, message: string) {
	await vi.waitFor(async () => {
		await screen.waitForRender()
		expect(predicate(), `${message}\n${screen.viewport().join('\n')}`).toBe(true)
	})
}
async function press(screen: Screen, input: string) {
	screen.press(input)
	await screen.waitForRender()
}
async function openModels(account?: string) {
	const screen = await renderToScreen(
		<App
			ctx={{
				cwd: '/workspace/namzu',
				version: '0.0.0-test',
				...(account ? { launchSettings: { account } } : {}),
			}}
		/>,
		{ cols: 100, rows: 30 },
	)
	screens.push(screen)
	await until(
		screen,
		() => screen.viewport().join('\n').includes('Type a message'),
		'App not ready',
	)
	await press(screen, '/model')
	await press(screen, '\r')
	await until(
		screen,
		() => screen.viewport().join('\n').includes('Choose a model'),
		'Models did not open directly',
	)
	return screen
}
async function chooseNext(screen: Screen) {
	await until(
		screen,
		() => screen.viewport().join('\n').includes('Next model'),
		'Model list did not arrive',
	)
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await until(screen, () => constructed.length === 2, 'Replacement was not constructed')
}
async function expectOldSessionUsable(screen: Screen) {
	await until(
		screen,
		() => screen.viewport().join('\n').includes('Type a message'),
		'Old composer did not return',
	)
	await press(screen, 'Continue the original work')
	await press(screen, '\r')
	await until(screen, () => sentBy.length === 1, 'Old session could not run')
	expect(sentBy).toEqual(['model-current'])
	expect(closeOld).not.toHaveBeenCalled()
}

it('opens the active models and commits only the selected primary after activation', async () => {
	let complete: (value: AgentSession) => void = () => {}
	activate = () =>
		new Promise((resolve) => {
			complete = resolve
		})
	const bytes = readFileSync(preferencesPath(home), 'utf8')
	const screen = await openModels()
	expect(screen.viewport().join('\n')).toContain('this conversation and future launches')
	expect(screen.viewport().find((line) => line.includes('❯'))).toContain('Current model')
	await chooseNext(screen)
	expect(readFileSync(preferencesPath(home), 'utf8')).toBe(bytes)
	expect(closeOld).not.toHaveBeenCalled()
	expect(constructed[1]).toEqual({
		...original,
		providers: [{ id: 'openai', model: 'model-next' }, original.providers[1]],
	})
	complete(session('model-next', closeCandidate))
	await until(
		screen,
		() => screen.viewport().join('\n').includes('Type a message'),
		'New session not published',
	)
	expect(readPreferences(home)).toEqual({
		status: 'ok',
		prefs: constructed[1],
	})
	expect(closeOld).toHaveBeenCalledTimes(1)
	expect(closeCandidate).not.toHaveBeenCalled()
})

it('cancels a pending activation without saving and closes its late candidate', async () => {
	let complete: (value: AgentSession) => void = () => {}
	activate = () =>
		new Promise((resolve) => {
			complete = resolve
		})
	const bytes = readFileSync(preferencesPath(home), 'utf8')
	const screen = await openModels()
	await chooseNext(screen)
	await press(screen, '\x1b')
	await expectOldSessionUsable(screen)
	complete(session('model-next', closeCandidate))
	await until(screen, () => closeCandidate.mock.calls.length === 1, 'Cancelled candidate leaked')
	expect(readFileSync(preferencesPath(home), 'utf8')).toBe(bytes)
})

it.each(['activation', 'save'] as const)(
	'preserves the old session and preferences when %s fails',
	async (failure) => {
		if (failure === 'activation')
			activate = async () => {
				throw new Error('Candidate unavailable')
			}
		else saveError = new Error('Preference file is read-only')
		const bytes = readFileSync(preferencesPath(home), 'utf8')
		const screen = await openModels()
		await chooseNext(screen)
		await until(
			screen,
			() => screen.viewport().join('\n').includes('Could not start the selected provider'),
			'Failure not shown',
		)
		expect(readFileSync(preferencesPath(home), 'utf8')).toBe(bytes)
		expect(closeCandidate).toHaveBeenCalledTimes(failure === 'save' ? 1 : 0)
		await press(screen, '\x1b')
		await expectOldSessionUsable(screen)
	},
)

it('offers provider changes explicitly and preserves remaining fallback settings', async () => {
	const screen = await openModels()
	expect(screen.viewport().join('\n')).toContain('p change provider')
	// The names after it are the OTHER providers, not the one in use.
	expect(screen.viewport().join('\n')).toMatch(/p change provider · others: /)
	await press(screen, 'p')
	await until(
		screen,
		() => screen.viewport().join('\n').includes('Choose a provider'),
		'Provider action did not open',
	)
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await until(
		screen,
		() => screen.viewport().join('\n').includes('Choose a model'),
		'Fallback models did not open',
	)
	await until(
		screen,
		() => screen.viewport().join('\n').includes('Next model'),
		'Fallback models did not arrive',
	)
	await press(screen, '\r')
	await until(
		screen,
		() => constructed.length === 2 && closeOld.mock.calls.length === 1,
		'Provider did not switch',
	)
	expect(constructed[1]).toMatchObject({
		subagents: original.subagents,
		allowCapabilityMismatch: true,
	})
	expect(constructed[1]?.providers).toHaveLength(2)
	expect(constructed[1]?.providers[0]?.id).toBe('deepseek')
	expect(constructed[1]?.providers[1]).toEqual(original.providers[1])
})

it('names Claude on the current model screen and opens its models through the advertised action', async () => {
	const saved = readFileSync(preferencesPath(home), 'utf8')
	const screen = await openModels()
	expect(screen.viewport().join('\n')).toContain('Anthropic (Claude)')
	expect(screen.viewport().join('\n')).toContain('p change provider')
	await press(screen, 'p')
	await until(
		screen,
		() => screen.viewport().join('\n').includes('Choose a provider'),
		'Provider menu missing',
	)
	await press(screen, '\x1b[B')
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await until(
		screen,
		() => screen.viewport().join('\n').includes('Choose a model · Anthropic (Claude)'),
		'Claude model menu missing',
	)
	await until(
		screen,
		() => screen.viewport().join('\n').includes('Next model'),
		'Claude models did not load',
	)
	expect(constructed).toHaveLength(1)
	expect(readFileSync(preferencesPath(home), 'utf8')).toBe(saved)
	await press(screen, '\r')
	await until(
		screen,
		() => constructed.length === 2 && closeOld.mock.calls.length === 1,
		'Claude selection was not activated',
	)
	expect(constructed[1]?.providers[0]?.id).toBe('anthropic')
})

it('removes only an exact primary duplicate from the fallback chain', async () => {
	writePreferences(
		{
			...original,
			providers: [
				{ id: 'openai', model: 'model-current' },
				{ id: 'openai', model: 'model-next' },
				{ id: 'deepseek', model: 'fallback-pin' },
			],
		},
		home,
	)
	const screen = await openModels()
	await chooseNext(screen)
	await until(screen, () => closeOld.mock.calls.length === 1, 'Replacement not published')
	expect(constructed[1]?.providers).toEqual([
		{ id: 'openai', model: 'model-next' },
		{ id: 'deepseek', model: 'fallback-pin' },
	])
})

it('keeps a temporary credential model change session-only as advertised', async () => {
	temporaryCredential = true
	const bytes = readFileSync(preferencesPath(home), 'utf8')
	const screen = await openModels()
	expect(screen.viewport().join('\n')).toContain('this conversation only (temporary credential)')
	await chooseNext(screen)
	await until(
		screen,
		() => screen.viewport().join('\n').includes('Type a message'),
		'Session-only model did not activate',
	)
	expect(readFileSync(preferencesPath(home), 'utf8')).toBe(bytes)
	await press(screen, 'Use the selected temporary model')
	await press(screen, '\r')
	await until(screen, () => sentBy.length === 1, 'Temporary model could not run')
	expect(sentBy).toEqual(['model-next'])
})

describe('a pick on an account', () => {
	const addAccount = (provider: 'openai' | 'anthropic', label: string) =>
		openCliAccounts().registry.add({ provider, label, kind: 'api-key', apiKey: `${label}-key` }).id
	const savedProviders = () => {
		const saved = readPreferences(home)
		return saved.status === 'ok' ? saved.prefs.providers : saved.status
	}
	const published = (screen: Screen) =>
		until(screen, () => closeOld.mock.calls.length === 1, 'Replacement not published')

	it('saves the model and not the account chosen for this session', async () => {
		const work = addAccount('openai', 'work')
		const screen = await openModels(work)
		await chooseNext(screen)
		await published(screen)
		expect(constructed[1]?.providers[0]).toEqual({
			id: 'openai',
			model: 'model-next',
			account: work,
		})
		// `--account` starts a chain of its own, so there is no fallback to keep here.
		expect(savedProviders()).toEqual([{ id: 'openai', model: 'model-next' }])
	})

	it('keeps the account the file names while this session is on another', async () => {
		const own = addAccount('openai', 'own')
		const work = addAccount('openai', 'work')
		writePreferences(
			{
				...original,
				providers: [{ id: 'openai', model: 'model-current', account: own }],
			},
			home,
		)
		const screen = await openModels(work)
		await chooseNext(screen)
		await published(screen)
		expect(constructed[1]?.providers[0]?.account).toBe(work)
		expect(savedProviders()).toEqual([{ id: 'openai', model: 'model-next', account: own }])
	})

	it('leaves the file as it was when the pick cannot start without this session’s account', async () => {
		withoutSignIn = ['anthropic']
		const work = addAccount('anthropic', 'work')
		const bytes = readFileSync(preferencesPath(home), 'utf8')
		const screen = await openModels(work)
		// Nothing is saved here, so nothing is promised for later.
		expect(screen.viewport().join('\n')).not.toContain('future launches')
		await chooseNext(screen)
		await published(screen)
		expect(constructed[1]?.providers[0]).toMatchObject({ id: 'anthropic', account: work })
		expect(readFileSync(preferencesPath(home), 'utf8')).toBe(bytes)
	})

	async function pickClaude() {
		const screen = await openModels()
		await press(screen, 'p')
		await until(
			screen,
			() => screen.viewport().join('\n').includes('Choose a provider'),
			'Provider menu missing',
		)
		await press(screen, '\x1b[B')
		await press(screen, '\x1b[B')
		await press(screen, '\r')
		await until(
			screen,
			() => screen.viewport().join('\n').includes('Next model'),
			'Claude models did not load',
		)
		expect(screen.viewport().join('\n')).toContain('this conversation and future launches')
		await press(screen, '\r')
		await published(screen)
	}

	it('names the account of a provider that only an account serves', async () => {
		withoutSignIn = ['anthropic']
		const work = addAccount('anthropic', 'work')
		writePreferences(
			{
				...original,
				providers: [
					{ id: 'openai', model: 'model-current' },
					{ id: 'anthropic', model: 'spare', account: work },
				],
			},
			home,
		)
		await pickClaude()
		expect(constructed[1]?.providers[0]).toMatchObject({ id: 'anthropic', account: work })
		expect(savedProviders()).toEqual(constructed[1]?.providers)
	})

	it('does not keep an account that has been removed', async () => {
		writePreferences(
			{
				...original,
				providers: [
					{ id: 'openai', model: 'model-current' },
					{ id: 'anthropic', model: 'spare', account: 'anthropic:gone' },
				],
			},
			home,
		)
		await pickClaude()
		expect(constructed[1]?.providers[0]?.id).toBe('anthropic')
		expect(constructed[1]?.providers[0]).not.toHaveProperty('account')
	})
})

describe('a model picked with `s` for one conversation', () => {
	const fallback = { id: 'deepseek', model: 'model-next' } as const

	/** The fallback runs this conversation: the chain the session holds no longer lists it. */
	async function holdTheFallback() {
		writePreferences(
			{ ...original, providers: [{ id: 'openai', model: 'model-current' }, fallback] },
			home,
		)
		const screen = await openModels()
		await press(screen, 'p')
		await until(
			screen,
			() => screen.viewport().join('\n').includes('Choose a provider'),
			'Provider menu missing',
		)
		await press(screen, '\x1b[B')
		await press(screen, '\r')
		await until(
			screen,
			() => screen.viewport().join('\n').includes('Next model'),
			'Fallback models did not load',
		)
		await press(screen, '\x1b[F')
		await press(screen, 's')
		await until(screen, () => closeOld.mock.calls.length === 1, 'The pick was not activated')
		expect(constructed[1]?.providers).toEqual([fallback])
		await press(screen, '\x1b')
		await press(screen, '\x1b')
		await until(
			screen,
			() => screen.viewport().join('\n').includes('Type a message'),
			'Composer did not return',
		)
		await press(screen, '/model')
		await press(screen, '\r')
		await until(
			screen,
			() => screen.viewport().join('\n').includes('p change provider'),
			'Models did not open again',
		)
		await press(screen, 'p')
		await until(
			screen,
			() => screen.viewport().join('\n').includes('Choose a provider'),
			'Provider menu did not open again',
		)
		return screen
	}

	const saved = () => {
		const read = readPreferences(home)
		return read.status === 'ok' ? read.prefs.providers : read.status
	}

	it('keeps the fallback it named when a later Enter pick is saved', async () => {
		const screen = await holdTheFallback()
		await press(screen, '\x1b[A')
		await press(screen, '\r')
		await until(
			screen,
			() => screen.viewport().join('\n').includes('Next model'),
			'Models did not load',
		)
		await press(screen, '\x1b[F')
		await press(screen, '\r')
		await until(
			screen,
			() => closeCandidate.mock.calls.length === 1,
			'The default was not activated',
		)
		expect(saved()).toEqual([{ id: 'openai', model: 'model-next' }, fallback])
	})

	it('saves a typed key’s provider over the defaults, not over the pick', async () => {
		const screen = await holdTheFallback()
		// OpenRouter, the second of those with no credential here.
		await press(screen, '5')
		await press(screen, '\r')
		await until(
			screen,
			() => screen.viewport().join('\n').includes('API key'),
			'Key entry did not open',
		)
		await press(screen, 'not-a-real-key-for-this-test')
		await press(screen, '\r')
		await until(
			screen,
			() => screen.scrollback().join('\n').includes('saved privately'),
			'The key was not saved',
		)
		expect(saved()).toEqual([{ id: 'openrouter' }, fallback])
	})
})
