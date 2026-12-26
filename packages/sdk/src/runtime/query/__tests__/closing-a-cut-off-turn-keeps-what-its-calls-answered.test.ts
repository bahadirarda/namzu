import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { MockLLMProvider } from '../../../provider/mock.js'
import type { InMemorySessionLog } from '../../../store/session-log/index.js'
import { testToolset } from '../../../test-support/toolset.js'
import { defineTool } from '../../../tools/defineTool.js'
import type { TurnId } from '../../../types/ids/index.js'
import type { Message } from '../../../types/message/index.js'
import { generateTurnId } from '../../../utils/id.js'
import { abandonTurnKeepingResults } from '../abandon-turn.js'
import { type QueryParams, drainQuery } from '../index.js'
import { memorySession, rewriteSession, records } from './support/session.js'

/**
 * A batch's results join the conversation together, after its last call. A
 * process killed part-way has them only as execution records, and closing its
 * turn must not throw away what had already happened.
 */

const tool = (name: string) =>
	defineTool({
		name,
		description: name,
		inputSchema: z.object({}),
		category: 'custom',
		permissions: [],
		readOnly: true,
		destructive: false,
		concurrencySafe: false,
		execute: async () => ({ success: true, output: `${name} answered` }),
	})

/**
 * The log of a turn that ran `steps`, cut right after the completion recorded
 * for the `nth` call that completed.
 */
async function killedAfterCompletion(
	steps: { id: string; name: string }[][],
	nth: number,
): Promise<{ log: InMemorySessionLog; turnId: TurnId }> {
	const session = memorySession()
	const turnId = generateTurnId()
	await drainQuery({
		...session,
		turnId,
		provider: new MockLLMProvider({
			turns: [
				...steps.map((calls) => ({
					toolCalls: calls.map((call) => ({ ...call, args: {} })),
					finishReason: 'tool_calls' as const,
				})),
				{ text: 'done' },
			],
		}),
		toolsets: [testToolset(tool('first'), tool('second'))],
		agentId: 'agent_cut',
		agentName: 'Cut off',
		workingDirectory: process.cwd(),
		messages: [{ role: 'user', content: 'go' }],
		turnConfig: {
			model: 'mock-model',
			timeoutMs: 30_000,
			tokenBudget: 100_000,
			maxIterations: 6,
			maxResponseTokens: 256,
		},
	} as unknown as QueryParams)
	let seen = 0
	const log = await rewriteSession(
		session.sessionLog,
		[{ ...session, turnId }],
		(draft) => draft,
		{ through: (draft) => draft.type === 'tool_completed' && ++seen === nth },
	)
	return { log, turnId }
}

const answers = (messages: readonly Message[]) =>
	messages.flatMap((message) =>
		message.role === 'tool' ? [[message.toolCallId, String(message.content)]] : [],
	)

const closed = async (log: InMemorySessionLog) =>
	(await records(log)).some((record) => record.type === 'turn_failed')

describe('closing a turn that a process left part-way through a batch', () => {
	it('keeps the finished result and claims nothing for the call that had not answered', async () => {
		const { log, turnId } = await killedAfterCompletion(
			[
				[
					{ id: 'c1', name: 'first' },
					{ id: 'c2', name: 'second' },
				],
			],
			1,
		)

		await abandonTurnKeepingResults(log, turnId, 'the process went away')

		const kept = answers(await log.messages())
		expect(kept).toHaveLength(1)
		expect(kept[0]?.[0]).toBe('c1')
		expect(kept[0]?.[1]).toContain('first answered')
		expect(await closed(log)).toBe(true)
	})

	it('takes no result from an earlier step for a call id the provider used again', async () => {
		// The second step asks for `c1` again and dies before answering it: the
		// first step's completion under that id says nothing about this call.
		const { log, turnId } = await killedAfterCompletion(
			[
				[{ id: 'c1', name: 'first' }],
				[
					{ id: 'c2', name: 'second' },
					{ id: 'c1', name: 'first' },
				],
			],
			2,
		)

		await abandonTurnKeepingResults(log, turnId, 'the process went away')

		const kept = answers(await log.messages())
		// The first step's own answer, and the second step's finished call. The
		// reused id has no second answer.
		expect(kept.map(([id]) => id)).toEqual(['c1', 'c2'])
	})

	it('closes the turn even when a result cannot be written', async () => {
		const { log, turnId } = await killedAfterCompletion(
			[
				[
					{ id: 'c1', name: 'first' },
					{ id: 'c2', name: 'second' },
				],
			],
			1,
		)
		const write = log.medium.append.bind(log.medium)
		log.medium.append = async (bytes, offset, sync) => {
			if (new TextDecoder().decode(bytes).includes('"role":"tool"')) throw new Error('disk full')
			return write(bytes, offset, sync)
		}

		await abandonTurnKeepingResults(log, turnId, 'the process went away')

		expect(answers(await log.messages())).toEqual([])
		expect(await closed(log)).toBe(true)
	})
})
