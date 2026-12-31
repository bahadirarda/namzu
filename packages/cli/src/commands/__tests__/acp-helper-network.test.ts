/**
 * A desktop conversation's reply, and the agents that work for it, wait out a lost network as the
 * terminal's do.
 *
 * The desktop engine for real (`createCliAcpRuntime` over `createAgentSession`), with a scripted
 * model behind a scripted network and a fake clock. The network is a switch the test turns, and
 * nothing here has a deadline while it is off, so no outcome depends on how fast the machine is.
 */
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	type AcpPermissionRequest,
	type ChatCompletionParams,
	type LLMProvider,
	MockLLMProvider,
	type MockTurn,
	ProviderRegistry,
	type SessionEvent,
	asSessionId,
	generateSessionId,
	providerVendorError,
} from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { PROVIDER_REGISTRY } from '../../integrations/providers/index.js'
import { closeSessions, openSessions } from '../../integrations/sessions/store.js'
import { WORKFLOW_CAPABILITY } from '../../integrations/workflows/desktop.js'
import { createAgentSession } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

const CHILD = 'CHILDTASK'
const PARENT = 'PARENTTASK: hand the reading of notes.txt to a helper.'

/** What a driver makes of a name that does not resolve: nothing left this computer. */
const unresolved = () =>
	providerVendorError({
		providerId: 'anthropic',
		error: Object.assign(new TypeError('fetch failed'), {
			cause: Object.assign(new Error('getaddrinfo ENOTFOUND api.anthropic.com'), {
				code: 'ENOTFOUND',
				syscall: 'getaddrinfo',
			}),
		}),
	})
const refusedKey = () =>
	providerVendorError({
		providerId: 'anthropic',
		error: Object.assign(new Error('invalid x-api-key'), { status: 401 }),
	})

const realSetTimeout = globalThis.setTimeout
const breathe = () => new Promise<void>((resolve) => realSetTimeout(resolve, 1))

const roots: string[] = []
afterEach(async () => {
	vi.useRealTimers()
	vi.restoreAllMocks()
	vi.unstubAllEnvs()
	await Promise.all(roots.splice(0).map(removeTempDir))
})

const toolResults = (params: ChatCompletionParams): number =>
	params.messages.filter((message) => message.role === 'tool').length
const isChild = (params: ChatCompletionParams): boolean =>
	params.messages.some(
		(message) => message.role === 'user' && String(message.content).includes(CHILD),
	)

const agentCall = (background: boolean): MockTurn =>
	({
		toolCalls: [
			{
				id: 'call_agent',
				name: 'Agent',
				args: {
					description: 'Read the notes',
					prompt: `${CHILD}: read notes.txt and report what it says.`,
					run_in_background: background,
				},
			},
		],
	}) as MockTurn

/** The workflow tool is loaded on demand: it is asked for before it is called. */
const loadWorkflow = {
	toolCalls: [{ id: 'call_search', name: 'search_tools', args: { query: 'select:workflow' } }],
} as MockTurn

const workflowCall: MockTurn = {
	toolCalls: [
		{
			id: 'call_workflow',
			name: 'workflow',
			args: {
				script: [
					"export const meta = { name: 'survey', description: 'One reader' }",
					`return await agent('${CHILD}: read notes.txt and report what it says.', { label: 'reader' })`,
				].join('\n'),
			},
		},
	],
} as MockTurn

