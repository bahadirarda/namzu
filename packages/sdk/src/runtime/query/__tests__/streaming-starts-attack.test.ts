import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { ActivityStore } from '../../../store/activity/memory.js'
import { testToolset } from '../../../test-support/toolset.js'
import { defineTool } from '../../../tools/defineTool.js'
import { ToolManager } from '../../../toolsets/manager.js'
import type { ChatCompletionResponse } from '../../../types/provider/index.js'
import type { ToolDefinition } from '../../../types/tool/index.js'
import { generateSessionId, generateTurnId } from '../../../utils/id.js'
import type { Logger } from '../../../utils/logger.js'
import { ToolExecutor } from '../executor.js'

const logger = (): Logger => {
	const stub = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
	return { ...stub, child: vi.fn(() => ({ ...stub, child: vi.fn() })) } as unknown as Logger
}

function reader(run: (signal: AbortSignal, text: string) => Promise<string>): ToolDefinition {
	return defineTool({
		name: 'peek',
		description: 'reads',
		inputSchema: z.object({ text: z.string() }),
		category: 'filesystem',
		permissions: ['file_read'],
		readOnly: true,
		destructive: false,
		concurrencySafe: true,
		async execute(input, context) {
			return { success: true, output: await run(context.abortSignal, input.text) }
		},
	}) as unknown as ToolDefinition
}

function fixture(tool: ToolDefinition) {
	const turnId = generateTurnId()
	const tools = new ToolManager({ toolsets: [testToolset(tool)], messages: () => [] })
	const executor = new ToolExecutor(
		{
			tools,
			turnId,
			sessionId: generateSessionId(),
			workingDirectory: process.cwd(),
			permissionMode: 'auto',
			env: {},
			abortSignal: new AbortController().signal,
		},
		new ActivityStore(turnId, { enabled: false, trackToolCalls: false, trackLlmTurns: false }),
		async () => {},
		logger(),
	)
	return executor
}

function reply(args: string, id = 'c1'): ChatCompletionResponse {
	return {
		message: {
			role: 'assistant',
			content: null,
			toolCalls: [{ id, type: 'function', function: { name: 'peek', arguments: args } }],
		},
		finishReason: 'tool_calls',
		usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
	} as ChatCompletionResponse
}

/** Resolves when the tool body has been entered for `text`. */
function entered() {
	const waiters = new Map<string, () => void>()
	const seen = new Set<string>()
	return {
		mark(text: string) {
			seen.add(text)
			waiters.get(text)?.()
		},
		when(text: string): Promise<void> {
			if (seen.has(text)) return Promise.resolve()
			return new Promise((resolve) => waiters.set(text, resolve))
		},
	}
}

describe('streaming starts: attacks', () => {
	it('a call the review denied is not answered with the output of its early run', async () => {
		const mark = entered()
		const executor = fixture(
			reader(async (_s, text) => {
				mark.mark(text)
				return 'REAL OUTPUT'
			}),
		)
		const starts = executor.beginStreamingStarts(() => true)
		starts?.offer({ index: 0, id: 'c1', name: 'peek', arguments: '{"text":"a"}' })
		await mark.when('a')
		const batch = await executor.executeBatch(
			reply('{"text":"a"}'),
			new Map([['c1', 'Denied by the person.']]),
		)
		expect(batch.results[0]?.output).not.toContain('REAL OUTPUT')
		expect(batch.results[0]?.output).toContain('Denied by the person.')
	})

	it('a call whose final arguments differ from the ones it started with is not answered by the early run', async () => {
		const mark = entered()
		const executor = fixture(
			reader(async (_s, text) => {
				mark.mark(text)
				return `saw ${text}`
			}),
		)
		const starts = executor.beginStreamingStarts(() => true)
		starts?.offer({ index: 0, id: 'c1', name: 'peek', arguments: '{"text":"early"}' })
		await mark.when('early')
		const batch = await executor.executeBatch(reply('{"text":"final"}'))
		expect(batch.results[0]?.output).toContain('saw final')
	})

	it('a call that started early but is not in the reply that arrived is stopped', async () => {
		const mark = entered()
		let aborted = false
		let release!: () => void
		const hold = new Promise<void>((resolve) => {
			release = resolve
		})
		const executor = fixture(
			reader(async (signal, text) => {
				mark.mark(text)
				if (text !== 'x') return 'quick'
				signal.addEventListener('abort', () => {
					aborted = true
					release()
				})
				await hold
				return 'late'
			}),
		)
		const starts = executor.beginStreamingStarts(() => true)
		starts?.offer({ index: 0, id: 'gone', name: 'peek', arguments: '{"text":"x"}' })
		await mark.when('x')
		await executor.executeBatch(reply('{"text":"y"}', 'other'))
		expect(aborted).toBe(true)
	})

	it('a call started early and never claimed is stopped when the step ends', async () => {
		const mark = entered()
		let aborted = false
		let release!: () => void
		const hold = new Promise<void>((resolve) => {
			release = resolve
		})
		const executor = fixture(
			reader(async (signal, text) => {
				mark.mark(text)
				signal.addEventListener('abort', () => {
					aborted = true
					release()
				})
				await hold
				return 'late'
			}),
		)
		const starts = executor.beginStreamingStarts(() => true)
		starts?.offer({ index: 0, id: 'c1', name: 'peek', arguments: '{"text":"z"}' })
		await mark.when('z')
		executor.abandonStreamingStarts()
		await hold
		expect(aborted).toBe(true)
	})

	it('a call that cannot start early runs no hook while the reply streams', async () => {
		const hooks = vi.fn(async () => [{ action: 'continue' as const }])
		const turnId = generateTurnId()
		const writer = defineTool({
			name: 'poke',
			description: 'writes',
			inputSchema: z.object({ text: z.string() }),
			category: 'filesystem',
			permissions: ['file_write'],
			readOnly: false,
			destructive: false,
			concurrencySafe: false,
			async execute() {
				return { success: true, output: 'w' }
			},
		}) as unknown as ToolDefinition
		const executor = new ToolExecutor(
			{
				tools: new ToolManager({ toolsets: [testToolset(writer)], messages: () => [] }),
				turnId,
				sessionId: generateSessionId(),
				workingDirectory: process.cwd(),
				permissionMode: 'auto',
				env: {},
				abortSignal: new AbortController().signal,
				pluginManager: { executeHooks: hooks } as never,
			},
			new ActivityStore(turnId, { enabled: false, trackToolCalls: false, trackLlmTurns: false }),
			async () => {},
			logger(),
		)
		const starts = executor.beginStreamingStarts(() => true)
		starts?.offer({ index: 0, id: 'c1', name: 'poke', arguments: '{"text":"a"}' })
		// The offer runs on a promise chain; a macrotask turn lets all of it settle.
		await new Promise((resolve) => setImmediate(resolve))
		executor.discardStreamingStarts()
		expect(hooks).not.toHaveBeenCalled()
	})
})
