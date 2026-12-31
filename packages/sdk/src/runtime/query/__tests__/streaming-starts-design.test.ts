import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { ActivityStore } from '../../../store/activity/memory.js'
import { testToolset } from '../../../test-support/toolset.js'
import { BashTool } from '../../../tools/builtins/bash.js'
import { defineTool } from '../../../tools/defineTool.js'
import { ToolManager } from '../../../toolsets/manager.js'
import type { ChatCompletionResponse } from '../../../types/provider/index.js'
import type { ToolDefinition } from '../../../types/tool/index.js'
import { generateSessionId, generateTurnId } from '../../../utils/id.js'
import type { Logger } from '../../../utils/logger.js'
import { type ReviewedExecution, ToolExecutor } from '../executor.js'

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

function fixture(tool: ToolDefinition | readonly ToolDefinition[], streamingToolStart?: boolean) {
	const turnId = generateTurnId()
	const tools = new ToolManager({
		toolsets: [testToolset(...(Array.isArray(tool) ? tool : [tool]))],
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
			...(streamingToolStart === undefined ? {} : { streamingToolStart }),
		},
		new ActivityStore(turnId, { enabled: false, trackToolCalls: false, trackLlmTurns: false }),
		async () => {},
		logger(),
	)
	return executor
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

function writer(): ToolDefinition {
	return defineTool({
		name: 'poke',
		description: 'writes',
		inputSchema: z.object({ text: z.string() }),
		category: 'filesystem',
		permissions: ['file_write'],
		readOnly: false,
		destructive: false,
		concurrencySafe: false,
		async execute(input) {
			return { success: true, output: `wrote ${input.text}` }
		},
	}) as unknown as ToolDefinition
}

function twoCalls(a: string, b: string, idB = 'c2'): ChatCompletionResponse {
	return {
		message: {
			role: 'assistant',
			content: null,
			toolCalls: [
				{ id: 'c1', type: 'function', function: { name: 'peek', arguments: a } },
				{ id: idB, type: 'function', function: { name: 'peek', arguments: b } },
			],
		},
		finishReason: 'tool_calls',
		usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
	} as ChatCompletionResponse
}

describe('streaming starts: the design', () => {
	it('two reads overlap before the reply ends, and the results keep the order written', async () => {
		const mark = entered()
		let releaseFirst!: () => void
		const first = new Promise<void>((resolve) => {
			releaseFirst = resolve
		})
		const executor = fixture(
			reader(async (_s, text) => {
				mark.mark(text)
				if (text === 'a') await first
				return `saw ${text}`
			}),
		)
		const starts = executor.beginStreamingStarts(() => true)
		starts?.offer({ index: 0, id: 'c1', name: 'peek', arguments: '{"text":"a"}' })
		starts?.offer({ index: 1, id: 'c2', name: 'peek', arguments: '{"text":"b"}' })
		// Both bodies are entered with no batch yet: the reply has not ended.
		await Promise.all([mark.when('a'), mark.when('b')])
		const batch = executor.executeBatch(twoCalls('{"text":"a"}', '{"text":"b"}'))
		releaseFirst()
		const done = await batch
		expect(done.results.map((r) => r?.output)).toEqual([
			expect.stringContaining('saw a'),
			expect.stringContaining('saw b'),
		])
	})

	it('a write closes the prefix: a later read waits for the end of the reply', async () => {
		const mark = entered()
		const executor = fixture([
			writer(),
			reader(async (_s, text) => {
				mark.mark(text)
				return `saw ${text}`
			}),
		])
		const starts = executor.beginStreamingStarts(() => true)
		starts?.offer({ index: 0, id: 'c1', name: 'poke', arguments: '{"text":"w"}' })
		starts?.offer({ index: 1, id: 'c2', name: 'peek', arguments: '{"text":"r"}' })
		await new Promise<void>((resolve) => setImmediate(resolve))
		await new Promise<void>((resolve) => setImmediate(resolve))
		let seen = false
		void mark.when('r').then(() => {
			seen = true
		})
		await new Promise<void>((resolve) => setImmediate(resolve))
		expect(seen).toBe(false)
	})

	it('a read after a refused read does not start; only the leading run does', async () => {
		const mark = entered()
		const executor = fixture(
			reader(async (_s, text) => {
				mark.mark(text)
				return `saw ${text}`
			}),
		)
		const starts = executor.beginStreamingStarts(
			(call) => (call.input as { text: string }).text !== 'ask',
		)
		starts?.offer({ index: 0, id: 'c1', name: 'peek', arguments: '{"text":"ask"}' })
		starts?.offer({ index: 1, id: 'c2', name: 'peek', arguments: '{"text":"later"}' })
		await new Promise<void>((resolve) => setImmediate(resolve))
		await new Promise<void>((resolve) => setImmediate(resolve))
		// Neither body was entered: the first was refused, which closed the prefix.
		let laterEntered = false
		void mark.when('later').then(() => {
			laterEntered = true
		})
		await new Promise<void>((resolve) => setImmediate(resolve))
		expect(laterEntered).toBe(false)
	})

	it('a repeated call id closes the prefix', async () => {
		const mark = entered()
		const executor = fixture(
			reader(async (_s, text) => {
				mark.mark(text)
				return `saw ${text}`
			}),
		)
		const starts = executor.beginStreamingStarts(() => true)
		starts?.offer({ index: 0, id: 'c1', name: 'peek', arguments: '{"text":"a"}' })
		// The first call starts before the repeat is seen; the repeat closes the rest.
		await mark.when('a')
		starts?.offer({ index: 1, id: 'c1', name: 'peek', arguments: '{"text":"dup"}' })
		starts?.offer({ index: 2, id: 'c3', name: 'peek', arguments: '{"text":"after"}' })
		await mark.when('a')
		await new Promise<void>((resolve) => setImmediate(resolve))
		await new Promise<void>((resolve) => setImmediate(resolve))
		let entered2 = false
		void Promise.race([mark.when('dup'), mark.when('after')]).then(() => {
			entered2 = true
		})
		await new Promise<void>((resolve) => setImmediate(resolve))
		expect(entered2).toBe(false)
	})

	it('a block that is not the next in the reply closes the prefix', async () => {
		const mark = entered()
		const executor = fixture(
			reader(async (_s, text) => {
				mark.mark(text)
				return 'x'
			}),
		)
		const starts = executor.beginStreamingStarts(() => true)
		starts?.offer({ index: 1, id: 'c2', name: 'peek', arguments: '{"text":"skipped"}' })
		await new Promise<void>((resolve) => setImmediate(resolve))
		await new Promise<void>((resolve) => setImmediate(resolve))
		let seen = false
		void mark.when('skipped').then(() => {
			seen = true
		})
		await new Promise<void>((resolve) => setImmediate(resolve))
		expect(seen).toBe(false)
	})

	it('discarding the reply stops a running early call', async () => {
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
		starts?.offer({ index: 0, id: 'c1', name: 'peek', arguments: '{"text":"d"}' })
		await mark.when('d')
		starts?.discard('restart')
		await hold
		expect(aborted).toBe(true)
	})

	it('streamingToolStart: false starts nothing', () => {
		const executor = fixture(
			reader(async () => 'x'),
			false,
		)
		expect(executor.beginStreamingStarts(() => true)).toBeUndefined()
	})
})

describe('streaming starts: tools that read the session record', () => {
	it.each(['session_cost', 'search_conversation', 'read_conversation'])(
		'%s waits for the end of the reply',
		async (name) => {
			const tool = defineTool({
				name,
				description: 'reads what the session recorded',
				inputSchema: z.object({}),
				category: 'filesystem',
				permissions: ['file_read'],
				readOnly: true,
				destructive: false,
				concurrencySafe: true,
				async execute() {
					return { success: true, output: 'x' }
				},
			}) as unknown as ToolDefinition
			const executor = fixture(tool)
			const batch = executor.beginStreamingStarts(() => true)
			batch?.offer({ index: 0, id: 'c1', name, arguments: '{}' })
			await new Promise<void>((resolve) => setImmediate(resolve))
			await new Promise<void>((resolve) => setImmediate(resolve))
			// Nothing was started for it: no run is waiting to be claimed by the batch.
			expect((executor as unknown as { earlyRuns: Map<string, unknown> }).earlyRuns.size).toBe(0)
		},
	)
})

describe('streaming starts: the calls a review still has to pass', () => {
	const settleWork = () => new Promise<void>((resolve) => setImmediate(resolve))

	/** The second of `twoCalls` is left to the review; the first starts from the reply. */
	function reviewed(executor: ToolExecutor, first: string, second: string, refuse = false) {
		const asked: string[] = []
		const ended = new AbortController()
		const review: ReviewedExecution = {
			admit: async (call) => {
				asked.push(call.id)
				if (refuse) ended.abort()
				return refuse ? { run: false, reason: 'No.' } : { run: true }
			},
			ended: ended.signal,
		}
		const reply = twoCalls('{"text":"a"}', '{"text":"b"}')
		for (const [index, name] of [first, second].entries()) {
			const call = reply.message.toolCalls?.[index]
			if (call) call.function.name = name
		}
		const starts = executor.beginStreamingStarts(Object.assign(() => true, { acting: () => true }))
		starts?.offer({ index: 0, id: 'c1', name: first, arguments: '{"text":"a"}' })
		const run = () =>
			executor.executeBatch(reply, undefined, undefined, undefined, undefined, review)
		return { asked, run }
	}

	it('a reviewed read runs beside a read that is still running from the reply', async () => {
		const mark = entered()
		let releaseFirst!: () => void
		const first = new Promise<void>((resolve) => {
			releaseFirst = resolve
		})
		const executor = fixture(
			reader(async (_s, text) => {
				mark.mark(text)
				if (text === 'a') await first
				return `saw ${text}`
			}),
		)
		const { run } = reviewed(executor, 'peek', 'peek')
		await mark.when('a')
		const batch = run()
		// The first read ends only after the second has begun.
		await mark.when('b')
		releaseFirst()
		expect((await batch).results.map((r) => r?.output)).toEqual([
			expect.stringContaining('saw a'),
			expect.stringContaining('saw b'),
		])
	})

	it('a No that ends the turn stops the read still running from the reply', async () => {
		const mark = entered()
		const executor = fixture(
			reader((signal, text) => {
				mark.mark(text)
				return new Promise((_resolve, reject) => {
					signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true })
				})
			}),
		)
		const { run } = reviewed(executor, 'peek', 'peek', true)
		await mark.when('a')
		const { results } = await run()
		expect(results.map((r) => r?.isError)).toEqual([true, true])
		expect(results[1]?.output).toContain('No.')
	})

	it('looks of a shell marked as a boundary are asked about and run side by side', async () => {
		const mark = entered()
		let releaseFirst!: () => void
		const first = new Promise<void>((resolve) => {
			releaseFirst = resolve
		})
		const executor = fixture({
			...(BashTool as unknown as ToolDefinition),
			executionBarrier: true,
			execute: async (input: unknown) => {
				const { command } = input as { command: string }
				mark.mark(command)
				if (command !== 'ls') await first
				return { success: true, output: `ran ${command}` }
			},
		} as ToolDefinition)
		const reply = twoCalls('{"command":"grep -rn foo ."}', '{"command":"ls"}')
		for (const call of reply.message.toolCalls ?? []) call.function.name = 'bash'
		// No call began during the reply: both come to the review as one batch.
		const batch = executor.executeBatch(reply, undefined, undefined, undefined, undefined, {
			admit: async () => ({ run: true }),
			ended: new AbortController().signal,
		})
		// The search ends only after the listing has begun.
		await mark.when('ls')
		releaseFirst()
		expect((await batch).results.map((r) => r?.output)).toEqual([
			expect.stringContaining('ran grep -rn foo .'),
			expect.stringContaining('ran ls'),
		])
	})

	it.each([
		['a write waits for a read', 'peek', 'poke'],
		['a read waits for a write', 'poke', 'peek'],
	])('%s that is still running from the reply', async (_, first, second) => {
		const mark = entered()
		let release!: () => void
		const held = new Promise<void>((resolve) => {
			release = resolve
		})
		const order: string[] = []
		const body = async (name: string, text: string) => {
			order.push(`${name} begins`)
			mark.mark(text)
			if (text === 'a') await held
			order.push(`${name} ends`)
			return name
		}
		const write = writer()
		const executor = fixture([
			reader((_s, text) => body('peek', text)),
			{
				...write,
				execute: async (input: unknown) => ({
					success: true,
					output: await body('poke', (input as { text: string }).text),
				}),
			} as ToolDefinition,
		])
		const { asked, run } = reviewed(executor, first, second)
		await mark.when('a')
		const batch = run()
		await settleWork()
		await settleWork()
		// It is not even asked about before the one ahead of it has ended.
		expect(asked).toEqual([])
		release()
		await batch
		expect(order).toEqual([
			`${first} begins`,
			`${first} ends`,
			`${second} begins`,
			`${second} ends`,
		])
	})
})
