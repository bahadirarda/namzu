/**
 * An installed desktop host is a tool, not a line in `namzu doctor`.
 *
 * The CLI used to probe @namzu/computer-use and report it at boot, while the
 * production session registry never constructed the host or registered
 * `createComputerUseTool`. This drives the real `createAgentSession` front
 * door and observes the same registry a real query receives.
 */

import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TrailRecorderOptions } from '@namzu/computer-use'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	type LLMProvider,
	type LLMToolSchema,
	MockLLMProvider,
	ProviderRegistry,
	ToolManager,
	type Toolset,
	generateSessionId,
} from '@namzu/sdk'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { readFastModelOffer } from '../../integrations/computer-use/fast-model-offer-record.js'
import { recordComputerUseOffer } from '../../integrations/decision/connection.js'
import {
	resetSharedSubscriptionRoutes,
	sessionSubscriptionRoute,
} from '../../integrations/decision/subscription.js'
import type { DetectedProvider, Preferences } from '../../integrations/providers/index.js'
import { PROVIDER_REGISTRY } from '../../integrations/providers/registry.js'

const desktop = vi.hoisted(() => ({
	failInitialize: false,
	noControl: false,
	browserUnavailableReason: undefined as string | undefined,
	windowMethods: true,
	windowDiscovery: true,
	initialize: vi.fn<() => Promise<void>>(),
	dispose: vi.fn<() => Promise<void>>(),
	execute: vi.fn(),
	getDisplayGeometry: vi.fn(),
	trail: undefined as TrailRecorderOptions | undefined,
	createTrailStore: vi.fn(() => ({ record: async () => undefined })),
}))

vi.mock('@namzu/computer-use', () => ({
	// The step trail keeps nothing in these tests.
	createTrailStore: desktop.createTrailStore,
	// What the machine is expected to have, for the definition shown before the helper starts.
	planComputerUseHost: async () => ({
		id: 'planned-desktop',
		capabilities: {
			displayServer: 'win32' as const,
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: true,
			clipboard: true,
			windowCapture: true,
			windows: true,
		},
		getDisplayGeometry: async () => {
			throw new Error('the planned host runs nothing')
		},
		execute: async () => {
			throw new Error('the planned host runs nothing')
		},
		captureWindow: desktop.windowMethods ? async () => undefined : undefined,
		executeWindow: desktop.windowMethods ? async () => undefined : undefined,
		listWindows: desktop.windowDiscovery ? async () => [] : undefined,
		focusWindow: desktop.windowDiscovery ? async () => undefined : undefined,
	}),
	SubprocessComputerUseHost: class {
		readonly id = 'test-desktop'
		constructor(options?: { trail?: TrailRecorderOptions }) {
			desktop.trail = options?.trail
		}

		get capabilities() {
			const on = !desktop.noControl
			return {
				displayServer: 'win32' as const,
				screenshot: on,
				mouse: on,
				keyboard: on,
				cursorPosition: on,
				clipboard: on,
				windowCapture: on,
				windows: on,
			}
		}

		async initialize() {
			await desktop.initialize()
			if (desktop.failInitialize) throw new Error('desktop bridge unavailable')
		}

		dispose = desktop.dispose
		execute = desktop.execute
		getDisplayGeometry = desktop.getDisplayGeometry
		captureWindow = desktop.windowMethods
			? async () => {
					throw new Error('not used')
				}
			: undefined
		executeWindow = desktop.windowMethods
			? async () => {
					throw new Error('not used')
				}
			: undefined
		listWindows = desktop.windowDiscovery ? async () => [] : undefined
		focusWindow = desktop.windowDiscovery
			? async (id: string) => ({ ok: true, focusedId: id })
			: undefined
	},
}))

vi.mock('@namzu/browser', () => ({
	// The session asks the package for a pane provider; no pane is offered here, so it is never called.
	createPaneProvider: () => {
		throw new Error('no pane in this test')
	},
	PlaywrightBrowserHost: class {
		readonly id = 'test-browser'
		readonly profile: string
		readonly plan = { engine: 'windows-cdp', browser: 'chrome', warnings: [] }
		readonly warnings: string[] = []
		readonly running = false
		get capabilities() {
			return {
				engine: 'windows-cdp',
				headless: false,
				screenshot: true,
				upload: true,
				...(desktop.browserUnavailableReason !== undefined
					? { unavailableReason: desktop.browserUnavailableReason }
					: {}),
			}
		}
		constructor(options: { profile: string }) {
			this.profile = options.profile
		}
		async observe() {
			throw new Error('not used')
		}
		async act() {
			throw new Error('not used')
		}
		describeRef() {
			return undefined
		}
		session() {
			return { profile: this.profile }
		}
		async dispose() {}
	},
}))

// What `model: auto` routes the next turn to. Absent: the session's own model.
const route = vi.hoisted(() => ({
	target: undefined as { provider: string; model: string } | undefined,
}))

vi.mock('../../integrations/decision/routing.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../../integrations/decision/routing.js')>()
	return {
		...actual,
		routeModel: async (input: { config: { default: { provider: string; model: string } } }) => {
			const target = route.target ?? input.config.default
			return { tier: 'default', ...target, confidence: 1, reason: 'test' }
		},
	}
})

// The options each computer-use tool was built with, newest last.
const computerTools = vi.hoisted(() => ({
	options: [] as Array<{ screenshotFormat?: () => 'png' | 'jpeg' }>,
}))

// What a test runs from inside the mocked query, while the turn is open: the tools, and who answers a question.
const queryHook = vi.hoisted(() => ({
	run: undefined as ((params: { toolsets: readonly unknown[] }) => Promise<void>) | undefined,
}))
// The options the session built its sub-agent runtime with, newest last.
const runtimeOptions = vi.hoisted(() => ({
	// Whether the stub runtime offers `computer_task`, as the real one does; off, as the older tests expect.
	operator: false,
	built: [] as Array<{
		computerOperator?: {
			model: (
				signal?: AbortSignal,
				task?: { goal: string; done_when: string },
			) => Promise<{ provider: string; model: string } | undefined>
			onUnusable?: (
				selection: { provider: string; model: string },
				failure: string,
			) => Promise<{
				next?: { provider: string; model: string }
				notice?: string
			}>
			tools: () => readonly Toolset[]
			prompt: string
			finalPicture?: (context: never) => Promise<unknown>
		}
	}>,
}))
// The person's own settings file is not written by a test.
const savedSettings = vi.hoisted(() => ({ calls: [] as unknown[][] }))
vi.mock('../../config/user-config.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../../config/user-config.js')>()
	return {
		...actual,
		setUserConfigValue: (...args: unknown[]) => {
			savedSettings.calls.push(args)
			return '/dev/null'
		},
	}
})

let queryToolNames: readonly string[] = []
let queryTools: readonly LLMToolSchema[] = []
let enforcedToolNames: readonly string[] = []
let queriedModel: string | undefined
let queriedCommandPrefix: string | undefined
let querySystemPrompt = ''
vi.mock('@namzu/sdk', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@namzu/sdk')>()
	return {
		...actual,
		// A stand-in tool factory: records the options and builds the real tool.
		createComputerUseTool: (
			host: Parameters<typeof actual.createComputerUseTool>[0],
			options: Parameters<typeof actual.createComputerUseTool>[1],
		) => {
			computerTools.options.push((options ?? {}) as never)
			return actual.createComputerUseTool(host, options)
		},
		query: (params: {
			toolsets: readonly Toolset[]
			systemPrompt?: string
			turnConfig: { model: string; computerCommandPrefix?: string }
		}) => {
			queriedModel = params.turnConfig.model
			queriedCommandPrefix = params.turnConfig.computerCommandPrefix
			querySystemPrompt = params.systemPrompt ?? ''
			const manager = new ToolManager({ toolsets: params.toolsets, messages: () => [] })
			queryTools = manager.toLLMTools()
			queryToolNames = queryTools.map((tool) => tool.function.name)
			enforcedToolNames = manager
				.listNames()
				.map((name) => manager.get(name))
				.filter((tool): tool is NonNullable<typeof tool> => tool?.enforceModelInput === true)
				.map((tool) => tool.name)
			return (async function* () {
				await queryHook.run?.(params)
				yield* []
			})()
		},
	}
})