async function desktop(
	options: {
		/** What the reply does in turn before it answers. */
		steps?: MockTurn[]
		first?: MockTurn
		provider?: 'anthropic' | 'ollama'
		/** What the helper's second request fails with for as long as the network is off. */
		fault?: () => Error
		/**
		 * The reply is in the middle of its own work when the network goes: its request after the
		 * agent was started is made once the network is off.
		 */
		replyToo?: boolean
		/**
		 * The reply's service first answers that it is overloaded this many times, and the network
		 * goes with the last of them.
		 */
		overloaded?: number
		/**
		 * What the reply's service answers after its first action, until {@link serviceBack}: that it
		 * is overloaded, which pauses the reply, or that the key is refused, which fails it.
		 */
		serviceFails?: 'overloaded' | 'refused'
		/** The most model requests one reply may make. */
		maxIterations?: number
		/** The helper writes a file, which the person is asked about, after its read. */
		helperWrites?: boolean
		/**
		 * The helper asks to write at once, the network stays up, and nobody answers the reply's
		 * card; the reply's next request is made once that card is open.
		 */
		cardLeftOpen?: boolean
		/** The configuration offers Auto. */
		auto?: boolean
	} = {},
) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-helper-network-'))
	roots.push(root)
	const home = join(root, 'state')
	await mkdir(home)
	vi.stubEnv('NAMZU_HOME', home)
	await writeFile(join(root, 'notes.txt'), 'The beta branch is 719.\n')
	const state = await openSessions(root)
	const sessionId = generateSessionId()
	const fault = options.fault ?? unresolved
	const providerId = options.provider ?? 'anthropic'

	let offline = false
	let dropped = false
	let serviceFails = options.serviceFails
	let signedInAgain = false
	let helperRequests = 0
	/** The questions put to the person beside the conversation. */
	const askedBeside: AcpPermissionRequest[] = []
	/** The messages of every model request of the conversation itself, as they were sent. */
	const sent: string[] = []
	/** The helper's requests: whether each got through, and the tool results it carried. */
	const child: { answered: boolean; results: number }[] = []
	/** The reply's requests, the same way. */
	const parent: { answered: boolean; results: number; report: boolean }[] = []
	let overloaded = options.overloaded ?? 0
	let gone = () => {}
	const whenGone = new Promise<void>((resolve) => {
		gone = resolve
	})
	const scripted: LLMProvider = {
		id: providerId,
		name: 'Scripted',
		async *chatStream(params: ChatCompletionParams) {
			let turn: MockTurn = { text: 'ok' }
			// An agent's request opens with its brief; every other with tools is the conversation's.
			const opening = String(params.messages.find((m) => m.role === 'user')?.content)
			// What a later reply is told of an ended agent may quote its brief, so this goes by opening.
			if (opening.startsWith(CHILD)) helperRequests++
			if (!opening.startsWith(CHILD) && params.tools?.length)
				sent.push(JSON.stringify(params.messages))
			if (isChild(params)) {
				// The network goes once the helper has done some work.
				if (!dropped && !options.cardLeftOpen && toolResults(params) > 0) {
					dropped = true
					offline = true
					gone()
				}
				// The label of its row is asked for beside it, by the clock and without tools: a slow
				// machine sees one here, and it is not the helper's own work.
				if (params.tools?.length) child.push({ answered: !offline, results: toolResults(params) })
				if (offline) throw fault()
				const reads = {
					toolCalls: [{ id: 'call_read', name: 'read', args: { path: join(root, 'notes.txt') } }],
				} as MockTurn
				const writes = {
					toolCalls: [
						{
							id: 'call_write',
							name: 'write',
							args: { path: join(root, 'written.txt'), content: '719\n' },
						},
					],
				} as MockTurn
				const work = options.cardLeftOpen
					? [writes]
					: options.helperWrites
						? [reads, writes]
						: [reads]
				turn = work[toolResults(params)] ?? { text: 'CHILD REPORT: the beta branch is 719.' }
			} else if (params.messages.some((m) => String(m.content).includes('PARENTTASK'))) {
				const steps = options.steps ?? [options.first ?? agentCall(false)]
				// A title or a summary of the reply is not its own work.
				if (options.replyToo && params.tools?.length) {
					if (toolResults(params) > 0) await whenGone
					parent.push({
						answered: !offline,
						results: toolResults(params),
						report: params.messages.some((m) => String(m.content).includes('CHILD REPORT')),
					})
					const busy = () =>
						providerVendorError({
							providerId: 'anthropic',
							error: Object.assign(new Error('Overloaded'), { status: 529 }),
						})
					if (serviceFails && toolResults(params) > 0)
						throw serviceFails === 'overloaded' ? busy() : refusedKey()
					if (offline && toolResults(params) > 0) throw fault()
					if (overloaded > 0 && toolResults(params) > 0) {
						overloaded--
						if (overloaded === 0) offline = true
						throw providerVendorError({
							providerId: 'anthropic',
							error: Object.assign(new Error('Overloaded'), { status: 529 }),
						})
					}
				}
				turn = steps[toolResults(params)] ?? { text: 'PARENT FINISHED.' }
			}
			yield* new MockLLMProvider({ nextTurn: () => turn }).chatStream(params)
		},
	}
	vi.spyOn(ProviderRegistry, 'create').mockReturnValue({ provider: scripted } as never)
	vi.useFakeTimers({
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
	})
	const runtime = createCliAcpRuntime(
		{
			config: {
				codeAnalysis: { enabled: false },
				// What makes Auto one of the choices.
				...(options.auto
					? { routing: { default: { provider: providerId, model: 'a-model' } } }
					: {}),
				...(options.maxIterations ? { limits: { maxIterations: options.maxIterations } } : {}),
			},
			formatter: { name: 'text', print() {}, info() {}, error() {} },
		} as never,
		{
			probe: async () => ({
				preferences: {
					version: 3,
					providers: [{ id: providerId, model: 'a-model' }],
					subagents: { active: [] },
				},
				detected: [
					{
						entry: PROVIDER_REGISTRY[providerId],
						apiKey: 'not-a-key',
						source: { kind: 'env', envName: signedInAgain ? 'Y' : 'X' },
						alternatives: [],
					},
				],
				needsRepickReason: null,
			}),
			createSession: createAgentSession,
			decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
			resolveProjectContext: (context: unknown) => context,
			resolveSession: async (id: string) => ({ sessionId: asSessionId(id) }),
			openSessions,
		} as unknown as AcpRuntimeDependencies,
		{
			computerUse: true,
			clientOffers: (name: string) => name === WORKFLOW_CAPABILITY,
			askSession: async (request) => {
				askedBeside.push(request)
				return { kind: 'approve' }
			},
		},
	)

	const events: SessionEvent[] = []
	const stop = new AbortController()
	let ended: { stopReason?: string } | undefined
	let failure: unknown
	const reply = runtime.gateway
		.prompt({
			sessionId,
			cwd: root,
			signal: stop.signal,
			onEvent: (event: SessionEvent) => events.push(event),
			ask: async (request: AcpPermissionRequest) => {
				if (!options.cardLeftOpen || !request.toolCalls.some((call) => call.name === 'write'))
					return { kind: 'approve' }
				// Left open: only taking the request back closes it.
				gone()
				return new Promise<never>((_, reject) => {
					request.signal?.addEventListener('abort', () => reject(request.signal?.reason))
				})
			},
			history: [],
			prompt: PARENT,
			options: { permissionMode: 'prompt' },
			filesystem: undefined,
		} as never)
		.then(
			(result) => {
				ended = result
			},
			(error: unknown) => {
				failure = error
				ended = {}
			},
		)

	/** Runs the fake clock until `condition`, letting the files be read and written in between. */
	const until = async (condition: () => boolean | Promise<boolean>) => {
		while (!(await condition())) {
			if (failure) throw failure
			await breathe()
			// A wait for the network lasts up to thirty seconds; nothing else is timed while it runs.
			// Its retries after an overload are waits of up to half a minute too.
			await vi.advanceTimersByTimeAsync(offline || overloaded > 0 || serviceFails ? 1_000 : 10)
		}
	}
	const row = () => runtime.liveAgents?.(sessionId)[0]
	return {
		runtime,
		sessionId,
		child,
		parent,
		events,
		/** The last request of the conversation itself, where it speaks of the agent. */
		endsSent: () => sent.at(-1) ?? '',
		/** How often the last request of the conversation itself carries the agent's report. */
		reportsSent: () => (sent.at(-1)?.split('CHILD REPORT:').length ?? 1) - 1,
		stop,
		reply,
		ended: () => ended,
		until,
		row,
		reconnect: () => {
			offline = false
		},
		/** "Continue without this reply". */
		leavePausedReply: () => runtime.abandonPausedTurn?.(sessionId, root),
		serviceBack: () => {
			serviceFails = undefined
		},
		askedBeside,
		/** The requests that were the helper's own. */
		helperRequests: () => helperRequests,
		written: () => readFile(join(root, 'written.txt'), 'utf8'),
		/** The person signs in again with the same service. */
		signInAgain: async () => {
			signedInAgain = true
			await runtime.refreshProviders?.(true)
		},
		/** A further message of the person's, to its end. */
		say: async (text: string) => {
			let next: { stopReason?: string } | undefined
			void runtime.gateway
				.prompt({
					sessionId,
					cwd: root,
					signal: new AbortController().signal,
					onEvent: (event: SessionEvent) => events.push(event),
					ask: async () => ({ kind: 'approve' }),
					history: [],
					prompt: text,
					options: { permissionMode: 'prompt' },
					filesystem: undefined,
				} as never)
				.then(
					(result) => {
						next = result
					},
					(error: unknown) => {
						failure = error
					},
				)
			failure = undefined
			await until(() => next !== undefined)
			return next as { stopReason?: string }
		},
		/** The helper has been refused far past its counted tries, over a quarter of an hour. */
		longOutage: async () => {
			await until(() => offline)
			const since = Date.now()
			await until(
				() => child.filter((r) => !r.answered).length > 20 && Date.now() - since > 15 * 60_000,
			)
		},
		close: async () => {
			stop.abort()
			await runtime.close()
			await reply
			closeSessions(state)
		},
	}
}

