/**
 * A call that changes something and started while its reply was still arriving
 * has happened, whatever becomes of the reply. These hold that it runs exactly
 * once and is answered exactly once: through Stop, a declined reply, a provider
 * restart and a process that ended, and that two of them keep the order written.
 */

import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { ProviderRequestError } from '../../../provider/errors.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { InMemoryLogMedium, InMemorySessionLog } from '../../../store/session-log/index.js'
import { testToolset } from '../../../test-support/toolset.js'
import { WriteStdinTool } from '../../../tools/builtins/job.js'
import { defineTool } from '../../../tools/defineTool.js'
import type { Message } from '../../../types/message/index.js'
import type {
	ChatCompletionParams,
	LLMProvider,
	MockScript,
	MockTurn,
	StreamChunk,
} from '../../../types/provider/index.js'
import type { SessionEvent } from '../../../types/session/index.js'
import type { SessionRecord } from '../../../types/session/records.js'
import type { ToolDefinition } from '../../../types/tool/index.js'
import {
	generateProjectId,
	generateSessionId,
	generateTenantId,
	generateTopicId,
} from '../../../utils/id.js'
import { type QueryParams, drainQuery } from '../index.js'
import { actsBeforeReplyEnds, startsBeforeReplyEnds } from '../streaming-starts.js'

const dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

const GATE = {
	enabled: true,
	rules: [],
	allowReadOnlyTools: true,
	denyDangerousPatterns: false,
	logDecisions: false,
}

function gate<T = void>() {
	let open!: (value: T) => void
	const opened = new Promise<T>((resolve) => {
		open = resolve
	})
	return { open, opened }
}

/** Lets everything already queued run; nothing here waits on a clock. */
async function settled(): Promise<void> {
	for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setImmediate(resolve))
}

/** A tool that changes something and counts every time it does. */
function counter(options: { needsAPersonOnceRun?: boolean } = {}) {
	const ran: string[] = []
	const holds = new Map<string, Promise<void>>()
	const waiting = new Map<string, () => void>()
	const tool = defineTool({
		name: 'poke',
		description: 'writes',
		inputSchema: z.object({ text: z.string() }),
		category: 'filesystem',
		permissions: ['file_write'],
		readOnly: false,
		destructive: false,
		concurrencySafe: false,
		...(options.needsAPersonOnceRun ? { requiresApproval: () => ran.length > 0 } : {}),
		async execute(input) {
			ran.push(input.text)
			waiting.get(input.text)?.()
			await holds.get(input.text)
			return { success: true, output: `wrote ${input.text}` }
		},
	}) as unknown as ToolDefinition
	return {
		tool,
		ran,
		hold(text: string, until: Promise<void>) {
			holds.set(text, until)
		},
		entered(text: string): Promise<void> {
			if (ran.includes(text)) return Promise.resolve()
			return new Promise((resolve) => waiting.set(text, resolve))
		},
	}
}

/**
 * Plays the script. Before the first reply finishes, `beforeEnd` runs: the calls
 * are closed by then, and it may answer with chunks of its own to send first.
 */
class HeldProvider implements LLMProvider {
	readonly id = 'held'
	readonly name = 'Held'
	readonly requests: ChatCompletionParams[] = []
	private readonly inner: MockLLMProvider
	constructor(
		turns: MockTurn[] | NonNullable<MockScript['nextTurn']>,
		private readonly beforeEnd?: () => Promise<unknown>,
	) {
		this.inner = new MockLLMProvider(typeof turns === 'function' ? { nextTurn: turns } : { turns })
	}
	async *chatStream(params: ChatCompletionParams): AsyncIterable<StreamChunk> {
		this.requests.push(params)
		const first = this.requests.length === 1
		for await (const chunk of this.inner.chatStream(params)) {
			if (first && chunk.finishReason !== undefined) {
				const extra = await this.beforeEnd?.()
				if (Array.isArray(extra)) yield* extra as StreamChunk[]
			}
			yield chunk
		}
	}
	async listModels() {
		return this.inner.listModels()
	}
	async healthCheck() {
		return true
	}
}

const reply = (...texts: string[]): MockTurn => ({
	toolCalls: texts.map((text) => ({ id: `call_${text}`, name: 'poke', args: { text } })),
})

function scope() {
	return {
		sessionId: generateSessionId(),
		projectId: generateProjectId(),
		topicId: generateTopicId(),
		tenantId: generateTenantId(),
	}
}

