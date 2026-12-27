/** The first computer-use step with no decision model: the app offers once to check this computer and set one up. */
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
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

const OLD = 'gpt-5.6-sol'
const NEXT = 'gpt-5.6-luna'
const GB = 1024 ** 3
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
const titles: unknown[][] = vi.hoisted(() => [])
const modes: unknown[] = vi.hoisted(() => [])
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
		setPermissionMode: async (mode) => {
			modes.push(mode)
		},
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
	setTitle: (...args: unknown[]) => titles.push(args),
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

let clock = Date.parse('2030-06-01T12:00:00Z')
/** A turn that uses the computer: the host reports a run before the turn ends. */
let usesComputer = false
/** Which conversation the computer-use run belongs to: the one on screen, or another (a Pal's). */
let runOwner: 'foreground' | 'other' = 'foreground'

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-cu-offer-'))
	writePreferences(original, home)
	constructed.length = 0
	sent.length = 0
	titles.length = 0
	modes.length = 0
	clock = Date.parse('2030-06-01T12:00:00Z')
	usesComputer = false
	runOwner = 'foreground'
	detected = keyOnly
	activeProviderId = 'anthropic'
	activate = async (model) => makeSession(model)
	sendOld = async function* () {
		if (usesComputer) {
			const session =
				runOwner === 'foreground'
					? String(constructed.at(-1)?.options.scope?.sessionId)
					: 'a-pal-conversation'
			constructed.at(-1)?.options.onComputerRunState?.(session, 'active')
			// Let the screen draw the working state, as a real turn does.
			await new Promise((resolve) => setImmediate(resolve))
			constructed.at(-1)?.options.onComputerRunState?.(session, 'idle')
			await new Promise((resolve) => setImmediate(resolve))
		}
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

const ollama = (models: unknown[] = []) =>
	(async (input: string | URL | Request) => {
		if (String(input) === 'http://127.0.0.1:11434/api/tags') {
			return new Response(JSON.stringify({ models }), { status: 200 })
		}
		throw new TypeError('connect ECONNREFUSED')
	}) as unknown as typeof fetch

interface LocalSeams {
	fetch?: typeof fetch
	run?: (c: string, a: readonly string[]) => Promise<string | undefined>
	machine?: Record<string, unknown>
}

const nvidia24: LocalSeams = {
	run: async (command: string) =>
		command === 'nvidia-smi' ? 'GeForce RTX 3090, 24576\n' : undefined,
	fetch: ollama(),
	machine: {
		platform: 'linux',
		arch: 'x64',
		wsl: false,
		totalMemory: () => 32 * GB,
		threads: () => 24,
		freeBytes: async () => 200 * GB,
	},
}

async function open(
	env: NodeJS.ProcessEnv = {},
	enabled?: boolean,
	local: LocalSeams = nvidia24,
	test?: Record<string, unknown>,
) {
	const screen = await renderToScreen(
		<App
			ctx={{
				cwd: '/workspace/namzu',
				version: '0.0.0-test',
				...(enabled === undefined ? {} : { readComputerUseOfferLocalDecision: () => enabled }),
			}}
			decisionSetup={{
				home,
				env,
				now: () => clock,
				local: local as never,
				...(test ? { test: test as never } : {}),
			}}
		/>,
		{ cols: 100, rows: 30 },
	)
	screens.push(screen)
	await shows(screen, 'Type a message')
	return screen
}
async function turn(screen: Screen, text = 'open the notes app') {
	await submit(screen, text)
}

const OFFER = 'Computer use can be quicker'
const cuFile = () => join(home, '.namzu', 'computer-use-decision-offer.json')
const pickFile = () => join(home, '.namzu', 'decision-offer.json')

it('makes no offer while computer use has not run', async () => {
	const screen = await open()
	await turn(screen)
	await shows(screen, 'Type a message')
	expect(screen.viewport().join('\n')).not.toContain(OFFER)
	expect(existsSync(cuFile())).toBe(false)
})

it("makes no offer for another conversation's computer use (a Pal's), only for the one on screen", async () => {
	usesComputer = true
	runOwner = 'other'
	const screen = await open()
	await turn(screen)
	await shows(screen, 'Type a message')
	expect(screen.viewport().join('\n')).not.toContain(OFFER)
	expect(existsSync(cuFile())).toBe(false)
})

it('offers once at the first computer-use step, after the turn, in plain words with three choices', async () => {
	usesComputer = true
	const screen = await open()
	await turn(screen)
	await shows(screen, OFFER)
	const text = screen.viewport().join('\n')
	expect(text).toContain('Not now')
	expect(text).toContain("Don't ask again")
	expect(text).toContain('Nothing is installed or downloaded without a second yes')
	// Once per session: another computer-use turn later asks nothing.
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await shows(screen, 'Type a message')
	clock += 25 * 60 * 60 * 1000
	await turn(screen)
	await shows(screen, 'Type a message')
	expect(screen.viewport().join('\n')).not.toContain(OFFER)
})

it("Don't ask again is never asked again, and keeps its own record apart from the model pick's", async () => {
	usesComputer = true
	const screen = await open()
	await turn(screen)
	await shows(screen, OFFER)
	await press(screen, '\x1b[B')
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await shows(screen, 'Type a message')
	expect(JSON.parse(readFileSync(cuFile(), 'utf8')).answer).toBe('never')
	expect(existsSync(pickFile())).toBe(false)
	// A new session a month later: nothing.
	await screen.unmount()
	screens.pop()
	clock += 30 * 24 * 60 * 60 * 1000
	const again = await open()
	await turn(again)
	await shows(again, 'Type a message')
	expect(again.viewport().join('\n')).not.toContain(OFFER)
})

it('Not now asks again only after a day, in a later session', async () => {
	usesComputer = true
	const screen = await open()
	await turn(screen)
	await shows(screen, OFFER)
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await shows(screen, 'Type a message')
	expect(JSON.parse(readFileSync(cuFile(), 'utf8')).answer).toBe('later')
	await screen.unmount()
	screens.pop()
	const soon = await open()
	await turn(soon)
	await shows(soon, 'Type a message')
	expect(soon.viewport().join('\n')).not.toContain(OFFER)
	await soon.unmount()
	screens.pop()
	clock += 25 * 60 * 60 * 1000
	const later = await open()
	await turn(later)
	await shows(later, OFFER)
})

it('Escape counts as Not now', async () => {
	usesComputer = true
	const screen = await open()
	await turn(screen)
	await shows(screen, OFFER)
	await press(screen, '\x1b')
	await shows(screen, 'Type a message')
	expect(JSON.parse(readFileSync(cuFile(), 'utf8')).answer).toBe('later')
	expect(existsSync(pickFile())).toBe(false)
})

it('a "Not now" given at a model pick does not mute the computer-use offer', async () => {
	usesComputer = true
	const fs = await import('node:fs')
	fs.mkdirSync(join(home, '.namzu'), { recursive: true })
	fs.writeFileSync(
		pickFile(),
		`${JSON.stringify({ answer: 'never', at: new Date(clock).toISOString() })}\n`,
	)
	const screen = await open()
	await turn(screen)
	await shows(screen, OFFER)
})

it('asks nothing with NAMZU_NO_DECISION=1, or when the setting is off', async () => {
	usesComputer = true
	const off = await open({ NAMZU_NO_DECISION: '1' })
	await turn(off)
	await shows(off, 'Type a message')
	expect(off.viewport().join('\n')).not.toContain(OFFER)
	const setting = await open({}, false)
	await turn(setting)
	await shows(setting, 'Type a message')
	expect(setting.viewport().join('\n')).not.toContain(OFFER)
	expect(existsSync(cuFile())).toBe(false)
})

it('only probes other Windows graphics cards after Yes to the computer check', async () => {
	usesComputer = true
	const run = vi.fn(async (_command: string) => undefined)
	const screen = await open({}, undefined, {
		...nvidia24,
		machine: { ...nvidia24.machine, platform: 'win32' },
		run,
	})
	await turn(screen)
	await shows(screen, OFFER)
	expect(run.mock.calls.map(([command]) => command)).not.toContain('powershell.exe')
	await press(screen, '\r')
	await shows(screen, 'This computer:')
	expect(run.mock.calls.map(([command]) => command)).toContain('powershell.exe')
})

it('Yes runs the machine check and goes into the "on this computer" list', async () => {
	usesComputer = true
	const screen = await open()
	await turn(screen)
	await shows(screen, OFFER)
	await press(screen, '\r')
	await shows(screen, 'This computer: GeForce RTX 3090, 24 GB')
	await shows(screen, '32 GB memory')
	await shows(screen, 'Which decision model on this computer?')
	await shows(screen, 'Found Ollama (127.0.0.1:11434).')
	await shows(screen, 'Kev 4B')
	// Nothing was recorded as "never" by saying yes.
	expect(existsSync(cuFile())).toBe(false)
	// Leaving the list is a Not now on the computer-use record, not on the model pick's.
	await press(screen, '\x1b')
	await shows(screen, 'Type a message')
	expect(JSON.parse(readFileSync(cuFile(), 'utf8')).answer).toBe('later')
	expect(existsSync(pickFile())).toBe(false)
})

it('Yes with no model server running says so, offers the API, and names the one step to get a server', async () => {
	usesComputer = true
	const screen = await open({}, undefined, {
		...nvidia24,
		fetch: (async () => {
			throw new TypeError('connect ECONNREFUSED')
		}) as unknown as typeof fetch,
	})
	await turn(screen)
	await shows(screen, OFFER)
	await press(screen, '\r')
	await shows(screen, 'No model server was found on this computer.')
	await shows(screen, 'install Ollama (ollama.com)')
	await shows(screen, 'Through an API instead')
})

it('Yes on a computer with too little disk suggests the API and offers no download', async () => {
	usesComputer = true
	const screen = await open({}, undefined, {
		...nvidia24,
		machine: { ...nvidia24.machine, freeBytes: async () => 2 * GB },
	})
	await turn(screen)
	await shows(screen, OFFER)
	await press(screen, '\r')
	await shows(screen, 'This computer: GeForce RTX 3090, 24 GB')
	await shows(screen, '2 GB free disk')
	await shows(screen, 'free disk space')
	await shows(screen, 'Through an API instead')
	expect(screen.viewport().join('\n')).not.toContain('Download Kev')
})

/** A later session: the screens are closed and a day has passed, so the offer is due again. */
async function nextDay() {
	for (const screen of screens.splice(0)) await screen.unmount()
	clock += 25 * 60 * 60 * 1000
}

const noServer: LocalSeams = {
	...nvidia24,
	fetch: (async () => {
		throw new TypeError('connect ECONNREFUSED')
	}) as unknown as typeof fetch,
}

it('"Set it up for me" is a choice only when no model server is found and the computer is big enough', async () => {
	usesComputer = true
	const bare = await open({}, undefined, noServer)
	await turn(bare)
	await shows(bare, OFFER)
	await shows(bare, 'Set it up for me')
	const order = bare.viewport().join('\n')
	expect(order.indexOf('Yes')).toBeLessThan(order.indexOf('Set it up for me'))
	expect(order.indexOf('Set it up for me')).toBeLessThan(order.indexOf('Not now'))
	await press(bare, '\x1b')
	await nextDay()
	// A server is found: the usual three choices.
	const found = await open()
	await turn(found)
	await shows(found, OFFER)
	expect(found.viewport().join('\n')).not.toContain('Set it up for me')
	await press(found, '\x1b')
	await nextDay()
	// Too little disk: nothing local, no button.
	const small = await open({}, undefined, {
		...noServer,
		machine: { ...nvidia24.machine, freeBytes: async () => 2 * GB },
	})
	await turn(small)
	await shows(small, OFFER)
	expect(small.viewport().join('\n')).not.toContain('Set it up for me')
	await press(small, '\x1b')
	await nextDay()
	// The person said Off for the decision model: no button.
	const fs = await import('node:fs')
	fs.mkdirSync(join(home, '.namzu'), { recursive: true })
	fs.writeFileSync(
		pickFile(),
		`${JSON.stringify({ answer: 'never', at: new Date(clock).toISOString() })}\n`,
	)
	const off = await open({}, undefined, noServer)
	await turn(off)
	await shows(off, OFFER)
	expect(off.viewport().join('\n')).not.toContain('Set it up for me')
})

it('choosing it opens a new titled conversation whose first message is the prepared one, and records later, never never', async () => {
	usesComputer = true
	const screen = await open({}, undefined, noServer)
	await turn(screen)
	await shows(screen, OFFER)
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await until(
		screen,
		() => sent.some((item) => JSON.stringify(item.messages).includes('Set up a small local model')),
		'The setup request was not sent',
	)
	const first = sent.find((item) =>
		JSON.stringify(item.messages).includes('Set up a small local model'),
	)
	const text = JSON.stringify(first?.messages)
	// A reader can set TUI_CAPTURE_DIR to keep the screen and the sent text of this step.
	if (process.env.TUI_CAPTURE_DIR) {
		const fs = await import('node:fs')
		fs.mkdirSync(process.env.TUI_CAPTURE_DIR, { recursive: true })
		fs.writeFileSync(join(process.env.TUI_CAPTURE_DIR, 'screen.txt'), screen.viewport().join('\n'))
		fs.writeFileSync(
			join(process.env.TUI_CAPTURE_DIR, 'sent-message.json'),
			JSON.stringify(first?.messages, null, 2),
		)
	}
	expect(text).toContain('ask me before every command that installs or changes something')
	expect(text).toContain('This computer: ')
	expect(text).toContain('GeForce RTX 3090, 24 GB')
	expect(text).toContain('kev:4b-q4_K_M')
	expect(text).not.toMatch(/\|\s*(ba)?sh\b/)
	// Titled, and the offer's record says later: failure or leaving never writes never.
	expect(titles.some((args) => args[2] === 'Set up the local decision model')).toBe(true)
	// Ask-first for this conversation, whatever the default is.
	expect(modes).toContain('prompt')
	expect(JSON.parse(readFileSync(cuFile(), 'utf8')).answer).toBe('later')
	expect(existsSync(pickFile())).toBe(false)
})

it('notices the model by the engine read alone, connects it and says one result line', async () => {
	usesComputer = true
	let models: unknown[] = []
	let up = false
	const answering = (async (input: string | URL | Request) => {
		const url = String(input)
		if (url === 'http://127.0.0.1:11434/api/tags' && up)
			return new Response(JSON.stringify({ models }), { status: 200 })
		if (url.endsWith('/v1/chat/completions') && up)
			return new Response(
				JSON.stringify({
					choices: [{ message: { role: 'assistant', content: '{"answer":"yes"}' } }],
				}),
				{ status: 200 },
			)
		// A server that is up and does not know the decision wire answers 404; one that is down refuses.
		if (up) return new Response('{}', { status: 404 })
		throw new TypeError('connect ECONNREFUSED')
	}) as unknown as typeof fetch
	const screen = await open({}, undefined, { ...noServer, fetch: answering }, { fetch: answering })
	await turn(screen)
	await shows(screen, OFFER)
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await until(screen, () => sent.length > 1, 'The second request was not sent')
	// Still nothing on a server: no line, nothing connected.
	await new Promise((resolve) => setTimeout(resolve, 3200))
	expect(existsSync(join(home, '.namzu', 'decision-connection.json'))).toBe(false)
	// The engine's read changes: Ollama is up and holds Kev 4B.
	models = [{ name: 'kev:4b-q4_K_M', size: 2.7e9 }]
	up = true
	// A chat-only server answers without probabilities: the uncalibrated line, said once.
	await shows(screen, 'It answers, but gives no probabilities')
	expect(existsSync(join(home, '.namzu', 'decision-connection.json'))).toBe(true)
}, 30_000)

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

it('with a ChatGPT plan signed in, asks about the plan: no machine check, no download', async () => {
	usesComputer = true
	detected = signedInPlan
	const screen = await open({}, undefined, nvidia24, quickPlan)
	await turn(screen)
	await shows(screen, PLAN_OFFER)
	const text = screen.viewport().join('\n')
	expect(text).toContain('Small calls, no extra key, no download.')
	// The row above the card may wrap the sentence.
	expect(text.replace(/\s+/g, ' ')).toContain(
		'Short excerpts of your conversations are sent to your ChatGPT plan to answer quick questions about them.',
	)
	expect(text).not.toContain(OFFER)
	expect(text).not.toContain('Looking for a model server')
	// Yes connects it: one confirm, no key asked, and it says how fast it answered.
	await press(screen, '\r')
	await shows(screen, 'Connected · answered in')
	const saved = JSON.parse(readFileSync(join(home, '.namzu', 'decision-connection.json'), 'utf8'))
	expect(saved).toEqual({ provider: 'subscription', route: 'codex' })
	expect(readFileSync(join(home, '.namzu', 'config.yaml'), 'utf8')).toContain('route: codex')
	expect(screen.viewport().join('\n')).toContain('memory only record')
})

it('keeps the local path for a person who wants it: "On this computer instead" runs the machine check', async () => {
	usesComputer = true
	detected = signedInPlan
	const run = vi.fn(async (_command: string) => undefined)
	const local = { ...nvidia24, machine: { ...nvidia24.machine, platform: 'win32' }, run }
	const screen = await open({}, undefined, local, quickPlan)
	await turn(screen)
	await shows(screen, PLAN_OFFER)
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await shows(screen, 'This computer:')
	expect(run.mock.calls.map(([command]) => command)).not.toContain('powershell.exe')
	expect(existsSync(join(home, '.namzu', 'decision-connection.json'))).toBe(false)
})

it('connects without asking when the chat already runs on that plan, with memory only recording', async () => {
	usesComputer = true
	detected = signedInPlan
	activeProviderId = 'codex'
	const screen = await open({}, undefined, nvidia24, quickPlan)
	await turn(screen)
	await shows(screen, 'Connected · answered in')
	expect(screen.viewport().join('\n')).not.toContain(PLAN_OFFER)
	const config = readFileSync(join(home, '.namzu', 'config.yaml'), 'utf8')
	expect(config).toMatch(/memory: shadow/)
	expect(config).toMatch(/pick: off/)
})

it('Not now on the plan offer is a plain answer: nothing is connected', async () => {
	usesComputer = true
	detected = signedInPlan
	const screen = await open({}, undefined, nvidia24, quickPlan)
	await turn(screen)
	await shows(screen, PLAN_OFFER)
	await press(screen, '\x1b[B')
	await press(screen, '\x1b[B')
	await press(screen, '\r')
	await shows(screen, 'Type a message')
	expect(JSON.parse(readFileSync(cuFile(), 'utf8')).answer).toBe('later')
	expect(existsSync(join(home, '.namzu', 'decision-connection.json'))).toBe(false)
})
