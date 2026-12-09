import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { InMemoryLogMedium, InMemorySessionLog } from '../../../store/session-log/index.js'
import { testToolset } from '../../../test-support/toolset.js'
import { defineTool } from '../../../tools/defineTool.js'
import type { Message } from '../../../types/message/index.js'
import type {
	ChatCompletionParams,
	LLMProvider,
	MockTurn,
	StreamChunk,
} from '../../../types/provider/index.js'
import type { SessionRecord } from '../../../types/session/records.js'
import {
	generateProjectId,
	generateSessionId,
	generateTenantId,
	generateTopicId,
} from '../../../utils/id.js'
import { type QueryParams, drainQuery } from '../index.js'
import { readToolExecutions } from '../tool-executions.js'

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

function tools(ran: string[]) {
	return testToolset(
		defineTool({
			name: 'peek',
			description: 'reads',
			inputSchema: z.object({ text: z.string() }),
			category: 'filesystem',
			permissions: ['file_read'],
			readOnly: true,
			destructive: false,
			concurrencySafe: true,
			async execute(input) {
				ran.push(`peek:${input.text}`)
				return { success: true, output: `saw ${input.text}` }
			},
		}),
		defineTool({
			name: 'poke',
			description: 'writes',
			inputSchema: z.object({ text: z.string() }),
			category: 'filesystem',
			permissions: ['file_write'],
			readOnly: false,
			destructive: false,
			concurrencySafe: false,
			async execute(input) {
				ran.push(`poke:${input.text}`)
				return { success: true, output: `wrote ${input.text}` }
			},
		}),
	)
}

/** Holds the end of the first reply until `release` is called; every chunk before it flows at once. */
class HeldProvider implements LLMProvider {
	readonly id = 'held'
	readonly name = 'Held'
	readonly requests: ChatCompletionParams[] = []
	private readonly inner: MockLLMProvider
	constructor(
		turns: MockTurn[],
		private readonly hold?: Promise<void>,
	) {
		this.inner = new MockLLMProvider({ turns })
	}
	async *chatStream(params: ChatCompletionParams): AsyncIterable<StreamChunk> {
		this.requests.push(params)
		const first = this.requests.length === 1
		for await (const chunk of this.inner.chatStream(params)) {
			if (first && this.hold !== undefined && chunk.finishReason !== undefined) await this.hold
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

const REPLY: MockTurn = {
	toolCalls: [
		{ id: 'r1', name: 'peek', args: { text: 'one' } },
		{ id: 'r2', name: 'peek', args: { text: 'two' } },
		{ id: 'w1', name: 'poke', args: { text: 'three' } },
	],
}

function scope() {
	const sessionId = generateSessionId()
	return {
		sessionId,
		projectId: generateProjectId(),
		topicId: generateTopicId(),
		tenantId: generateTenantId(),
	}
}

async function workdir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), 'namzu-stream-log-'))
	dirs.push(dir)
	return dir
}

function params(extra: Record<string, unknown>): QueryParams {
	return {
		agentId: 'agent_stream_log',
		agentName: 'StreamLog',
		turnConfig: { model: 'mock', tokenBudget: 100_000, timeoutMs: 20_000, maxIterations: 6 },
		resumeHandler: async () => ({ action: 'continue' as const }),
		retry: false,
		authorizationGate: GATE,
		...extra,
	} as unknown as QueryParams
}

/** Every assistant call is answered once, in the next messages, and no result stands alone. */
function wellFormed(messages: readonly Message[]): string | undefined {
	for (let i = 0; i < messages.length; i++) {
		const message = messages[i]
		if (message?.role === 'tool') {
			const before = messages[i - 1]
			const owner =
				before?.role === 'tool'
					? messages
							.slice(0, i)
							.reverse()
							.find((m) => m.role === 'assistant')
					: before
			const ids = owner?.role === 'assistant' ? (owner.toolCalls ?? []).map((c) => c.id) : []
			if (!ids.includes(message.toolCallId))
				return `a result for ${message.toolCallId} stands alone`
		}
		if (message?.role !== 'assistant' || !message.toolCalls?.length) continue
		const wanted = message.toolCalls.map((c) => c.id)
		const got: string[] = []
		for (let j = i + 1; messages[j]?.role === 'tool'; j++) {
			got.push((messages[j] as { toolCallId: string }).toolCallId)
		}
		if ([...got].sort().join() !== [...wanted].sort().join()) {
			return `calls ${wanted.join(',')} are answered by ${got.join(',') || 'nothing'}`
		}
	}
	return undefined
}

