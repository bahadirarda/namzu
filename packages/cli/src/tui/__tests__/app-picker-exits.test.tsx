/**
 * How you leave the provider picker.
 *
 * The picker has two entry points — first run, and `/model` from a working
 * session — and used to have one exit for both, plus no exit key at all.
 *
 * Both defects are the same missing idea: leaving the picker returns you to
 * whatever was there before it. From `/model` that is the session you already
 * had; on first run there is nothing behind it, so leaving the picker is
 * leaving the program.
 *
 * Two worlds are needed, so both are built here with a switchable probe rather
 * than in two files: `withSession` decides whether `probeAgentSession` returns
 * preferences (a session comes up, `/model` reopens the picker) or none (first
 * run, the picker is the first screen).
 *
 * Not a terminal. This drives Ink's own stdin, so it establishes which branch
 * ran and what it decided — not that a real tty delivers Ctrl+C as this harness
 * does. That Ink is launched with `exitOnCtrlC: false` is why the app has to
 * answer the key itself, and that half is `tui/index.tsx`, not here.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteUserConfigValue, userConfigPath } from '../../config/user-config.js'

import { render } from 'ink-testing-library'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { MarkdownMemoryStore, type Message } from '@namzu/sdk'
import {
	type DetectedProvider,
	PROVIDER_REGISTRY,
	type Preferences,
	VENDOR_NAMES,
} from '../../integrations/providers/index.js'
import type { RecentConversation } from '../../integrations/sessions/store.js'
import {
	deleteManagedMemory,
	deleteMemories,
	deleteRecordedMemories,
	loadManagedMemories,
	readMemoryBody,
} from '../../memory/manage.js'
import * as memoryStore from '../../memory/store.js'
import * as userCommandStore from '../../user-commands/store.js'

import { genericPresenter } from '../__fixtures__/generic-presenter.js'
import type { AgentEvent, AgentSession, SendOptions } from '../agent.js'
import type { TuiExitSummary } from '../exit-summary.js'
import { StartupRefusal } from '../plain-failure.js'
import type { TuiContext } from '../types.js'
import { type Screen, renderToScreen } from './support/screen.js'

const PREFS: Preferences = {
	version: 3,
	providers: [{ id: 'openai' }],
	subagents: { active: [] },
}

/** Whether the probe finds a saved provider (so a session comes up). */
let withSession = true
let emptyDetection = false
let exited = false
/** What the provider lists when `/model` asks for its models. */
let listedModels: { id: string; name: string }[] = []
/** Holds the model lists back until it resolves; `false` from it makes them unreadable. */
let listing: Promise<boolean> | undefined
let probeCalls = 0
let startConversationCalls = 0
const archivedConversationIds: string[] = []
const restoredConversationIds: string[] = []
let archivedRows: RecentConversation[] = []
let archivedListCalls = 0
let failRestoredLoad = false
let detectedProviders: readonly DetectedProvider[]
let writePrefs = vi.fn()
type ProviderIntegrations = typeof import('../../integrations/providers/index.js')
let beginLogin: ProviderIntegrations['beginSubscriptionLogin'] = async () => {
	throw new Error('sign-in was not arranged by this test')
}
let beginCodexLogin: ProviderIntegrations['beginCodexDeviceLogin'] = async () => {
	throw new Error('Codex sign-in was not arranged by this test')
}
let createSession: typeof import('../agent.js').createAgentSession

const DETECTED = [
	{
		entry: {
			id: 'openai',
			label: 'A Provider',
			// The picker names a row after its VENDOR, so this fixture names one —
			// a literal that omits it renders no row at all, which is the same
			// lesson `constructible` taught this file one field earlier.
			vendor: 'openai',
			defaultModel: 'a-default-model',
			requiresApiKey: true,
			envVars: ['A_KEY'],
			constructible: true,
		},
		source: { kind: 'env', envName: 'A_KEY' },
		apiKey: 'not-a-real-key',
		alternatives: [],
	} as unknown as DetectedProvider,
]

const DETECTED_B = {
	entry: {
		id: 'deepseek',
		label: 'B Provider',
		vendor: 'deepseek',
		defaultModel: 'b-default-model',
		requiresApiKey: true,
		envVars: ['B_KEY'],
		constructible: true,
	},
	source: { kind: 'env', envName: 'B_KEY' },
	apiKey: 'also-not-a-real-key',
	alternatives: [],
} as unknown as DetectedProvider

const CLAUDE_DEVICE: DetectedProvider = {
	entry: PROVIDER_REGISTRY['anthropic'],
	source: { kind: 'claude-file', path: '/device/.claude/.credentials.json' },
	apiKey: 'claude-device-token',
	alternatives: [],
}

const CODEX_DEVICE: DetectedProvider = {
	entry: PROVIDER_REGISTRY.codex,
	source: { kind: 'codex-file', path: '/device/.codex/auth.json' },
	apiKey: 'codex-device-token',
	codex: {
		accountId: 'account-1',
		origin: 'codex-file',
	},
	alternatives: [],
}

/** The session whose connect row is told apart by name: its model is named after the provider. */
const NAMED_BY_PROVIDER = new Set(['b-session'])

function sessionFixture(providerSummary = 'a-provider', close = vi.fn()): AgentSession {
	return {
		hasProvider: true,
		sandbox: { unconfined: true, enforced: [], required: [] },
		compact: async () => null,
		providerSummary,
		modelSummary: NAMED_BY_PROVIDER.has(providerSummary) ? `${providerSummary}-model` : 'a-model',
		toolNames: () => [],
		presenter: genericPresenter,
		errorHint: null,
		errorKind: null,
		instructionFiles: [],
		skippedInstructionFiles: [],
		mcpConnected: [],
		mcpFailed: [],
		agentIds: [],
		configNotices: [],
		// The TUI never resumes a durable turn; a stub that answered would
		// make a resume look reachable from here.
		resumeDurable: async () => {
			throw new Error('not used by the TUI')
		},
		resumePaused: () => {
			throw new Error('resumePaused is not part of this test')
		},
		close,
		promptExemptTools: () => [],
		send: async function* (): AsyncIterable<AgentEvent> {
			yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
		},
	}
}

vi.mock('../../integrations/trust/store.js', () => ({
	isTrusted: () => true,
	trustDir: () => {},
}))
vi.mock('../../integrations/updates.js', () => ({
	checkUpdates: async () => [],
}))
vi.mock('../../integrations/sessions/store.js', async (importOriginal) => ({
	// The resume list asks which time a row is ordered by and shows; the real answer.
	orderedAt: (await importOriginal<typeof import('../../integrations/sessions/store.js')>())
		.orderedAt,
	// The /resume and /abandon paths ask for the parked turn first; none here.
	activeConversationTurn: async () => undefined,
	openSessions: async () => ({ tenantId: 't', index: { syncPending: false } }),
	startConversation: async () => {
		startConversationCalls += 1
		return 'conv'
	},
	archiveConversation: async (_sessions: unknown, sessionId: string) => {
		archivedConversationIds.push(sessionId)
	},
	unarchiveConversation: async (_sessions: unknown, sessionId: string) => {
		restoredConversationIds.push(sessionId)
	},
	requireWritableConversation: async () => {},
	appendMessages: async () => {},
	listRecent: async () => [],
	// A folder with nothing of its own looks at the other folders before saying so.
	listOtherFolders: async () => [],
	listArchived: async () => {
		archivedListCalls += 1
		return archivedRows
	},
	loadConversation: async () => {
		if (failRestoredLoad) throw new Error('history read failed')
		return []
	},
}))
vi.mock('../../user-commands/store.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../user-commands/store.js')>()),
	discoverUserCommands: () => [],
}))

vi.mock('../../integrations/providers/index.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../../integrations/providers/index.js')>()
	return {
		...actual,
		writePreferences: (...args: Parameters<typeof actual.writePreferences>) => writePrefs(...args),
		beginSubscriptionLogin: (
			...args: Parameters<typeof actual.beginSubscriptionLogin>
		): ReturnType<typeof actual.beginSubscriptionLogin> => beginLogin(...args),
		beginCodexDeviceLogin: (
			...args: Parameters<typeof actual.beginCodexDeviceLogin>
		): ReturnType<typeof actual.beginCodexDeviceLogin> => beginCodexLogin(...args),
	}
})

vi.mock('../open-browser.js', () => ({ openInBrowser: () => true }))

vi.mock('../agent.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../agent.js')>()
	return {
		...actual,
		probeAgentSession: async () => {
			probeCalls += 1
			return {
				preferences: withSession ? PREFS : null,
				needsRepickReason: null,
				detected: emptyDetection ? [] : detectedProviders,
			}
		},
		describeProviderModels: async () =>
			(await listing) === false
				? { kind: 'unavailable' as const, reason: 'no answer' }
				: { kind: 'ok' as const, models: listedModels },
		verifyCredential: async () => ({ kind: 'verified' as const }),
		createAgentSession: (...args: Parameters<typeof createSession>) => createSession(...args),
	}
})

vi.mock('ink', async (importOriginal) => {
	const actual = await importOriginal<typeof import('ink')>()
	return {
		...actual,
		useApp: () => ({
			exit: () => {
				exited = true
			},
		}),
	}
})

const { App } = await import('../App.js')

/**
 * A SHORT cwd, deliberately, and the reason is a defect this file does not fix.
 *
 * `StatusBar` renders as one `<Text wrap="truncate-end">` with the working
 * directory first, so a deep path or a narrow terminal pushes the hint off the
 * end — and the hint is the only place the keys are advertised. Under this
 * repo's own worktree path the whole hint disappears.
 *
 * So the two hint assertions below establish that the right hint is BUILT, not
 * that an operator can see it. Those are different claims and the second one is
 * currently false on a long path; it is filed separately rather than smuggled
 * in here, because fixing it means deciding what the footer drops first.
 */
const ctx: TuiContext = { cwd: '/w', version: '0.0.0-test' }
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms))
const mounted: { unmount: () => void }[] = []
const mountedScreens: Screen[] = []

function deferred<T>() {
	let resolve: (value: T) => void = () => {}
	const promise = new Promise<T>((done) => {
		resolve = done
	})
	return { promise, resolve }
}

/**
 * Wait for the app to ask Ink to exit, or give up.
 *
 * Polling, not a fixed sleep, and the reason showed up while mutation-checking
 * rather than in the green run. A bare `\x1B` is held briefly by the input
 * parser to see whether an escape sequence follows; under load that outlasts a
 * fixed wait, the assertion fails, and the exit then lands DURING THE NEXT TEST
 * — which shares this flag and passes for a reason that has nothing to do with
 * what it asserts. A test made green by its predecessor's late keystroke is
 * worse than a failing one.
 */
async function exitedWithin(timeoutMs?: number): Promise<void> {
	await vi.waitFor(() => expect(exited, 'the app did not exit').toBe(true), timeoutMs)
}

async function frameShows(
	lastFrame: () => string | undefined,
	text: string,
	timeoutMs?: number,
): Promise<void> {
	await vi.waitFor(() => expect(lastFrame()).toContain(text), timeoutMs)
}

beforeEach(() => {
	exited = false
	listedModels = []
	listing = undefined
	withSession = true
	emptyDetection = false
	probeCalls = 0
	startConversationCalls = 0
	archivedConversationIds.length = 0
	restoredConversationIds.length = 0
	archivedRows = []
	archivedListCalls = 0
	failRestoredLoad = false
	detectedProviders = DETECTED
	writePrefs = vi.fn()
	createSession = async (prefs) => sessionFixture(`${prefs.providers[0]?.id ?? 'none'}-provider`)
	beginLogin = async () => {
		throw new Error('sign-in was not arranged by this test')
	}
	beginCodexLogin = async () => {
		throw new Error('Codex sign-in was not arranged by this test')
	}
})

afterEach(async () => {
	// Several cases finish on the same tick that an async iterator publishes its
	// terminal frame. Let Ink commit that owned update before disposing Yoga's
	// tree; tearing the renderer down mid-commit makes later tests inherit a
	// closed WASM node even though the App operation itself already settled.
	await tick(80)
	for (const screen of mountedScreens) await screen.unmount()
	mountedScreens.length = 0
	for (const h of mounted) h.unmount()
	mounted.length = 0
	await tick()
	vi.restoreAllMocks()
})

async function screenShows(screen: Screen, text: string): Promise<void> {
	await vi.waitFor(async () => {
		await screen.waitForRender()
		expect(screen.viewport().join('\n')).toContain(text)
	})
}

async function screenMatchCount(
	screen: Screen,
	pattern: RegExp,
	count: number,
	attempts = 100,
): Promise<void> {
	for (
		let i = 0;
		i < attempts && (screen.scrollback().join('\n').match(pattern)?.length ?? 0) !== count;
		i++
	) {
		await screen.waitForRender()
	}
	expect(screen.scrollback().join('\n').match(pattern)).toHaveLength(count)
}

describe('trusted runtime config reaches hydration', () => {
	it('passes plugin and interactive desktop authority into the real createAgentSession hop', async () => {
		let seen: Parameters<typeof createSession>[2]
		createSession = async (_prefs, _detected, options) => {
			seen = options
			return sessionFixture()
		}
		const harness = render(
			<App
				ctx={{
					...ctx,
					computerUse: { enabled: true, deniedApps: ['Banking'] },
					plugins: {
						enabled: true,
						allowedScopes: ['project'],
						hookTimeoutMs: 321,
					},
					// What the launch's resolver decided from the same saved settings.
					sessionOptions: {
						plugins: {
							enabled: true,
							allowedScopes: ['project'],
							hookTimeoutMs: 321,
						},
					},
				}}
			/>,
		)
		mounted.push(harness)
		await vi.waitFor(() => expect(seen).toBeDefined())

		expect(seen).toEqual(
			expect.objectContaining({
				cwd: '/w',
				enableComputerUse: true,
				deniedComputerApps: ['Banking'],
				plugins: {
					enabled: true,
					allowedScopes: ['project'],
					hookTimeoutMs: 321,
				},
			}),
		)
	})

	it('offers the computer tools with a switch that is off until computer use is turned on', async () => {
		let seen: Parameters<typeof createSession>[2]
		createSession = async (_prefs, _detected, options) => {
			seen = options
			return sessionFixture()
		}
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await vi.waitFor(() => expect(seen).toBeDefined())

		expect(seen?.enableComputerUse).toBe(true)
		expect(seen?.computerUseSwitch?.()).toBe(false)
		expect(seen).not.toHaveProperty('deniedComputerApps')
	})
})

