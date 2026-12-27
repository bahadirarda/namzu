import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { MockLLMProvider } from '../../../provider/mock.js'
import { testToolset } from '../../../test-support/toolset.js'
import { defineTool } from '../../../tools/defineTool.js'
import { type Message, createUserMessage } from '../../../types/message/index.js'
import type { ChatCompletionParams, StreamChunk } from '../../../types/provider/index.js'
import { type QueryParams, drainQuery } from '../index.js'
import { memorySession, records } from './support/session.js'

/**
 * A person writes while the model is still writing. That one request is ended
 * and the model is asked again with the message: it reaches the model once, a
 * half-written call does not run, and a whole one runs once.
 */

/** A host inbox the operator writes into. */
function inbox() {
	const queue: Message[] = []
	const waiters = new Set<() => void>()
	return {
		write(text: string) {
			queue.push(createUserMessage(text))
			for (const wake of [...waiters]) wake()
		},
		inboundMessages: () => queue.splice(0, queue.length),
		waiting: () => queue.map((message) => message.content),
		waitForOperator: (signal: AbortSignal) =>
			new Promise<void>((resolve, reject) => {
				if (queue.length > 0) return resolve()
				const wake = () => {
					waiters.delete(wake)
					resolve()
				}
				waiters.add(wake)
				signal.addEventListener('abort', () => {
					waiters.delete(wake)
					reject(signal.reason)
				})
			}),
	}
}

const chunk = (delta: StreamChunk['delta']): StreamChunk => ({ id: 'r', delta })

const openCall = (args: string): StreamChunk =>
	chunk({
		toolCalls: [
			{ index: 0, id: 'call-1', type: 'function', function: { name: 'note', arguments: args } },
		],
	})

/**
 * The first reply writes `before`, then the person writes. A reply that is
 * ended is never asked for more; one that is let finish goes on with `after`.
 */
function provider(before: StreamChunk[], after: StreamChunk[], write: () => void) {
	const mock = new MockLLMProvider({ turns: [{ text: 'answered' }] })
	const requests: Message[][] = []
	return {
		id: 'mock',
		name: 'Mock',
		capabilities: mock.capabilities,
		requests,
		async *chatStream(params: ChatCompletionParams) {
			requests.push(structuredClone(params.messages) as Message[])
			if (requests.length > 1) {
				yield* mock.chatStream(params)
				return
			}
			yield* before
			write()
			// One turn of the event loop, so the wait for the person has settled.
			await new Promise<void>((resolve) => setImmediate(resolve))
			yield* after
		},
	}
}

async function run(before: StreamChunk[], after: StreamChunk[], extra: Partial<QueryParams> = {}) {
	const host = inbox()
	const llm = provider(before, after, () => host.write('and use the staging one'))
	let executions = 0
	const session = memorySession()
	const turn = await drainQuery({
		...session,
		provider: llm,
		toolsets: [
			testToolset(
				defineTool({
					name: 'note',
					description: 'writes a note',
					inputSchema: z.object({ text: z.string() }),
					category: 'custom',
					permissions: [],
					readOnly: true,
					destructive: false,
					concurrencySafe: false,
					execute: async () => {
						executions++
						return { success: true, output: 'noted' }
					},
				}),
			),
		],
		agentId: 'a',
		agentName: 'A',
		workingDirectory: process.cwd(),
		messages: [createUserMessage('deploy it')],
		turnConfig: { model: 'mock', timeoutMs: 30_000, tokenBudget: 200_000, maxIterations: 6 },
		inboundMessages: host.inboundMessages,
		waitForOperator: host.waitForOperator,
		...extra,
	} as unknown as QueryParams)
	const recorded = (await records(session.sessionLog)).filter(
		(record) =>
			record.type === 'message' &&
			record.role === 'user' &&
			JSON.stringify(record.content).includes('use the staging one'),
	)
	const next = llm.requests[1] ?? []
	return {
		turn,
		requests: llm.requests,
		next,
		sentWords: next.filter((m) => m.content === 'and use the staging one').length,
		recorded: recorded.length,
		stillWaiting: host.waiting(),
		executions: () => executions,
	}
}

const usage = {
	promptTokens: 10,
	completionTokens: 5,
	totalTokens: 15,
	cachedTokens: 0,
	cacheWriteTokens: 0,
}
const finish: StreamChunk = { id: 'r', delta: {}, finishReason: 'stop', usage }
const finishWithCalls: StreamChunk = { id: 'r', delta: {}, finishReason: 'tool_calls', usage }

describe('a message written while the reply is being written', () => {
	it('ends the reply and reaches the model once', async () => {
		const t = await run(
			[chunk({ content: 'Deploying to prod' })],
			[chunk({ content: 'uction now.' }), finish],
		)

		expect(t.requests).toHaveLength(2)
		expect(t.sentWords).toBe(1)
		expect(t.recorded).toBe(1)
		expect(JSON.stringify(t.next)).not.toContain('uction now.')
		expect(t.turn.stopReason).toBe('end_turn')
	})

	it('does not run a call that was only half written', async () => {
		const t = await run(
			[openCall('{"text":"prod')],
			[chunk({ toolCalls: [{ index: 0, function: { arguments: 'uction"}' } }] }), finishWithCalls],
		)

		expect(t.executions()).toBe(0)
		expect(t.sentWords).toBe(1)
		expect(t.next.some((m) => m.role === 'tool')).toBe(false)
	})

	it('runs a whole call once and asks again with its result and the message', async () => {
		const t = await run(
			[
				openCall('{"text":"a"}'),
				chunk({ toolCallEnd: { index: 0, id: 'call-1', standsAlone: true } }),
				chunk({ content: 'Then I will' }),
			],
			[chunk({ content: ' go on.' }), finishWithCalls],
		)

		expect(t.executions()).toBe(1)
		expect(t.next.filter((m) => m.role === 'tool')).toHaveLength(1)
		expect(t.sentWords).toBe(1)
		expect(JSON.stringify(t.next)).not.toContain(' go on.')
	})

	it('lets a reply finish whose call cannot be sent back without the rest of it', async () => {
		const t = await run(
			[
				openCall('{"text":"a"}'),
				chunk({ toolCallEnd: { index: 0, id: 'call-1' } }),
				chunk({ content: 'Then I will' }),
			],
			[chunk({ content: ' go on.' }), finishWithCalls],
		)

		expect(t.executions()).toBe(1)
		expect(JSON.stringify(t.next)).toContain(' go on.')
		expect(t.sentWords).toBe(1)
		expect(t.recorded).toBe(1)
	})

	it('leaves the message waiting where no request is left to carry it', async () => {
		const t = await run(
			[chunk({ content: 'Deploying to prod' })],
			[chunk({ content: 'uction now.' }), finish],
			{ turnConfig: { model: 'mock', timeoutMs: 30_000, tokenBudget: 200_000, maxIterations: 1 } },
		)

		expect(t.requests).toHaveLength(1)
		expect(t.stillWaiting).toEqual(['and use the staging one'])
		expect(t.recorded).toBe(0)
	})

	it('lets the reply finish when the host turned this off', async () => {
		const t = await run(
			[chunk({ content: 'Deploying to prod' })],
			[chunk({ content: 'uction now.' }), finish],
			{ interruptReplyForOperator: false },
		)

		expect(JSON.stringify(t.requests.at(-1))).toContain('production now.')
		expect(t.sentWords).toBe(1)
		expect(t.recorded).toBe(1)
	})
})