describe('an agent of a desktop conversation with no network', () => {
	it.each([
		['in front of the reply', false],
		['in the background', true],
	])('waits and goes on with what it had, %s', async (_where, background) => {
		const d = await desktop({ first: agentCall(background) })
		try {
			await d.longOutage()
			// Every try is the same request: the one tool round it had done, and no more.
			expect(new Set(d.child.slice(1).map((r) => r.results))).toEqual(new Set([1]))
			await d.until(() => d.row()?.waiting === 'connection')
			expect(d.row()).toMatchObject({ latestActivity: 'Waiting for the network' })
			expect(d.row()?.completedAt).toBeUndefined()
			expect(d.row()?.status).not.toBe('failed')
			expect(d.row()?.paused).toBeUndefined()

			const before = d.child.length
			d.reconnect()
			await d.until(() => d.ended() !== undefined && d.row()?.completedAt !== undefined)
			expect(d.ended()?.stopReason).toBe('end_turn')
			expect(d.row()?.status).toBe('completed')
			expect(d.row()?.waiting).toBeUndefined()
			// One answered request more, carrying the same single result: nothing ran again.
			expect(d.child.slice(before)).toEqual([{ answered: true, results: 1 }])
		} finally {
			await d.close()
		}
	})

	it.each([
		['in front of the reply', false],
		['in the background', true],
	])('ends at once on Stop, %s', async (_where, background) => {
		const d = await desktop({ first: agentCall(background) })
		try {
			await d.longOutage()
			d.stop.abort()
			// The clock stands still from here: the wait is ended, not run out.
			await d.reply
			expect(d.ended()?.stopReason).toBe('cancelled')
			const tries = d.child.length
			await vi.advanceTimersByTimeAsync(5 * 60_000)
			expect(d.child).toHaveLength(tries)
		} finally {
			await d.close()
		}
	})

	it('ends at once when the person stops the agent itself', async () => {
		const d = await desktop({ first: agentCall(true) })
		try {
			await d.longOutage()
			const session = d.row()?.sessionId
			expect(session).toBeDefined()
			await d.runtime.stopAgent?.(d.sessionId, session as string)
			await d.until(() => d.row()?.completedAt !== undefined)
			const tries = d.child.length
			await vi.advanceTimersByTimeAsync(5 * 60_000)
			expect(d.child).toHaveLength(tries)
		} finally {
			await d.close()
		}
	})

	it('does not hold the engine when it closes', async () => {
		const d = await desktop({ first: agentCall(true) })
		await d.longOutage()
		// The clock stands still: closing, which is also what quitting does, ends the wait itself.
		await d.close()
		const tries = d.child.length
		await vi.advanceTimersByTimeAsync(5 * 60_000)
		expect(d.child).toHaveLength(tries)
	})

	it('keeps its counted tries with a server on this computer', async () => {
		const d = await desktop({ provider: 'ollama' })
		try {
			await d.until(() => d.child.length > 1)
			await d.until(() => d.row()?.completedAt !== undefined)
			expect(d.row()?.status).toBe('failed')
			expect(d.child.filter((r) => !r.answered)).toHaveLength(11)
		} finally {
			await d.close()
		}
	})

	it('still ends at once on a refused key', async () => {
		const d = await desktop({ fault: refusedKey })
		try {
			await d.until(() => d.row()?.completedAt !== undefined)
			expect(d.row()?.status).toBe('failed')
			expect(d.child.filter((r) => !r.answered)).toHaveLength(1)
		} finally {
			await d.close()
		}
	})

	const read = (): MockTurn =>
		({
			toolCalls: [
				{ id: 'call_own_read', name: 'search_tools', args: { query: 'select:workflow' } },
			],
		}) as MockTurn
	const waits = (events: readonly SessionEvent[]) =>
		events.filter((event) => event.type === 'provider_retry' && event.waiting === 'connection')

	it('keeps a background agent while the reply itself waits for the same network', async () => {
		const d = await desktop({ steps: [agentCall(true), read()], replyToo: true })
		try {
			await d.longOutage()
			await d.until(() => waits(d.events).length > 20)
			expect(d.ended()).toBeUndefined()
			expect(d.events.filter((event) => event.type === 'turn_paused')).toEqual([])
			// Between two waits the agent is trying again, so this looks until it waits.
			await d.until(() => d.row()?.waiting === 'connection')
			expect(d.row()?.completedAt).toBeUndefined()
			expect(d.row()?.stoppedBy).toBeUndefined()

			d.reconnect()
			await d.until(() => d.ended() !== undefined && d.row()?.completedAt !== undefined)
			expect(d.ended()?.stopReason).toBe('end_turn')
			expect(d.row()?.status).toBe('completed')
			// The agent's report reached the reply.
			expect(d.parent.at(-1)).toMatchObject({ answered: true, report: true })
			// One answered request with the tool result it had: nothing of the reply's ran again.
			expect(d.parent.filter((r) => r.answered && r.results === 1)).toHaveLength(1)
		} finally {
			await d.close()
		}
	})

	it('ends the reply’s own wait at once on Stop', async () => {
		const d = await desktop({ steps: [agentCall(true), read()], replyToo: true })
		try {
			await d.longOutage()
			await d.until(() => waits(d.events).length > 0)
			d.stop.abort()
			await d.reply
			expect(d.ended()?.stopReason).toBe('cancelled')
			const tries = d.parent.length + d.child.length
			await vi.advanceTimersByTimeAsync(5 * 60_000)
			expect(d.parent.length + d.child.length).toBe(tries)
		} finally {
			await d.close()
		}
	})

	it('waits in a reply that was resumed after it had paused', async () => {
		// More overloaded answers than the counted tries: the turn pauses and the engine resumes it.
		const d = await desktop({
			steps: [agentCall(false), read()],
			replyToo: true,
			overloaded: 11,
		})
		try {
			// The helper had the network first; the reply's own trouble begins once it has ended.
			await d.longOutage()
			d.reconnect()
			await d.until(() => waits(d.events).length > 20)
			// The engine had resumed the paused turn: the wait is the resumed turn's.
			expect(d.events).toContainEqual(
				expect.objectContaining({ type: 'provider_retry', iteration: 0 }),
			)
			expect(d.ended()).toBeUndefined()
			d.reconnect()
			await d.until(() => d.ended() !== undefined)
			expect(d.ended()?.stopReason).toBe('end_turn')
		} finally {
			await d.close()
		}
	})

	it('waits in a workflow, whose row says so and whose run goes on', async () => {
		const d = await desktop({ steps: [loadWorkflow, workflowCall] })
		try {
			await d.longOutage()
			const agent = async () => (await d.runtime.workflowRuns?.(d.sessionId))?.[0]?.agents[0]
			await d.until(async () => (await agent())?.waiting === 'connection')
			expect(await agent()).toMatchObject({ status: 'running' })
			d.reconnect()
			await d.until(async () => (await agent())?.status === 'done')
			expect(await agent()).not.toHaveProperty('waiting')
			const run = async () => (await d.runtime.workflowRuns?.(d.sessionId))?.[0]
			await d.until(async () => (await run())?.status !== 'running')
			expect(await run()).toMatchObject({ status: 'completed', agents: [{ status: 'done' }] })
		} finally {
			await d.close()
		}
	})
})