/** A ready session, then `/model` to open the picker over the top of it. */
async function providerPickerFromModelCommand() {
	withSession = true
	const harness = render(<App ctx={ctx} />)
	mounted.push(harness)
	await frameShows(harness.lastFrame, 'Type a message')
	// `frameShows` returns on the render that first shows the composer, which
	// can be the same tick its input handler is being registered on. Writing
	// immediately loses the keystrokes, so let the mount settle.
	await tick(80)
	harness.stdin.write('/model')
	await tick(60)
	harness.stdin.write('\r')
	await frameShows(harness.lastFrame, 'Choose a model')
	harness.stdin.write('p')
	await frameShows(harness.lastFrame, 'Choose a provider')
	expect(harness.lastFrame(), 'the picker never opened').toContain('Choose a provider')
	await tick(60)
	return harness
}

async function submit(
	harness: { stdin: { write: (value: string) => void } },
	text: string,
): Promise<void> {
	harness.stdin.write(text)
	await tick()
	harness.stdin.write('\r')
	await tick(40)
}

/** A session whose first reply runs until `finish`, read the way the kernel reads its options. */
async function replyRunning(
	overrides: Partial<AgentSession> = {},
	before?: { readonly line: string; readonly says: string },
	first = 'keep this provider alive',
	context: TuiContext = ctx,
	/** What the first reply ends with, once it is finished. */
	end: AgentEvent = { kind: 'done', stopReason: 'end_turn' } as AgentEvent,
	/** What a session opened after the first differs in. */
	later: Partial<AgentSession> = {},
) {
	const release = deferred<void>()
	const sends: SendOptions[] = []
	const sent: string[] = []
	const built: Preferences[] = []
	let settled = false
	createSession = async (prefs) => {
		built.push(prefs)
		return {
			...sessionFixture('active-session'),
			reasoningEffortLevels: ['none', 'low', 'high'] as const,
			...overrides,
			...(built.length > 1 ? later : {}),
			send: async function* (messages: readonly Message[], opts?: SendOptions) {
				sends.push(opts ?? {})
				const last = messages[messages.length - 1]
				sent.push(typeof last?.content === 'string' ? last.content : '')
				const running = sends.length === 1
				if (running) await release.promise
				yield running ? end : ({ kind: 'done', stopReason: 'end_turn' } as AgentEvent)
				settled = true
			},
		}
	}
	const harness = render(<App ctx={context} />)
	mounted.push(harness)
	await frameShows(harness.lastFrame, 'Type a message')
	await tick(80)
	const says = (text: string) =>
		vi.waitFor(() =>
			expect(harness.lastFrame()?.replace(/\s+/g, ' ')).toContain(text.replace(/\s+/g, ' ')),
		)
	if (before) {
		await submit(harness, before.line)
		await says(before.says)
	}
	// Typed letter by letter: words that arrive in one piece are a paste and arm no trigger.
	for (const letter of first) {
		harness.stdin.write(letter)
		await tick(2)
	}
	await submit(harness, '')
	await vi.waitFor(() => expect(sends).toHaveLength(1))
	const reply = sends[0] as SendOptions
	return {
		harness,
		sends,
		sent,
		built,
		settled: () => settled,
		reply,
		finish: () => release.resolve(),
		says,
		/** Send a message into the reply and let the model be given it. */
		sendInto: async (text: string) => {
			await submit(harness, text)
			await reply.waitForOperator?.(new AbortController().signal)
			expect(reply.inboundMessages?.()).toHaveLength(1)
		},
	}
}

/** First run: no saved provider, so the picker is the first screen. */
async function pickerOnFirstRun(expected = 'Choose a provider') {
	withSession = false
	if (!emptyDetection) {
		// With a provider on the computer the app starts on it by itself, so the picker is the
		// first screen only when that automatic start cannot run. Refuse it once.
		const build = createSession
		let refused = false
		createSession = async (...args) => {
			if (refused) return build(...args)
			refused = true
			return {
				...sessionFixture('unusable-automatic-session'),
				hasProvider: false,
				errorHint: 'The automatic start was refused in this test.',
			}
		}
	}
	const harness = render(<App ctx={ctx} />)
	mounted.push(harness)
	await frameShows(harness.lastFrame, expected)
	expect(harness.lastFrame(), 'the picker never opened').toContain(expected)
	await tick(80)
	return harness
}

describe('first-run signed-in subscriptions', () => {
	it('uses the sole device session immediately without persisting an implicit preference', async () => {
		withSession = false
		detectedProviders = [CLAUDE_DEVICE, ...DETECTED]
		const constructed: Preferences[] = []
		createSession = async (prefs) => {
			constructed.push(prefs)
			return sessionFixture('claude-device-session')
		}
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)

		await frameShows(harness.lastFrame, 'a-model')
		expect(constructed).toEqual([
			{
				version: 3,
				providers: [{ id: 'anthropic' }],
				subagents: { active: [] },
			},
		])
		expect(writePrefs).not.toHaveBeenCalled()
		expect(harness.lastFrame()).not.toContain('Choose a provider')
		expect(harness.lastFrame()).not.toContain('Set model to')
	})

	it('asks only between Claude and Codex, then accepts the provider without a model detour', async () => {
		withSession = false
		// The API-key provider remains an optional later /model choice; it is not
		// allowed to crowd the first decision between already signed-in sessions.
		detectedProviders = [CLAUDE_DEVICE, CODEX_DEVICE, ...DETECTED]
		const constructed: string[] = []
		const candidate = deferred<AgentSession>()
		createSession = async (prefs) => {
			const id = prefs.providers[0]?.id ?? 'none'
			constructed.push(id)
			return candidate.promise
		}
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)

		await frameShows(harness.lastFrame, 'Choose a signed-in subscription')
		const choiceFrame = harness.lastFrame() ?? ''
		expect(choiceFrame).toContain('Anthropic (Claude)')
		// One row per vendor, named for the vendor. The subscription this row
		// stands for is named by its source column instead, which is where a row
		// has always said what it found.
		expect(choiceFrame).toContain('OpenAI')
		expect(choiceFrame).toContain('Codex sign-in · this computer')
		expect(choiceFrame).not.toContain('A Provider')

		// The frame can be committed before Ink's input effect is installed. Let
		// that effect settle, then accept the visibly selected provider. Cursor
		// navigation belongs to the focused Picker observers; this composition
		// test owns first-run routing and the absence of a model detour.
		await tick()
		harness.stdin.write('\r')
		await vi.waitFor(() => expect(constructed).toEqual(['anthropic']))
		expect(harness.lastFrame()).toContain('Choose a signed-in subscription')
		expect(harness.lastFrame()).toContain('l create a Namzu sign-in')
		candidate.resolve(sessionFixture('claude-device-session'))
		await frameShows(harness.lastFrame, 'Set model to a-model and saved it as your default')

		expect(writePrefs).toHaveBeenCalledWith({
			version: 3,
			providers: [{ id: 'anthropic' }],
			subagents: { active: [] },
		})
		expect(harness.lastFrame()).not.toContain('Choose a model')
	})

	it('closes a sole-session candidate that arrives after the TUI is gone', async () => {
		withSession = false
		detectedProviders = [CLAUDE_DEVICE]
		const candidate = deferred<AgentSession>()
		const close = vi.fn(async () => {})
		let constructionStarted = false
		createSession = async () => {
			constructionStarted = true
			return candidate.promise
		}
		const harness = render(<App ctx={ctx} />)
		await vi.waitFor(() => expect(constructionStarted).toBe(true))

		harness.unmount()
		candidate.resolve(sessionFixture('late-device-session', close))
		await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
	})

	it('keeps an actionable choice when the automatic candidate cannot start', async () => {
		withSession = false
		detectedProviders = [CLAUDE_DEVICE]
		const close = vi.fn(async () => {})
		createSession = async () => ({
			...sessionFixture('unusable-device-session', close),
			hasProvider: false,
			errorHint: 'The borrowed Claude session was refused.',
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)

		await frameShows(harness.lastFrame, 'sign-in')
		const frame = harness.lastFrame() ?? ''
		expect(frame).toContain('The borrowed Claude session was')
		expect(frame).toContain('refused.')
		expect(frame).toContain('Choose a provider')
		expect(frame).toMatch(/l (create a Namzu )?sign-in/)
		expect(close).toHaveBeenCalledTimes(1)
	})
})

describe('first-run automatic start with nothing saved', () => {
	const OLLAMA: DetectedProvider = {
		entry: PROVIDER_REGISTRY.ollama,
		source: { kind: 'probe', url: 'http://localhost:11434/api/tags' },
		alternatives: [],
	}

	async function startsOn(detected: readonly DetectedProvider[], id: string, said: string) {
		withSession = false
		detectedProviders = detected
		const constructed: Preferences[] = []
		createSession = async (prefs) => {
			constructed.push(prefs)
			return sessionFixture(`${id}-session`)
		}
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, said)
		expect(constructed).toEqual([{ version: 3, providers: [{ id }], subagents: { active: [] } }])
		// Nothing is saved: a key or sign-in found later still wins on the next open.
		expect(writePrefs).not.toHaveBeenCalled()
		expect(harness.lastFrame()).not.toContain('Choose a provider')
	}

	it('starts on a local server when it is all there is', async () => {
		await startsOn([OLLAMA], 'ollama', 'Using Ollama running on this computer.')
	})

	it('starts on a key found on the computer without asking', async () => {
		await startsOn([...DETECTED], 'openai', 'Using your A Provider key, found on this computer.')
	})

	it('says which sign-in it used', async () => {
		await startsOn(
			[CLAUDE_DEVICE],
			'anthropic',
			'Using your Claude sign-in, found on this computer.',
		)
	})

	it('still shows the picker when nothing at all is available', async () => {
		withSession = false
		emptyDetection = true
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Connect a model to start')
	})
})

