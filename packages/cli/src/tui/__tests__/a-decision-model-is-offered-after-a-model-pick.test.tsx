/** After a model pick, the app offers a decision model once, and connects one in a few fields. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Message } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	type DetectedProvider,
	PROVIDER_REGISTRY,
	type Preferences,
} from '../../integrations/providers/index.js'
import { writePreferences } from '../../integrations/providers/preferences.js'
import { fakeAgentSession } from '../__fixtures__/agent-session.js'
import type { AgentSession, AgentSessionOptions, SendOptions } from '../agent.js'
import { type Screen, renderToScreen } from './support/screen.js'

const GB = 1024 ** 3
/** A roomy Linux computer; a test that needs another says so. */
const MACHINE = {
	platform: 'linux',
	arch: 'x64',
	wsl: false,
	totalMemory: () => 32 * GB,
	threads: () => 8,
	freeBytes: async () => 200 * GB,
}
const OLD = 'gpt-5.6-sol'
const NEXT = 'gpt-5.6-luna'
const original: Preferences = {
	version: 3,
	providers: [{ id: 'codex', model: OLD }],
	subagents: { active: [] },
	allowCapabilityMismatch: true,
}
/** The fixture provider: usable, but not a signed-in subscription unless a test says so. */
const provider = (source: DetectedProvider['source']): readonly DetectedProvider[] => [
	{
		entry: PROVIDER_REGISTRY.codex,
		source,
		apiKey: 'fixture-token',
		codex: { accountId: 'fixture-account', origin: 'stored' },
		alternatives: [],
	},
]
const keyOnly = provider({ kind: 'env', envName: 'OPENAI_API_KEY' })
const signedInPlan = provider({ kind: 'stored', path: '/fixture/auth.json' })
let detected: readonly DetectedProvider[] = keyOnly
/** The provider the fixture chat session runs on. */
let activeProviderId = 'anthropic'
const constructed: Array<{ prefs: Preferences; options: AgentSessionOptions }> = []
const sent: Array<{ model: string; messages: readonly Message[]; options?: SendOptions }> = []
const closeOld = vi.fn(async () => {})
const closeCandidate = vi.fn(async () => {})
const screens: Screen[] = []
let home: string
let candidateLevels: AgentSession['reasoningEffortLevels']
let sendOld: AgentSession['send']
let activate: (model: string) => Promise<AgentSession>

function deferred<T>() {
	let resolve: (value: T) => void = () => {}
	const promise = new Promise<T>((r) => {
		resolve = r
	})
	return { promise, resolve }
}

function makeSession(model: string): AgentSession {
	return fakeAgentSession({
		providerSummary: 'Codex',
		providerId: activeProviderId,
		modelSummary: model,
		// The model listing carries no effort metadata. Only session construction
		// reveals this menu, which deliberately differs from the old session.
		reasoningEffortLevels: candidateLevels,
		close: model === OLD ? closeOld : closeCandidate,
		send: async function* (messages, options) {
			sent.push({ model, messages, options })
			if (model === OLD) yield* sendOld(messages, options)
			else yield { kind: 'done', stopReason: 'end_turn' }
		},
	})
}

