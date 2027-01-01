/**
 * The browser tools reach the interactive session, and only it.
 *
 * Drives the real `createAgentSession` with `@namzu/browser` replaced by a
 * stand-in host, and reads the registry a real query receives: the tools are
 * there when the TUI asks for them, nothing launches at boot, a profile
 * switch builds the next host and disposes the last, closing the session
 * disposes it, and a session that did not ask (exec, drain, acp) has no
 * browser at all.
 */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	type BackgroundJobRegistry,
	type LLMToolSchema,
	ToolManager,
	type Toolset,
} from '@namzu/sdk'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { BROWSER_TOOL_NOTES } from '../../context/system-prompt.js'
import type { DetectedProvider, Preferences } from '../../integrations/providers/index.js'
import type { AgentSession } from '../agent.js'

const browser = vi.hoisted(() => ({
	built: [] as Record<string, unknown>[],
	disposed: [] as string[],
	observed: [] as unknown[],
	/** The turns whose end the host was told of. */
	ended: [] as string[],
	/** The site the stand-in's tab shows, where a test puts one there. */
	origin: undefined as string | undefined,
}))

/** What the stand-in kernel says of the turn it was asked to run, and the turns it was asked. */
let queryEnding: ((turnId: string) => Record<string, unknown> | undefined) | undefined
const queried: string[] = []

vi.mock('@namzu/browser', () => ({
	// The session asks the package for a pane provider only where a pane channel is offered.
	createPaneProvider: () => ({ id: 'pane' }),
	PlaywrightBrowserHost: class {
		readonly id = 'test-browser'
		readonly profile: string
		readonly plan = { engine: 'windows-cdp', browser: 'chrome', warnings: [] }
		readonly warnings: string[] = []
		readonly running = false
		readonly prefersPane: boolean
		readonly capabilities = {
			engine: 'windows-cdp',
			headless: false,
			screenshot: true,
			upload: true,
		}
		constructor(options: Record<string, unknown>) {
			browser.built.push(options)
			this.profile = String(options.profile)
			this.prefersPane = options.preferredProvider !== undefined
		}
		async observe(action: unknown) {
			browser.observed.push(action)
			return {
				page: { origin: 'https://example.com', url: 'https://example.com/', title: 'x', tab: 't1' },
			}
		}
		async act() {
			throw new Error('not used')
		}
		describeRef() {
			return undefined
		}
		session() {
			return { profile: this.profile, ...(browser.origin ? { origin: browser.origin } : {}) }
		}
		async endTurn(turnId: string) {
			browser.ended.push(turnId)
		}
		async dispose() {
			browser.disposed.push(this.profile)
		}
	},
}))

let queryToolNames: readonly string[] = []
let queryManager: ToolManager | undefined
let queryReminders: ((context: never) => unknown) | undefined
let queryReview: ((request: unknown) => Promise<unknown>) | undefined
let querySystemPrompt = ''
let queryHints: Readonly<Record<string, string | undefined>> = {}
let queryTools: readonly LLMToolSchema[] = []
let enforcedToolNames: readonly string[] = []
/** The job registry the turn was given, and whose jobs they are. */
let queryJobs: { registry: BackgroundJobRegistry; owner: string } | undefined
vi.mock('@namzu/sdk', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@namzu/sdk')>()
	return {
		...actual,
		query: (params: {
			toolsets: readonly Toolset[]
			systemPrompt?: string
			turnId?: string
			reminders?: (context: never) => unknown
			resumeHandler?: (request: unknown) => Promise<unknown>
			backgroundJobs?: BackgroundJobRegistry
			backgroundJobOwner?: string
		}) => {
			queryReminders = params.reminders
			queryReview = params.resumeHandler
			queryJobs = params.backgroundJobs
				? { registry: params.backgroundJobs, owner: String(params.backgroundJobOwner) }
				: undefined
			const manager = new ToolManager({ toolsets: params.toolsets, messages: () => [] })
			querySystemPrompt = params.systemPrompt ?? ''
			queryManager = manager
			queryHints = Object.fromEntries(
				manager.listNames().map((name) => [name, manager.get(name)?.discoveryHint]),
			)
			queryTools = manager.toLLMTools()
			queryToolNames = queryTools.map((tool) => tool.function.name)
			enforcedToolNames = manager
				.listNames()
				.map((name) => manager.get(name))
				.filter((tool): tool is NonNullable<typeof tool> => tool?.enforceModelInput === true)
				.map((tool) => tool.name)
			const turnId = String(params.turnId)
			queried.push(turnId)
			const ending = queryEnding?.(turnId)
			return (async function* () {
				if (ending) yield ending
			})()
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
	}),
}))