/** A run of the scripted reply, held so both early reads finish before the reply ends. */
async function recordedRun(ids: ReturnType<typeof scope>, streaming: boolean, cwd?: string) {
	const ran: string[] = []
	const log = new InMemorySessionLog({ sessionId: ids.sessionId })
	let finished = 0
	let release!: () => void
	const hold = new Promise<void>((resolve) => {
		release = resolve
	})
	// With the feature off nothing runs before the reply ends: nothing to wait for.
	if (!streaming) release()
	const original = log.append.bind(log)
	log.append = (async (lease: never, draft: { type: string }) => {
		const entry = await original(lease, draft as never)
		if (draft.type === 'tool_completed' && ++finished === 2) release()
		return entry
	}) as typeof log.append
	const turn = await drainQuery(
		params({
			...ids,
			sessionLog: log,
			provider: new HeldProvider([REPLY, { text: 'done' }], hold),
			toolsets: [tools(ran)],
			workingDirectory: cwd ?? (await workdir()),
			messages: [{ role: 'user', content: 'go' }],
			streamingToolStart: streaming,
		}),
		() => {},
	)
	const entries = (await log.readAll()).entries
	return {
		turn,
		ran,
		log,
		records: entries.map((e) => e.record as SessionRecord & Record<string, unknown>),
	}
}

/** The same session as a restarted process finds it: the log cut after its first `lines` records. */
function cutAfter(source: InMemorySessionLog, lines: number): InMemorySessionLog {
	const text = source.medium
		.bytes()
		.toString('utf8')
		.split('\n')
		.filter((l) => l !== '')
	const medium = new InMemoryLogMedium()
	medium.overwrite(Buffer.from(`${text.slice(0, lines).join('\n')}\n`))
	return new InMemorySessionLog({
		sessionId: source.sessionId,
		medium,
		leases: source.leaseStore,
		spills: source.spillStore,
	})
}

const label = (r: SessionRecord & Record<string, unknown>) =>
	`${r.type}${typeof r.toolUseId === 'string' ? `:${r.toolUseId}` : ''}`