vi.mock('../../integrations/trust/store.js', () => ({ isTrusted: () => true, trustDir: () => {} }))
vi.mock('../../integrations/updates.js', () => ({ checkUpdates: async () => [] }))
vi.mock('../../user-commands/store.js', () => ({ discoverUserCommands: () => [] }))
vi.mock('../../integrations/sessions/store.js', () => ({
	// The /resume and /abandon paths ask for the parked turn first; none here.
	activeConversationTurn: async () => undefined,
	openSessions: async () => ({ tenantId: '29b3a0cc-469e-4536-8e4d-ac3301a586a6' }),
	startConversation: async () => '535454a0-3284-474e-80c6-c0c73b5d8eb5',
	requireWritableConversation: async () => {},
	appendMessages: async () => {},
	replaceConversation: async () => {},
	listRecent: async () => [],
	loadConversation: async () => [],
}))
vi.mock('../../integrations/providers/index.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../../integrations/providers/index.js')>()
	return {
		...actual,
		writePreferences: (prefs: Preferences) => actual.writePreferences(prefs, home),
	}
})
vi.mock('../agent.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../agent.js')>()
	return {
		...actual,
		probeAgentSession: async () => ({ preferences: original, detected, needsRepickReason: null }),
		describeProviderModels: async () => ({
			kind: 'ok',
			models: [OLD, NEXT].map((id) => ({ id, name: id })),
		}),
		createAgentSession: async (
			prefs: Preferences,
			_detected: readonly DetectedProvider[],
			options: AgentSessionOptions,
		) => {
			constructed.push({ prefs, options })
			return constructed.length === 1 ? makeSession(OLD) : activate(prefs.providers[0]?.model ?? '')
		},
	}
})
const { App } = await import('../App.js')

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-decision-offer-'))
	writePreferences(original, home)
	constructed.length = 0
	sent.length = 0
	closeOld.mockClear()
	closeCandidate.mockClear()
	candidateLevels = undefined
	detected = keyOnly
	activeProviderId = 'anthropic'
	askedFor.length = 0
	clock = Date.parse('2030-06-01T12:00:00Z')
	activate = async (model) => makeSession(model)
	sendOld = async function* () {
		yield { kind: 'done', stopReason: 'end_turn' }
	}
})
afterEach(async () => {
	for (const screen of screens.splice(0)) await screen.unmount()
	removeTempDir(home)
})

// No wall-clock deadline: each pass settles the renderer's pending frame, and a screen that never
// gets there is caught by the test's own timeout, which prints the last frame.
async function until(screen: Screen, predicate: () => boolean, _message: string) {
	await screen.waitForRender()
	while (!predicate()) await screen.waitForRender()
}
async function shows(screen: Screen, text: string) {
	await until(screen, () => screen.viewport().join('\n').includes(text), `Missing ${text}`)
}
async function press(screen: Screen, input: string) {
	screen.press(input)
	await screen.waitForRender()
}
async function submit(screen: Screen, text: string) {
	await press(screen, text)
	await press(screen, '\r')
}
let clock = Date.parse('2030-06-01T12:00:00Z')
const askedFor: string[] = []
const fakeServer = (async (url: string, init?: RequestInit) => {
	if (url.includes('output_modalities=decisions')) {
		return new Response(
			JSON.stringify({
				data: [
					{
						id: 'typesafe/jev-1.14',
						name: 'Typesafe: JEV',
						pricing: { prompt: '0.000000042' },
						context_length: 32768,
					},
					{
						id: 'microsoft/microsoft-decision-1',
						name: 'Microsoft: Decision 1',
						pricing: { prompt: '0.000000042' },
						context_length: 1000000,
					},
					{
						id: 'parallel/decisions-fast:free',
						name: 'Parallel: Fast',
						pricing: { prompt: '0' },
						context_length: 8000,
					},
				],
			}),
		)
	}
	askedFor.push(`${url} ${new Headers(init?.headers).get('authorization') ?? 'no key'}`)
	return new Response(JSON.stringify({ answers: { q: { noul: 0.9 } } }))
}) as unknown as typeof fetch
async function open(
	cols = 100,
	ready = 'Type a message',
	env: NodeJS.ProcessEnv = {},
	local?: {
		fetch?: typeof fetch
		run?: (c: string, a: readonly string[]) => Promise<string | undefined>
		machine?: Record<string, unknown>
	},
	test?: Record<string, unknown>,
) {
	const screen = await renderToScreen(
		<App
			ctx={{ cwd: '/workspace/namzu', version: '0.0.0-test' }}
			decisionSetup={{
				home,
				env,
				now: () => clock,
				fetch: fakeServer,
				...(test ? { test: test as never } : {}),
				// Every fact about the computer is injected: nothing reads the host (memory, disk,
				// processor, WSL, lspci, nvidia-smi, PowerShell), so the result is the same everywhere.
				local: {
					run: async () => undefined,
					...local,
					machine: { ...MACHINE, ...local?.machine },
				} as never,
			}}
		/>,
		{ cols, rows: 30 },
	)
	screens.push(screen)
	await shows(screen, ready)
	return screen
}
async function pickModel(screen: Screen, model: string, nth: number) {
	await submit(screen, '/model')
	await shows(screen, 'Choose a model')
	await shows(screen, NEXT)
	await press(screen, model === NEXT ? '\x1b[F' : '\x1b[H')
	await press(screen, '\r')
	await until(screen, () => constructed.length === nth, 'Replacement construction did not start')
}
const OFFER = 'make Namzu'
const offerFile = () => join(home, '.namzu', 'decision-offer.json')