vi.mock('../../integrations/subagents/runtime.js', () => ({
	createSubagentRuntime: async (options: (typeof runtimeOptions.built)[number]) => {
		runtimeOptions.built.push(options)
		return {
			gatewayForTurn: async () => ({}) as never,
			completionInboxForTurn: async () => new (await import('@namzu/sdk')).CompletionInbox(),
			releaseTurn: async () => {},
			liveChildSessionIds: () => new Set<string>(),
			agentTool: {
				name: 'Agent',
				description: 'stub',
				inputSchema: { type: 'object', properties: {} },
				modelInputSchema: { type: 'object', properties: {}, additionalProperties: false },
				execute: async () => ({ success: true, output: '' }),
			},
			waitForTaskTool: {
				name: 'wait_for_task',
				description: 'stub',
				inputSchema: { type: 'object', properties: {} },
				modelInputSchema: { type: 'object', properties: {}, additionalProperties: false },
				execute: async () => ({ success: true, output: '' }),
			},
			allowedAgentIds: [],
			// Present exactly when the session asked for a screen operator, as the real runtime does.
			...(runtimeOptions.operator && options.computerOperator
				? {
						computerTaskTool: {
							name: 'computer_task',
							description: 'stub',
							inputSchema: { type: 'object', properties: {} },
							modelInputSchema: { type: 'object', properties: {}, additionalProperties: false },
							execute: async () => {
								taskRuns.push('computer_task ran')
								return { success: true, output: '' }
							},
						},
					}
				: {}),
		}
	},
}))

let workDir = ''
const taskRuns: string[] = []
const open: Array<{ close(): Promise<void> }> = []

const homeBefore = process.env.NAMZU_HOME

beforeEach(() => {
	workDir = mkdtempSync(join(tmpdir(), 'namzu-computer-use-'))
	// The setup-prompt records are files in the Namzu home: each test gets its own.
	process.env.NAMZU_HOME = join(workDir, 'namzu-home')
	mkdirSync(process.env.NAMZU_HOME, { recursive: true })
	queryToolNames = []
	taskRuns.length = 0
	queryTools = []
	enforcedToolNames = []
	querySystemPrompt = ''
	computerTools.options.length = 0
	runtimeOptions.built.length = 0
	runtimeOptions.operator = false
	savedSettings.calls.length = 0
	queryHook.run = undefined
	desktop.failInitialize = false
	desktop.noControl = false
	desktop.browserUnavailableReason = undefined
	desktop.windowMethods = true
	desktop.windowDiscovery = true
	desktop.initialize.mockReset().mockResolvedValue(undefined)
	desktop.dispose.mockReset().mockResolvedValue(undefined)
	desktop.execute.mockReset()
	desktop.getDisplayGeometry.mockReset()
	desktop.trail = undefined
	desktop.createTrailStore.mockClear()
	route.target = undefined
})

afterEach(async () => {
	for (const session of open.splice(0)) await session.close()
	removeTempDir(workDir)
	if (homeBefore === undefined) process.env.NAMZU_HOME = undefined
	else process.env.NAMZU_HOME = homeBefore
})

const prefs = {
	version: 3,
	providers: [{ id: 'anthropic' }],
	subagents: { active: [] },
} as Preferences

const detected = [
	{
		entry: {
			id: 'anthropic',
			label: 'Anthropic',
			defaultModel: 'claude-sonnet-4-5',
			requiresApiKey: true,
			envVars: ['ANTHROPIC_API_KEY'],
		},
		source: { kind: 'env', envName: 'ANTHROPIC_API_KEY' },
		apiKey: 'not-a-real-key',
		alternatives: [],
	},
] as unknown as DetectedProvider[]

const imagelessPrefs = {
	version: 3,
	providers: [{ id: 'openai' }],
	subagents: { active: [] },
} as Preferences

const imagelessDetected = [
	{
		entry: {
			id: 'openai',
			label: 'OpenAI',
			defaultModel: 'gpt-4o',
			requiresApiKey: true,
			envVars: ['OPENAI_API_KEY'],
		},
		source: { kind: 'env', envName: 'OPENAI_API_KEY' },
		apiKey: 'not-a-real-key',
		alternatives: [],
	},
] as unknown as DetectedProvider[]

async function createSession(
	enableComputerUse = false,
	provider: 'anthropic' | 'openai' = 'anthropic',
	withBrowser = false,
) {
	const { createAgentSession } = await import('../agent.js')
	const session = await createAgentSession(
		provider === 'openai' ? imagelessPrefs : prefs,
		provider === 'openai' ? imagelessDetected : detected,
		{
			toolLoading: 'eager',
			cwd: workDir,
			enableComputerUse,
			...(withBrowser ? { browser: { profile: 'work', sites: { '*': 'ask' as const } } } : {}),
		},
	)
	open.push(session)
	return session
}

type Session = Awaited<ReturnType<typeof createSession>>

/**
 * One turn in which the model looks at the screen, if it has the tool. The computer helper starts
 * at the first call that needs it, so this is what starts it. Answers what the call said.
 */
async function lookAtScreen(session: Session, content = 'see the desktop'): Promise<string> {
	let said = ''
	queryHook.run = async (params) => {
		const tool = params.toolsets
			.flatMap((ts) => (ts as Toolset).tools())
			.find((candidate) => candidate.name === 'computer_use')
		const result = await tool
			?.execute(
				{ type: 'screenshot' } as never,
				{ abortSignal: new AbortController().signal } as never,
			)
			// There is no screen here: the call may fail once the helper is up.
			.catch(() => undefined)
		said = result ? String(result.error ?? result.output) : ''
	}
	for await (const _ of session.send([{ role: 'user', content } as never])) {
		// drain into the mocked query boundary
	}
	queryHook.run = undefined
	return said
}

async function send(session: Session, content = 'see the desktop') {
	const events: Array<{ kind: string; text?: string }> = []
	for await (const event of session.send([{ role: 'user', content } as never])) {
		events.push(event as never)
	}
	return events
}