describe('streaming starts and the session log', () => {
	it('writes an early call before the reply it came from, and the log still reads strictly', async () => {
		const ids = scope()
		const { turn, ran, records } = await recordedRun(ids, true)
		expect(turn.status).toBe('completed')
		expect(ran).toEqual(['peek:one', 'peek:two', 'poke:three'])
		const order = records.map(label)
		const message = order.indexOf('message', order.indexOf('tool_input_completed:w1'))
		// The early reads are on record before the assistant message that asked for them.
		expect(order.indexOf('tool_completed:r1')).toBeLessThan(message)
		expect(order.indexOf('tool_completed:r2')).toBeLessThan(message)
		// The write was held for the review and ran after it.
		expect(order.indexOf('tool_executing:w1')).toBeGreaterThan(message)
		// One start and one finish per call id, whatever the order.
		for (const id of ['r1', 'r2', 'w1']) {
			expect(order.filter((l) => l === `tool_executing:${id}`)).toHaveLength(1)
			expect(order.filter((l) => l === `tool_completed:${id}`)).toHaveLength(1)
		}
		// The results reach the history in the order the calls were written.
		const results = turn.messages.filter((m) => m.role === 'tool').map((m) => m.toolCallId)
		expect(results).toEqual(['r1', 'r2', 'w1'])
		expect(wellFormed(turn.messages)).toBeUndefined()
	})

	it('resumes well-formed from every record boundary of the turn, early records included', async () => {
		const ids = scope()
		const { records, log } = await recordedRun(ids, true)
		const labels = records.map(label)
		const started = labels.indexOf('turn_started') + 1
		const crashPoints = {
			afterEarlyRead: labels.indexOf('tool_completed:r2') + 1,
			afterMessage: labels.indexOf('message', labels.indexOf('message_completed')) + 1,
			afterBatch: labels.indexOf('checkpoint_created') + 1,
		}
		expect(crashPoints.afterEarlyRead).toBeLessThan(crashPoints.afterMessage)
		expect(crashPoints.afterMessage).toBeLessThan(crashPoints.afterBatch)
		const points = new Set<number>(Object.values(crashPoints))
		for (let n = started; n < labels.length; n++) points.add(n)
		for (const n of [...points].sort((a, b) => a - b)) {
			const cut = cutAfter(log, n)
			expect((await cut.readAll()).entries.length).toBe(n)
			const provider = new MockLLMProvider({ turns: [{ text: 'resumed' }] })
			const resumed = await drainQuery(
				params({
					...ids,
					sessionLog: cut,
					provider,
					toolsets: [tools([])],
					workingDirectory: await workdir(),
					abandonInterrupted: true,
					messages: [{ role: 'user', content: 'carry on' }],
				}),
				() => {},
			)
			const at = `after ${labels[n - 1]} (record ${n})`
			expect(resumed.status, at).toBe('completed')
			const sent = provider.requests[0]?.messages ?? []
			expect(wellFormed(sent), at).toBeUndefined()
			// The whole log, the cut part and the resumed turn, still verifies and reads.
			expect((await cut.readAll()).entries.length, at).toBeGreaterThan(n)
		}
	})

	it('answers each call of a half-recorded reply once when the next request is built', async () => {
		const ids = scope()
		const { log, records } = await recordedRun(ids, true)
		const labels = records.map(label)
		const cut = cutAfter(log, labels.indexOf('message', labels.indexOf('message_completed')) + 1)
		const provider = new MockLLMProvider({ turns: [{ text: 'resumed' }] })
		await drainQuery(
			params({
				...ids,
				sessionLog: cut,
				provider,
				toolsets: [tools([])],
				workingDirectory: await workdir(),
				abandonInterrupted: true,
				messages: [{ role: 'user', content: 'carry on' }],
			}),
			() => {},
		)
		const sent = provider.requests[0]?.messages ?? []
		const answered = sent.filter((m) => m.role === 'tool').map((m) => m.toolCallId)
		expect(answered).toEqual(['r1', 'r2', 'w1'])
	})

	it('reads the early calls back as finished when the turn is recovered', async () => {
		const ids = scope()
		const { log, records, turn } = await recordedRun(ids, true)
		const turnId = records.find((r) => r.type === 'turn_started')?.turnId
		const labels = records.map(label)
		const cut = cutAfter(log, labels.indexOf('tool_completed:r2') + 1)
		const snapshot = await readToolExecutions(cut, turn.id, ['r1', 'r2', 'w1'])
		expect(turnId).toBe(turn.id)
		expect(snapshot.complete).toBe(true)
		expect(snapshot.records.get('r1')).toMatchObject({ status: 'completed', result: 'saw one' })
		expect(snapshot.records.get('r2')).toMatchObject({ status: 'completed', result: 'saw two' })
		expect(snapshot.records.has('w1')).toBe(false)
	})

	it('gives the same results, messages and records with the feature on and off, apart from timing', async () => {
		const cwd = await workdir()
		const on = await recordedRun(scope(), true, cwd)
		const off = await recordedRun(scope(), false, cwd)
		expect(on.turn.status).toBe('completed')
		expect(off.turn.status).toBe('completed')
		expect(on.ran).toEqual(off.ran)
		const shape = (messages: readonly Message[]) =>
			messages.map((m) =>
				m.role === 'tool'
					? { role: m.role, id: m.toolCallId, content: m.content }
					: {
							role: m.role,
							content: m.content,
							calls: m.role === 'assistant' ? m.toolCalls?.map((c) => c.id) : undefined,
						},
			)
		expect(shape(on.turn.messages)).toEqual(shape(off.turn.messages))
		// The same records, in the same order, once the early start and finish
		// of a call are put where the batch would have written them.
		const quiet = (r: SessionRecord & Record<string, unknown>) =>
			![
				'activity_created',
				'activity_updated',
				'tool_input_started',
				'tool_input_completed',
			].includes(r.type)
		const bag = (records: readonly (SessionRecord & Record<string, unknown>)[]) =>
			records.filter(quiet).map(label).sort()
		expect(bag(on.records)).toEqual(bag(off.records))
		const perCall = (records: readonly (SessionRecord & Record<string, unknown>)[], id: string) =>
			records
				.map(label)
				.filter((l) => l.endsWith(`:${id}`) && l.startsWith('tool_'))
				.filter((l) => l.startsWith('tool_executing') || l.startsWith('tool_completed'))
		for (const id of ['r1', 'r2', 'w1'])
			expect(perCall(on.records, id)).toEqual(perCall(off.records, id))
		// Off: nothing ran before the assistant message; on: the reads did.
		const first = (records: readonly (SessionRecord & Record<string, unknown>)[]) => {
			const l = records.map(label)
			return l.indexOf('tool_executing:r1') < l.indexOf('message', l.indexOf('message_completed'))
		}
		expect(first(on.records)).toBe(true)
		expect(first(off.records)).toBe(false)
	})
})