async function run(
	provider: LLMProvider,
	tool: ToolDefinition,
	extra: Record<string, unknown> = {},
) {
	const workingDirectory = await mkdtemp(join(tmpdir(), 'namzu-early-once-'))
	dirs.push(workingDirectory)
	const events: SessionEvent[] = []
	const turn = await drainQuery(
		{
			...scope(),
			agentId: 'agent_early_once',
			agentName: 'EarlyOnce',
			// No budget: a reply cut before its usage arrived would otherwise end the turn there.
			turnConfig: { model: 'mock', tokenBudget: 0, timeoutMs: 20_000, maxIterations: 4 },
			resumeHandler: async () => ({ action: 'continue' as const }),
			retry: false,
			authorizationGate: GATE,
			// As Full access: the handler would run every call without asking.
			approvesUnasked: () => true,
			provider,
			toolsets: [testToolset(tool)],
			workingDirectory,
			messages: [{ role: 'user', content: 'go' }],
			...extra,
		} as unknown as QueryParams,
		(event) => {
			events.push(event)
		},
	)
	return { turn, events }
}

/** A session log that says when the first call's result is on record. */
function recordingLog() {
	const ids = scope()
	const sessionLog = new InMemorySessionLog({ sessionId: ids.sessionId })
	const recorded = gate()
	const append = sessionLog.append.bind(sessionLog)
	sessionLog.append = (async (lease: never, draft: { type: string }) => {
		const entry = await append(lease, draft as never)
		if (draft.type === 'tool_completed') recorded.open()
		return entry
	}) as typeof sessionLog.append
	return { ids: { ...ids, sessionLog }, finished: recorded.opened }
}

/** What each tool result in the history answers, in order. */
const answers = (messages: readonly Message[]) =>
	messages.flatMap((m) => (m.role === 'tool' ? [m] : []))

/** Every call the history holds, and each result once, against them. */
function eachCallAnsweredOnce(messages: readonly Message[]): void {
	const calls = messages.flatMap((m) =>
		m.role === 'assistant' ? (m.toolCalls ?? []).map((c) => c.id) : [],
	)
	expect(answers(messages).map((m) => m.toolCallId)).toEqual(calls)
}

const finished = (events: readonly SessionEvent[], id: string) =>
	events.flatMap((e) => (e.type === 'tool_completed' && e.toolUseId === id ? [e] : []))