describe('computer use session reachability', () => {
	it('forwards text steps from ephemeral computer sessions without creating a trail store', async () => {
		const { createAgentSession } = await import('../agent.js')
		const onComputerStep = vi.fn()
		const session = await createAgentSession(prefs, detected, {
			toolLoading: 'eager',
			cwd: workDir,
			enableComputerUse: true,
			ephemeral: true,
			onlyTools: ['computer_use', 'computer_task'],
			readComputerTrail: () => 'pictures',
			onComputerStep,
		})
		open.push(session)
		const row = { at: '2026-12-16T00:00:00.000Z', action: 'looked', verdict: 'looked' as const }

		await lookAtScreen(session)
		expect(desktop.trail?.mode()).toBe('text')
		await desktop.trail?.sink.record(row)
		expect(onComputerStep).toHaveBeenCalledExactlyOnceWith(expect.any(String), row)
		expect(desktop.createTrailStore).not.toHaveBeenCalled()
	})

	it('routes an existing browser window to computer_use only when both tools are ready', async () => {
		const both = await createSession(true, 'anthropic', true)
		for await (const _ of both.send(
			[{ role: 'user', content: 'my open browser window' } as never],
			{ onQuestion: async () => ({ kind: 'skipped' }) as never },
		)) {
			// drain into the mocked query boundary
		}
		expect(queryToolNames).toEqual(expect.arrayContaining(['browser', 'computer_use']))
		expect(querySystemPrompt).toContain(
			'When the person means a desktop browser window that is already open',
		)
		expect(querySystemPrompt).toContain('Keep that window ID')
		expect(querySystemPrompt).toContain(
			'attempt the requested action in the same window using computer_use',
		)
		expect(querySystemPrompt).toContain('Say which route you use')
		expect(querySystemPrompt).not.toContain('Never click links')
		expect(querySystemPrompt).not.toMatch(/reload/i)

		querySystemPrompt = ''
		desktop.failInitialize = true
		const unavailable = await createSession(true, 'anthropic', true)
		await lookAtScreen(unavailable, 'my open browser window')
		querySystemPrompt = ''
		for await (const _ of unavailable.send([
			{ role: 'user', content: 'my open browser window' } as never,
		])) {
			// drain into the mocked query boundary
		}
		expect(querySystemPrompt).not.toContain('keep that window as the target')

		querySystemPrompt = ''
		desktop.failInitialize = false
		desktop.windowMethods = true
		desktop.windowDiscovery = false
		const missingWindowDiscovery = await createSession(true, 'anthropic', true)
		for await (const _ of missingWindowDiscovery.send([
			{ role: 'user', content: 'my open browser window' } as never,
		])) {
			// drain into the mocked query boundary
		}
		expect(querySystemPrompt).not.toContain('keep that window as the target')

		querySystemPrompt = ''
		desktop.failInitialize = false
		desktop.windowMethods = false
		const missingWindowMethods = await createSession(true, 'anthropic', true)
		for await (const _ of missingWindowMethods.send([
			{ role: 'user', content: 'my open browser window' } as never,
		])) {
			// drain into the mocked query boundary
		}
		expect(querySystemPrompt).not.toContain('keep that window as the target')

		querySystemPrompt = ''
		const browserOnly = await createSession(false, 'anthropic', true)
		for await (const _ of browserOnly.send([
			{ role: 'user', content: 'my open browser window' } as never,
		])) {
			// drain into the mocked query boundary
		}
		expect(querySystemPrompt).not.toContain('keep that window as the target')
	})
	it('offers the tool before the helper runs, starts it at the first call and owns its cleanup', async () => {
		const session = await createSession(true)

		// No message waits for the helper, and none starts it.
		expect(desktop.initialize).not.toHaveBeenCalled()
		expect(session.toolNames()).toContain('computer_use')
		expect(session.promptExemptTools()).not.toContain('computer_use')

		for await (const _ of session.send([{ role: 'user', content: 'see the desktop' } as never])) {
			// drain the real session adapter into the mocked kernel boundary
		}

		expect([...queryToolNames].sort()).toEqual(
			[
				'bash',
				'delete_memory',
				'edit',
				'glob',
				'grep',
				'job',
				'wait_for_job',
				'read',
				'write',
				'search_memory',
				'read_memory',
				'save_memory',
				'computer_use',
				'monitor',
				'notebook_edit',
				'Agent',
				'update_memory',
				'wait_for_task',
				'web_fetch',
				// Hands a finished file to the person; deferred behind the tool search.
				'present_file',
				// The built-in skills are loaded through it.
				'skill',
				// Writing to a moved command's input, where the shell has one.
				...(process.platform === 'win32' ? [] : ['write_stdin']),
				// The Pal tools are mounted but not sent: this owner has no Pals
				// (see the Pal case below).
			].sort(),
		)
		const computerUse = queryTools.find((t) => t.function.name === 'computer_use')?.function
			.parameters
		expect(computerUse).toMatchObject({
			type: 'object',
			required: ['type'],
			additionalProperties: false,
		})
		expect(computerUse).not.toHaveProperty('anyOf')
		expect(computerUse).not.toHaveProperty('oneOf')
		expect(computerUse).not.toHaveProperty('allOf')
		expect(enforcedToolNames).not.toContain('computer_use')
		expect(desktop.initialize).not.toHaveBeenCalled()
		await lookAtScreen(session)
		expect(desktop.initialize).toHaveBeenCalledTimes(1)
		await session.close()
		expect(desktop.dispose).toHaveBeenCalledTimes(1)
	})

	it('says in the first call why an adapter could not start, then leaves it on the roster and out of the request', async () => {
		// The roster still names it (so `/tools` and the notices can say what
		// happened), but a tool that can only refuse is not sent to the model:
		// its schema is ~900 tokens on every request.
		desktop.failInitialize = true
		const session = await createSession(true)

		// What the tool says about itself is the kernel's and pinned there
		// (`tools/builtins/__tests__/computer-use.test.ts`); this proves it is
		// on the roster at all.
		expect(session.toolNames()).toContain('computer_use')
		expect(await lookAtScreen(session)).toContain(
			'the computer helper could not start: desktop bridge unavailable',
		)
		const events = await send(session)
		expect(events.filter((e) => e.kind === 'computer-backend-notice').map((e) => e.text)).toEqual([
			'Computer use is unavailable on this device. Run with --debug for details.',
		])
		expect(queryToolNames).not.toContain('computer_use')
		expect(session.toolNames()).toContain('computer_use')
		expect(desktop.initialize).toHaveBeenCalledTimes(1)
		expect(desktop.dispose).toHaveBeenCalledTimes(1)
	})

	it('does not start the desktop for a provider that cannot show the model a screenshot', async () => {
		// This driver declares supportsToolResultImages: false, so every
		// screenshot would reach the model as a line of text.
		const session = await createSession(true, 'openai')

		expect(desktop.initialize).not.toHaveBeenCalled()
		expect(session.toolNames()).toContain('computer_use')
		// Not announced at the top of every session: the reason travels with the tool, below.
		expect(session.configNotices.join('\n')).not.toContain('Computer use is unavailable')
		for await (const _ of session.send([{ role: 'user', content: 'see the desktop' } as never])) {
			// drain into the mocked kernel boundary
		}
		// Every call would be refused, so the request does not carry the schema.
		expect(queryToolNames).not.toContain('computer_use')
		expect(desktop.execute).not.toHaveBeenCalled()
	})

	it('sends computer_use only while the host reports a control, and names it again once it does', async () => {
		desktop.noControl = true
		const session = await createSession(true)
		expect(session.toolNames()).toContain('computer_use')
		// Until the helper has started, the tool is offered on what the machine should have.
		await lookAtScreen(session)
		for await (const _ of session.send([{ role: 'user', content: 'a' } as never])) {
			// drain into the mocked kernel boundary
		}
		expect(queryToolNames).not.toContain('computer_use')

		desktop.noControl = false
		for await (const _ of session.send([{ role: 'user', content: 'b' } as never])) {
			// drain into the mocked kernel boundary
		}
		expect(queryToolNames).toContain('computer_use')
	})

	it('brings computer_use back when a turn moves from a text-only model to one that reads images', async () => {
		// One driver, two models: the catalogue says `text-only-model` cannot read
		// an image. The session starts on it, and Auto routes a later turn to a
		// model that can.
		const create = vi.spyOn(ProviderRegistry, 'create').mockImplementation(() => {
			const provider: LLMProvider = Object.assign(new MockLLMProvider(), {
				supportsImageInputFor: (model: string) => model !== 'text-only-model',
			})
			return { provider, capabilities: {} } as never
		})
		try {
			const { createAgentSession } = await import('../agent.js')
			const session = await createAgentSession(
				{ ...prefs, providers: [{ id: 'anthropic', model: 'text-only-model' }] } as Preferences,
				detected,
				{
					toolLoading: 'eager',
					cwd: workDir,
					enableComputerUse: true,
					routing: { default: { provider: 'anthropic', model: 'text-only-model' } },
				},
			)
			open.push(session)
			// Under Auto the turn's model is not known when a picture is attached, so
			// the session's own text-only model does not refuse it.
			expect(session.imageAttachmentsSupported).not.toBe(false)

			for await (const _ of session.send([{ role: 'user', content: 'a' } as never])) {
				// drain into the mocked kernel boundary
			}
			// The model would act on screenshots it never saw.
			expect(queryToolNames).not.toContain('computer_use')

			route.target = { provider: 'anthropic', model: 'vision-model' }
			for await (const _ of session.send([{ role: 'user', content: 'b' } as never])) {
				// drain into the mocked kernel boundary
			}
			expect(queryToolNames).toContain('computer_use')

			route.target = undefined
			for await (const _ of session.send([{ role: 'user', content: 'c' } as never])) {
				// drain into the mocked kernel boundary
			}
			expect(queryToolNames).not.toContain('computer_use')

			// Without Auto the session's model is the one that reads the picture.
			const pinned = await createAgentSession(
				{ ...prefs, providers: [{ id: 'anthropic', model: 'text-only-model' }] } as Preferences,
				detected,
				{
					toolLoading: 'eager',
					cwd: workDir,
				},
			)
			open.push(pinned)
			expect(pinned.imageAttachmentsSupported).toBe(false)
		} finally {
			create.mockRestore()
		}
	})

	it('sends the browser tools only while the browser has a usable engine', async () => {
		desktop.browserUnavailableReason = 'no display for a visible window'
		const session = await createSession(false, 'anthropic', true)
		expect(session.toolNames()).toEqual(expect.arrayContaining(['browser', 'browser_act']))
		for await (const _ of session.send([{ role: 'user', content: 'a' } as never])) {
			// drain into the mocked kernel boundary
		}
		expect(queryToolNames).not.toContain('browser')
		expect(queryToolNames).not.toContain('browser_act')

		desktop.browserUnavailableReason = undefined
		for await (const _ of session.send([{ role: 'user', content: 'b' } as never])) {
			// drain into the mocked kernel boundary
		}
		expect(queryToolNames).toEqual(expect.arrayContaining(['browser', 'browser_act']))
	})

	it('sends the Pal tools only once the owner has a Pals registry', async () => {
		const { createAgentSession } = await import('../agent.js')
		const stateRoot = join(workDir, 'state')
		mkdirSync(stateRoot, { recursive: true })
		const session = await createAgentSession(prefs, detected, {
			toolLoading: 'eager',
			cwd: workDir,
			stateRoot,
		})
		open.push(session)
		for await (const _ of session.send([{ role: 'user', content: 'a' } as never])) {
			// drain into the mocked kernel boundary
		}
		expect(queryToolNames).not.toContain('list_pals')
		expect(queryToolNames).not.toContain('send_pal_message')

		mkdirSync(join(stateRoot, 'pals'))
		for await (const _ of session.send([{ role: 'user', content: 'b' } as never])) {
			// drain into the mocked kernel boundary
		}
		expect(queryToolNames).toEqual(expect.arrayContaining(['list_pals', 'send_pal_message']))
	})

	it('does not expose host input to a surface that did not claim an interactive permission owner', async () => {
		const session = await createSession()

		expect(desktop.initialize).not.toHaveBeenCalled()
		expect(session.toolNames()).not.toContain('computer_use')
	})
})