it('makes no offer until a model is picked', async () => {
	const screen = await open()
	expect(screen.viewport().join('\n')).not.toContain(OFFER)
	expect(existsSync(offerFile())).toBe(false)
})

it('offers a decision model after a model pick, and Dont ask again is never asked again', async () => {
	const screen = await open()
	await pickModel(screen, NEXT, 2)
	await shows(screen, OFFER)
	const text = screen.viewport().join('\n')
	expect(text).toContain('Not now')
	expect(text).toContain("Don't ask again")
	await press(screen, '\x1b[B')
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await shows(screen, 'Type a message')
	expect(JSON.parse(readFileSync(offerFile(), 'utf8')).answer).toBe('never')
	// A later pick, days later: nothing.
	clock += 30 * 24 * 60 * 60 * 1000
	await pickModel(screen, OLD, 3)
	await shows(screen, 'Type a message')
	expect(screen.viewport().join('\n')).not.toContain(OFFER)
})

it('Not now asks again only after a day', async () => {
	const screen = await open()
	await pickModel(screen, NEXT, 2)
	await shows(screen, OFFER)
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await shows(screen, 'Type a message')
	expect(JSON.parse(readFileSync(offerFile(), 'utf8')).answer).toBe('later')
	await pickModel(screen, OLD, 3)
	await shows(screen, 'Type a message')
	expect(screen.viewport().join('\n')).not.toContain(OFFER)
	clock += 25 * 60 * 60 * 1000
	await pickModel(screen, NEXT, 4)
	await shows(screen, OFFER)
})

it('connects my own server in three fields, keeps the key out of the config, and reports Connected', async () => {
	const screen = await open()
	await pickModel(screen, NEXT, 2)
	await shows(screen, OFFER)
	await press(screen, '\r')
	await shows(screen, 'On this computer')
	await press(screen, '\r')
	await shows(screen, 'My own server (HTTP)')
	await press(screen, '\x1b[B')
	await press(screen, '\x1b[B')
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await shows(screen, 'Server address')
	await submit(screen, 'http://127.0.0.1:8080/decide')
	await shows(screen, 'Key (optional)')
	await submit(screen, 'SECRET-SERVER-KEY-0123456789')
	await shows(screen, 'Model name (optional)')
	await press(screen, '\r')
	await shows(screen, 'Connected · ')
	await shows(screen, 'notify, skill and pick are on')
	expect(askedFor).toEqual(['http://127.0.0.1:8080/decide Bearer SECRET-SERVER-KEY-0123456789'])
	const config = readFileSync(join(home, '.namzu', 'config.yaml'), 'utf8')
	expect(config).toContain('http://127.0.0.1:8080/decide')
	expect(config).not.toContain('SECRET-SERVER-KEY')
	expect(readFileSync(join(home, '.namzu', 'api-keys.json'), 'utf8')).toContain('SECRET-SERVER-KEY')
	expect(screen.viewport().join('\n')).not.toContain('SECRET-SERVER-KEY')
	// It is answered: no more offers.
	await pickModel(screen, OLD, 3)
	await shows(screen, 'Type a message')
	expect(screen.viewport().join('\n')).not.toContain(OFFER)
})

it('connects OpenRouter first: reuses the key, lists the models, starts on Microsoft Decision 1, reports Connected', async () => {
	const screen = await open(100, 'Type a message', {
		OPENROUTER_API_KEY: 'sk-or-FIXTURE-0123456789',
	})
	await pickModel(screen, NEXT, 2)
	await shows(screen, OFFER)
	await press(screen, '\r')
	await shows(screen, 'Where should the decision model run?')
	await press(screen, '\r')
	await shows(screen, 'OpenRouter')
	await press(screen, '\r')
	await shows(screen, 'Using your OpenRouter key from OPENROUTER_API_KEY.')
	await shows(screen, 'Which OpenRouter decision model?')
	await shows(screen, 'Microsoft: Decision 1')
	await shows(screen, 'free')
	await press(screen, '\r')
	await shows(screen, 'Connected · ')
	expect(askedFor.at(-1)).toBe(
		'https://openrouter.ai/api/v1/systemone Bearer sk-or-FIXTURE-0123456789',
	)
	const config = readFileSync(join(home, '.namzu', 'config.yaml'), 'utf8')
	expect(config).toContain('model: microsoft/microsoft-decision-1')
	expect(config).not.toContain('sk-or-FIXTURE')
	expect(screen.viewport().join('\n')).not.toContain('sk-or-FIXTURE')
})

