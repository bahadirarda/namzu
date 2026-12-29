/**
 * A desktop conversation's reply, and the agents that work for it, wait out a lost network as the
 * terminal's do.
 *
 * The desktop engine for real (`createCliAcpRuntime` over `createAgentSession`), with a scripted
 * model behind a scripted network and a fake clock. The network is a switch the test turns, and
 * nothing here has a deadline while it is off, so no outcome depends on how fast the machine is.
 */
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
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
			if (isChild(params)) {
				// The network goes once the helper has done some work.
				if (!dropped && toolResults(params) > 0) {
					dropped = true
					offline = true
					gone()
				}
				child.push({ answered: !offline, results: toolResults(params) })
				if (offline) throw fault()
				turn =
					toolResults(params) === 0
						? ({
								toolCalls: [
									{ id: 'call_read', name: 'read', args: { path: join(root, 'notes.txt') } },
								],
							} as MockTurn)
						: { text: 'CHILD REPORT: the beta branch is 719.' }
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
			config: { codeAnalysis: { enabled: false } },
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
						source: { kind: 'env', envName: 'X' },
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
		{ computerUse: true, clientOffers: (name: string) => name === WORKFLOW_CAPABILITY },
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
			ask: async () => ({ kind: 'approve' }),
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
			await vi.advanceTimersByTimeAsync(offline || overloaded > 0 ? 1_000 : 10)
		}
	}
	const row = () => runtime.liveAgents?.(sessionId)[0]
	return {
		runtime,
		sessionId,
		child,
		parent,
		events,
		stop,
		reply,
		ended: () => ended,
		until,
		row,
		reconnect: () => {
			offline = false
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