describe('the picture format the session gives the computer tool', () => {
	async function formatFor(read: (() => boolean) | undefined): Promise<'png' | 'jpeg' | undefined> {
		const { createAgentSession } = await import('../agent.js')
		const session = await createAgentSession(prefs, detected, {
			toolLoading: 'eager',
			cwd: workDir,
			enableComputerUse: true,
			...(read ? { readComputerSmallScreenshots: read } : {}),
		})
		open.push(session)
		await lookAtScreen(session)
		return computerTools.options.at(-1)?.screenshotFormat?.()
	}

	it('asks for JPEG by default and while the setting is on, PNG when it is off', async () => {
		expect(await formatFor(undefined)).toBe('jpeg')
		expect(await formatFor(() => true)).toBe('jpeg')
		let on = false
		expect(await formatFor(() => on)).toBe('png')
		// The function is read at every capture, so a change applies to the next picture.
		on = true
		expect(computerTools.options.at(-1)?.screenshotFormat?.()).toBe('jpeg')
	})
})

describe('decision tool reachability', () => {
	it('mounts `decide` when a decision provider is configured, and omits it otherwise', async () => {
		const { createAgentSession } = await import('../agent.js')
		const withDecision = await createAgentSession(prefs, detected, {
			toolLoading: 'eager',
			cwd: workDir,
			decision: {
				provider: 'azure',
				endpoint: 'https://res.services.ai.azure.com',
				deployment: 'decision-1',
			},
		})
		open.push(withDecision)
		expect(withDecision.toolNames()).toContain('decide')

		const without = await createSession()
		expect(without.toolNames()).not.toContain('decide')
	})
})