it('shows one line of decision status in /status', async () => {
	const screen = await open()
	await submit(screen, '/status')
	await shows(screen, 'Decision')
	expect(screen.viewport().join('\n')).toContain('Not connected')
})

function chooseConnectAtStart(answer?: 'later' | 'never', at = clock) {
	mkdirSync(join(home, '.namzu'), { recursive: true })
	writeFileSync(join(home, '.namzu', 'config.yaml'), 'decision: true\n')
	if (answer) {
		writeFileSync(offerFile(), `${JSON.stringify({ answer, at: new Date(at).toISOString() })}\n`)
	}
}

it('opens the connect picker at start for decision: true, and leaving it counts as Not now', async () => {
	chooseConnectAtStart()
	const screen = await open(100, 'Where should the decision model run?')
	await press(screen, '\x1b')
	await shows(screen, 'Type a message')
	expect(JSON.parse(readFileSync(offerFile(), 'utf8')).answer).toBe('later')
})

it('does not open the connect picker at start after Not now within a day, or after never', async () => {
	chooseConnectAtStart('later', clock - 60 * 60 * 1000)
	const soon = await open()
	expect(soon.viewport().join('\n')).not.toContain('Where should the decision model run?')
	chooseConnectAtStart('never', clock - 400 * 24 * 60 * 60 * 1000)
	const never = await open()
	expect(never.viewport().join('\n')).not.toContain('Where should the decision model run?')
})

// --- on this computer ------------------------------------------------------------------

const asked: string[] = []
/** A fake Ollama on 127.0.0.1: what it holds, and what a pull does. */
function fakeOllama(installed: readonly string[], pullOk = true): typeof fetch {
	return (async (input: string | URL | Request, init?: RequestInit) => {
		const url = String(input)
		asked.push(`${init?.method ?? 'GET'} ${url}`)
		if (url === 'http://127.0.0.1:11434/api/tags') {
			return new Response(JSON.stringify({ models: installed.map((name) => ({ name, size: 1 })) }))
		}
		if (url === 'http://127.0.0.1:11434/api/pull') {
			const lines = pullOk
				? [
						{ status: 'pulling abc', total: 2_700_000_000, completed: 0 },
						{ status: 'pulling abc', total: 2_700_000_000, completed: 1_400_000_000 },
						{ status: 'success' },
					]
				: [{ error: 'disk full' }]
			return new Response(lines.map((l) => JSON.stringify(l)).join('\n'))
		}
		throw new TypeError('connect ECONNREFUSED')
	}) as unknown as typeof fetch
}
const gpu = (mib: string | undefined) => async (command: string) =>
	command === 'nvidia-smi' ? mib : undefined
const savedConnection = () =>
	JSON.parse(readFileSync(join(home, '.namzu', 'decision-connection.json'), 'utf8'))

async function chooseComputer(screen: Screen) {
	await pickModel(screen, NEXT, 2)
	await shows(screen, OFFER)
	await press(screen, '\r')
	await shows(screen, 'Where should the decision model run?')
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await shows(screen, 'Which decision model on this computer?')
}

