import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { ActivityStore } from '../../../store/activity/memory.js'
import { testToolset } from '../../../test-support/toolset.js'
import { defineTool } from '../../../tools/defineTool.js'
import { ToolManager } from '../../../toolsets/manager.js'
import type { ChatCompletionResponse } from '../../../types/provider/index.js'
import { generateSessionId, generateTurnId } from '../../../utils/id.js'
import type { Logger } from '../../../utils/logger.js'
import type { SessionEventDraft } from '../events.js'
import { ToolExecutor } from '../executor.js'

const logger = (): Logger => {
	const stub = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
	return { ...stub, child: vi.fn(() => ({ ...stub, child: vi.fn() })) } as unknown as Logger
}

function fixture(maxToolCalls?: number) {
	const turnId = generateTurnId()
	const events: SessionEventDraft[] = []
	const waiting = new Map<string, () => void>()
	const finishedIds = new Set<string>()
	const finished = (id: string): Promise<void> =>
		finishedIds.has(id) ? Promise.resolve() : new Promise((resolve) => waiting.set(id, resolve))
	const tools = new ToolManager({
		toolsets: [
			testToolset(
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
						return { success: true, output: `saw ${input.text}` }
					},
				}),
			),
		],
		messages: () => [],
	})
	const executor = new ToolExecutor(
		{
			tools,
			turnId,
			sessionId: generateSessionId(),
			workingDirectory: process.cwd(),
			permissionMode: 'auto',
			env: {},
			abortSignal: new AbortController().signal,
			...(maxToolCalls === undefined ? {} : { maxToolCalls }),
		},
		new ActivityStore(turnId, { enabled: false, trackToolCalls: false, trackLlmTurns: false }),
		async (event) => {
			events.push(event)
			if (event.type === 'tool_completed') {
				finishedIds.add(event.toolUseId)
				waiting.get(event.toolUseId)?.()
			}
		},
		logger(),
	)
	return { executor, events, finished }
}

function reply(...calls: [string, string][]): ChatCompletionResponse {
	return {
		message: {
			role: 'assistant',
			content: null,
			toolCalls: calls.map(([id, text]) => ({
				id,
				type: 'function',
				function: { name: 'peek', arguments: JSON.stringify({ text }) },
			})),
		},
		finishReason: 'tool_calls',
		usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
	} as ChatCompletionResponse
}

const admitted = (events: readonly SessionEventDraft[]) =>
	events
		.filter(
			(e) => e.type === 'tool_calls_admitted' && (e as { kind: string }).kind !== 'initialize',
		)
		.reduce((sum, e) => sum + (e as unknown as { count: number }).count, 0)

const pairs = (events: readonly SessionEventDraft[], id: string) => ({
	started: events.filter(
		(e) => e.type === 'tool_executing' && (e as { toolUseId: string }).toolUseId === id,
	).length,
	finished: events.filter(
		(e) => e.type === 'tool_completed' && (e as { toolUseId: string }).toolUseId === id,
	).length,
})

describe('streaming starts: the log and the budget', () => {
	it('a denied early call has one start and one finish, and costs one slot', async () => {
		const { executor, events, finished } = fixture(5)
		const starts = executor.beginStreamingStarts(() => true)
		starts?.offer({ index: 0, id: 'c1', name: 'peek', arguments: '{"text":"a"}' })
		// The early run is complete once its finish is on the log.
		await finished('c1')
		const batch = await executor.executeBatch(
			reply(['c1', 'a']),
			new Map([['c1', 'Denied by the person.']]),
		)
		expect(batch.results[0]?.output).toContain('Denied by the person.')
		expect(pairs(events, 'c1')).toEqual({ started: 1, finished: 1 })
		expect(admitted(events)).toBe(1)
	})

	it('a call whose arguments changed is charged once, not once for each run', async () => {
		const { executor, events, finished } = fixture(5)
		const starts = executor.beginStreamingStarts(() => true)
		starts?.offer({ index: 0, id: 'c1', name: 'peek', arguments: '{"text":"early"}' })
		await finished('c1')
		const batch = await executor.executeBatch(reply(['c1', 'final']))
		expect(batch.results[0]?.output).toContain('saw final')
		expect(admitted(events)).toBe(1)
	})

	it('a call the early run was not admitted for is charged by the batch', async () => {
		const { executor, events } = fixture(0)
		const starts = executor.beginStreamingStarts(() => true)
		starts?.offer({ index: 0, id: 'c1', name: 'peek', arguments: '{"text":"a"}' })
		const batch = await executor.executeBatch(reply(['c1', 'b']))
		expect(batch.results[0]?.output).toContain('budget')
		expect(admitted(events)).toBe(0)
	})
})