describe('computer use follows its switch in an open conversation', () => {
	async function createSwitched(read: () => boolean) {
		const { createAgentSession } = await import('../agent.js')
		const session = await createAgentSession(prefs, detected, {
			toolLoading: 'eager',
			cwd: workDir,
			enableComputerUse: true,
			computerUseSwitch: read,
		})
		open.push(session)
		return session
	}
	async function sendOnce(session: Awaited<ReturnType<typeof createSwitched>>) {
		for await (const _ of session.send([
			{ role: 'user', content: 'look at the screen' } as never,
		])) {
			// drain into the mocked query boundary
		}
	}

	it('keeps the host down while the switch is off, then brings the tool in and takes it out again', async () => {
		let on = false
		const session = await createSwitched(() => on)
		expect(desktop.initialize).not.toHaveBeenCalled()

		await lookAtScreen(session)
		expect(queryToolNames).not.toContain('computer_use')
		expect(desktop.initialize).not.toHaveBeenCalled()

		on = true
		await lookAtScreen(session)
		expect(queryToolNames).toContain('computer_use')
		expect(desktop.initialize).toHaveBeenCalledTimes(1)

		on = false
		await sendOnce(session)
		expect(queryToolNames).not.toContain('computer_use')

		// Back on: the host that already started is reused, not started again.
		on = true
		await lookAtScreen(session)
		expect(queryToolNames).toContain('computer_use')
		expect(desktop.initialize).toHaveBeenCalledTimes(1)
	})

	it('offers the tool from the first request when the switch is already on, and starts it once', async () => {
		const session = await createSwitched(() => true)
		await sendOnce(session)
		expect(queryToolNames).toContain('computer_use')
		expect(desktop.initialize).not.toHaveBeenCalled()
		await lookAtScreen(session)
		await lookAtScreen(session)
		expect(desktop.initialize).toHaveBeenCalledTimes(1)
	})

	it('leaves a host that did not start suspended and tries again only after off and on', async () => {
		desktop.failInitialize = true
		let on = true
		const session = await createSwitched(() => on)
		await lookAtScreen(session)
		expect(desktop.initialize).toHaveBeenCalledTimes(1)
		await lookAtScreen(session)
		expect(queryToolNames).not.toContain('computer_use')
		expect(desktop.initialize).toHaveBeenCalledTimes(1)

		on = false
		await sendOnce(session)
		desktop.failInitialize = false
		on = true
		await lookAtScreen(session)
		expect(desktop.initialize).toHaveBeenCalledTimes(2)
		expect(queryToolNames).toContain('computer_use')
	})

	it('tells the model the switch exists whether it is on or off, and only where it can appear', async () => {
		let on = false
		const session = await createSwitched(() => on)
		await sendOnce(session)
		const off = querySystemPrompt
		expect(off).toContain(
			'Computer use (seeing the screen, the mouse and the keyboard) is a switch',
		)
		on = true
		await sendOnce(session)
		expect(querySystemPrompt).toBe(off)

		const bare = await createSession(false)
		await sendOnce(bare as never)
		expect(querySystemPrompt).not.toContain('is a switch the person controls')
	})
	it('offers the one-step request only while the switch is off and somebody can answer', async () => {
		let on = false
		const session = await createSwitched(() => on)
		const ask = async () => ({ kind: 'skip' }) as never
		const sendAsked = async () => {
			for await (const _ of session.send([{ role: 'user', content: 'look' } as never], {
				onQuestion: ask,
			})) {
				// drain into the mocked query boundary
			}
		}

		await sendOnce(session)
		expect(queryToolNames).not.toContain('request_computer_use')

		await sendAsked()
		expect(queryToolNames).toContain('request_computer_use')
		expect(queryToolNames).not.toContain('computer_use')

		on = true
		await sendAsked()
		expect(queryToolNames).not.toContain('request_computer_use')
		expect(queryToolNames).toContain('computer_use')

		const { createAgentSession } = await import('../agent.js')
		const unattended = await createAgentSession(prefs, detected, {
			toolLoading: 'eager',
			cwd: workDir,
			enableComputerUse: true,
			computerUseUnattended: true,
			computerUseSwitch: () => false,
		})
		open.push(unattended)
		for await (const _ of unattended.send([{ role: 'user', content: 'look' } as never], {
			onQuestion: ask,
		})) {
			// drain into the mocked query boundary
		}
		expect(queryToolNames).not.toContain('request_computer_use')
	})
})