it('On this computer: connects a recommended model that is already installed, without a download', async () => {
	asked.length = 0
	askedFor.length = 0
	const screen = await open(
		110,
		'Type a message',
		{},
		{
			fetch: fakeOllama(['kev:4b-q4_K_M']),
			run: gpu('24576\n'),
		},
	)
	await chooseComputer(screen)
	await shows(screen, 'Kev 4B · installed')
	await press(screen, '\r')
	await shows(screen, 'Connected · ')
	await shows(screen, 'nothing leaves it')
	expect(savedConnection()).toEqual({
		provider: 'local',
		url: 'http://127.0.0.1:11434',
		model: 'kev:4b-q4_K_M',
	})
	expect(asked.some((a) => a.includes('/api/pull'))).toBe(false)
	expect(askedFor.every((a) => a.startsWith('http://127.0.0.1:11434/v1/systemone'))).toBe(true)
	const config = readFileSync(join(home, '.namzu', 'config.yaml'), 'utf8')
	expect(config).toContain('provider: local')
	expect(config).toContain('model: kev:4b-q4_K_M')
	await submit(screen, '/status')
	await shows(screen, 'On this computer: kev:4b-q4_K_M (Ollama)')
})

it('On this computer: downloads only after a Yes, then connects it', async () => {
	asked.length = 0
	const screen = await open(
		110,
		'Type a message',
		{},
		{
			fetch: fakeOllama([]),
			run: gpu('8192\n'),
		},
	)
	await chooseComputer(screen)
	await shows(screen, 'Download Kev 4B')
	await press(screen, '\r')
	await shows(screen, 'Download kev:4b-q4_K_M?')
	await shows(screen, 'about 2.7 GB')
	expect(asked.some((a) => a.includes('/api/pull'))).toBe(false)
	await press(screen, '\r')
	await shows(screen, 'Downloading kev:4b-q4_K_M (2.7 GB)')
	await shows(screen, 'Connected · ')
	expect(asked.filter((a) => a.includes('/api/pull'))).toHaveLength(1)
	expect(savedConnection().model).toBe('kev:4b-q4_K_M')
})

it('On this computer: a No to the download pulls nothing and goes back to the list', async () => {
	asked.length = 0
	const screen = await open(
		110,
		'Type a message',
		{},
		{
			fetch: fakeOllama([]),
			run: gpu('8192\n'),
		},
	)
	await chooseComputer(screen)
	await press(screen, '\r')
	await shows(screen, 'Download kev:4b-q4_K_M?')
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await shows(screen, 'Which decision model on this computer?')
	expect(asked.some((a) => a.includes('/api/pull'))).toBe(false)
	expect(existsSync(join(home, '.namzu', 'decision-connection.json'))).toBe(false)
})

it('On this computer: a failed download says why and saves nothing', async () => {
	const screen = await open(
		110,
		'Type a message',
		{},
		{
			fetch: fakeOllama([], false),
			run: gpu('8192\n'),
		},
	)
	await chooseComputer(screen)
	await press(screen, '\r')
	await press(screen, '\r')
	await shows(screen, 'The download failed: disk full. Nothing was saved.')
	expect(existsSync(join(home, '.namzu', 'decision-connection.json'))).toBe(false)
})

it('On this computer with no graphics card: says so and puts the API first', async () => {
	const screen = await open(
		110,
		'Type a message',
		{},
		{ fetch: fakeOllama([]), run: gpu(undefined) },
	)
	await chooseComputer(screen)
	await shows(screen, 'only the click choice gets faster')
	await shows(screen, 'Through an API instead')
	await press(screen, '\r')
	await shows(screen, 'My own server (HTTP)')
})

it('On a hosted runner (15.6 GB memory, no card): the documented outcome, whatever the host is', async () => {
	const screen = await open(
		110,
		'Type a message',
		{},
		{
			fetch: fakeOllama([]),
			run: gpu(undefined),
			machine: { totalMemory: () => 15.6 * GB, threads: () => 4, freeBytes: async () => 80 * GB },
		},
	)
	await chooseComputer(screen)
	// 15.6 GB rounds to 16, the least a processor-only model needs.
	await shows(screen, 'only the click choice gets faster')
	await shows(screen, 'Through an API instead')
})

it('Off: saves nothing and is not asked again', async () => {
	const screen = await open()
	await pickModel(screen, NEXT, 2)
	await shows(screen, OFFER)
	await press(screen, '\r')
	await shows(screen, 'Where should the decision model run?')
	await press(screen, '\x1b[B')
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await shows(screen, 'The decision model is off.')
	expect(existsSync(join(home, '.namzu', 'decision-connection.json'))).toBe(false)
	expect(JSON.parse(readFileSync(offerFile(), 'utf8')).answer).toBe('never')
})