describe('publishing a picker selection', () => {
	it('opens the model chooser beside a running reply and leaves the reply alone', async () => {
		const release = deferred<void>()
		let sends = 0
		let aborted = false
		listedModels = [
			{ id: 'a-model', name: 'a-model' },
			{ id: 'a-faster-model', name: 'a-faster-model' },
		]
		createSession = async () => ({
			...sessionFixture('active-session'),
			send: async function* (_messages: readonly Message[], opts?: SendOptions) {
				sends += 1
				opts?.signal?.addEventListener('abort', () => {
					aborted = true
				})
				await release.promise
				yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, 'keep this provider alive')
		await vi.waitFor(() => expect(sends).toBe(1))
		await submit(harness, '/model')
		await frameShows(harness.lastFrame, 'Select a model for A Provider')
		expect(harness.lastFrame()).toContain('a-faster-model')
		expect(harness.lastFrame()).not.toContain('Choose a provider')
		expect(harness.lastFrame()).not.toContain('unavailable while')

		// Esc closes the panel and only the panel: the reply keeps running.
		harness.stdin.write('\x1b')
		await vi.waitFor(() =>
			expect(harness.lastFrame()).not.toContain('Select a model for A Provider'),
		)
		await tick(80)
		expect(aborted).toBe(false)

		release.resolve()
		await frameShows(harness.lastFrame, 'Type a message')
	})

	describe('a menu opened beside a reply when the reply ends', () => {
		it('keeps the effort slider with the level it was moved to, and Enter applies it', async () => {
			const run = await replyRunning({}, { line: '/effort low', says: 'Set effort level to low' })
			await submit(run.harness, '/effort')
			await run.says('Faster')
			run.harness.stdin.write('\x1b[C')
			await run.says('high')
			run.finish()
			await vi.waitFor(() => expect(run.settled()).toBe(true))
			await tick(80)
			expect(run.harness.lastFrame()).toContain('Faster')
			run.harness.stdin.write('\r')
			await vi.waitFor(() => expect(run.harness.lastFrame()).not.toContain('Faster'))
			await submit(run.harness, 'and now?')
			await vi.waitFor(() => expect(run.sends).toHaveLength(2))
			expect(run.sends[1]?.effort).toBe('high')
		})

		it('keeps the model panel, and applies what is chosen there', async () => {
			listedModels = [
				{ id: 'a-model', name: 'a-model' },
				{ id: 'a-faster-model', name: 'a-faster-model' },
			]
			const run = await replyRunning()
			await submit(run.harness, '/model')
			await run.says('Select a model for A Provider')
			await run.says('the one being answered now keeps its model.')
			run.finish()
			await vi.waitFor(() => expect(run.settled()).toBe(true))
			await tick(80)
			await run.says('Select a model for A Provider')
			expect(run.harness.lastFrame()).not.toContain('being answered')
			expect(run.harness.lastFrame()).toContain('For another provider')
			run.harness.stdin.write('\x1b[B')
			await tick()
			run.harness.stdin.write('\r')
			await vi.waitFor(() => expect(run.built).toHaveLength(2))
			expect(run.built[1]?.providers[0]).toMatchObject({ id: 'openai', model: 'a-faster-model' })
		})

		it('keeps the permission choice', async () => {
			const run = await replyRunning()
			await submit(run.harness, '/permissions')
			await run.says('Current: Ask before changes')
			run.finish()
			await vi.waitFor(() => expect(run.settled()).toBe(true))
			await tick(80)
			await run.says('Current: Ask before changes')
		})

		it('keeps what was changed on the skills screen and not saved yet', async () => {
			const run = await replyRunning()
			await submit(run.harness, '/skills')
			await run.says('built-in')
			const screen = () => run.harness.lastFrame()?.split('Search skills')[1]
			const before = screen()
			run.harness.stdin.write(' ')
			await vi.waitFor(() => expect(screen()).not.toBe(before))
			const changed = screen()
			run.finish()
			await vi.waitFor(() => expect(run.settled()).toBe(true))
			await tick(80)
			expect(changed).toBeDefined()
			expect(screen()).toBe(changed)
			run.harness.stdin.write('\x03')
		})
	})

	it('uses a model picked mid-reply on the next request, and rebuilds the session after the reply', async () => {
		const release = deferred<void>()
		let sends = 0
		const liveModels: (string | undefined)[] = []
		const built: Preferences[] = []
		listedModels = [
			{ id: 'a-model', name: 'a-model' },
			{ id: 'a-faster-model', name: 'a-faster-model' },
		]
		createSession = async (prefs) => {
			built.push(prefs)
			return {
				...sessionFixture('active-session'),
				send: async function* (_messages: readonly Message[], opts?: SendOptions) {
					sends += 1
					// Read the way the kernel does, before a request: first before the pick,
					// then again after it.
					liveModels.push(opts?.liveModel?.())
					await release.promise
					liveModels.push(opts?.liveModel?.())
					yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
				},
			}
		}
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, 'keep this provider alive')
		await vi.waitFor(() => expect(sends).toBe(1))
		await submit(harness, '/model openai/a-faster-model')
		await frameShows(harness.lastFrame, 'Using a-faster-model from the next request')
		expect(built).toHaveLength(1)

		release.resolve()
		await vi.waitFor(() => expect(built).toHaveLength(2))
		expect(liveModels).toEqual([undefined, 'a-faster-model'])
		expect(built[1]?.providers[0]).toMatchObject({ id: 'openai', model: 'a-faster-model' })
	})

	describe('choosing a model beside a running reply', () => {
		const MODELS = [
			{ id: 'a-model', name: 'a-model' },
			{ id: 'a-faster-model', name: 'a-faster-model' },
		]
		const DOWN = '\x1b[B'

		it('shows the panel before the list arrives and fills it, keeping what was typed', async () => {
			const list = deferred<boolean>()
			listedModels = MODELS
			const run = await replyRunning()
			listing = list.promise
			await submit(run.harness, '/model')
			await run.says('Asking A Provider what it has…')
			await run.says('Select a model for A Provider')
			expect(run.harness.lastFrame()).not.toContain('a-faster-model')
			run.harness.stdin.write('faster')
			await run.says('Search: faster')
			list.resolve(true)
			await run.says('› a-faster-model')
			expect(run.harness.lastFrame()).not.toContain('Asking A Provider')
			await run.says('Search: faster')
			run.finish()
		})

		it('says so and leaves when the list cannot be read', async () => {
			const list = deferred<boolean>()
			const run = await replyRunning()
			listing = list.promise
			await submit(run.harness, '/model')
			await run.says('Asking A Provider what it has…')
			list.resolve(false)
			await run.says('The model list for A Provider could not be read.')
			expect(run.harness.lastFrame()).not.toContain('Select a model for')
			run.finish()
		})

		it('does not bring a panel back that was left while its list was on the way', async () => {
			const list = deferred<boolean>()
			listedModels = MODELS
			const run = await replyRunning()
			listing = list.promise
			await submit(run.harness, '/model')
			await run.says('Asking A Provider what it has…')
			run.harness.stdin.write('\x1b')
			await vi.waitFor(() => expect(run.harness.lastFrame()).not.toContain('Select a model for'))
			list.resolve(true)
			await tick(80)
			expect(run.harness.lastFrame()).not.toContain('Select a model for')
			run.finish()
		})

		it('saves the model Enter picks as the default and uses it from the next request', async () => {
			listedModels = MODELS
			const run = await replyRunning()
			await submit(run.harness, '/model')
			await run.says('enter default')
			await run.says('› a-model')
			run.harness.stdin.write(DOWN)
			await run.says('› a-faster-model')
			run.harness.stdin.write('\r')
			await run.says('Using a-faster-model from the next request.')
			await run.says('It is saved as your default.')
			expect(writePrefs).toHaveBeenCalledTimes(1)
			expect(writePrefs.mock.calls[0]?.[0].providers[0]).toMatchObject({
				id: 'openai',
				model: 'a-faster-model',
			})
			expect(run.reply.liveModel?.()).toBe('a-faster-model')
			run.finish()
			await vi.waitFor(() => expect(run.built).toHaveLength(2))
			expect(run.built[1]?.providers[0]).toMatchObject({ model: 'a-faster-model' })
			expect(writePrefs).toHaveBeenCalledTimes(1)
		})

		it('keeps the model `s` picks to the conversation, and types s once a search began', async () => {
			listedModels = MODELS
			const run = await replyRunning()
			await submit(run.harness, '/model')
			await run.says('› a-model')
			run.harness.stdin.write('/')
			await vi.waitFor(() => expect(run.harness.lastFrame()).not.toContain('s this conversation'))
			run.harness.stdin.write('s')
			await run.says('Search: s')
			await run.says('› a-faster-model')
			run.harness.stdin.write('\x1b')
			await vi.waitFor(() => expect(run.harness.lastFrame()).not.toContain('Select a model for'))

			await submit(run.harness, '/model')
			await run.says('› a-model')
			run.harness.stdin.write(DOWN)
			await run.says('› a-faster-model')
			run.harness.stdin.write('s')
			await run.says('Using a-faster-model from the next request.')
			expect(run.reply.liveModel?.()).toBe('a-faster-model')
			run.finish()
			await vi.waitFor(() => expect(run.built).toHaveLength(2))
			expect(writePrefs).not.toHaveBeenCalled()
		})

		it('leaves Enter saving the default after `s` is pressed while the list is on its way', async () => {
			const list = deferred<boolean>()
			listedModels = MODELS
			const run = await replyRunning()
			listing = list.promise
			await submit(run.harness, '/model')
			await run.says('Asking A Provider what it has…')
			expect(run.harness.lastFrame()).not.toContain('s this conversation')
			run.harness.stdin.write('s')
			await run.says('Search: s')
			run.harness.stdin.write('\x7f')
			list.resolve(true)
			await run.says('› a-model')
			run.harness.stdin.write(DOWN)
			await run.says('› a-faster-model')
			run.harness.stdin.write('\r')
			await run.says('It is saved as your default.')
			expect(writePrefs).toHaveBeenCalledTimes(1)
			run.finish()
		})

		it.each([
			['Enter', '\r', 'Set model to a-model and saved it as your default', 1],
			['s', 's', 'Set model to a-model for this conversation only', 0],
		])('keeps a pick made after the reply ended the same way: %s', async (_, key, line, writes) => {
			listedModels = MODELS
			const run = await replyRunning()
			await submit(run.harness, '/model')
			await run.says('› a-model')
			run.finish()
			await vi.waitFor(() => expect(run.settled()).toBe(true))
			await tick(80)
			run.harness.stdin.write(key)
			await run.says(line)
			expect(writePrefs).toHaveBeenCalledTimes(writes)
		})

		it.each([
			['on the new model when the name is found', true],
			['on the old model when the lists cannot be read', false],
		])('starts a waiting message only after the look-up: %s', async (_, found) => {
			const list = deferred<boolean>()
			listedModels = MODELS
			const run = await replyRunning()
			listing = list.promise
			await submit(run.harness, '/model openai/a-faster-model')
			run.harness.stdin.write('tail message')
			await tick()
			run.harness.stdin.write('\t')
			await tick(40)
			run.finish()
			await vi.waitFor(() => expect(run.settled()).toBe(true))
			await tick(80)
			expect(run.sends).toHaveLength(1)
			list.resolve(found)
			await vi.waitFor(() => expect(run.sends).toHaveLength(2))
			expect(run.sent[1]).toContain('tail message')
			// The session the message went to: rebuilt on the picked model, or the one there was.
			expect(run.built).toHaveLength(found ? 2 : 1)
			if (found) expect(run.built[1]?.providers[0]).toMatchObject({ model: 'a-faster-model' })
			await run.says(
				found ? 'Set model to a-faster-model for this conversation' : 'the model was not changed',
			)
		})
	})

	describe('a model picked in a reply that a refusal handed to a fallback', () => {
		const MODELS = [
			{ id: 'a-model', name: 'a-model' },
			{ id: 'a-faster-model', name: 'a-faster-model' },
			{ id: 'a-fallback-model', name: 'a-fallback-model' },
		]
		const refusal = (fallbackModel = 'a-fallback-model') =>
			({
				kind: 'model-refusal',
				model: 'a-model',
				outcome: 'fallback',
				fallbackModel,
			}) as AgentEvent

		it('holds a pick made after the fallback until the reply finishes and lets it win', async () => {
			const answered = deferred<void>()
			const release = deferred<void>()
			const built: Preferences[] = []
			listedModels = MODELS
			createSession = async (prefs) => {
				built.push(prefs)
				return {
					...sessionFixture('active-session'),
					send: async function* () {
						yield refusal()
						yield { kind: 'delta', text: 'Here you go.' } as AgentEvent
						answered.resolve()
						await release.promise
						yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
					},
				}
			}
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)

			await submit(harness, 'keep this provider alive')
			await answered.promise
			await submit(harness, '/model openai/a-faster-model')
			await frameShows(
				harness.lastFrame,
				'Switching to openai · a-faster-model when this reply finishes',
			)
			expect(harness.lastFrame()).not.toContain('from the next request')

			release.resolve()
			await vi.waitFor(() => expect(built).toHaveLength(2))
			await tick(80)
			// The person's newer choice is applied, not the automatic one first.
			expect(built).toHaveLength(2)
			expect(built[1]?.providers[0]).toMatchObject({ id: 'openai', model: 'a-faster-model' })
		})

		it('keeps a level chosen in that reply when the fallback becomes the model', async () => {
			const answered = deferred<void>()
			const release = deferred<void>()
			const built: Preferences[] = []
			const efforts: unknown[] = []
			listedModels = MODELS
			createSession = async (prefs) => {
				built.push(prefs)
				return {
					...sessionFixture('active-session'),
					reasoningEffortLevels: ['low', 'high'] as const,
					send: async function* (_messages: readonly Message[], opts?: SendOptions) {
						efforts.push(opts?.effort)
						if (efforts.length === 1) {
							yield refusal()
							yield { kind: 'delta', text: 'Here you go.' } as AgentEvent
							answered.resolve()
							await release.promise
						}
						yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
					},
				}
			}
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)

			await submit(harness, 'keep this provider alive')
			await answered.promise
			await submit(harness, '/effort high')
			await frameShows(harness.lastFrame, 'Set effort level to high')

			release.resolve()
			await frameShows(harness.lastFrame, 'Set model to a-fallback-model')
			await submit(harness, 'and now?')
			await vi.waitFor(() => expect(efforts).toEqual([undefined, 'high']))
			expect(built).toHaveLength(2)
		})

		it('drops a pick made before the refusal, because that model just declined', async () => {
			const release = deferred<void>()
			let sends = 0
			const built: Preferences[] = []
			listedModels = MODELS
			createSession = async (prefs) => {
				built.push(prefs)
				return {
					...sessionFixture('active-session'),
					send: async function* () {
						sends += 1
						await release.promise
						yield refusal()
						yield { kind: 'delta', text: 'Here you go.' } as AgentEvent
						yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
					},
				}
			}
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)

			await submit(harness, 'keep this provider alive')
			await vi.waitFor(() => expect(sends).toBe(1))
			await submit(harness, '/model openai/a-faster-model')
			await frameShows(harness.lastFrame, 'Using a-faster-model from the next request')

			release.resolve()
			await frameShows(
				harness.lastFrame,
				'a-faster-model declined this message, so a-fallback-model stays selected.',
			)
			await vi.waitFor(() => expect(built).toHaveLength(2))
			await tick(80)
			expect(built).toHaveLength(2)
			expect(built[1]?.providers[0]).toMatchObject({ id: 'openai', model: 'a-fallback-model' })
		})

		it('says the fallback could not be kept when it cannot be selected', async () => {
			let sends = 0
			const built: Preferences[] = []
			listedModels = MODELS
			createSession = async (prefs) => {
				built.push(prefs)
				return {
					...sessionFixture('active-session'),
					send: async function* () {
						sends += 1
						yield refusal('not-a-listed-model')
						yield { kind: 'delta', text: 'Here you go.' } as AgentEvent
						yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
					},
				}
			}
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)

			await submit(harness, 'keep this provider alive')
			await vi.waitFor(() => expect(sends).toBe(1))
			await frameShows(
				harness.lastFrame,
				'not-a-listed-model answered this message but could not be kept as the selected model.',
			)
			expect(built).toHaveLength(1)
		})
	})

	it('ends on the model named last when an earlier name is looked up more slowly', async () => {
		const list = deferred<boolean>()
		listedModels = [
			{ id: 'a-model', name: 'a-model' },
			{ id: 'b-model', name: 'b-model' },
			{ id: 'a-faster-model', name: 'a-faster-model' },
		]
		detectedProviders = [...DETECTED, DETECTED_B]
		const run = await replyRunning()
		// The first name's service answers late, the second's at once.
		listing = list.promise
		await submit(run.harness, '/model deepseek/b-model')
		listing = undefined
		await submit(run.harness, '/model openai/a-faster-model')
		await run.says('Using a-faster-model from the next request.')
		list.resolve(true)
		await tick(80)
		run.finish()
		await vi.waitFor(() => expect(run.built).toHaveLength(2))
		await tick(80)
		expect(run.built).toHaveLength(2)
		expect(run.built[1]?.providers[0]).toMatchObject({ id: 'openai', model: 'a-faster-model' })
		expect(run.harness.lastFrame()).not.toContain('b-model when this reply finishes')
	})

	it('keeps a model that was found when a later name is not', async () => {
		const list = deferred<boolean>()
		listedModels = [
			{ id: 'a-model', name: 'a-model' },
			{ id: 'b-model', name: 'b-model' },
		]
		detectedProviders = [...DETECTED, DETECTED_B]
		const run = await replyRunning()
		listing = list.promise
		await submit(run.harness, '/model deepseek/b-model')
		listing = undefined
		await submit(run.harness, '/model openai/no-such')
		await run.says('no-such')
		list.resolve(true)
		await run.says('Switching to deepseek · b-model when this reply finishes.')
		run.finish()
		await vi.waitFor(() => expect(run.built).toHaveLength(2))
		expect(run.built[1]?.providers[0]).toMatchObject({ id: 'deepseek', model: 'b-model' })
	})

	it('stays on Auto when Auto is named after a model that waits for the reply', async () => {
		listedModels = [
			{ id: 'a-model', name: 'a-model' },
			{ id: 'b-model', name: 'b-model' },
		]
		detectedProviders = [...DETECTED, DETECTED_B]
		const run = await replyRunning({}, undefined, undefined, {
			...ctx,
			routing: { default: { provider: 'openai', model: 'a-model' } },
			autoDefault: true,
		})
		await submit(run.harness, '/model deepseek/b-model')
		await run.says('Switching to deepseek · b-model when this reply finishes.')
		await submit(run.harness, '/model auto')
		await run.says('Auto is already on')
		run.finish()
		await vi.waitFor(() => expect(run.settled()).toBe(true))
		await submit(run.harness, 'and now?')
		await vi.waitFor(() => expect(run.sent).toContain('and now?'))
		expect(run.built).toHaveLength(1)
	})

	it('keeps what a failed reply holds when the model was chosen before it failed', async () => {
		listedModels = [
			{ id: 'a-model', name: 'a-model' },
			{ id: 'b-model', name: 'b-model' },
		]
		detectedProviders = [...DETECTED, DETECTED_B]
		const run = await replyRunning({}, undefined, undefined, ctx, {
			kind: 'error',
			message: 'the service broke',
		} as AgentEvent)
		await submit(run.harness, '/model deepseek/b-model')
		await run.says('Switching to deepseek · b-model when this reply finishes.')
		run.harness.stdin.write('build on that answer')
		await tick()
		run.harness.stdin.write('\t')
		await tick()
		run.finish()
		await vi.waitFor(() => expect(run.built).toHaveLength(2))
		await run.says('Paused after the failed reply')
		await tick(80)
		expect(run.sent).toEqual(['keep this provider alive'])
		// Chosen now, it is the word to go on.
		await submit(run.harness, '/model openai/a-model')
		await vi.waitFor(() => expect(run.sent).toContain('build on that answer'))
	})

	it('stops using a model picked mid-reply when rebuilding the session fails', async () => {
		const release = deferred<void>()
		let sends = 0
		let builds = 0
		const liveModels: (string | undefined)[] = []
		listedModels = [
			{ id: 'a-model', name: 'a-model' },
			{ id: 'a-faster-model', name: 'a-faster-model' },
		]
		createSession = async () => {
			builds += 1
			if (builds > 1) throw new Error('rebuild refused')
			return {
				...sessionFixture('active-session'),
				send: async function* (_messages: readonly Message[], opts?: SendOptions) {
					sends += 1
					liveModels.push(opts?.liveModel?.())
					if (sends === 1) await release.promise
					yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
				},
			}
		}
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, 'keep this provider alive')
		await vi.waitFor(() => expect(sends).toBe(1))
		await submit(harness, '/model openai/a-faster-model')
		await frameShows(harness.lastFrame, 'Using a-faster-model from the next request')

		release.resolve()
		await frameShows(harness.lastFrame, 'The current model is unchanged.')
		await frameShows(harness.lastFrame, 'Type a message')

		// The message said the model is unchanged, so the next reply must not use the pick.
		await submit(harness, 'and now?')
		await vi.waitFor(() => expect(sends).toBe(2))
		expect(liveModels[1]).toBeUndefined()
	})

	it('runs queued commands in order ahead of a message queued with Tab', async () => {
		const release = deferred<void>()
		const sent: string[] = []
		let unarchivedBeforeSecondSend = -1
		createSession = async () => ({
			...sessionFixture('active-session'),
			send: async function* (messages: readonly Message[]) {
				const last = messages[messages.length - 1]
				sent.push(typeof last?.content === 'string' ? last.content : '')
				if (sent.length === 1) await release.promise
				else unarchivedBeforeSecondSend = archivedListCalls
				yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, 'keep this provider alive')
		await vi.waitFor(() => expect(sent).toHaveLength(1))
		await submit(harness, '/context')
		await submit(harness, '/unarchive')
		harness.stdin.write('tail message')
		await tick()
		harness.stdin.write('\t')
		await tick(40)
		expect(archivedListCalls).toBe(0)

		release.resolve()
		await vi.waitFor(() => expect(sent).toHaveLength(2))
		// Both commands ran as commands, before the message queued behind them.
		expect(unarchivedBeforeSecondSend).toBe(1)
		expect(sent[1]).toContain('tail message')
		expect(sent.some((text) => text.startsWith('/'))).toBe(false)
	})

	it.each([
		['Esc', '\x1b'],
		['Enter', '\r'],
	])(
		'holds queued work while a chooser opened beside the reply is up, until %s',
		async (_, key) => {
			const run = await replyRunning()
			await submit(run.harness, '/unarchive')
			run.harness.stdin.write('tail message')
			await tick()
			run.harness.stdin.write('\t')
			await tick(40)
			await submit(run.harness, '/effort')
			await run.says('Faster')

			run.finish()
			await vi.waitFor(() => expect(run.settled()).toBe(true))
			await tick(80)
			// The reply is over and the chooser still up: neither the command nor the message started.
			expect(run.harness.lastFrame()).toContain('Faster')
			expect(archivedListCalls).toBe(0)
			expect(run.sends).toHaveLength(1)

			run.harness.stdin.write(key)
			await vi.waitFor(() => expect(run.sends).toHaveLength(2))
			expect(archivedListCalls).toBe(1)
			expect(run.sent[1]).toContain('tail message')
		},
	)

	it('does not restart a running reply at a new effort when a message is steered into it', async () => {
		const release = deferred<void>()
		const efforts: unknown[] = []
		createSession = async () => ({
			...sessionFixture('active-session'),
			reasoningEffortLevels: ['low', 'high'] as const,
			send: async function* (_messages: readonly Message[], opts?: SendOptions) {
				efforts.push(opts?.effort)
				if (efforts.length === 1) await release.promise
				yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, 'keep this provider alive')
		await vi.waitFor(() => expect(efforts).toHaveLength(1))
		await submit(harness, '/effort high')
		await vi.waitFor(() =>
			expect(harness.lastFrame()?.replace(/\s+/g, ' ')).toContain(
				'It applies from your next message.',
			),
		)
		await submit(harness, 'steer this in')
		await tick(80)
		// Still the one request it began with, at the level it began with.
		expect(efforts).toEqual([undefined])
		release.resolve()
	})

	it('says a different provider waits for the reply to end', async () => {
		const release = deferred<void>()
		let sends = 0
		detectedProviders = [...DETECTED, DETECTED_B]
		listedModels = [{ id: 'b-model', name: 'b-model' }]
		createSession = async () => ({
			...sessionFixture('active-session'),
			send: async function* () {
				sends += 1
				await release.promise
				yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, 'keep this provider alive')
		await vi.waitFor(() => expect(sends).toBe(1))
		await submit(harness, '/model deepseek/b-model')
		await frameShows(harness.lastFrame, 'Switching to deepseek · b-model when this reply finishes.')
		expect(harness.lastFrame()).not.toContain('unavailable while')
		release.resolve()
	})

	it('runs an immediate command at once, /context among them, and holds a queued one until the reply ends', async () => {
		const release = deferred<void>()
		let sends = 0
		createSession = async () => ({
			...sessionFixture('active-session'),
			send: async function* () {
				sends += 1
				await release.promise
				yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, 'keep this provider alive')
		await vi.waitFor(() => expect(sends).toBe(1))

		await submit(harness, '/cost')
		await frameShows(harness.lastFrame, 'No usage reported yet.')

		await submit(harness, '/context')
		// Information, so it answers at once, with the note that the running reply is not counted.
		await frameShows(harness.lastFrame, '/context details for how it was summarised.')
		expect(harness.lastFrame()).toContain('Numbers are as of the last finished reply')

		await submit(harness, '/unarchive')
		await tick(80)
		// A command that changes the conversation waits, shown as a queued row.
		expect(harness.lastFrame()).toContain('/unarchive · Queued, runs after this reply')

		release.resolve()
		await vi.waitFor(() => expect(harness.lastFrame()).not.toContain('Queued, runs after'))
		// The command ran as a command: the model was not sent it as a message.
		expect(sends).toBe(1)
	})

	it.each([
		['/new', 'Started a fresh conversation.'],
		['/clear', 'Started a fresh conversation.'],
		['/fork', 'Could not fork.'],
		['/resume', 'No past conversations to resume'],
		['/copy', 'Nothing to copy yet'],
	])(
		'keeps %s as typed while a reply is written and runs it when the reply ends',
		async (line, outcome) => {
			const release = deferred<void>()
			let sends = 0
			createSession = async () => ({
				...sessionFixture('active-session'),
				send: async function* () {
					sends += 1
					if (sends === 1) await release.promise
					yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
				},
			})
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)

			await submit(harness, 'keep this provider alive')
			await vi.waitFor(() => expect(sends).toBe(1))
			await submit(harness, line)
			await tick(80)
			// Shown as a waiting row; the reply was not stopped and nothing ran.
			expect(harness.lastFrame()).toContain(line)
			expect(harness.lastFrame()).not.toContain(outcome)
			expect(harness.lastFrame()).not.toContain('was stopped')

			release.resolve()
			await frameShows(harness.lastFrame, outcome)
			// A command, never a message to the model.
			expect(sends).toBe(1)
		},
	)

	it('runs /new, /copy and a plain message in the order they were queued', async () => {
		const release = deferred<void>()
		const sent: string[] = []
		createSession = async () => ({
			...sessionFixture('active-session'),
			send: async function* (messages: readonly Message[]) {
				const last = messages[messages.length - 1]
				sent.push(typeof last?.content === 'string' ? last.content : '')
				if (sent.length === 1) await release.promise
				yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, 'keep this provider alive')
		await vi.waitFor(() => expect(sent).toHaveLength(1))
		await submit(harness, '/context')
		await submit(harness, '/new')
		await submit(harness, '/copy')
		harness.stdin.write('tail message')
		await tick()
		harness.stdin.write('\t')
		await tick(40)
		expect(sent).toHaveLength(1)

		release.resolve()
		await vi.waitFor(() => expect(sent).toHaveLength(2))
		// The message queued behind the commands was kept for the new conversation.
		expect(sent[1]).toContain('tail message')
		const frame = harness.lastFrame() ?? ''
		const order = ['/context details', 'Started a fresh conversation.', 'Nothing to copy yet'].map(
			(text) => frame.indexOf(text),
		)
		expect(order.every((at) => at >= 0)).toBe(true)
		expect([...order].sort((a, b) => a - b)).toEqual(order)
		expect(sent.some((text) => text.startsWith('/'))).toBe(false)
	})

	it('changes the reasoning effort mid-reply for the next message, and never refuses', async () => {
		const release = deferred<void>()
		const efforts: unknown[] = []
		createSession = async () => ({
			...sessionFixture('active-session'),
			reasoningEffortLevels: ['low', 'high'] as const,
			send: async function* (_messages: readonly Message[], opts?: SendOptions) {
				efforts.push(opts?.effort)
				if (efforts.length === 1) await release.promise
				yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, 'keep this provider alive')
		await vi.waitFor(() => expect(efforts).toHaveLength(1))
		await submit(harness, '/effort high')
		await vi.waitFor(() =>
			expect(harness.lastFrame()?.replace(/\s+/g, ' ')).toContain(
				'Set effort level to high (this conversation): Deeper reasoning for complex problems. It applies from your next message.',
			),
		)

		release.resolve()
		await frameShows(harness.lastFrame, 'Type a message')
		await submit(harness, 'and now?')
		await vi.waitFor(() => expect(efforts).toEqual([undefined, 'high']))
	})

	describe('settings changed beside a running reply', () => {
		const LOW = { line: '/effort low', says: 'Set effort level to low' }

		it('keeps the level until a message sent after the change reaches the model', async () => {
			const run = await replyRunning({}, LOW)
			expect(run.reply.effort).toBe('low')
			expect(run.reply.liveEffort?.()).toBeUndefined()
			await submit(run.harness, '/effort high')
			await run.says('It applies from your next message.')
			// Nothing was sent: the rest of the reply stays at the level it began with.
			expect(run.reply.liveEffort?.()).toBeUndefined()
			await run.sendInto('and think harder')
			expect(run.reply.liveEffort?.()).toBe('high')
			// Still the one call it began with.
			expect(run.sends).toHaveLength(1)
			await submit(run.harness, '/effort default')
			expect(run.reply.liveEffort?.()).toBe('high')
			await run.sendInto('now as usual')
			expect(run.reply.liveEffort?.()).toBeNull()
			run.finish()
		})

		it('goes by the level chosen when the message was sent, not when it was read', async () => {
			const run = await replyRunning({}, LOW)
			await submit(run.harness, 'sent at low')
			await submit(run.harness, '/effort high')
			await run.says('It applies from your next message.')
			expect(run.reply.inboundMessages?.()).toHaveLength(1)
			expect(run.reply.liveEffort?.()).toBeUndefined()
			run.finish()
		})

		it('leaves a level a trigger pinned for the reply, and says so', async () => {
			const run = await replyRunning({}, LOW, 'ultrathink about this')
			expect(run.reply.effort).toBe('high')
			await submit(run.harness, '/effort none')
			await run.says('It applies from the next reply.')
			await run.sendInto('and this')
			expect(run.reply.liveEffort?.()).toBeUndefined()
			run.finish()
		})

		it('says hypermode waits for the next reply', async () => {
			const run = await replyRunning()
			await submit(run.harness, '/hypermode on')
			await run.says('It applies from the next reply.')
			run.finish()
		})

		it('switches thinking off with Alt+T like /effort, and refuses nothing', async () => {
			const run = await replyRunning({}, { line: '/effort high', says: 'Set effort level to high' })
			run.harness.stdin.write('\x1bt')
			await run.says('Thinking off. It applies from your next message.')
			expect(run.reply.liveEffort?.()).toBeUndefined()
			await run.sendInto('no need to think')
			expect(run.reply.liveEffort?.()).toBe('none')
			run.finish()
		})

		it.each([
			['the model is picked first', ['/model openai/a-faster-model', '/effort high']],
			['the level is chosen first', ['/effort high', '/model openai/a-faster-model']],
		])('keeps a level chosen in the reply across the held model switch: %s', async (_, lines) => {
			listedModels = [
				{ id: 'a-model', name: 'a-model' },
				{ id: 'a-faster-model', name: 'a-faster-model' },
			]
			const run = await replyRunning({}, LOW)
			for (const line of lines) {
				await submit(run.harness, line)
				await run.says(
					line.startsWith('/model')
						? 'Using a-faster-model from the next request.'
						: 'Set effort level to high',
				)
			}
			run.finish()
			await vi.waitFor(() => expect(run.built).toHaveLength(2))
			await submit(run.harness, 'and now?')
			await vi.waitFor(() => expect(run.sends).toHaveLength(2))
			expect(run.sends[1]?.effort).toBe('high')
		})

		it('drops a level the new model never names, and holds what waits until that is known', async () => {
			listedModels = [
				{ id: 'a-model', name: 'a-model' },
				{ id: 'b-model', name: 'b-model' },
			]
			detectedProviders = [...DETECTED, DETECTED_B]
			const listed = deferred<object>()
			const run = await replyRunning({}, undefined, undefined, ctx, undefined, {
				modelSummary: 'b-model',
				reasoningEffortLevels: undefined,
				reasoningSettled: listed.promise,
			})
			await submit(run.harness, '/effort high')
			await submit(run.harness, '/model deepseek/b-model')
			await run.says('Switching to deepseek · b-model when this reply finishes.')
			run.harness.stdin.write('and now?')
			await tick()
			run.harness.stdin.write('\t')
			await tick()
			run.finish()
			await vi.waitFor(() => expect(run.built).toHaveLength(2))
			await tick(80)
			expect(run.sends).toHaveLength(1)
			listed.resolve({})
			await run.says('high is not offered by b-model; using the provider default.')
			await vi.waitFor(() => expect(run.sends).toHaveLength(2))
			expect(run.sends[1]?.effort).toBeUndefined()
		})

		it('keeps a level chosen on a slider left open past the reply', async () => {
			listedModels = [
				{ id: 'a-model', name: 'a-model' },
				{ id: 'a-faster-model', name: 'a-faster-model' },
			]
			const run = await replyRunning({}, LOW)
			await submit(run.harness, '/model openai/a-faster-model')
			await run.says('Using a-faster-model from the next request.')
			await submit(run.harness, '/effort')
			await run.says('Faster')
			run.finish()
			await vi.waitFor(() => expect(run.settled()).toBe(true))
			await tick(80)
			run.harness.stdin.write('\x1b[C')
			await tick()
			run.harness.stdin.write('\r')
			await vi.waitFor(() => expect(run.built).toHaveLength(2))
			await submit(run.harness, 'and now?')
			await vi.waitFor(() => expect(run.sends).toHaveLength(2))
			expect(run.sends[1]?.effort).toBe('high')
		})

		it('starts the new model at its default when the level was not changed in the reply', async () => {
			listedModels = [
				{ id: 'a-model', name: 'a-model' },
				{ id: 'a-faster-model', name: 'a-faster-model' },
			]
			const run = await replyRunning({}, LOW)
			await submit(run.harness, '/model openai/a-faster-model')
			await run.says('Using a-faster-model from the next request.')
			run.finish()
			await vi.waitFor(() => expect(run.built).toHaveLength(2))
			await submit(run.harness, 'and now?')
			await vi.waitFor(() => expect(run.sends).toHaveLength(2))
			expect(run.sends[1]?.effort).toBeUndefined()
		})

		const FAST = { providerId: 'openai', modelSummary: 'gpt-5.5' } as const

		it('ends fast mode from the next request of a fast reply, and takes it up again', async () => {
			const run = await replyRunning(FAST, { line: '/fast', says: 'Fast mode on' })
			expect(run.reply.speed).toBe('fast')
			expect(run.reply.liveSpeed?.()).toBeUndefined()
			await submit(run.harness, '/fast off')
			await run.says("Fast mode off. It applies from this reply's next request.")
			expect(run.reply.liveSpeed?.()).toBeNull()
			await submit(run.harness, '/fast on')
			await run.says("the standard rate. It applies from this reply's next request.")
			expect(run.reply.liveSpeed?.()).toBeUndefined()
			run.finish()
		})

		it('leaves a standard reply standard when fast mode is turned on beside it', async () => {
			const run = await replyRunning(FAST)
			await submit(run.harness, '/fast')
			await run.says('the standard rate. It applies from the next reply.')
			expect(run.reply.speed).toBeUndefined()
			expect(run.reply.liveSpeed?.()).toBeUndefined()
			run.finish()
			await frameShows(run.harness.lastFrame, 'Type a message')
			await submit(run.harness, 'and now?')
			await vi.waitFor(() => expect(run.sends).toHaveLength(2))
			expect(run.sends[1]?.speed).toBe('fast')
		})

		it('asks for fast mode of the model picked beside the reply', async () => {
			listedModels = [
				{ id: 'gpt-5.5', name: 'gpt-5.5' },
				{ id: 'gpt-4o', name: 'gpt-4o' },
			]
			const run = await replyRunning(FAST)
			await submit(run.harness, '/model openai/gpt-4o')
			await run.says('Using gpt-4o from the next request.')
			await submit(run.harness, '/fast')
			await run.says('Model "gpt-4o" has no fast mode')
			run.finish()
		})
	})

	it('opens and applies finite effort and permission choices without typed arguments', async () => {
		const efforts: unknown[] = []
		const modes: unknown[] = []
		createSession = async () => ({
			...sessionFixture('a-session'),
			reasoningEffortLevels: ['low', 'high'] as const,
			send: async function* (
				_messages: readonly Message[],
				opts?: SendOptions,
			): AsyncIterable<AgentEvent> {
				efforts.push(opts?.effort)
				modes.push(opts?.permissionMode)
				yield { kind: 'done', stopReason: 'end_turn' }
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, '/effort')
		await frameShows(harness.lastFrame, 'Select Reasoning Level for a-model')
		expect(harness.lastFrame()).toContain('default')
		expect(harness.lastFrame()).toContain('low')
		expect(harness.lastFrame()).toContain('high')
		harness.stdin.write('\x1b[F')
		harness.stdin.write('\x1b[H')
		harness.stdin.write('\x1b[6~')
		harness.stdin.write('\x1b[5~')
		harness.stdin.write('\x1b[B')
		harness.stdin.write('\r')
		await frameShows(harness.lastFrame, 'Set effort level to low and saved it as your default')

		await submit(harness, '/permissions')
		await frameShows(harness.lastFrame, 'Ask before changes')
		expect(harness.lastFrame()).toContain('Accept edits')
		expect(harness.lastFrame()).toContain('Plan (read-only)')
		expect(harness.lastFrame()).not.toContain('Preapproved tools only')
		harness.stdin.write('2')
		await frameShows(harness.lastFrame, 'Permissions: Accept edits for this conversation.')
		await submit(harness, 'use automatic file edits')
		await vi.waitFor(() => expect(modes).toEqual(['accept-edits']))

		await submit(harness, '/permissions')
		await frameShows(harness.lastFrame, 'More options')
		harness.stdin.write('3')
		await frameShows(harness.lastFrame, 'Permissions: Plan (read-only) for this conversation.')
		await submit(harness, 'plan the next change')
		await vi.waitFor(() => expect(modes).toEqual(['accept-edits', 'plan']))

		await submit(harness, '/permissions')
		await frameShows(harness.lastFrame, 'More options')
		// Every mode a person cycles through is listed; only the rest is under More.
		expect(harness.lastFrame()).toContain('Bypass permissions')
		expect(harness.lastFrame()).toContain('Auto')
		harness.stdin.write('6')
		await frameShows(harness.lastFrame, 'More permission options')
		expect(harness.lastFrame()).toContain('Preapproved tools only')
		expect(harness.lastFrame()).toContain('View rules')
		harness.stdin.write('\r')
		await frameShows(
			harness.lastFrame,
			'Permissions: Preapproved tools only for this conversation.',
		)
		await submit(harness, '/permissions')
		await frameShows(harness.lastFrame, 'More options')
		harness.stdin.write('6')
		await frameShows(harness.lastFrame, 'More permission options')
		harness.stdin.write('2')
		await frameShows(harness.lastFrame, 'Add a rule')
		await tick(40)
		harness.stdin.write('\x1b')
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(40)

		await submit(harness, 'use the selected settings')
		await vi.waitFor(() => expect(efforts).toEqual(['low', 'low', 'low']))
		expect(modes).toEqual(['accept-edits', 'plan', 'strict'])
	})

	it.each([
		{ name: 'permissions', usage: '/permissions' },
		{ name: 'memory', usage: '/memory' },
		{ name: 'team-release', usage: '/team-release [arguments]' },
		{ name: 'team-check', usage: '/team-check' },
	])('shows /help $name without executing the command', async ({ name, usage }) => {
		const customCommands: userCommandStore.UserCommand[] = [
			{
				name: 'team-release',
				description: 'Prepare a release for the team',
				template: 'Prepare release $ARGUMENTS',
				path: '/w/.namzu/commands/team-release.md',
				source: 'project',
			},
			{
				name: 'team-check',
				description: 'Check the project conventions',
				template: 'Check the project conventions',
				path: '/w/.namzu/commands/team-check.md',
				source: 'project',
			},
		]
		vi.spyOn(userCommandStore, 'discoverUserCommands').mockReturnValue(customCommands)
		const expand = vi.spyOn(userCommandStore, 'expandCommand')
		const remember = vi.spyOn(memoryStore, 'appendMemoryWithStatus').mockReturnValue({
			path: '/w/.namzu/MEMORY.md',
			scope: 'project',
			appended: true,
			includedInPrompt: true,
		})
		const read = vi.spyOn(memoryStore, 'readMemory').mockReturnValue({
			user: null,
			memory: null,
			project: 'Saved project guidance',
		})
		const send = vi.fn(sessionFixture().send)
		createSession = async () => ({
			...sessionFixture(),
			send,
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, `/help ${name}`)
		await frameShows(harness.lastFrame, 'Usage:')
		const frame = harness.lastFrame() ?? ''
		// The typed command, then its answer under `⎿`.
		expect(frame).toContain(`› /help ${name}`)
		expect(frame).toMatch(new RegExp(`⎿\\s+/${name}\\b`))
		expect(frame).toContain(usage)
		expect(frame).toContain('Type a message')
		expect(frame).not.toContain('Choose a command')
		expect(frame).not.toContain('Search:')
		const custom = customCommands.find((command) => command.name === name)
		if (custom) {
			expect(frame).toContain(custom.description)
			expect(frame).toContain(custom.path)
			if (!custom.template.includes('$ARGUMENTS')) expect(frame).not.toContain('[arguments]')
		}
		expect(remember).not.toHaveBeenCalled()
		expect(read).not.toHaveBeenCalled()
		expect(expand).not.toHaveBeenCalled()
		expect(writePrefs).not.toHaveBeenCalled()
		expect(send).not.toHaveBeenCalled()
	})

	it('forwards the automatic memory recall opt-out into the interactive session', async () => {
		const create = vi.fn(async () => sessionFixture())
		createSession = create
		const harness = render(
			<App
				ctx={{ ...ctx, memory: { recall: false }, sessionOptions: { memory: { recall: false } } }}
			/>,
		)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await vi.waitFor(() =>
			expect(create).toHaveBeenCalledWith(
				expect.anything(),
				expect.anything(),
				expect.objectContaining({ memory: { recall: false } }),
			),
		)
	})

	it('shows saved memory to the operator without prompt instructions or inspection writes', async () => {
		const fact = 'Use pnpm for this project'
		const path = '/w/.namzu/MEMORY.md'
		const remember = vi.spyOn(memoryStore, 'appendMemoryWithStatus')
		const read = vi.spyOn(memoryStore, 'readMemory').mockReturnValue({
			user: null,
			memory: null,
			project: `- ${fact}`,
		})
		vi.spyOn(memoryStore, 'projectMemoryFilePath').mockReturnValue(path)
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)
		// A session with no stored memory refuses the note: it never goes into
		// the repository's .namzu/MEMORY.md.
		await submit(harness, `/memory add ${fact}`)
		await frameShows(harness.lastFrame, 'The note was not saved')

		for (const command of ['/memory show', '/memory list']) {
			const previousReads = read.mock.calls.length
			await submit(harness, command)
			await vi.waitFor(() => expect(read.mock.calls.length).toBe(previousReads + 1))
			await frameShows(harness.lastFrame, 'Project memory')
			const frame = harness.lastFrame() ?? ''
			expect(frame).toMatch(/Project memory\n\s+\/w\/\.namzu\/MEMORY\.md/)
			expect(frame).toContain(fact)
			expect(frame).not.toContain('The following is persistent context')
			expect(frame).not.toContain('Do not repeat it back')
		}
		expect(remember).not.toHaveBeenCalled()
	})

	it.each([
		['/memory add STAGING_IS_READ_ONLY', undefined],
		['/memory add --type feedback STAGING_IS_READ_ONLY', 'feedback'],
	] as const)(
		'writes %s as a typed memory through the session, not the curated file',
		async (command, type) => {
			const append = vi.spyOn(memoryStore, 'appendMemoryWithStatus')
			const rememberNote = vi.fn(async (_text: string, noteType?: string) => ({
				saved: true,
				type: (noteType ?? 'project') as 'project',
				name: 'staging-is-read-only',
				path: '/state/memory/staging-is-read-only.md',
			}))
			const storedMemoryIndex = vi.fn(async () => ({
				directory: '/state/memory',
				index: {
					text: '- [staging-is-read-only](staging-is-read-only.md) — STAGING_IS_READ_ONLY',
					total: 1,
					omitted: 0,
				},
				derived: {
					text: '- [fixed-the-flake](fixed-the-flake.md) — RUN_RECORDED',
					total: 1,
					omitted: 0,
				},
			}))
			vi.spyOn(memoryStore, 'readMemory').mockReturnValue({
				user: null,
				memory: null,
				project: null,
			})
			createSession = async () => ({ ...sessionFixture(), rememberNote, storedMemoryIndex })
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)
			await submit(harness, command)
			await vi.waitFor(() =>
				expect(rememberNote).toHaveBeenCalledWith('STAGING_IS_READ_ONLY', type),
			)
			await frameShows(harness.lastFrame, '/state/memory/staging-is-read-only.md')
			expect(append).not.toHaveBeenCalled()
			await submit(harness, '/memory show')
			await frameShows(harness.lastFrame, 'Stored memories (1)')
			expect(harness.lastFrame() ?? '').toContain('[staging-is-read-only](staging-is-read-only.md)')
			await frameShows(harness.lastFrame, 'Recorded by turns (1)')
			expect(harness.lastFrame() ?? '').toContain('RUN_RECORDED')
		},
	)

	describe('/memory picker', () => {
		let directory = ''
		let store: MarkdownMemoryStore

		beforeEach(async () => {
			directory = mkdtempSync(join(tmpdir(), 'namzu-memory-picker-'))
			store = new MarkdownMemoryStore({ directory })
			await store.create({
				title: 'Use pnpm',
				summary: 's',
				content: 'Run pnpm test.',
				name: 'use-pnpm',
				type: 'project',
			})
			await store.create({
				title: 'Fixed the flake',
				summary: 's',
				content: 'A turn fixed a flaky test.',
				name: 'fixed-the-flake',
				metadata: { source: 'session-memory' },
			})
			createSession = async () => ({
				...sessionFixture(),
				storedMemories: {
					load: () => loadManagedMemories(store, directory),
					read: (item) => readMemoryBody(store, item.id),
					remove: (item) => deleteManagedMemory(store, item),
					removeRecorded: (items) => deleteRecordedMemories(store, items),
					removeAll: (items) => deleteMemories(store, items),
				},
			})
		})

		afterEach(() => {
			rmSync(directory, { recursive: true, force: true })
		})

		it('lists memories, shows one, and deletes it after a second question', async () => {
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)
			await submit(harness, '/memory')
			// The switches come first; the rows that delete come last.
			await frameShows(harness.lastFrame, '[x] Use saved memory')
			harness.stdin.write('\x1b[F')
			await frameShows(harness.lastFrame, 'Delete all 2 memories')
			expect(harness.lastFrame() ?? '').toContain('Delete the 1 memory recorded by a turn')
			for (let up = 0; up < 3; up += 1) {
				harness.stdin.write('\x1b[A')
				await tick(40)
			}
			harness.stdin.write('\r')
			await frameShows(harness.lastFrame, 'Show')
			harness.stdin.write('\x1b[B')
			await tick(40)
			harness.stdin.write('\r')
			await frameShows(harness.lastFrame, 'Delete “Use pnpm”?')
			expect(existsSync(join(directory, 'use-pnpm.md'))).toBe(true)
			harness.stdin.write('\x1b[B')
			await tick(40)
			harness.stdin.write('\r')
			await frameShows(harness.lastFrame, 'Namzu will not recall it again.')
			expect(existsSync(join(directory, 'use-pnpm.md'))).toBe(false)
			expect(existsSync(join(directory, 'fixed-the-flake.md'))).toBe(true)
		})

		it('flips a memory switch on Enter, saves it and stays on the screen', async () => {
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)
			await submit(harness, '/memory')
			await frameShows(harness.lastFrame, '[x] Use saved memory')
			await tick(40)
			harness.stdin.write('\r')
			await frameShows(harness.lastFrame, '[ ] Use saved memory')
			expect(readFileSync(userConfigPath(), 'utf8')).toContain('recall: false')
			harness.stdin.write('\r')
			await frameShows(harness.lastFrame, '[x] Use saved memory')
			expect(readFileSync(userConfigPath(), 'utf8')).toContain('recall: true')
			deleteUserConfigValue(['memory', 'recall'])
		})

		it('deletes all recorded by turns and keeps the ones someone chose', async () => {
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)
			await submit(harness, '/memory delete --recorded')
			await frameShows(harness.lastFrame, 'Delete the memory recorded by a turn?')
			expect(existsSync(join(directory, 'fixed-the-flake.md'))).toBe(true)
			harness.stdin.write('\x1b[B')
			await tick(40)
			harness.stdin.write('\r')
			await frameShows(harness.lastFrame, 'Deleted 1 memory recorded by turns.')
			expect(existsSync(join(directory, 'fixed-the-flake.md'))).toBe(false)
			expect(existsSync(join(directory, 'use-pnpm.md'))).toBe(true)
		})

		it('deletes every memory from the last row, after a question that starts on Keep', async () => {
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)
			await submit(harness, '/memory')
			await frameShows(harness.lastFrame, '[x] Use saved memory')
			harness.stdin.write('\x1b[F')
			await frameShows(harness.lastFrame, 'Delete all 2 memories')
			await tick(40)
			harness.stdin.write('\r')
			await frameShows(harness.lastFrame, 'Delete all 2 memories?')
			harness.stdin.write('\r')
			await vi.waitFor(() => expect(harness.lastFrame() ?? '').not.toContain('memories?'))
			expect(existsSync(join(directory, 'use-pnpm.md'))).toBe(true)
			await submit(harness, '/memory delete --all')
			await frameShows(harness.lastFrame, 'Delete all 2 memories?')
			harness.stdin.write('\x1b[B')
			await tick(40)
			harness.stdin.write('\r')
			await frameShows(harness.lastFrame, 'Deleted 2 memories. Namzu will not recall them again.')
			expect(existsSync(join(directory, 'use-pnpm.md'))).toBe(false)
			expect(existsSync(join(directory, 'fixed-the-flake.md'))).toBe(false)
		})

		it('says plainly when no memory has that name', async () => {
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)
			await submit(harness, '/memory delete nothing-here')
			await frameShows(harness.lastFrame, 'No memory named “nothing-here”. /memory lists them.')
		})
	})

	it('reports saved but clipped memory for /memory --user add', async () => {
		const path = '/home/.namzu/MEMORY.md'
		const remember = vi
			.spyOn(memoryStore, 'appendMemoryWithStatus')
			.mockReturnValue({ path, scope: 'user', appended: true, includedInPrompt: false })
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)
		await submit(harness, '/memory --user add NEW_NOTE')
		await frameShows(harness.lastFrame, 'not be fully included')
		expect(harness.lastFrame()).toContain(path)
		expect(harness.lastFrame()).not.toContain('Remembered')
		expect(remember).toHaveBeenCalledExactlyOnceWith('NEW_NOTE', {
			scope: 'user',
			cwd: ctx.cwd,
		})
	})

	it('sends a line that starts with # to the model as written, and says once where notes go', async () => {
		const remember = vi.spyOn(memoryStore, 'appendMemoryWithStatus')
		const rememberNote = vi.fn(async () => ({ saved: false }) as never)
		const sent: unknown[] = []
		createSession = async () => ({
			...sessionFixture(),
			rememberNote,
			send: async function* (messages): AsyncIterable<AgentEvent> {
				sent.push(messages.at(-1)?.content)
				yield { kind: 'done', stopReason: 'end_turn' }
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)
		await submit(harness, '# NEW_NOTE')
		await frameShows(harness.lastFrame, '# no longer saves a note · /memory add')
		await vi.waitFor(() => expect(sent).toEqual(['# NEW_NOTE']))
		expect(rememberNote).not.toHaveBeenCalled()
		expect(remember).not.toHaveBeenCalled()
	})

	it.each(['/memory add NEW_NOTE', '/memory add --type feedback NEW_NOTE'])(
		'never writes %s into the repository file when the session has no stored memory',
		async (command) => {
			const remember = vi.spyOn(memoryStore, 'appendMemoryWithStatus')
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)
			await submit(harness, command)
			await frameShows(harness.lastFrame, 'The note was not saved')
			expect(harness.lastFrame()).toContain('.namzu/MEMORY.md yourself')
			expect(harness.lastFrame()).not.toContain('Remembered')
			expect(remember).not.toHaveBeenCalled()
		},
	)

	it('shows the selected mode in Settings and applies a preset only when one is chosen', async () => {
		const modes: unknown[] = []
		createSession = async () => ({
			...sessionFixture(),
			promptExemptTools: () => ['glob', 'read'],
			send: async function* (_messages, opts): AsyncIterable<AgentEvent> {
				modes.push(opts?.permissionMode)
				yield { kind: 'done', stopReason: 'end_turn' }
			},
		})
		const harness = render(<App ctx={{ ...ctx, skipPermissions: true }} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, '/settings')
		await frameShows(harness.lastFrame, 'Configuration')
		harness.stdin.write('\x1b[D')
		await frameShows(harness.lastFrame, 'Reasoning effort')
		expect(harness.lastFrame()).toContain('Bypass permissions')
		expect(harness.lastFrame()).not.toContain('/status config')
		harness.stdin.write('/')
		await tick(40)
		harness.stdin.write('permission mode')
		await tick(40)
		harness.stdin.write('\r')
		await frameShows(harness.lastFrame, 'Current: Bypass permissions')
		expect(harness.lastFrame()).not.toContain('Never prompted')
		expect(harness.lastFrame()).toMatch(/Bypass permissions\s+\[current\]/)
		harness.stdin.write('6')
		await frameShows(harness.lastFrame, 'More permission options')
		harness.stdin.write('\x1b')
		await frameShows(harness.lastFrame, 'Plan (read-only)')
		harness.stdin.write('\x1b')
		await frameShows(harness.lastFrame, 'Configuration')
		await tick(40)

		harness.stdin.write('\r')
		await frameShows(harness.lastFrame, 'Ask before changes')
		harness.stdin.write('1')
		await frameShows(harness.lastFrame, 'Permissions: Ask before changes for this conversation.')
		// The settings screen comes back with the new mode; Esc leaves the search, then it.
		await frameShows(harness.lastFrame, 'Configuration')
		await tick(40)
		harness.stdin.write('\x1b')
		await tick(40)
		harness.stdin.write('\x1b')
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(40)
		await submit(harness, 'continue with approvals')
		await vi.waitFor(() => expect(modes).toEqual(['prompt']))
	})

	it('keeps strict visible while browsing and cancelling permission options', async () => {
		const sent: unknown[] = []
		createSession = async () => ({
			...sessionFixture(),
			send: async function* (_messages, opts): AsyncIterable<AgentEvent> {
				sent.push(opts?.permissionMode)
				yield { kind: 'done', stopReason: 'end_turn' }
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)
		await submit(harness, '/permissions strict')
		await frameShows(
			harness.lastFrame,
			'Permissions: Preapproved tools only for this conversation.',
		)
		await submit(harness, '/permissions')
		await frameShows(harness.lastFrame, 'Current: Preapproved tools only')
		expect(harness.lastFrame()).toMatch(/More options\s+\[current\]/)
		harness.stdin.write('6')
		await frameShows(harness.lastFrame, 'More permission options')
		harness.stdin.write('\x1b')
		await frameShows(harness.lastFrame, 'Plan (read-only)')
		harness.stdin.write('\x1b')
		await vi.waitFor(() => expect(harness.lastFrame()).not.toContain('More options'))
		await submit(harness, 'keep this mode')
		await vi.waitFor(() => expect(sent).toEqual(['strict']))
	})

	it('lists auto as a mode of its own, marks it current, and sends the classifier mode', async () => {
		const sent: unknown[] = []
		createSession = async () => ({
			...sessionFixture(),
			send: async function* (_messages, opts): AsyncIterable<AgentEvent> {
				sent.push(opts?.permissionMode)
				yield { kind: 'done', stopReason: 'end_turn' }
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)
		await submit(harness, '/permissions auto')
		await frameShows(harness.lastFrame, 'Permissions: Auto for this conversation.')
		await submit(harness, '/permissions')
		await frameShows(harness.lastFrame, 'Current: Auto')
		expect(harness.lastFrame()).toMatch(/Auto\s+\[current\]/)
		harness.stdin.write('\x1b')
		await vi.waitFor(() => expect(harness.lastFrame()).not.toContain('More options'))
		await submit(harness, 'keep this mode')
		await vi.waitFor(() => expect(sent).toEqual(['classify']))
	})

	it('applies and clears reasoning effort at the mounted App send boundary', async () => {
		const efforts: unknown[] = []
		createSession = async () => ({
			...sessionFixture('a-session'),
			reasoningEffortLevels: ['max'] as const,
			send: async function* (
				_messages: readonly Message[],
				opts?: SendOptions,
			): AsyncIterable<AgentEvent> {
				efforts.push(opts?.effort)
				yield { kind: 'done', stopReason: 'end_turn' }
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, '/effort max')
		await frameShows(harness.lastFrame, 'Set effort level to max (this conversation)')
		await submit(harness, 'first turn')
		await vi.waitFor(() => expect(efforts).toEqual(['max']))
		await frameShows(harness.lastFrame, 'Type a message')

		await submit(harness, '/effort default')
		await frameShows(harness.lastFrame, 'Effort level set to default (this conversation)')
		await submit(harness, 'second turn')
		await vi.waitFor(() => expect(efforts).toEqual(['max', undefined]))
	})

	it('steps from the published model default without wrapping at a boundary', async () => {
		const efforts: unknown[] = []
		createSession = async () => ({
			...sessionFixture('a-session'),
			reasoningEffortLevels: ['low', 'medium', 'high', 'xhigh'] as const,
			reasoningEffortDefault: 'high' as const,
			send: async function* (
				_messages: readonly Message[],
				opts?: SendOptions,
			): AsyncIterable<AgentEvent> {
				efforts.push(opts?.effort)
				yield { kind: 'done', stopReason: 'end_turn' }
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		harness.stdin.write('\x1b[1;2A')
		await frameShows(harness.lastFrame, 'Set effort level to xhigh (this conversation)')
		harness.stdin.write('\x1b[1;2A')
		await frameShows(harness.lastFrame, 'already at the highest shortcut level (xhigh)')
		await submit(harness, 'raised once')
		await vi.waitFor(() => expect(efforts).toEqual(['xhigh']))
		await frameShows(harness.lastFrame, 'Type a message')

		await submit(harness, '/effort default')
		await frameShows(harness.lastFrame, 'Effort level set to default (this conversation)')
		harness.stdin.write('\x1b[1;2B')
		await frameShows(harness.lastFrame, 'Set effort level to medium (this conversation)')
		await submit(harness, 'lowered once')
		await vi.waitFor(() => expect(efforts).toEqual(['xhigh', 'medium']))
	})

	it('does not invent a shortcut anchor when the chain has no exact default', async () => {
		const efforts: unknown[] = []
		createSession = async () => ({
			...sessionFixture('a-session'),
			reasoningEffortLevels: ['low', 'medium', 'high'] as const,
			send: async function* (
				_messages: readonly Message[],
				opts?: SendOptions,
			): AsyncIterable<AgentEvent> {
				efforts.push(opts?.effort)
				yield { kind: 'done', stopReason: 'end_turn' }
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		harness.stdin.write('\x1b[1;2A')
		await frameShows(harness.lastFrame, 'does not publish one exact')
		await submit(harness, 'keep provider default')
		await vi.waitFor(() => expect(efforts).toEqual([undefined]))
	})

	it('releases a failed turn queue only after a usable replacement is published', async () => {
		detectedProviders = [...DETECTED, DETECTED_B]
		const releaseFailure = deferred<void>()
		let aSends = 0
		const aEfforts: unknown[] = []
		const bHistories: Message[][] = []
		const bEfforts: unknown[] = []
		const a = {
			...sessionFixture('a-session'),
			reasoningEffortLevels: ['max'] as const,
			send: async function* (
				_messages: readonly Message[],
				opts?: SendOptions,
			): AsyncIterable<AgentEvent> {
				aSends += 1
				aEfforts.push(opts?.effort)
				await releaseFailure.promise
				yield { kind: 'error', message: 'A rejected the attachment' }
			},
		}
		const b = {
			...sessionFixture('b-session'),
			reasoningEffortLevels: [] as const,
			send: async function* (
				messages: readonly Message[],
				opts?: SendOptions,
			): AsyncIterable<AgentEvent> {
				bHistories.push([...messages])
				bEfforts.push(opts?.effort)
				yield { kind: 'done', stopReason: 'end_turn' }
			},
		}
		createSession = async (prefs) => (prefs.providers[0]?.id === 'deepseek' ? b : a)
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)
		await submit(harness, '/effort max')
		await frameShows(harness.lastFrame, 'Set effort level to max (this conversation)')

		await submit(harness, 'unsupported premise')
		await vi.waitFor(() => expect(aSends).toBe(1))
		expect(aEfforts).toEqual(['max'])
		await submit(harness, 'dependent queue')
		releaseFailure.resolve()
		await frameShows(harness.lastFrame, 'Paused after the failed reply')
		expect(bHistories).toEqual([])

		await submit(harness, '/model')
		await frameShows(harness.lastFrame, 'Choose a model')
		harness.stdin.write('p')
		await frameShows(harness.lastFrame, 'Choose a provider')
		harness.stdin.write('\x1B[B')
		await tick()
		harness.stdin.write('\r')
		await frameShows(harness.lastFrame, 'Choose a model')
		await tick(60)
		harness.stdin.write('\r')
		await frameShows(harness.lastFrame, 'Set model to b-session-model and saved it as your default')
		await vi.waitFor(() => expect(bHistories).toHaveLength(1))

		expect(bHistories[0]?.at(-1)).toMatchObject({
			role: 'user',
			content: 'dependent queue',
		})
		// Model publication is a single transition: the old model's selection is
		// cleared before the replacement releases this already-queued turn.
		expect(bEfforts).toEqual([undefined])
	})

	it('keeps the failed turn queue paused when replacement construction is refused', async () => {
		detectedProviders = [...DETECTED, DETECTED_B]
		const releaseFailure = deferred<void>()
		let aSends = 0
		const a = {
			...sessionFixture('a-session'),
			send: async function* (): AsyncIterable<AgentEvent> {
				aSends += 1
				await releaseFailure.promise
				yield { kind: 'error', message: 'A failed' }
			},
		}
		createSession = async (prefs) => {
			if (prefs.providers[0]?.id === 'deepseek') throw new StartupRefusal('B unavailable.')
			return a
		}
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, 'failing premise')
		await vi.waitFor(() => expect(aSends).toBe(1))
		await submit(harness, 'must remain paused')
		releaseFailure.resolve()
		await frameShows(harness.lastFrame, 'Paused after the failed reply')

		await submit(harness, '/model')
		await frameShows(harness.lastFrame, 'Choose a model')
		harness.stdin.write('p')
		await frameShows(harness.lastFrame, 'Choose a provider')
		harness.stdin.write('\x1B[B')
		await tick()
		harness.stdin.write('\r')
		await frameShows(harness.lastFrame, 'Choose a model')
		await tick(60)
		harness.stdin.write('\r')
		await frameShows(harness.lastFrame, 'B unavailable.')
		harness.stdin.write('\x1B')
		await frameShows(harness.lastFrame, 'Choose a provider')
		harness.stdin.write('\x1B')
		await frameShows(harness.lastFrame, 'Paused after the failed reply')
		await tick(100)

		expect(aSends).toBe(1)
	})

	it('keeps the newest session when an older construction settles last', async () => {
		withSession = false
		detectedProviders = [...DETECTED, DETECTED_B]
		const a = deferred<AgentSession>()
		const b = deferred<AgentSession>()
		const closeA = vi.fn(async () => {})
		const closeB = vi.fn(async () => {})
		const constructed: string[] = []
		createSession = async (prefs) => {
			const id = prefs.providers[0]?.id ?? 'none'
			constructed.push(id)
			return id === 'openai' ? a.promise : b.promise
		}
		const { stdin, lastFrame } = await pickerOnFirstRun()

		// Start A, then back out while its session construction is still pending.
		stdin.write('\r')
		await frameShows(lastFrame, 'Choose a model')
		await tick(60)
		stdin.write('\r')
		await vi.waitFor(() => expect(constructed).toEqual(['openai']))
		stdin.write('\x1B')
		await frameShows(lastFrame, 'Choose a provider')

		// Select B and let the newer construction publish first.
		stdin.write('\x1B[B')
		await tick()
		stdin.write('\r')
		await frameShows(lastFrame, 'Choose a model')
		await tick(60)
		stdin.write('\r')
		await vi.waitFor(() => expect(constructed).toEqual(['openai', 'deepseek']))
		b.resolve(sessionFixture('b-session', closeB))
		await frameShows(lastFrame, 'Set model to b-session-model and saved it as your default')
		expect(lastFrame()).toContain('Set model to b-session-model and saved it as your default')

		// A is no longer the owner. Its late object is disposed, not published over B.
		a.resolve(sessionFixture('a-session', closeA))
		await vi.waitFor(() => expect(closeA).toHaveBeenCalledTimes(1))
		expect(closeB).not.toHaveBeenCalled()
		expect(lastFrame()).toContain('Set model to b-session-model and saved it as your default')
		expect(lastFrame()).not.toContain('Set model to a-model and saved it as your default')
		expect(writePrefs.mock.calls.at(-1)?.[0]).toMatchObject({
			providers: [{ id: 'deepseek' }],
		})
	})

	it('keeps the current session when the selected session cannot be constructed', async () => {
		detectedProviders = [...DETECTED, DETECTED_B]
		const closeA = vi.fn(async () => {})
		const aEfforts: unknown[] = []
		const a = {
			...sessionFixture('a-session', closeA),
			reasoningEffortLevels: ['max'] as const,
			send: async function* (
				_messages: readonly Message[],
				opts?: SendOptions,
			): AsyncIterable<AgentEvent> {
				aEfforts.push(opts?.effort)
				yield { kind: 'done', stopReason: 'end_turn' }
			},
		}
		const failure = new StartupRefusal('Required sandbox unavailable.')
		createSession = async (prefs) => {
			const id = prefs.providers[0]?.id
			if (id === 'deepseek') throw failure
			return a
		}
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)
		await submit(harness, '/effort max')
		await frameShows(harness.lastFrame, 'Set effort level to max (this conversation)')
		await submit(harness, '/model')
		await frameShows(harness.lastFrame, 'Choose a model')
		harness.stdin.write('p')
		await frameShows(harness.lastFrame, 'Choose a provider')
		// The frame can publish before Ink installs the picker input handler.
		// Let that handler own stdin before sending the selection, otherwise a
		// preceding test's delayed escape parsing can make Enter disappear.
		await tick(60)
		const { stdin, lastFrame } = harness

		stdin.write('\x1B[B')
		await tick()
		stdin.write('\r')
		await frameShows(lastFrame, 'Choose a model')
		await tick(60)
		stdin.write('\r')
		await frameShows(lastFrame, failure.message)

		expect(lastFrame()).toContain('Could not start the selected provider')
		expect(lastFrame()).toContain(failure.message)
		expect(closeA).not.toHaveBeenCalled()

		// Back through the model step, then out of /model to the still-live A.
		stdin.write('\x1B')
		await frameShows(lastFrame, 'Choose a provider')
		stdin.write('\x1B')
		await frameShows(lastFrame, 'Type a message')
		expect(lastFrame()).toContain('effort max')
		expect(lastFrame()).toContain('a-model')
		expect(closeA).not.toHaveBeenCalled()
		await submit(harness, 'still use max')
		await vi.waitFor(() => expect(aEfforts).toEqual(['max']))
	})

	it('does not replace a working session with a provider-less candidate', async () => {
		detectedProviders = [...DETECTED, DETECTED_B]
		const closeA = vi.fn(async () => {})
		const closeB = vi.fn(async () => {})
		const unavailable = 'B provider is unavailable'
		const sendA = vi.fn(sessionFixture().send)
		createSession = async (prefs) => {
			const id = prefs.providers[0]?.id
			if (id !== 'deepseek') return { ...sessionFixture('a-session', closeA), send: sendA }
			return {
				...sessionFixture('b-session', closeB),
				hasProvider: false,
				errorHint: unavailable,
			}
		}
		const screen = await renderToScreen(<App ctx={ctx} />, { cols: 100, rows: 24 })
		mountedScreens.push(screen)
		await screenShows(screen, 'Type a message')
		screen.press('/model')
		await screen.waitForRender()
		screen.press('\r')
		await screenShows(screen, 'a-model (current)')
		screen.press('p')
		await screenShows(screen, 'Choose a provider')
		screen.press('\x1B[B')
		await screen.waitForRender()
		// Row two by its VENDOR name: the row is the vendor's, whichever of its
		// provider ids discovery happened to find.
		expect(screen.viewport().join('\n')).toContain(`› 2. ${VENDOR_NAMES.deepseek}`)
		screen.press('\r')
		await screenShows(screen, 'b-default-model')
		screen.press('\r')
		await screenShows(screen, unavailable)

		expect(screen.viewport().join('\n')).toContain(unavailable)
		expect(closeB).toHaveBeenCalledTimes(1)
		expect(closeA).not.toHaveBeenCalled()

		// A refused construction returns to the provider menu. Cancel that
		// visible menu once; an earlier title in scrollback is not the live phase.
		await screenShows(screen, 'Choose a provider')
		screen.press('\x1B')
		await screenShows(screen, 'Type a message')
		expect(screen.viewport().join('\n')).toContain('a-model')
		expect(closeA).not.toHaveBeenCalled()
		screen.press('still use the original provider')
		await screen.waitForRender()
		screen.press('\r')
		await vi.waitFor(() => expect(sendA).toHaveBeenCalledTimes(1))
	})

	it('disposes a typed-credential session when its picker operation is withdrawn', async () => {
		withSession = false
		emptyDetection = true
		const candidate = deferred<AgentSession>()
		const closeCandidate = vi.fn(async () => {})
		let constructionStarted = false
		createSession = async () => {
			constructionStarted = true
			return candidate.promise
		}
		const { stdin, lastFrame } = await pickerOnFirstRun('Connect a model to start')

		stdin.write('k')
		await frameShows(lastFrame, 'Paste an API key')
		stdin.write('sk-ant-api03-notarealkey-0123beef')
		await tick()
		stdin.write('\r')
		await vi.waitFor(() => expect(constructionStarted).toBe(true))

		stdin.write('\x1B')
		await frameShows(lastFrame, 'Choose a provider')
		candidate.resolve(sessionFixture('late-credential-session', closeCandidate))
		await vi.waitFor(() => expect(closeCandidate).toHaveBeenCalledTimes(1))

		expect(lastFrame()).not.toContain('Set model to a-model and saved it as your default')
	})
})

describe('cancelling the picker opened by /model', () => {
	it('keeps one terminal-owned banner through a complete model-picker round trip', async () => {
		detectedProviders = DETECTED
		const create = vi.fn(async () => sessionFixture('catalog-provider'))
		createSession = create
		const screen = await renderToScreen(<App ctx={ctx} />, { cols: 100, rows: 24 })
		mountedScreens.push(screen)
		await screenShows(screen, 'a-model')
		expect(create).toHaveBeenCalledTimes(1)
		expect(screen.scrollback().join('\n')).not.toContain(
			'Set model to a-model and saved it as your default',
		)

		screen.press('/model')
		await screen.waitForRender()
		screen.press('\r')
		await screenShows(screen, 'a-model (current)')
		expect(screen.viewport().join('\n')).toContain('Choose a model')
		screen.press('\r')
		await screenMatchCount(screen, /Set model to a-model and saved it as your default/g, 1)
		expect(create).toHaveBeenCalledTimes(2)

		const painted = screen.scrollback().join('\n')
		expect(painted.match(/Namzu v0\.0\.0-test/g)).toHaveLength(1)
		expect(painted.match(/Set model to a-model and saved it as your default/g)).toHaveLength(1)
	})

	it('returns to the session that was already running', async () => {
		// The defect: declining to change model threw away a working session,
		// landing on a phase whose composer is disabled and from which `/model`
		// cannot be typed again.
		const { stdin, lastFrame } = await providerPickerFromModelCommand()

		stdin.write('\x1B')
		await frameShows(lastFrame, 'Type a message')

		expect(lastFrame(), 'did not return to the chat').toContain('Type a message')
		expect(exited, 'cancelling a re-pick exited the program').toBe(false)
	})

	it('leaves the composer usable, which is what being stranded took away', async () => {
		// The sharper form of the same claim. `unhealthy` disables the composer,
		// and `/model` cannot be typed from there either — so the operator had
		// no way back to the picker and no way to talk to the agent. Asserting
		// on the hint text would not have caught this: the ready hint ends with
		// the same "Ctrl+C ×2 to exit" the unhealthy hint consists of.
		const { stdin, lastFrame } = await providerPickerFromModelCommand()

		stdin.write('\x1B')
		await frameShows(lastFrame, 'Type a message')

		stdin.write('still here')
		await frameShows(lastFrame, 'still here')

		expect(lastFrame(), 'the composer would not accept input').toContain('still here')
	})
})

describe('cancelling the picker on first run', () => {
	it('leaves the program, because there is nothing behind it', async () => {
		const { stdin } = await pickerOnFirstRun()

		stdin.write('\x1B')
		await exitedWithin()

		expect(exited, 'esc on the first-run picker did not exit').toBe(true)
	})

	it('cancels a sign-in whose handle arrives after the picker was left', async () => {
		emptyDetection = true
		let release: (login: Awaited<ReturnType<typeof beginLogin>>) => void = () => {}
		let pickerSignal: AbortSignal | undefined
		const pendingStart = new Promise<Awaited<ReturnType<typeof beginLogin>>>((resolve) => {
			release = resolve
		})
		const cancel = vi.fn()
		beginLogin = (options = {}) => {
			pickerSignal = options.signal
			return pendingStart
		}
		const { stdin, lastFrame } = await pickerOnFirstRun('Connect a model to start')

		await tick(80)
		stdin.write('l')
		await frameShows(lastFrame, 'Choose a subscription')
		stdin.write('\r')
		await vi.waitFor(() => expect(pickerSignal).toBeDefined())
		stdin.write('\x1B')
		// Escape here cancels the sign-in sub-view and returns to the picker
		// behind it rather than exiting the whole program — unlike every other
		// `exitedWithin()` call in this file, so it waits on the actual
		// post-condition (the picker's own transport aborted) instead.
		await vi.waitFor(() => expect(pickerSignal?.aborted).toBe(true))

		release({
			url: 'https://example.test/authorize',
			redirectUri: 'https://callback.example.test/oauth/code',
			completeWithPastedCode: async () => ({ ok: false, reason: 'not used' }),
			cancel,
		})
		await tick(80)

		expect(cancel).toHaveBeenCalledTimes(1)
		expect(probeCalls, 'a cancelled login re-probed the machine').toBe(1)
		expect(lastFrame()).not.toContain('example.test')
	})
})

describe('Ctrl+C in the picker', () => {
	it('exits on first run', async () => {
		// The first screen a new user sees. Ink runs with `exitOnCtrlC: false`
		// and this handler used to be switched off for the whole picker phase,
		// so the key did nothing whatsoever.
		const { stdin } = await pickerOnFirstRun()

		stdin.write('\x03')
		await exitedWithin()

		expect(exited, 'Ctrl+C did nothing in the picker').toBe(true)
	})

	it('exits from a picker opened by /model too', async () => {
		const { stdin } = await providerPickerFromModelCommand()

		stdin.write('\x03')
		await exitedWithin()

		expect(exited).toBe(true)
	})

	it('does not disturb the keys the picker owns', async () => {
		// Making App's handler active for this phase must not make it a second
		// consumer of navigation. Down-arrow still belongs to the picker.
		const { stdin, lastFrame } = await pickerOnFirstRun()

		stdin.write('[B')
		await tick(80)

		expect(exited, 'an arrow key exited the program').toBe(false)
		expect(lastFrame(), 'the picker stopped drawing').toContain('Choose a provider')
	})
})

describe('Ctrl+C from a ready conversation', () => {
	it('does not invent a resume id before any conversation has started', async () => {
		const summaries: TuiExitSummary[] = []
		const harness = render(<App ctx={ctx} onExitSummary={(summary) => summaries.push(summary)} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')

		harness.stdin.write('\x03')
		await frameShows(harness.lastFrame, 'Press Ctrl-C again to exit')
		harness.stdin.write('\x03')
		await exitedWithin()

		expect(summaries).toEqual([{}])
		expect(startConversationCalls).toBe(0)
	})

	it('arms exit with a footer hint, not a transcript row, and a second Ctrl+D exits', async () => {
		const summaries: TuiExitSummary[] = []
		const harness = render(<App ctx={ctx} onExitSummary={(summary) => summaries.push(summary)} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		harness.stdin.write('\x04')
		await frameShows(harness.lastFrame, 'Press Ctrl-D again to exit')
		expect(exited).toBe(false)
		harness.stdin.write('\x04')
		await exitedWithin()

		expect(summaries).toEqual([{}])
	})

	it('leaves Ctrl+D to the composer when something is typed', async () => {
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		harness.stdin.write('abc')
		await frameShows(harness.lastFrame, 'abc')
		harness.stdin.write('\x04')
		await tick(120)

		expect(harness.lastFrame()).not.toContain('again to exit')
		expect(exited).toBe(false)
	})

	it('forgets the armed exit after 800 ms: the hint goes and the next press only re-arms', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true })
		try {
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)

			harness.stdin.write('\x03')
			await frameShows(harness.lastFrame, 'Press Ctrl-C again to exit')
			await vi.advanceTimersByTimeAsync(700)
			expect(harness.lastFrame()).toContain('Press Ctrl-C again to exit')
			await vi.advanceTimersByTimeAsync(200)
			await vi.waitFor(() => expect(harness.lastFrame()).not.toContain('again to exit'))

			harness.stdin.write('\x03')
			await frameShows(harness.lastFrame, 'Press Ctrl-C again to exit')
			expect(exited, 'a press after the window must only arm again').toBe(false)
		} finally {
			vi.useRealTimers()
		}
	})

	describe('while the session close is held by a session_end hook', () => {
		// The close never settles here, as it does while a hook runs to its
		// deadline. The program leaves when the bound runs out, and the bound is
		// the host's five seconds plus what the hooks may spend.
		async function exitWith(budgetMs: number | undefined, advanceMs: number): Promise<void> {
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true })
			createSession = async () => ({
				...sessionFixture(
					'held-session',
					vi.fn(() => new Promise<void>(() => {})),
				),
				...(budgetMs !== undefined ? { sessionEndBudgetMs: budgetMs } : {}),
			})
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)
			harness.stdin.write('\x03')
			await frameShows(harness.lastFrame, 'Press Ctrl-C again to exit')
			harness.stdin.write('\x03')
			await vi.advanceTimersByTimeAsync(advanceMs)
		}

		it('leaves after five seconds when no hook runs', async () => {
			try {
				await exitWith(undefined, 5_100)
				await vi.waitFor(() => expect(exited).toBe(true))
			} finally {
				vi.useRealTimers()
			}
		})

		it('keeps waiting for the hook budget before it leaves', async () => {
			try {
				await exitWith(20_000, 5_100)
				expect(exited, 'the program left at five seconds, before the hook deadline').toBe(false)
				await vi.advanceTimersByTimeAsync(20_000)
				await vi.waitFor(() => expect(exited).toBe(true))
			} finally {
				vi.useRealTimers()
			}
		})
	})

	it('hands the durable conversation id to the shell summary before exiting', async () => {
		const summaries: TuiExitSummary[] = []
		const harness = render(<App ctx={ctx} onExitSummary={(summary) => summaries.push(summary)} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)
		await submit(harness, 'start a conversation')
		await frameShows(harness.lastFrame, 'start a conversation')

		harness.stdin.write('\x03')
		await frameShows(harness.lastFrame, 'Press Ctrl-C again to exit')
		harness.stdin.write('\x03')
		await exitedWithin()

		expect(summaries).toEqual([{ conversationId: 'conv' }])
		expect(startConversationCalls).toBe(1)
	})

	it('archives only after an explicit destructive confirmation and exits without a resume hint', async () => {
		const summaries: TuiExitSummary[] = []
		const harness = render(<App ctx={ctx} onExitSummary={(summary) => summaries.push(summary)} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)
		await submit(harness, 'start a conversation')
		await frameShows(harness.lastFrame, 'start a conversation')

		await submit(harness, '/archive')
		await frameShows(harness.lastFrame, 'Archive this conversation?')
		expect(harness.lastFrame()).toContain('No, keep conversation')
		expect(harness.lastFrame()).toContain('Yes, archive and exit')
		expect(archivedConversationIds, 'the command-opening Return archived immediately').toEqual([])
		expect(exited).toBe(false)

		// The safe row is first. Enter cancels without touching durable state.
		harness.stdin.write('\r')
		await tick(100)
		expect(archivedConversationIds).toEqual([])
		expect(exited).toBe(false)

		await submit(harness, '/archive')
		await frameShows(harness.lastFrame, 'Archive this conversation?')
		harness.stdin.write('\x1b[B')
		await tick(60)
		harness.stdin.write('\r')
		await exitedWithin()

		expect(archivedConversationIds).toEqual(['conv'])
		expect(summaries, 'an archived conversation was advertised as resumable').toEqual([{}])
		expect(exited).toBe(true)
	})

	it('restores a selected archived conversation and says when the subsequent resume fails', async () => {
		const id = 'b2326129-f3ee-43c2-9b3b-16b340886cbe'
		archivedRows = [
			{
				id: id as never,
				title: 'Archived example',
				named: true,
				updatedAt: new Date().toISOString(),
				count: 1,
			},
		]
		failRestoredLoad = true
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await submit(harness, '/unarchive')
		await frameShows(harness.lastFrame, 'Restore an archived conversation')
		harness.stdin.write('\r')
		await frameShows(harness.lastFrame, 'Could not resume that conversation')
		expect(restoredConversationIds).toEqual([id])
		expect(harness.lastFrame()).toContain('Restored: Archived example')
	})

	it('holds the restore list until the current turn ends, as a queued command', async () => {
		const started = deferred<void>()
		const finish = deferred<void>()
		createSession = async () => ({
			...sessionFixture(),
			send: async function* (): AsyncIterable<AgentEvent> {
				started.resolve()
				await finish.promise
				yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
			},
		})
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await submit(harness, 'keep working')
		await started.promise
		await submit(harness, '/unarchive')
		expect(harness.lastFrame()).toContain('/unarchive · Queued, runs after this reply')
		expect(archivedListCalls).toBe(0)
		expect(restoredConversationIds).toEqual([])
		finish.resolve()
		await frameShows(harness.lastFrame, 'No archived conversations in this project.')
		expect(archivedListCalls).toBe(1)
	})
})

describe('the picker hint', () => {
	it('names an exit on first run, where nothing else is on screen', async () => {
		const { lastFrame } = await pickerOnFirstRun()
		const frame = lastFrame() ?? ''

		expect(frame).toContain('ctrl+c')
		expect(frame).toContain('exit')
	})

	it('says esc keeps the current model when there is a session behind it', async () => {
		const { lastFrame } = await providerPickerFromModelCommand()
		const frame = lastFrame() ?? ''

		expect(frame).toContain('keep current')
		expect(frame).toContain('ctrl+c')
	})
})

describe('subscription selection from the ready TUI', () => {
	it('reuses a detected device session without starting another login', async () => {
		detectedProviders = [CODEX_DEVICE]
		const create = vi.fn(async (prefs: Preferences) =>
			sessionFixture(`${prefs.providers[0]?.id ?? 'none'}-provider`),
		)
		createSession = create
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, '/login')
		await frameShows(harness.lastFrame, 'Choose a subscription sign-in')
		expect(harness.lastFrame()).toContain(
			'Use existing OpenAI (Codex subscription) · Codex sign-in · this computer',
		)
		expect(harness.lastFrame()).toContain('Sign in to Anthropic (Claude) · opens your browser')

		harness.stdin.write('\r')
		await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(2))
		await frameShows(harness.lastFrame, 'Set model to a-model and saved it as your default')

		expect(writePrefs).toHaveBeenCalledWith({
			version: 3,
			providers: [{ id: 'codex' }],
			subagents: { active: [] },
		})
	})

	it.each([true, false])(
		'finishes Claude browser sign-in in its picker (saved preferences: %s)',
		async (hasSavedPreferences) => {
			const completeWithPastedCode = vi.fn(async () => ({
				ok: true as const,
				credential: { accessToken: 'not-a-real-token' },
				storedAt: '/home/test/.namzu/credentials.json',
			}))
			const cancel = vi.fn()
			beginLogin = async () => ({
				url: 'https://browser.example.test/authorize?state=test',
				redirectUri: 'https://callback.example.test/oauth/code',
				completeWithPastedCode,
				cancel,
			})
			const harness = render(<App ctx={ctx} />)
			mounted.push(harness)
			await frameShows(harness.lastFrame, 'Type a message')
			await tick(80)

			await submit(harness, '/login')
			await frameShows(harness.lastFrame, 'Choose a subscription')
			expect(harness.lastFrame()).toContain('Anthropic (Claude)')
			expect(harness.lastFrame()).toContain('OpenAI (Codex subscription)')

			harness.stdin.write('\r')
			await frameShows(harness.lastFrame, 'Complete Anthropic (Claude) sign-in')
			expect(harness.lastFrame()).toContain('paste it below and press enter')
			await tick()
			withSession = hasSavedPreferences
			detectedProviders = [CLAUDE_DEVICE]
			harness.stdin.write('copied-code')
			await tick()
			harness.stdin.write('\r')

			await vi.waitFor(() => expect(completeWithPastedCode).toHaveBeenCalledWith('copied-code'))
			await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1))
			await frameShows(harness.lastFrame, 'Signed in to Claude. Using a-model.')
			expect(harness.lastFrame()).not.toContain('copied-code')
		},
	)

	it('routes /login through the Claude-or-Codex picker and starts the chosen device flow', async () => {
		// The one-time code is the way over SSH; a local terminal signs in through the browser.
		vi.stubEnv('SSH_CONNECTION', 'client server')
		onTestFinished(() => {
			vi.unstubAllEnvs()
		})
		const cancel = vi.fn()
		let ownedSignal: AbortSignal | undefined
		beginCodexLogin = async (options = {}) => {
			ownedSignal = options.signal
			return {
				url: 'https://auth.example.test/codex/device',
				userCode: 'ABCD-EFGH',
				waitForCompletion: () =>
					new Promise((resolve) => {
						const settleCancelled = () =>
							resolve({
								ok: false as const,
								reason: 'The Codex sign-in was cancelled.',
							})
						if (options.signal?.aborted) settleCancelled()
						else
							options.signal?.addEventListener('abort', settleCancelled, {
								once: true,
							})
					}),
				cancel,
			}
		}
		const harness = render(<App ctx={ctx} />)
		mounted.push(harness)
		await frameShows(harness.lastFrame, 'Type a message')
		await tick(80)

		await submit(harness, '/login')
		await frameShows(harness.lastFrame, 'Choose a subscription')
		expect(harness.lastFrame()).toContain('Anthropic (Claude)')
		expect(harness.lastFrame()).toContain('OpenAI (Codex subscription)')

		harness.stdin.write('\x1B[B')
		await tick()
		harness.stdin.write('\r')
		await vi.waitFor(() => expect(ownedSignal).toBeDefined())
		await frameShows(harness.lastFrame, 'ABCD-EFGH')

		expect(ownedSignal?.aborted).toBe(false)
		expect(cancel).not.toHaveBeenCalled()
	})
})