describe('the agents beside a reply that ends without a Stop', () => {
	const read: MockTurn = {
		toolCalls: [{ id: 'call_own_read', name: 'search_tools', args: { query: 'select:workflow' } }],
	} as MockTurn
	const beside = { steps: [agentCall(true), read], replyToo: true }
	/** The engine's own wait before it resumes a paused reply. */
	const resumeWaits = (events: readonly SessionEvent[]) =>
		events.filter((event) => event.type === 'provider_retry' && event.iteration === 0)

	it.each([
		['pauses for good', 'overloaded'],
		['fails', 'refused'],
	] as const)('go on when the reply %s, and the next reply hears of them', async (_how, fails) => {
		const d = await desktop({ ...beside, serviceFails: fails })
		try {
			await d.until(() => d.ended() !== undefined)
			expect(d.ended()?.stopReason).not.toBe('end_turn')
			await d.until(() => d.row()?.waiting === 'connection')
			expect(d.row()?.completedAt).toBeUndefined()
			expect(d.row()?.stoppedBy).toBeUndefined()

			d.reconnect()
			d.serviceBack()
			await d.until(() => d.row()?.completedAt !== undefined)
			expect(d.row()?.status).toBe('completed')
			// A paused reply is closed before a new message; a failed one already is.
			if (fails === 'overloaded') await d.leavePausedReply()
			expect((await d.say('Go on.')).stopReason).toBe('end_turn')
			expect(d.reportsSent()).toBe(1)
			// Once told it is not told again: the history holds that one telling.
			expect((await d.say('And again.')).stopReason).toBe('end_turn')
			expect(d.reportsSent()).toBe(1)
		} finally {
			await d.close()
		}
	})

	it('hand their report to the paused reply when it is resumed', async () => {
		const d = await desktop({ ...beside, serviceFails: 'overloaded' })
		try {
			await d.until(() => resumeWaits(d.events).length > 0)
			d.reconnect()
			await d.until(() => d.row()?.completedAt !== undefined)
			d.serviceBack()
			await d.until(() => d.ended() !== undefined)
			expect(d.ended()?.stopReason).toBe('end_turn')
			expect(d.row()?.status).toBe('completed')
			expect(d.reportsSent()).toBe(1)
		} finally {
			await d.close()
		}
	})

	it.each([
		['paused', 'overloaded'],
		['failed', 'refused'],
	] as const)('can still ask the person after the reply has %s', async (_how, fails) => {
		const d = await desktop({ ...beside, serviceFails: fails, helperWrites: true })
		try {
			await d.until(() => d.ended() !== undefined)
			d.reconnect()
			await d.until(() => d.row()?.completedAt !== undefined)
			// Beside the conversation: a card of the ended reply would be refused unseen.
			expect(d.askedBeside).toMatchObject([{ outsideTurn: true, toolCalls: [{ name: 'write' }] }])
			expect(await d.written()).toBe('719\n')
			expect(d.row()?.status).toBe('completed')
		} finally {
			await d.close()
		}
	})

	it('ask again beside the conversation when the reply ends with their question open', async () => {
		const d = await desktop({ ...beside, serviceFails: 'refused', cardLeftOpen: true })
		try {
			await d.until(() => d.ended() !== undefined && d.row()?.completedAt !== undefined)
			expect(d.askedBeside).toMatchObject([{ outsideTurn: true, toolCalls: [{ name: 'write' }] }])
			expect(await d.written()).toBe('719\n')
			expect(d.row()?.status).toBe('completed')
		} finally {
			await d.close()
		}
	})

	it.each([
		['picks another model', 'overloaded'],
		['picks Auto', 'overloaded'],
		['signs in again', 'refused'],
	] as const)('are ended when the person %s', async (act, fails) => {
		const d = await desktop({ ...beside, serviceFails: fails, auto: act === 'picks Auto' })
		try {
			await d.until(() => d.ended() !== undefined)
			await d.until(() => d.row()?.waiting === 'connection')
			if (act === 'signs in again') await d.signInAgain()
			else if (act === 'picks Auto') await d.runtime.selectAuto?.(d.sessionId)
			else await d.runtime.selectProvider?.(d.sessionId, 'anthropic', 'claude-sonnet-4-5')
			d.reconnect()
			d.serviceBack()
			if (fails === 'overloaded') await d.leavePausedReply()
			const tries = d.helperRequests()
			expect((await d.say('Go on.')).stopReason).toBe('end_turn')
			// It did no more work, and the next reply was told how it ended.
			expect(d.helperRequests()).toBe(tries)
			expect(d.endsSent()).toContain('cancelled')
		} finally {
			await d.close()
		}
	})

	it('are stopped by a Stop that comes while the paused reply waits to go on', async () => {
		const d = await desktop({ ...beside, serviceFails: 'overloaded' })
		try {
			await d.until(() => resumeWaits(d.events).length > 0)
			d.stop.abort()
			await d.reply
			await d.until(() => d.row()?.completedAt !== undefined)
			expect(d.row()).toMatchObject({ status: 'cancelled', stoppedBy: 'user' })
		} finally {
			await d.close()
		}
	})

	it('are not said to be stopped by the person when the reply reaches its limit', async () => {
		const d = await desktop({ steps: [agentCall(true), read], maxIterations: 2 })
		try {
			await d.until(() => d.ended() !== undefined && d.row()?.completedAt !== undefined)
			expect(d.row()).toMatchObject({ status: 'cancelled', stoppedBy: 'parent' })
		} finally {
			await d.close()
		}
	})
})