const PLAN_OFFER = 'Use your ChatGPT plan for quick decisions?'
const quickPlan = {
	subscriptionRoute: {
		status: () => ({ state: 'ready', calls: 0 }) as const,
		warm: async () => true,
		complete: async () => ({
			text: JSON.stringify({ answers: { q1: { answer: 'yes', confidence: 'high' } } }),
		}),
	},
}
const brokenPlan = {
	subscriptionRoute: {
		status: () => ({ state: 'ready', calls: 0 }) as const,
		warm: async () => false,
		complete: async (): Promise<never> => {
			throw Object.assign(new Error('raw provider text acct_999'), { status: 500 })
		},
	},
}

it('after a model pick with a ChatGPT plan signed in, asks about the plan and connects it on Yes', async () => {
	detected = signedInPlan
	const screen = await open(100, 'Type a message', {}, undefined, quickPlan)
	await pickModel(screen, NEXT, 2)
	await shows(screen, PLAN_OFFER)
	expect(screen.viewport().join('\n')).not.toContain(OFFER)
	await press(screen, '\r')
	await shows(screen, 'Connected · answered in')
	expect(
		JSON.parse(readFileSync(join(home, '.namzu', 'decision-connection.json'), 'utf8')),
	).toEqual({
		provider: 'subscription',
		route: 'codex',
	})
	await submit(screen, '/status')
	await shows(screen, 'Decision model: your ChatGPT plan')
})

it('connects without asking when the chat already runs on the plan, memory only recording', async () => {
	detected = signedInPlan
	activeProviderId = 'codex'
	const screen = await open(100, 'Type a message', {}, undefined, quickPlan)
	await pickModel(screen, NEXT, 2)
	await shows(screen, 'Connected · answered in')
	expect(screen.viewport().join('\n')).not.toContain(PLAN_OFFER)
	expect(readFileSync(join(home, '.namzu', 'config.yaml'), 'utf8')).toMatch(/memory: shadow/)
})

it('says what is sent before the first call when it connects without asking', async () => {
	detected = signedInPlan
	activeProviderId = 'codex'
	const screen = await open(100, 'Type a message', {}, undefined, quickPlan)
	await pickModel(screen, NEXT, 2)
	await shows(screen, 'Connected · answered in')
	const text = screen.viewport().join('\n')
	const said = text.indexOf(
		'Short excerpts of your conversations are sent to your ChatGPT plan to answer quick',
	)
	expect(said).toBeGreaterThan(-1)
	expect(said).toBeLessThan(text.indexOf('Connected · answered in'))
	// Said once, not again after the connection.
	expect(text.split('Short excerpts of your conversations are sent').length).toBe(2)
})

it('saves nothing when the plan does not answer the test, and shows no raw provider text', async () => {
	detected = signedInPlan
	activeProviderId = 'codex'
	const screen = await open(100, 'Type a message', {}, undefined, brokenPlan)
	await pickModel(screen, NEXT, 2)
	await shows(screen, 'Not connected')
	const text = screen.viewport().join('\n')
	expect(text).not.toContain('acct_999')
	expect(text).not.toContain('raw provider text')
	const config = join(home, '.namzu', 'config.yaml')
	expect(existsSync(config) ? readFileSync(config, 'utf8') : '').not.toMatch(/subscription/)
})

it('the place choice lists "Through your ChatGPT plan" first only when it is signed in', async () => {
	chooseConnectAtStart()
	const without = await open(100, 'Where should the decision model run?')
	expect(without.viewport().join('\n')).not.toContain('Through your ChatGPT plan')
	await press(without, '\x1b')
	await without.unmount()
	screens.pop()
	rmSync(offerFile(), { force: true })
	detected = signedInPlan
	const withPlan = await open(100, 'Where should the decision model run?', {}, undefined, quickPlan)
	const text = withPlan.viewport().join('\n')
	expect(text.indexOf('Through your ChatGPT plan')).toBeGreaterThan(-1)
	expect(text.indexOf('Through your ChatGPT plan')).toBeLessThan(text.indexOf('Through an API'))
	await press(withPlan, '\r')
	await shows(withPlan, 'Connected · answered in')
})