let workDir = ''
const open: Array<{ close(): Promise<void> }> = []

beforeEach(() => {
	workDir = mkdtempSync(join(tmpdir(), 'namzu-browser-session-'))
	queryToolNames = []
	queryReminders = undefined
	queryTools = []
	enforcedToolNames = []
	querySystemPrompt = ''
	browser.built.length = 0
	browser.disposed.length = 0
	browser.observed.length = 0
	browser.ended.length = 0
	queried.length = 0
	queryEnding = undefined
	browser.origin = undefined
	queryManager = undefined
})

afterEach(async () => {
	for (const session of open.splice(0)) await session.close()
	removeTempDir(workDir)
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

async function createSession(
	withBrowser: boolean,
	extra: { toolLoading?: 'eager' | 'deferred'; eagerTools?: readonly string[] } = {},
) {
	const { createAgentSession } = await import('../agent.js')
	const session = await createAgentSession(prefs, detected, {
		toolLoading: extra.toolLoading ?? 'eager',
		...(extra.eagerTools ? { eagerTools: extra.eagerTools } : {}),
		cwd: workDir,
		...(withBrowser
			? {
					browser: {
						profile: 'work',
						sites: { 'https://example.com': 'act', '*': 'ask' } as const,
					},
				}
			: {}),
	})
	open.push(session)
	return session
}

describe('browser session reachability', () => {
	it('mounts both tools for a surface that asks, and launches nothing at boot', async () => {
		const session = await createSession(true)

		expect(session.toolNames()).toEqual(expect.arrayContaining(['browser', 'browser_act']))
		expect(browser.built).toEqual([
			expect.objectContaining({
				profile: 'work',
				mode: 'interactive',
				sites: { 'https://example.com': 'act', '*': 'ask' },
			}),
		])
		expect(browser.observed).toEqual([])
		expect(session.browser?.status()).toMatchObject({
			profile: 'work',
			engine: 'windows-cdp',
			headless: false,
			running: false,
		})

		for await (const _ of session.send([{ role: 'user', content: 'browse' } as never])) {
			// drain into the mocked kernel boundary
		}
		expect(queryToolNames).toEqual(expect.arrayContaining(['browser', 'browser_act']))
		// Flat provider schemas, like computer_use.
		const schema = queryTools.find((t) => t.function.name === 'browser_act')?.function.parameters
		expect(schema).not.toHaveProperty('anyOf')
	})

	it('tells the model the web-task rules in the prompt and how to work each tool on the tool', async () => {
		const session = await createSession(true)
		for await (const _ of session.send([{ role: 'user', content: 'browse' } as never])) {
			// drain into the mocked kernel boundary
		}
		expect(querySystemPrompt).toContain('Passwords and one-time codes are typed by the person')
		expect(querySystemPrompt).toContain(
			'before buying, show the item and the total and wait for a yes',
		)
		expect(querySystemPrompt).toContain('(sending, posting, submitting personal data, deleting,')
		const described = (name: string) =>
			queryTools.find((tool) => tool.function.name === name)?.function.description ?? ''
		expect(described('browser')).toContain(BROWSER_TOOL_NOTES.browser)
		expect(described('browser_act')).toContain(BROWSER_TOOL_NOTES.browserAct)
	})

	it('switches profile by disposing the old host and building the next, and disposes on close', async () => {
		const session = await createSession(true)
		const status = await session.browser?.switchProfile('personal')
		expect(status?.profile).toBe('personal')
		expect(browser.disposed).toEqual(['work'])
		expect(browser.built.map((options) => options.profile)).toEqual(['work', 'personal'])
		await expect(session.browser?.switchProfile('Not A Name')).rejects.toThrow(/not a profile name/)
		await session.close()
		expect(browser.disposed).toEqual(['work', 'personal'])
	})

	it('gives a session that did not ask no browser', async () => {
		const session = await createSession(false)
		expect(session.toolNames()).not.toContain('browser')
		expect(session.toolNames()).not.toContain('browser_act')
		expect(session.browser).toBeUndefined()
		expect(browser.built).toEqual([])
	})
})

describe('the first request of a browser run', () => {
	const ask = async (session: Awaited<ReturnType<typeof createSession>>) => {
		for await (const _ of session.send([{ role: 'user', content: 'browse' } as never])) {
			// drain into the mocked kernel boundary
		}
	}

	it('carries the browser tools when the run names them, with the other tools still deferred', async () => {
		const session = await createSession(true, {
			toolLoading: 'deferred',
			eagerTools: ['browser', 'browser_act'],
		})
		await ask(session)
		expect(queryToolNames).toEqual(expect.arrayContaining(['browser', 'browser_act']))
		expect(queryToolNames).not.toContain('delete_memory')
	})

	it('leaves them behind search_tools when nothing names them', async () => {
		const session = await createSession(true, { toolLoading: 'deferred' })
		await ask(session)
		expect(queryToolNames).not.toContain('browser')
		expect(queryToolNames).not.toContain('browser_act')
	})

	it('is what a --browser run builds into its session options, and only then', async () => {
		const { browserSessionOptions, headlessBrowser } = await import(
			'../../commands/exec-browser.js'
		)
		const rules = [] as never[]
		const run = headlessBrowser({}, rules, undefined)
		const withFlag = browserSessionOptions(run, rules)
		expect(withFlag.eagerTools).toEqual(['browser', 'browser_act'])
		expect(withFlag.browser).toBe(run.browser)
		expect(withFlag.rules).toBe(run.rules)
		const without = browserSessionOptions(undefined, rules)
		expect(without).toEqual({ rules })
		expect(without).not.toHaveProperty('eagerTools')
		expect(without).not.toHaveProperty('browser')
	})
})

describe('the browser tabs a reply opened and only read', () => {
	const completed = (stopReason: string) => (turnId: string) => ({
		type: 'turn_completed',
		turnId,
		result: '',
		stopReason,
	})
	const paused = (extra: Record<string, unknown>) => (turnId: string) => ({
		type: 'turn_paused',
		turnId,
		checkpointId: 'c1',
		reason: 'waiting',
		...extra,
	})

	async function reply(ending: typeof queryEnding, signal?: AbortSignal) {
		const { createAgentSession } = await import('../agent.js')
		const session = await createAgentSession(prefs, detected, {
			cwd: workDir,
			browser: { sites: { '*': 'ask' } as const },
		})
		open.push(session)
		queryEnding = ending
		for await (const _ of session.send(
			[{ role: 'user', content: 'read it' } as never],
			signal ? { signal } : undefined,
		)) {
			// drain
		}
	}

	it.each([
		['finished', completed('end_turn')],
		['stopped by a limit', completed('max_tokens')],
		['failed', (turnId: string) => ({ type: 'turn_failed', turnId, error: 'no' })],
		[
			'paused by a failure',
			paused({ failure: { code: 'provider_error', message: 'no', retryable: true } }),
		],
	])('are given up when the reply %s', async (_how, ending) => {
		await reply(ending)
		expect(browser.ended).toEqual(queried)
		expect(queried).toHaveLength(1)
	})

	it('are given up when the person stops the reply', async () => {
		const stop = new AbortController()
		await reply((turnId) => {
			stop.abort()
			return completed('cancelled')(turnId)
		}, stop.signal)
		expect(browser.ended).toEqual(queried)
		expect(queried).toHaveLength(1)
	})

	it('are given up when the person stops a reply that then says nothing more', async () => {
		const stop = new AbortController()
		await reply(() => {
			stop.abort()
			return undefined
		}, stop.signal).catch(() => undefined)
		expect(browser.ended).toEqual(queried)
		expect(queried).toHaveLength(1)
	})

	it('are given up when an error is thrown into the reply while it waits', async () => {
		const { createAgentSession } = await import('../agent.js')
		const session = await createAgentSession(prefs, detected, {
			cwd: workDir,
			browser: { sites: { '*': 'ask' } as const },
		})
		open.push(session)
		// A pause with no failure leaves the turn open; what is thrown in here ends it.
		queryEnding = paused({})
		const events = session
			.send([{ role: 'user', content: 'read it' } as never])
			[Symbol.asyncIterator]()
		for (let next = await events.next(); !next.done; next = await events.next()) {
			if (next.value.kind === 'paused') break
		}
		expect(browser.ended).toEqual([])

		await expect(events.throw?.(new Error('the screen broke'))).rejects.toThrow('the screen broke')

		expect(browser.ended).toEqual(queried)
		expect(queried).toHaveLength(1)
	})

	it('are kept by a turn that waits for an answer', async () => {
		await reply(paused({}))
		expect(queried).toHaveLength(1)
		expect(browser.ended).toEqual([])
	})
})

describe('where a page the person asks for is sent', () => {
	const paneSentence = 'A page the person wants opened or shown goes to the browser tool'
	const ownBrowserOnly = 'when they ask for that one; cannot read the page'
	const closeSentence = 'a page you only read closes when your reply ends'

	const showSentence = 'put that tab in front of them (tabs select with show) before reporting it'

	async function firstRequest(
		where: { hostName?: string; pane?: () => never | undefined },
		turn?: { onlyTools: readonly string[] },
	) {
		const { createAgentSession } = await import('../agent.js')
		const session = await createAgentSession(prefs, detected, {
			cwd: workDir,
			openUrl: true,
			...(where.hostName ? { hostName: where.hostName } : {}),
			browser: {
				sites: { '*': 'ask' } as const,
				...(where.pane ? { pane: where.pane } : {}),
			},
		})
		open.push(session)
		for await (const _ of session.send([{ role: 'user', content: 'open it' } as never], turn)) {
			// drain into the mocked kernel boundary
		}
		return { prompt: querySystemPrompt, openUrl: queryHints.open_url ?? '' }
	}

	it('is the browser tool in the desktop app with its Browser pane', async () => {
		const { prompt, openUrl } = await firstRequest({
			hostName: 'Namzu Desktop',
			pane: () => ({}) as never,
		})
		expect(prompt).toContain(paneSentence)
		expect(prompt).toContain('look at what loaded')
		expect(prompt).toContain(showSentence)
		expect(prompt).not.toContain(closeSentence)
		expect(openUrl).toContain(ownBrowserOnly)
	})

	it('says nothing about the browser to a turn that does not have it', async () => {
		const { prompt } = await firstRequest(
			{ hostName: 'Namzu Desktop', pane: () => ({}) as never },
			{ onlyTools: ['read'] },
		)
		expect(prompt).not.toContain('Working on a website with the browser tools')
		expect(prompt).not.toContain(showSentence)
	})

	it.each([
		['the desktop app that offers no pane', { hostName: 'Namzu Desktop', pane: () => undefined }],
		['the terminal', {}],
	])('stays open_url in %s', async (_name, where) => {
		const { prompt, openUrl } = await firstRequest(where)
		expect(prompt).toContain('Working on a website with the browser tools')
		expect(prompt).not.toContain(paneSentence)
		expect(prompt).not.toContain(showSentence)
		// Its own window closes what was only read, so a page asked for is shown first.
		expect(prompt).toContain(closeSentence)
		expect(prompt).toContain('put in front of them (tabs select with show) before reporting it')
		expect(openUrl).toContain('use instead of xdg-open')
		// The shell is for what no tool covers, a link among what a tool does.
		expect(prompt).toContain('for what no other tool covers')
	})

	it('warns of no closing where the person keeps the browser open', async () => {
		const { createAgentSession } = await import('../agent.js')
		const session = await createAgentSession(prefs, detected, {
			cwd: workDir,
			browser: { sites: { '*': 'ask' } as const, keepOpen: true },
		})
		open.push(session)
		for await (const _ of session.send([{ role: 'user', content: 'open it' } as never])) {
			// drain into the mocked kernel boundary
		}
		expect(querySystemPrompt).toContain('Working on a website with the browser tools')
		expect(querySystemPrompt).not.toContain(closeSentence)
	})

	it('has the browser notes try one address before the site’s own search', async () => {
		const { BROWSER_TOOL_NOTES } = await import('../../context/system-prompt.js')
		expect(BROWSER_TOOL_NOTES.browser).toContain('Try an address directly only once')
		expect(BROWSER_TOOL_NOTES.browser).toContain('report that with the error')
	})
})

describe('the dev_server tool in a session', () => {
	const pane = () => ({}) as never

	async function offered(options: Record<string, unknown>) {
		const { createAgentSession } = await import('../agent.js')
		const session = await createAgentSession(prefs, detected, {
			cwd: workDir,
			hostName: 'Namzu Desktop',
			browser: { sites: { '*': 'ask' } as const, pane },
			devServers: true,
			...options,
		})
		open.push(session)
		for await (const _ of session.send([{ role: 'user', content: 'show me' } as never])) {
			// drain into the mocked kernel boundary
		}
		return queryToolNames.includes('dev_server')
	}

	it('is offered, loaded, to the desktop app with its Browser pane', async () => {
		expect(await offered({ toolLoading: 'deferred' })).toBe(true)
	})

	it.each([
		['a host that does not ask for it', { devServers: false }],
		['a session without the pane', { browser: { sites: { '*': 'ask' } as const } }],
		['a session without a browser', { browser: undefined }],
		['a session nobody can answer', { nobodyToAsk: true }],
		['a session whose commands run in a sandbox', { sandbox: { enabled: true } }],
	])('is not offered to %s', async (_what, options) => {
		expect(await offered(options)).toBe(false)
	})

	it('tells the model to check web changes where the folder names a server', async () => {
		mkdirSync(join(workDir, '.namzu'))
		writeFileSync(
			join(workDir, '.namzu', 'launch.json'),
			'{"configurations":[{"name":"web","runtimeExecutable":"npm","runtimeArgs":["run","dev"]}]}',
		)
		const told = async (options: Record<string, unknown>) => {
			await offered(options)
			const out = await queryReminders?.({
				sessionId: 's',
				turnId: 't',
				iteration: 1,
				messages: [{ role: 'user', content: 'show me' }],
			} as never)
			return (out as string[]).some((text) => text.includes('kind="web-check-rules"'))
		}
		expect(await told({ folderTrusted: true })).toBe(true)
		expect(await told({ folderTrusted: true, browser: undefined })).toBe(false)
		expect(await told({ folderTrusted: true, devServers: false })).toBe(false)
	})

	it('keeps a server apart from other background work, and a person’s stop past a rebuild', async () => {
		const free = createServer()
		await new Promise<void>((done) => free.listen(0, '127.0.0.1', done))
		const { port } = free.address() as { port: number }
		await new Promise((done) => free.close(done))
		mkdirSync(join(workDir, '.namzu'))
		writeFileSync(
			join(workDir, 'server.js'),
			"require('node:http').createServer((q, r) => r.end('ok')).listen(Number(process.env.PORT), '127.0.0.1')\n",
		)
		writeFileSync(
			join(workDir, '.namzu', 'launch.json'),
			JSON.stringify({ configurations: [{ name: 'web', program: 'server.js', port }] }),
		)
		const sessionId = '6a1f0c52-8f1e-4a2b-9d0c-3b7e5a9c1d24'
		const conversation = async () => {
			expect(await offered({ folderTrusted: true, sessionId })).toBe(true)
			return open.at(-1) as unknown as AgentSession
		}
		/** What the bash call was asked, the job started as the shell would have. */
		const asked: Record<string, unknown>[] = []
		const devServer = async (action: string) =>
			await queryManager?.get('dev_server')?.execute({ action }, {
				abortSignal: new AbortController().signal,
				dispatchTool: async (_name: string, input: Record<string, unknown>) => {
					asked.push(input)
					const job = queryJobs?.registry.start({
						owner: queryJobs.owner,
						command: String(input.command),
						description: String(input.description),
						workingDirectory: workDir,
					})
					return { success: true, output: '', data: { jobId: job?.id } }
				},
			} as never)

		const session = await conversation()
		expect((await devServer('start'))?.success).toBe(true)
		// The job goes by the entry's name, which a notice of its end uses.
		expect(asked).toEqual([expect.objectContaining({ description: 'web' })])
		const server = session.jobs?.()[0]
		expect(server).toMatchObject({ status: 'running', description: 'web' })
		const other = queryJobs?.registry.start({
			owner: queryJobs.owner,
			command: 'node -e "setInterval(() => {}, 1000)"',
			workingDirectory: workDir,
		})
		const status = (id: string | undefined) => session.jobs?.().find((job) => job.id === id)?.status

		expect(session.outstandingWork?.().map((item) => item.id)).toEqual([other?.id])

		await session.stopJob?.(String(other?.id))
		await (await session.devServers?.())?.stopAll()
		expect(status(server?.id)).toBe('killed')
		// Namzu stopped that one, so it may be started again.
		expect((await devServer('list'))?.output).toContain('web: ended: Namzu stopped it')

		expect((await devServer('start'))?.success).toBe(true)
		const again = session.jobs?.().find((job) => job.status === 'running')
		await session.stopJob?.(String(again?.id))
		await session.close()

		await conversation()
		expect((await devServer('list'))?.output).toBe(
			'web: ended: the person stopped it. Do not start it again unless they ask.',
		)
	})

	it('tells the servers of a turn’s yes to the line one is started with', async () => {
		mkdirSync(join(workDir, '.namzu'))
		writeFileSync(
			join(workDir, '.namzu', 'launch.json'),
			'{"configurations":[{"name":"web","runtimeExecutable":"node","runtimeArgs":["server.js"]}]}',
		)
		const { DevServers } = await import('../../integrations/dev-servers/servers.js')
		const yes = vi.spyOn(DevServers.prototype, 'approvedByPerson')
		const { createAgentSession } = await import('../agent.js')
		const session = await createAgentSession(prefs, detected, {
			cwd: workDir,
			hostName: 'Namzu Desktop',
			browser: { sites: { '*': 'ask' } as const, pane },
			devServers: true,
			folderTrusted: true,
		})
		open.push(session)
		for await (const _ of session.send([{ role: 'user', content: 'show me' } as never], {
			onPermission: async () => ({ kind: 'approve' }),
		})) {
			// drain into the mocked kernel boundary
		}

		await queryManager?.get('dev_server')?.execute({ action: 'start' }, {
			abortSignal: new AbortController().signal,
			backgroundJobs: { list: () => [] },
			// The line goes by the turn's own review, as the kernel would send it.
			dispatchTool: async (name: string, input: unknown) => {
				await queryReview?.({
					type: 'tool_review',
					sessionId: 's',
					turnId: 't',
					toolCalls: [
						{
							id: 'call',
							name,
							input,
							isDestructive: false,
							authorization: { decision: 'review', reason: '' },
						},
					],
				})
				return { success: false, output: '', error: 'Not run in this test.' }
			},
		} as never)

		expect(yes).toHaveBeenCalledWith(expect.stringContaining('node server.js'))
		yes.mockRestore()
	})

	it('opens a server’s page unless a rule denies the browser, or its site is open already', async () => {
		const listener = createServer((_request, response) => response.end('theirs'))
		await new Promise<void>((done) => listener.listen(0, '127.0.0.1', done))
		const { port } = listener.address() as { port: number }
		const url = `http://localhost:${port}`
		mkdirSync(join(workDir, '.namzu'))
		writeFileSync(
			join(workDir, '.namzu', 'launch.json'),
			JSON.stringify({ configurations: [{ name: 'api', url }] }),
		)
		const { compilePermissions } = await import('../../permissions/rules.js')
		/** What `dev_server` answers when asked to start the server the person runs. */
		const start = async (options: Record<string, unknown>) => {
			expect(await offered({ folderTrusted: true, ...options })).toBe(true)
			const result = await queryManager?.get('dev_server')?.execute({ action: 'start' }, {
				abortSignal: new AbortController().signal,
				dispatchTool: async () => {
					throw new Error('Nothing is run for a server the person runs.')
				},
			} as never)
			return result?.output
		}
		try {
			const denied = await start({ rules: compilePermissions({ browser: 'deny' }).rules })
			expect(denied).toContain('Its page could not be opened: denied by name (browser)')
			expect(browser.observed).toEqual([])

			expect(await start({})).toContain('Its page is open in the Browser pane.')
			expect(browser.observed).toEqual([{ action: 'navigate', url }])

			browser.observed.length = 0
			browser.origin = url
			expect(await start({})).toContain('Its page is open in the Browser pane.')
			// The tabs are looked up, to take the one that shows it; nothing is loaded.
			expect(browser.observed).toEqual([{ action: 'tabs', op: 'list' }])
		} finally {
			await new Promise((done) => listener.close(done))
		}
	})
})

describe('headless surfaces never ask for the browser', () => {
	// exec, exec --json and drain build their own session options. A signed-in
	// browser with nobody at the window is exactly what they must not get from
	// the saved setting. drain never names it; exec and exec --json name it only
	// behind their own `--browser` flag (not under --bare), through the headless
	// builder that runs it unattended.
	it('drain passes no browser option', () => {
		const text = readFileSync(new URL('../../commands/drain.ts', import.meta.url), 'utf8')
		expect(text).not.toMatch(/\bbrowser\s*:/)
		expect(text).not.toMatch(/createBrowserControl|createBrowserTools/)
	})

	it.each(['../../commands/exec.ts', '../../commands/exec-json.ts'])(
		'%s names the browser only for its --browser flag, unattended',
		(file) => {
			const text = readFileSync(new URL(file, import.meta.url), 'utf8')
			expect(text).not.toMatch(/createBrowserControl|createBrowserTools/)
			expect(text).toMatch(/flags\.browser && !ctx\.bare\s*\?\s*headlessBrowser\(/)
			// Its session options come only through the helper the behaviour test above exercises.
			expect(text).toMatch(/\.\.\.browserSessionOptions\(browserRun, permissions\.rules\)/)
			expect(text).not.toMatch(/\bbrowser\s*:/)
		},
	)

	it('the headless builder runs the browser unattended', () => {
		const text = readFileSync(new URL('../../commands/exec-browser.ts', import.meta.url), 'utf8')
		expect(text).toMatch(/mode: 'unattended'/)
	})

	it('acp asks for it only for the desktop application, never for a bare client', () => {
		const text = readFileSync(new URL('../../commands/acp.ts', import.meta.url), 'utf8')
		expect(text).toMatch(/runtimeOptions\.computerUse === true && !palEnvironment/)
		// The private computer bar offers only the computer tools, so it loads no browser driver.
		expect(text).toMatch(/\.\.\.\(browserSites\s*&&\s*!computer\s*\?\s*\{\s*browser:/)
	})

	it('the TUI does', () => {
		const text = readFileSync(new URL('../app-sessions.ts', import.meta.url), 'utf8')
		expect(text).toMatch(/\bbrowser:\s*browserOptions/)
	})
})