describe('a step started while the reply arrives', () => {
	it('is kept, and answered with what it came to, when Stop follows it', async () => {
		const work = counter()
		const log = recordingLog()
		const stop = new AbortController()
		const provider = new HeldProvider([reply('one'), { text: 'done' }], async () => {
			await log.finished
			stop.abort()
		})

		const { turn } = await run(provider, work.tool, { ...log.ids, signal: stop.signal })

		expect(turn.stopReason).toBe('cancelled')
		expect(work.ran).toEqual(['one'])
		eachCallAnsweredOnce(turn.messages)
		expect(answers(turn.messages)[0]?.content).toContain('wrote one')
		expect(provider.requests).toHaveLength(1)
	})

	it('is not made again when Stop cuts it, and what waited behind it does not start', async () => {
		const work = counter()
		const release = gate()
		work.hold('one', release.opened)
		const stop = new AbortController()
		const provider = new HeldProvider([reply('one', 'two'), { text: 'done' }], async () => {
			await work.entered('one')
			stop.abort()
			release.open()
		})

		const { turn } = await run(provider, work.tool, { signal: stop.signal })

		expect(work.ran).toEqual(['one'])
		eachCallAnsweredOnce(turn.messages)
		expect(answers(turn.messages)[0]?.content).toContain('may have taken effect')
	})

	it('a call Stop left unstarted in a saved reply is interrupted, not blocked', async () => {
		const work = counter()
		const stop = new AbortController()
		const hooked: string[] = []
		const provider = new HeldProvider([reply('one', 'two'), { text: 'done' }], async () => {
			await work.entered('one')
		})

		const { turn, events } = await run(provider, work.tool, {
			signal: stop.signal,
			// The second call needs a question, so it waits for the batch.
			approvesUnasked: (call: { input: { text: string } }) => call.input.text === 'one',
			pluginManager: {
				hasHooks: () => false,
				// Stop arrives as the batch is being prepared, after the reply was saved.
				executeHooks: async (event: string, context: { toolCallId?: string }) => {
					if (event !== 'pre_tool_use') return []
					hooked.push(String(context.toolCallId))
					if (context.toolCallId === 'call_two') stop.abort()
					return []
				},
			},
		})

		expect(work.ran).toEqual(['one'])
		// Each call meets its hook once, the early one included.
		expect(hooked).toEqual(['call_one', 'call_two'])
		eachCallAnsweredOnce(turn.messages)
		const [first, second] = answers(turn.messages)
		expect(first?.content).toContain('wrote one')
		expect(second?.content).toContain('the turn was stopped before this call started')
		expect(second?.outcome).toBe('interrupted')
		const shown = finished(events, 'call_two')
		expect(shown).toHaveLength(1)
		expect(shown[0]).not.toHaveProperty('facts')
	})

	it('is kept and not made again when the reply is declined', async () => {
		const work = counter()
		const provider = new HeldProvider(
			[{ ...reply('one'), finishReason: 'content_filter' }, { text: 'done' }],
			async () => {
				await work.entered('one')
			},
		)

		const { turn } = await run(provider, work.tool)

		expect(work.ran).toEqual(['one'])
		eachCallAnsweredOnce(turn.messages)
		expect(answers(turn.messages)).toHaveLength(1)
		expect(answers(turn.messages)[0]?.content).toContain('wrote one')
	})

	it('keeps its own thinking when the thinking before it was refused on the way to it', async () => {
		const work = counter()
		const signatures = (params: ChatCompletionParams | undefined) =>
			params?.messages.flatMap((m) =>
				m.role === 'assistant' ? (m.reasoning ?? []).map((block) => block.signature) : [],
			)
		const inner = new HeldProvider(
			[{ ...reply('one'), finishReason: 'content_filter' }, reply('two'), { text: 'done' }],
			async () => {
				await work.entered('one')
			},
		)
		const accepted = inner.requests
		const provider: LLMProvider = {
			id: inner.id,
			name: inner.name,
			async *chatStream(params) {
				if (signatures(params)?.includes('old'))
					throw new ProviderRequestError({
						kind: 'bad_request',
						providerId: inner.id,
						status: 400,
						detail:
							'messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.',
					})
				const signature = `new${accepted.length + 1}`
				const block = { index: 0, type: 'thinking' as const, text: 'so', signature, done: true }
				yield { id: 'r', delta: { reasoning: block } }
				yield* inner.chatStream(params)
			},
		}

		const { turn } = await run(provider, work.tool, {
			messages: [
				{ role: 'user', content: 'go' },
				{
					role: 'assistant',
					content: 'gone',
					reasoning: [{ type: 'thinking', text: 'then', signature: 'old' }],
				},
				{ role: 'user', content: 'go on' },
			],
		})

		expect(work.ran).toEqual(['one', 'two'])
		eachCallAnsweredOnce(turn.messages)
		expect(accepted.map(signatures)).toEqual([[], ['new1'], ['new1', 'new2']])
	})

	it('is not made again when the connection drops before the reply ends', async () => {
		const work = counter()
		// A model that is not shown what was done asks for it again.
		const provider = new HeldProvider(
			(params) =>
				params.messages.some((m) => m.role === 'tool') ? { text: 'done' } : reply('one'),
			async () => {
				await work.entered('one')
				throw new ProviderRequestError({
					kind: 'network',
					providerId: 'held',
					detail: 'the connection closed before the response finished',
				})
			},
		)

		const { turn } = await run(provider, work.tool, {
			retry: { maxRetries: 1, initialDelayMs: 0, maxDelayMs: 0 },
		})

		expect(work.ran).toEqual(['one'])
		eachCallAnsweredOnce(turn.messages)
		expect(answers(turn.messages).map((m) => m.toolCallId)).toEqual(['call_one'])
		expect(answers(turn.messages)[0]?.content).toContain('wrote one')
	})

	it('is not made again when a provider restarts the reply', async () => {
		const work = counter()
		// The notice, then the reply again with its call under a new id.
		const again: StreamChunk[] = [
			{
				id: 'again',
				delta: {},
				retry: {
					attempt: 1,
					maxRetries: 1,
					delayMs: 0,
					code: 'rate_limit',
					serverDirected: false,
					restart: true,
				},
			},
			{
				id: 'again',
				delta: {
					toolCalls: [
						{
							index: 0,
							id: 'call_again',
							type: 'function',
							function: { name: 'poke', arguments: '{"text":"one"}' },
						},
					],
				},
			},
			{ id: 'again', delta: { toolCallEnd: { index: 0, id: 'call_again' } } },
		]
		const provider = new HeldProvider([reply('one'), { text: 'done' }], async () => {
			await work.entered('one')
			return again
		})

		const { turn } = await run(provider, work.tool)

		expect(work.ran).toEqual(['one'])
		eachCallAnsweredOnce(turn.messages)
		expect(answers(turn.messages).map((m) => m.toolCallId)).toEqual(['call_one'])
	})

	it('is told to the next turn, and not made again, when the process ended mid-reply', async () => {
		const work = counter()
		const recording = recordingLog()
		const { sessionLog: log, ...ids } = recording.ids
		await run(
			new HeldProvider([reply('one'), { text: 'done' }], async () => {
				await recording.finished
			}),
			work.tool,
			recording.ids,
		)
		expect(work.ran).toEqual(['one'])

		// The log as a killed process leaves it: up to the result, with no reply.
		const lines = log.medium
			.bytes()
			.toString('utf8')
			.split('\n')
			.filter((line) => line !== '')
		const records = (await log.readAll()).entries.map((e) => e.record as SessionRecord)
		const end = records.findIndex((r) => r.type === 'tool_completed') + 1
		const medium = new InMemoryLogMedium()
		medium.overwrite(Buffer.from(`${lines.slice(0, end).join('\n')}\n`))
		const cut = new InMemorySessionLog({
			sessionId: ids.sessionId,
			medium,
			leases: log.leaseStore,
			spills: log.spillStore,
		})
		const resumed = counter()
		const provider = new MockLLMProvider({ turns: [{ text: 'resumed' }] })

		await run(provider, resumed.tool, {
			...ids,
			sessionLog: cut,
			abandonInterrupted: true,
			messages: [{ role: 'user', content: 'carry on' }],
		})

		expect(resumed.ran).toEqual([])
		const notes = (provider.requests[0]?.messages ?? []).filter((m) =>
			String(m.content).includes('cut off before it was saved'),
		)
		expect(notes).toHaveLength(1)
		expect(String(notes[0]?.content)).toContain('wrote one')
	})

	it('runs the next changing step only after it, in the order written', async () => {
		const work = counter()
		const release = gate()
		work.hold('one', release.opened)
		const seen: string[][] = []
		const provider = new HeldProvider([reply('one', 'two'), { text: 'done' }], async () => {
			await work.entered('one')
			await settled()
			seen.push([...work.ran])
			release.open()
			await work.entered('two')
		})

		const { turn } = await run(provider, work.tool)

		expect(seen).toEqual([['one']])
		expect(work.ran).toEqual(['one', 'two'])
		eachCallAnsweredOnce(turn.messages)
		expect(answers(turn.messages).map((m) => m.toolCallId)).toEqual(['call_one', 'call_two'])
	})

	it('is not offered to a permission_request hook once it has run', async () => {
		const work = counter({ needsAPersonOnceRun: true })
		const offered: string[] = []
		const provider = new HeldProvider([reply('one'), { text: 'done' }], async () => {
			await work.entered('one')
		})

		const { turn } = await run(provider, work.tool, {
			authorizationGate: { ...GATE, rules: [{ type: 'allow_by_name', toolNames: ['poke'] }] },
			pluginManager: {
				hasHooks: () => false,
				executeHooks: async (event: string, context: { toolCallId?: string }) => {
					if (event !== 'permission_request') return []
					offered.push(String(context.toolCallId))
					return [{ action: 'skip', reason: 'no' }]
				},
			},
		})

		expect(offered).toEqual([])
		expect(work.ran).toEqual(['one'])
		eachCallAnsweredOnce(turn.messages)
		expect(answers(turn.messages)[0]?.content).toContain('wrote one')
	})

	it('a wait for what a command prints does not start before the reply ends', () => {
		const tool = WriteStdinTool as unknown as ToolDefinition
		const input = { id: 'job_1', chars: '' }
		expect(actsBeforeReplyEnds(tool.name, tool, input)).toBe(false)
		expect(startsBeforeReplyEnds(tool.name, tool, input, undefined)).toBe(false)
	})
})