describe('computer use on the fast model', () => {
	async function open_(
		extra: Record<string, unknown>,
		providerModel?: string,
		providers: DetectedProvider[] = detected,
	) {
		runtimeOptions.operator = true
		const { createAgentSession } = await import('../agent.js')
		const session = await createAgentSession(
			providerModel
				? ({
						version: 3,
						providers: [{ id: 'anthropic', model: providerModel }],
						subagents: { active: [] },
					} as Preferences)
				: prefs,
			providers,
			{ toolLoading: 'eager', cwd: workDir, enableComputerUse: true, ...extra },
		)
		open.push(session)
		return session
	}
	async function turn(session: Awaited<ReturnType<typeof open_>>, ask?: () => Promise<unknown>) {
		for await (const _ of session.send([{ role: 'user', content: 'look at the screen' } as never], {
			...(ask ? { onQuestion: ask as never } : {}),
		})) {
			// drain into the mocked query boundary
		}
	}

	it('keeps the conversation model by default: computer_use, no computer_task', async () => {
		const session = await open_({})
		await turn(session)
		expect(queryToolNames).toContain('computer_use')
		expect(queryToolNames).not.toContain('computer_task')
	})

	it('hands screen tasks over when set to auto: computer_task takes the place of computer_use and the operator runs on the provider’s fast model', async () => {
		const session = await open_({ askUser: async () => undefined, readComputerModel: () => 'auto' })
		await turn(session, async () => ({ kind: 'skipped' }))
		expect(queryToolNames).toContain('computer_task')
		expect(queryToolNames).not.toContain('computer_use')
		const operator = runtimeOptions.built.at(-1)?.computerOperator
		expect(operator).toBeDefined()
		expect(await operator?.model()).toEqual({ provider: 'anthropic', model: 'claude-haiku-5-5' })
		// The operator holds the computer tool and nothing else.
		expect(operator?.tools().flatMap((ts) => ts.tools().map((tool) => tool.name))).toEqual([
			'computer_use',
		])
	})

	const localDecision = {
		provider: 'local',
		url: 'http://127.0.0.1:11434',
		model: 'tiny',
		wire: 'decision',
	} as const

	it.each([
		{ configured: true, deferred: false, failed: false },
		{ configured: false, deferred: true, failed: false },
		{ configured: true, deferred: false, failed: true },
	])(
		'uses the selected plan or a direct action without a separate decision request (%o)',
		async ({ configured, deferred, failed }) => {
			const { createAgentSession } = await import('../agent.js')
			const sessionId = generateSessionId()
			const cfg = { provider: 'subscription', route: 'codex' } as const
			const accountId = 'panel-account'
			const accessToken = `header.${Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_plan_type: 'plus' } })).toString('base64url')}.sig`
			const plan = {
				entry: PROVIDER_REGISTRY.codex,
				source: { kind: 'session' } as const,
				alternatives: [],
				baseUrl: PROVIDER_REGISTRY.codex.defaultBaseUrl,
				apiKey: accessToken,
				codex: { accountId, origin: 'codex-file' } as const,
			}
			const listModels = vi.fn(async () => [
				{ id: 'large', name: 'Large', reasoningEffortLevels: ['low'] },
				{ id: 'test-mini', name: 'Small' },
			])
			// The first lookup fails, and the one asked again never answers: a request that
			// waited for it would never be drained.
			let askedAgain = () => {}
			const again = new Promise<void>((resolve) => {
				askedAgain = resolve
			})
			if (failed)
				listModels
					.mockRejectedValueOnce(new Error('initial lookup failed'))
					.mockImplementationOnce(() => {
						askedAgain()
						return new Promise<never>(() => {})
					})
			const create = vi.spyOn(ProviderRegistry, 'create').mockImplementation(
				() =>
					({
						provider: Object.assign(new MockLLMProvider(), { id: 'codex', listModels }),
						capabilities: {},
					}) as never,
			)
			const decisionList = vi.fn(async () => [{ id: 'separate' }])
			const run = vi.fn(async () => ({
				text: JSON.stringify({ answers: { q1: { answer: 'yes', confidence: 'high' } } }),
			}))
			vi.stubEnv('NAMZU_NO_DECISION', undefined)
			// An extra classifier or a second catalogue lookup would reach this transport.
			const decisions = sessionSubscriptionRoute(cfg, sessionId, {
				credential: async () => ({ accountId, accessToken }),
				transport: () => ({ listModels: decisionList, run }),
			})
			decisions.status()
			try {
				const session = await createAgentSession(
					{ ...prefs, providers: [{ id: 'codex', model: 'large' }] },
					[plan],
					{
						sessionId,
						toolLoading: 'eager',
						cwd: workDir,
						enableComputerUse: true,
						ephemeral: true,
						standaloneComputer: true,
						onlyTools: ['computer_use', 'computer_task'],
						deferEffortCatalogue: deferred,
						...(configured ? { decision: cfg } : {}),
					},
				)
				open.push(session)
				await turn(session)
				expect(queriedModel).toBe('large')
				expect(queriedCommandPrefix).toMatch(/^@cu-[0-9a-f]{12}$/)
				expect(querySystemPrompt).toContain(`${queriedCommandPrefix} windows\n.`)
				expect(queryToolNames).toEqual(['computer_use'])
				for await (const _ of session.send([
					{ role: 'user', content: 'Bring Notes to the front.' },
				])) {
					// Drain the second request into the same query boundary.
				}
				expect(queriedModel).toBe('panel-actions')
				expect(queriedCommandPrefix).toBeUndefined()
				expect(querySystemPrompt).not.toContain('@cu-')
				expect(queryToolNames).toEqual(['computer_use'])
				// A continuation must not go to a remote fallback or reclassify
				// its literal row label as a new spoken instruction.
				if (process.platform === 'darwin') {
					const click = 'Click "Ada Yılmaz (You)" in foreground "Work Chat".'
					// Spoken in a live voice session, it is pressed without the model.
					for await (const _ of session.send([{ role: 'user', content: click }], {
						voiceCommand: true,
					})) {
						// Drain the local continuation to the same query boundary.
					}
					expect(queriedModel).toBe('panel-actions')
					expect(queriedCommandPrefix).toBeUndefined()
					expect(queryToolNames).toEqual(['computer_use'])
					// The same words typed are the model's to read, and it can say what the press does.
					for await (const _ of session.send([{ role: 'user', content: click }])) {
						// Drain the typed request to the same query boundary.
					}
					expect(queriedModel).toBe('large')
					expect(queriedCommandPrefix).toMatch(/^@cu-[0-9a-f]{12}$/)
					expect(queryToolNames).toEqual(['computer_use'])
				}
				// A failed effort lookup is asked again with a later message, once, and no request
				// waits for it. The ask goes out a step behind the message, so it is awaited.
				if (failed) await again
				expect(listModels).toHaveBeenCalledTimes(failed ? 2 : 1)
				expect(decisionList).not.toHaveBeenCalled()
				expect(run).not.toHaveBeenCalled()
				expect(decisions.status().calls).toBe(0)
			} finally {
				create.mockRestore()
				resetSharedSubscriptionRoutes()
				vi.unstubAllEnvs()
			}
		},
	)

	it.each([
		[0.99, 'claude-haiku-5-5'],
		[0.1, 'claude-opus-5'],
	] as const)('routes the bar before the first query for score %s', async (p, expected) => {
		const fetch = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () => Response.json({ answers: { q: { noul: p } } }))
		vi.stubEnv('NAMZU_NO_DECISION', undefined)
		try {
			const session = await open_({
				ephemeral: true,
				standaloneComputer: true,
				onlyTools: ['computer_use', 'computer_task'],
				readComputerModel: () => 'decision',
				decision: localDecision,
			})
			await turn(session)
			expect(fetch).toHaveBeenCalledTimes(1)
			expect(queriedModel).toBe(expected)
			expect(queryToolNames).toEqual(['computer_use'])
			expect(querySystemPrompt).toContain('list_windows')
			expect(querySystemPrompt).toContain('Batch predictable steps')
			expect(querySystemPrompt).not.toContain('namzu mcp add')
		} finally {
			fetch.mockRestore()
			vi.unstubAllEnvs()
		}
	})

	it('restricts each explicit panel turn independently even after a device task', async () => {
		const session = await open_({
			ephemeral: true,
			standaloneComputer: true,
			onlyTools: ['computer_use', 'computer_task'],
			readComputerModel: () => 'same',
		})
		for (const [text, onlyTools] of [
			['Open Calculator', ['computer_use', 'computer_task']],
			['Selam', []],
			['What is on screen?', ['computer_use']],
			['Thanks', []],
		] as const) {
			for await (const _ of session.send([{ role: 'user', content: text } as never], {
				onlyTools,
			})) {
			}
			expect(queryToolNames).toEqual(onlyTools.length ? ['computer_use'] : [])
			// No turn is narrowed to looking: what a request asks for is the model's to read.
			expect(querySystemPrompt).not.toContain('inspection only')
			if (!onlyTools.length) {
				expect(queriedCommandPrefix).toBeUndefined()
				expect(querySystemPrompt).not.toContain('@cu-')
				expect(querySystemPrompt).toContain(
					'Do not use tools or make claims about missing permissions',
				)
				expect(querySystemPrompt).not.toContain('No device access')
			}
			// Words that only ask to look get what any request gets, the acting commands too.
			if (text === 'What is on screen?') expect(queriedCommandPrefix).toMatch(/^@cu-[0-9a-f]{12}$/)
		}
	})

	it.each([undefined, 'decision'])(
		'asks the connected local service once per screen task with computerUse.model set to %s',
		async (setting) => {
			const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
				const { state } = JSON.parse(String(init?.body)) as { state: string }
				return Response.json({
					answers: { q: { noul: state.includes('Open the menu') ? 0.99 : 0.01 } },
				})
			})
			vi.stubEnv('NAMZU_NO_DECISION', undefined)
			try {
				const session = await open_({
					readComputerModel: () => setting,
					decision: localDecision,
				})
				const selected: unknown[] = []
				queryHook.run = async () => {
					const operator = runtimeOptions.built.at(-1)?.computerOperator
					for (const task of [
						{ goal: 'Open the menu', done_when: 'Options appear' },
						{ goal: 'Compare the invoices', done_when: 'The totals match' },
					])
						selected.push(await operator?.model(undefined, task))
				}
				await turn(session)
				expect(queryToolNames).toContain('computer_task')
				expect(queryToolNames).not.toContain('computer_use')
				expect(selected).toEqual([
					{ provider: 'anthropic', model: 'claude-haiku-5-5' },
					{ provider: 'anthropic', model: 'claude-opus-5' },
				])
				expect(fetch.mock.calls.map(([endpoint]) => endpoint)).toEqual([
					`${localDecision.url}/v1/systemone`,
					`${localDecision.url}/v1/systemone`,
				])
				const bodies = fetch.mock.calls.map(([, init]) => String(init?.body))
				expect(bodies[0]).toContain('Options appear')
				expect(bodies[1]).toContain('The totals match')
				expect(bodies.join('')).not.toContain('look at the screen')
				expect(desktop.execute).not.toHaveBeenCalled()
			} finally {
				fetch.mockRestore()
				vi.unstubAllEnvs()
			}
		},
	)

	it('asks before a refused fast model falls back to a reasoning model on another provider', async () => {
		const fetch = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () => Response.json({ answers: { q: { noul: 0.99 } } }))
		vi.stubEnv('NAMZU_NO_DECISION', undefined)
		try {
			const session = await open_(
				{
					readComputerModel: () => 'decision',
					readComputerFastModel: () => 'claude-haiku-4-5-20251001',
					readComputerReasoningModel: () => 'openai/gpt-5.6-sol',
					decision: localDecision,
				},
				undefined,
				[...detected, ...imagelessDetected],
			)
			const asked: string[] = []
			let fallback: unknown
			queryHook.run = async () => {
				const operator = runtimeOptions.built.at(-1)?.computerOperator
				const first = await operator?.model(undefined, {
					goal: 'Open the menu',
					done_when: 'Options appear',
				})
				expect(first).toEqual({ provider: 'anthropic', model: 'claude-haiku-4-5-20251001' })
				expect(asked).toEqual([])
				if (first) fallback = await operator?.onUnusable?.(first, 'model not found')
			}
			await turn(session, async (question?: unknown) => {
				asked.push(String((question as { question?: string }).question))
				return { kind: 'answer', selectedOptionIds: ['keep'] }
			})
			expect(asked).toEqual([expect.stringContaining('openai/gpt-5.6-sol')])
			expect(fallback).toMatchObject({ next: { provider: 'anthropic', model: 'claude-opus-5' } })
			expect(fetch).toHaveBeenCalledTimes(1)
		} finally {
			fetch.mockRestore()
			vi.unstubAllEnvs()
		}
	})

	it('same leaves the tool set as it was: computer_use, no computer_task', async () => {
		const session = await open_({ readComputerModel: () => 'same' })
		await turn(session)
		expect(queryToolNames).toContain('computer_use')
		expect(queryToolNames).not.toContain('computer_task')
		// There is no executor to name, so a task handed over anyway runs on the conversation's own model.
		expect(await runtimeOptions.built.at(-1)?.computerOperator?.model()).toEqual({
			provider: 'anthropic',
			model: 'claude-opus-5',
		})
	})

	it('runs the steps on a model the person names', async () => {
		const session = await open_({ readComputerModel: () => 'claude-sonnet-5-5' })
		await turn(session)
		expect(queryToolNames).toContain('computer_task')
		expect(await runtimeOptions.built.at(-1)?.computerOperator?.model()).toEqual({
			provider: 'anthropic',
			model: 'claude-sonnet-5-5',
		})
	})

	it('changes nothing when the conversation already runs on the fast model', async () => {
		const session = await open_({ readComputerModel: () => 'auto' }, 'claude-haiku-5-5')
		await turn(session)
		expect(queryToolNames).toContain('computer_use')
		expect(queryToolNames).not.toContain('computer_task')
	})

	it('hands over in a run with nobody to ask too, where every call is refused or allowed by the same rules', async () => {
		const session = await open_({ computerUseUnattended: true, readComputerModel: () => 'auto' })
		await turn(session)
		expect(queryToolNames).toContain('computer_task')
		expect(queryToolNames).not.toContain('computer_use')
		expect(runtimeOptions.built.at(-1)?.computerOperator).toBeDefined()
	})

	it('keeps computer_use when the run withholds either tool or limits the tools to a list without both', async () => {
		for (const extra of [
			{ withheldTools: ['computer_task'] },
			{ withheldTools: ['computer_use'] },
			{ onlyTools: ['computer_use'] },
		]) {
			const session = await open_({ ...extra, readComputerModel: () => 'auto' })
			await turn(session)
			expect(queryToolNames, JSON.stringify(extra)).not.toContain('computer_task')
			expect(await runtimeOptions.built.at(-1)?.computerOperator?.model()).toBeUndefined()
		}
		// A turn that is limited to one of them: the same.
		const session = await open_({ readComputerModel: () => 'auto' })
		for await (const _ of session.send([{ role: 'user', content: 'look' } as never], {
			onlyTools: ['computer_use'],
		})) {
			// drain into the mocked query boundary
		}
		expect(queryToolNames).not.toContain('computer_task')
		expect(await runtimeOptions.built.at(-1)?.computerOperator?.model()).toBeUndefined()
	})

	it('follows the setting from the next message, never in the middle of a turn', async () => {
		let setting = 'same'
		const session = await open_({ readComputerModel: () => setting })
		await turn(session)
		expect(queryToolNames).toContain('computer_use')
		setting = 'auto'
		await turn(session)
		expect(queryToolNames).toContain('computer_task')
		expect(queryToolNames).not.toContain('computer_use')
		setting = 'same'
		await turn(session)
		expect(queryToolNames).toContain('computer_use')
	})

	it('offers the fast model once, at the first screen call, to a person who chose same', async () => {
		const session = await open_({
			readComputerModel: () => 'same',
			readComputerUseOfferLocalDecision: () => false,
		})
		queryHook.run = async (params) => {
			const tool = params.toolsets
				.flatMap((ts) => (ts as Toolset).tools())
				.find((candidate) => candidate.name === 'computer_use')
			// The call itself may fail (there is no real screen here); the question comes first.
			await tool?.execute({ type: 'list_windows' } as never, {} as never).catch(() => undefined)
			await tool?.execute({ type: 'list_windows' } as never, {} as never).catch(() => undefined)
		}
		await turn(session, async () => ({ kind: 'answer', selectedOptionIds: ['use'] }))
		expect(savedSettings.calls).toHaveLength(1)
		expect(savedSettings.calls[0]?.slice(0, 2)).toEqual([['computerUse', 'model'], 'auto'])
		// A second turn does not ask again.
		await turn(session, async () => ({ kind: 'answer', selectedOptionIds: ['use'] }))
		expect(savedSettings.calls).toHaveLength(1)
	})

	it('does not offer it when the person turned the suggestion off', async () => {
		const session = await open_({
			readComputerModel: () => 'same',
			readSuggestFastModel: () => false,
		})
		queryHook.run = async (params) => {
			const tool = params.toolsets
				.flatMap((ts) => (ts as Toolset).tools())
				.find((candidate) => candidate.name === 'computer_use')
			await tool?.execute({ type: 'list_windows' } as never, {} as never).catch(() => undefined)
		}
		await turn(session, async () => ({ kind: 'answer', selectedOptionIds: ['use'] }))
		expect(savedSettings.calls).toHaveLength(0)
	})

	it('offers the fast model once to a person who set nothing, which is the default', async () => {
		const session = await open_({ readComputerUseOfferLocalDecision: () => false })
		queryHook.run = async (params) => {
			const tool = params.toolsets
				.flatMap((ts) => (ts as Toolset).tools())
				.find((candidate) => candidate.name === 'computer_use')
			await tool?.execute({ type: 'list_windows' } as never, {} as never).catch(() => undefined)
			await tool?.execute({ type: 'list_windows' } as never, {} as never).catch(() => undefined)
		}
		const questions: string[] = []
		await turn(session, async (question?: unknown) => {
			questions.push(String((question as { question?: string } | undefined)?.question ?? ''))
			return { kind: 'answer', selectedOptionIds: ['keep'] }
		})
		expect(questions).toHaveLength(1)
		expect(questions[0]).toContain('claude-haiku-5-5')
		// A "keep" saves nothing and the question is not asked again.
		expect(savedSettings.calls).toHaveLength(0)
		await turn(session, async () => ({ kind: 'answer', selectedOptionIds: ['keep'] }))
		expect(questions).toHaveLength(1)
	})

	async function firstScreenCall(session: Awaited<ReturnType<typeof open_>>, answer: string) {
		queryHook.run = async (params) => {
			const tool = params.toolsets
				.flatMap((ts) => (ts as Toolset).tools())
				.find((candidate) => candidate.name === 'computer_use')
			await tool?.execute({ type: 'list_windows' } as never, {} as never).catch(() => undefined)
		}
		const questions: string[] = []
		await turn(session, async (question?: unknown) => {
			questions.push(String((question as { question?: string } | undefined)?.question ?? ''))
			return answer === 'esc'
				? { kind: 'skipped' }
				: { kind: 'answer', selectedOptionIds: [answer] }
		})
		return questions
	}

	it('gives the decision-model offer the session when both are due: the suggestion is not asked', async () => {
		const session = await open_({})
		expect(await firstScreenCall(session, 'use')).toHaveLength(0)
		expect(savedSettings.calls).toHaveLength(0)
		expect(readFastModelOffer()).toBeUndefined()
	})

	it('asks the suggestion in a later session once the decision offer was answered', async () => {
		recordComputerUseOffer('never')
		const session = await open_({})
		expect(await firstScreenCall(session, 'later')).toHaveLength(1)
		expect(readFastModelOffer()?.answer).toBe('later')
	})

	it('Not now and Esc wait a day; Not now is asked again once the day has passed', async () => {
		recordComputerUseOffer('never')
		vi.useFakeTimers({ toFake: ['Date'] })
		try {
			vi.setSystemTime(new Date('2030-01-01T10:00:00Z'))
			expect(await firstScreenCall(await open_({}), 'esc')).toHaveLength(1)
			expect(readFastModelOffer()?.answer).toBe('later')
			vi.setSystemTime(new Date('2030-01-01T20:00:00Z'))
			expect(await firstScreenCall(await open_({}), 'later')).toHaveLength(0)
			vi.setSystemTime(new Date('2030-01-02T10:00:01Z'))
			expect(await firstScreenCall(await open_({}), 'later')).toHaveLength(1)
		} finally {
			vi.useRealTimers()
		}
	})

	it("Don't ask again is never asked again, even a day later", async () => {
		recordComputerUseOffer('never')
		vi.useFakeTimers({ toFake: ['Date'] })
		try {
			vi.setSystemTime(new Date('2030-01-01T10:00:00Z'))
			expect(await firstScreenCall(await open_({}), 'never')).toHaveLength(1)
			expect(readFastModelOffer()?.answer).toBe('never')
			vi.setSystemTime(new Date('2031-01-01T10:00:00Z'))
			expect(await firstScreenCall(await open_({}), 'use')).toHaveLength(0)
			expect(savedSettings.calls).toHaveLength(0)
		} finally {
			vi.useRealTimers()
		}
	})

	it('an explicit computerUse.model keeps the suggestion quiet', async () => {
		recordComputerUseOffer('never')
		const session = await open_({ readComputerModel: () => 'claude-sonnet-5-5' })
		queryHook.run = async (params) => {
			const tool = params.toolsets
				.flatMap((ts) => (ts as Toolset).tools())
				.find((candidate) => candidate.name === 'computer_task')
			await tool?.execute({ goal: 'g', done_when: 'd' } as never, {} as never)
		}
		const questions: string[] = []
		await turn(session, async (question?: unknown) => {
			questions.push(String((question as { question?: string } | undefined)?.question ?? ''))
			return { kind: 'answer', selectedOptionIds: ['use'] }
		})
		expect(questions).toHaveLength(0)
		expect(savedSettings.calls).toHaveLength(0)
	})

	it('holds every step of the operator, and its last picture, until someone looks', async () => {
		const { setAttendance } = await import('../../keep/attendance.js')
		let asked = 0
		let look = () => {}
		const looked = new Promise<void>((resolve) => {
			look = resolve
		})
		setAttendance({
			wait: () => {
				asked += 1
				return looked
			},
		})
		try {
			const session = await open_({
				askUser: async () => undefined,
				readComputerModel: () => 'auto',
			})
			await turn(session, async () => ({ kind: 'skipped' }))
			const operator = runtimeOptions.built.at(-1)?.computerOperator
			const [step] = operator?.tools().flatMap((ts) => ts.tools()) ?? []
			// A deadline of the executor would run while nobody is there, a first start's too.
			expect(step?.timeoutMs).toBe(2_147_483_647)
			const context = {
				abortSignal: new AbortController().signal,
			} as never
			const first = step?.execute({ type: 'screenshot' } as never, context).catch(() => undefined)
			const last = operator?.finalPicture?.(context).catch(() => undefined)

			expect(asked).toBe(2)
			expect(desktop.initialize).not.toHaveBeenCalled()
			look()
			await Promise.all([first, last])
		} finally {
			setAttendance(undefined)
		}
	})

	it('a screen task on a model the person named runs at once, under no deadline of the kernel', async () => {
		const session = await open_({ readComputerModel: () => 'claude-sonnet-5-5' })
		let task:
			| { timeoutMs?: number; execute(input: never, context: never): Promise<unknown> }
			| undefined
		const events: string[] = []
		queryHook.run = async (params) => {
			task = params.toolsets
				.flatMap((ts) => (ts as Toolset).tools())
				.find((candidate) => candidate.name === 'computer_task')
			await task?.execute({ goal: 'g', done_when: 'd' } as never, {} as never)
			events.push(...taskRuns)
		}
		const questions: string[] = []
		await turn(session, async (question?: unknown) => {
			questions.push(String((question as { questionId?: string } | undefined)?.questionId ?? ''))
			return { kind: 'answer', selectedOptionIds: ['later'] }
		})
		// The person chose the model, so there is nothing to suggest.
		expect(questions).toHaveLength(0)
		expect(events).toEqual(['computer_task ran'])
		// Nothing waits on a question any more, so the tool keeps the deadline it declares (the
		// stub declares none) instead of one counted from the answer.
		expect(task?.timeoutMs).toBeUndefined()
	})

	it('says before the first step that screenshots go to another provider, wherever the setting was made', async () => {
		const both = [
			...detected,
			{
				entry: {
					id: 'openai',
					label: 'OpenAI',
					defaultModel: 'gpt-5.4-mini',
					requiresApiKey: true,
					envVars: ['OPENAI_API_KEY'],
				},
				source: { kind: 'env', envName: 'OPENAI_API_KEY' },
				apiKey: 'not-a-real-key',
				alternatives: [],
			},
		] as unknown as DetectedProvider[]
		const asked: string[] = []
		let answer = 'allow'
		let seen: unknown
		const session = await open_({ readComputerModel: () => 'openai/gpt-5.4-mini' }, undefined, both)
		queryHook.run = async () => {
			seen = await runtimeOptions.built.at(-1)?.computerOperator?.model()
		}
		await turn(session, async (question?: unknown) => {
			asked.push(String((question as { question?: string } | undefined)?.question ?? ''))
			return { kind: 'answer', selectedOptionIds: [answer] }
		})
		expect(asked).toHaveLength(1)
		expect(asked[0]).toContain('Screenshots of your screen will be sent to openai')
		expect(seen).toEqual({ provider: 'openai', model: 'gpt-5.4-mini' })
		// A "no" keeps the steps with the conversation's provider.
		answer = 'keep'
		const another = await open_({ readComputerModel: () => 'openai/gpt-5.4-mini' }, undefined, both)
		await turn(another, async () => ({ kind: 'answer', selectedOptionIds: [answer] }))
		expect(seen).toEqual({ provider: 'anthropic', model: 'claude-opus-5' })
	})

	it('falls back through the table and then to the conversation model when the account cannot use the fast model', async () => {
		const session = await open_({ readComputerModel: () => 'auto' })
		let first: unknown
		let second: unknown
		queryHook.run = async () => {
			const operator = runtimeOptions.built.at(-1)?.computerOperator
			first = await operator?.onUnusable?.(
				{ provider: 'anthropic', model: 'claude-haiku-5-5' },
				'model: claude-haiku-5-5 not found',
			)
			second = await operator?.onUnusable?.(
				{ provider: 'anthropic', model: 'claude-haiku-4-5-20251001' },
				'403 Forbidden',
			)
		}
		await turn(session)
		// The first table id is refused: the next one is tried.
		expect(first).toEqual({ next: { provider: 'anthropic', model: 'claude-haiku-4-5-20251001' } })
		// Both refused: the conversation's own model, and one plain sentence about it.
		expect(second).toMatchObject({ next: { provider: 'anthropic', model: 'claude-opus-5' } })
		expect((second as { notice: string }).notice).toContain('could not be used with this account')
		// It is remembered: the next message keeps computer_use on the conversation model.
		queryHook.run = undefined
		await turn(session)
		expect(queryToolNames).toContain('computer_use')
		expect(queryToolNames).not.toContain('computer_task')
	})
})
