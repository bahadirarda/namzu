import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { testToolset } from '../../../test-support/toolset.js'
import { defineTool } from '../../../tools/defineTool.js'
import { createUserMessage } from '../../../types/message/index.js'
import type { Message } from '../../../types/message/index.js'
import type {
	ChatCompletionParams,
	LLMProvider,
	StreamChunk,
} from '../../../types/provider/index.js'
import {
	generateProjectId,
	generateSessionId,
	generateTenantId,
	generateTopicId,
} from '../../../utils/id.js'
import { drainQuery } from '../index.js'

const prefix = '@cu-abcd1234'

class CommandProvider implements LLMProvider {
	readonly id = 'command-fixture'
	readonly name = 'Command fixture'
	readonly requests: Message[][] = []
	tailReleased = false
	signal?: AbortSignal
	private releaseTail!: () => void
	private readonly tail = new Promise<void>((resolve) => {
		this.releaseTail = resolve
	})
	release() {
		this.tailReleased = true
		this.releaseTail()
	}
	constructor(private readonly steps: (string | StreamChunk)[][]) {}

	async *chatStream(params: ChatCompletionParams): AsyncIterable<StreamChunk> {
		this.requests.push(structuredClone(params.messages) as Message[])
		const fragments = this.steps[this.requests.length - 1]
		if (!fragments) {
			yield {
				id: 'final',
				delta: { content: 'Done.' },
				finishReason: 'stop',
				usage: {
					promptTokens: 10,
					completionTokens: 2,
					totalTokens: 12,
					cachedTokens: 0,
					cacheWriteTokens: 0,
				},
			}
			return
		}
		this.signal = params.signal
		for (const content of fragments) {
			yield typeof content === 'string' ? { id: 'command', delta: { content } } : content
		}
		// The rest of the provider reply can only arrive if the test releases it.
		// A committed command must abort this request instead of waiting for it.
		await Promise.race([
			this.tail,
			new Promise<void>((resolve) => {
				const stop = () => resolve()
				if (params.signal?.aborted) stop()
				else params.signal?.addEventListener('abort', stop, { once: true })
			}),
		])
	}
}

function run(
	command: (string | StreamChunk)[],
	decision: 'allow' | 'deny' | 'review' | 'stale' | 'error' = 'allow',
	...remaining: (string | StreamChunk)[][]
) {
	const provider = new CommandProvider([command, ...remaining])
	const execute = vi.fn(async (_input: Record<string, unknown>) => ({
		success: decision !== 'error',
		output: 'window receipt',
	}))
	const review = vi.fn(async () => ({
		action: 'reject_tools' as const,
		feedback: 'No',
	}))
	const tool = defineTool({
		name: 'computer_use',
		description: 'computer fixture',
		inputSchema: z.object({ type: z.string() }).passthrough(),
		category: 'filesystem',
		permissions: [],
		readOnly: true,
		destructive: false,
		concurrencySafe: false,
		execute,
	})
	const finished = drainQuery({
		provider,
		toolsets: [
			testToolset(
				Object.assign(tool, {
					commandProfile: {
						maxWaitMs: 100,
						mouseClickButtons: ['left', 'right'],
						namedKeys: ['pageup', 'enter'],
						commandChords: ['ctrl+u'],
					},
					continuationFrame: (previous: string) =>
						decision === 'stale' ? undefined : `s${Number(previous.slice(1)) + 1}`,
				}),
			),
		],
		turnConfig: {
			model: 'mock',
			timeoutMs: 20_000,
			streamIdleTimeoutMs: 0,
			tokenBudget: 100_000,
			maxIterations: 4,
			computerCommandPrefix: prefix,
		},
		authorizationGate: {
			enabled: true,
			rules:
				decision === 'review'
					? [
							{
								type: 'custom_pattern' as const,
								pattern: 'mouse_click',
								target: 'args' as const,
								decision: 'review' as const,
							},
						]
					: [
							{
								type: decision === 'deny' ? ('deny_by_name' as const) : ('allow_by_name' as const),
								toolNames: ['computer_use'],
							},
						],
			allowReadOnlyTools: false,
			denyDangerousPatterns: false,
			logDecisions: false,
		},
		resumeHandler: review,
		agentId: 'a',
		agentName: 'A',
		messages: [createUserMessage('Use the computer.')],
		workingDirectory: process.cwd(),
		sessionId: generateSessionId(),
		projectId: generateProjectId(),
		topicId: generateTopicId(),
		tenantId: generateTenantId(),
	})
	return { finished, execute, provider, review }
}

describe('computer command commits', () => {
	it.each(['allow', 'deny'] as const)(
		'reviews one complete chord without a held-key side effect (%s)',
		async (decision) => {
			const h = run(
				[`${prefix} hold ctrl s1\n`, `${prefix} press u\n`, `${prefix} rele`, 'ase\n'],
				decision,
			)
			await h.finished
			expect(h.provider.tailReleased).toBe(false)
			expect(h.execute.mock.calls.map(([input]) => input)).toEqual(
				decision === 'deny'
					? []
					: [
							{
								type: 'key',
								keys: 'ctrl+u',
								screenshot_id: 's1',
								delivery_mode: 'foreground',
							},
						],
			)
		},
	)

	it('uses the registered tool’s capabilities on each stream without waiting for the tail', async () => {
		const h = run(
			[`${prefix} move20,30 s1\n${prefix} click ri`, 'ght\n.'],
			'allow',
			[`${prefix} sleep\n.`],
			[`${prefix} key s2 pageup\n.`],
		)
		await h.finished
		expect(h.provider.tailReleased).toBe(false)
		expect(h.execute.mock.calls.map(([input]) => input)).toEqual([
			{ type: 'mouse_click', button: 'right', at: { x: 20, y: 30 }, screenshot_id: 's1' },
			{ type: 'wait', ms: 32 },
			{ type: 'key', keys: 'page_up', screenshot_id: 's2', delivery_mode: 'foreground' },
		])
	})

	it('resumes the same answer after each receipt, binding the next edit to its new frame', async () => {
		const h = run([
			`${prefix} more key s1 cmd+right\n${prefix} mo`,
			're backspace s1 1\n',
			`${prefix} text s1 Merhaba!\n.`,
		])
		await h.finished
		expect(h.execute.mock.calls.map(([i]) => [i.type, i.screenshot_id])).toEqual([
			['key', 's1'],
			['key', 's2'],
			['type_text', 's3'],
		])
		expect(h.provider.requests).toHaveLength(2)
		const receipts = h.provider.requests[1]?.filter((m) => m.role === 'tool')
		expect(new Set(receipts?.map((m) => m.toolCallId)).size).toBe(3)
		expect(h.provider.signal?.aborted).toBe(true)
	})

	it.each(['stale', 'deny', 'error'] as const)('drops buffered edits on %s', async (decision) => {
		const h = run([`${prefix} more key s1 end\n${prefix} text s1 Merhaba\n.`], decision)
		await h.finished
		expect(h.execute.mock.calls.map(([i]) => i.type)).toEqual(decision === 'deny' ? [] : ['key'])
		expect(h.provider.signal?.aborted).toBe(true)
	})

	it.each([
		'text s2 Hello',
		'click s1 12,34',
		'windows',
		'focus 123',
		'more text s1 Hello',
		'key s1 enter',
	])('refuses a redirected tail %s', async (tail) => {
		const h = run([`${prefix} more key s1 end\n${prefix} ${tail}\n.`])
		await h.finished
		expect(h.execute.mock.calls.map(([i]) => i.type)).toEqual(['key'])
	})

	it('never streams a click through to subsequent text', async () => {
		const h = run([`${prefix} more click s1 2,3\n${prefix} text s1 Hello\n.`])
		await h.finished
		expect(h.execute).not.toHaveBeenCalled()
	})

	it('continues with a fresh command only after the previous tool receipt', async () => {
		const h = run(
			[`${prefix} front TextEdit|Example\n.`],
			'allow',
			[`${prefix} click s1 46,50\n.`],
			[`${prefix} text s2 Selam\n.`],
		)
		await h.finished
		expect(h.provider.tailReleased).toBe(false)
		expect(h.execute.mock.calls.map(([input]) => input.type)).toEqual([
			'focus_window_by_title',
			'mouse_click',
			'type_text',
		])
		expect(
			h.provider.requests.map((messages) => messages.filter((m) => m.role === 'tool').length),
		).toEqual([0, 1, 2, 3])
	})

	it('discards an unfinished line on a restarted stream', async () => {
		const h = run([
			`${prefix} click s1 2,`,
			{
				id: 'retry',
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
			`${prefix} windows\n.`,
		])
		await h.finished
		expect(h.execute.mock.calls.map(([input]) => input.type)).toEqual(['list_windows'])
	})

	it('accepts a complete native block and keeps the call id without waiting for response completion', async () => {
		const h = run([
			{
				id: 'native',
				delta: {
					toolCalls: [
						{ index: 0, id: 'call_bar', function: { name: 'computer_use', arguments: '{"type":' } },
					],
				},
			},
			{
				id: 'native',
				delta: { toolCalls: [{ index: 0, function: { arguments: '"list_windows"}' } }] },
			},
			{ id: 'native', delta: { toolCallEnd: { index: 0, id: 'call_bar' } } },
		])
		await h.finished
		expect(h.provider.signal?.aborted).toBe(true)
		expect(h.provider.tailReleased).toBe(false)
		expect(h.execute).toHaveBeenCalledTimes(1)
		expect(h.provider.requests[1]?.find((m) => m.role === 'tool')).toMatchObject({
			toolCallId: 'call_bar',
		})
	})

	it('commits a fragmented complete command without waiting for the provider tail and returns one receipt', async () => {
		const h = run(['@cu-ab', 'cd1234 win', 'dows\n'])
		await h.finished
		expect(h.provider.signal?.aborted).toBe(true)
		expect(h.provider.tailReleased).toBe(false)
		h.provider.release()
		expect(h.execute).toHaveBeenCalledTimes(1)
		expect(h.execute.mock.calls[0]?.[0]).toEqual({ type: 'list_windows' })
		expect(h.provider.requests).toHaveLength(2)
		const messages = h.provider.requests[1] as Message[]
		const calls = messages.flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []) : []))
		expect(calls).toHaveLength(1)
		expect(calls[0]?.function.name).toBe('computer_use')
		const receipts = messages.filter((m) => m.role === 'tool')
		expect(receipts).toHaveLength(1)
		expect(receipts[0]).toMatchObject({
			toolCallId: calls[0]?.id,
			content: expect.stringContaining('window receipt'),
		})
		expect(JSON.stringify(messages)).not.toContain(`${prefix} windows`)
	})

	it('executes a click before the tail and discards a second command in the same fragment', async () => {
		const h = run(['@cu-abcd1234 click s1 214,90\n@cu-abcd1234 windows\n'])
		await h.finished
		expect(h.provider.signal?.aborted).toBe(true)
		expect(h.provider.tailReleased).toBe(false)
		h.provider.release()
		expect(h.execute).toHaveBeenCalledTimes(1)
		expect(h.execute.mock.calls[0]?.[0]).toEqual({
			type: 'mouse_click',
			button: 'left',
			screenshot_id: 's1',
			at: { x: 214, y: 90 },
		})
	})

	it.each(['deny', 'review'] as const)(
		'does not execute a click when %s rejects it',
		async (decision) => {
			const h = run(['@cu-abcd1234 click ', 's1 214,90\n'], decision)
			await h.finished
			expect(h.provider.signal?.aborted).toBe(true)
			expect(h.provider.tailReleased).toBe(false)
			h.provider.release()
			expect(h.execute).not.toHaveBeenCalled()
			if (decision === 'review') expect(h.review).toHaveBeenCalled()
			expect(h.provider.requests).toHaveLength(2)
			expect(h.provider.requests[1]?.filter((m) => m.role === 'tool')).toHaveLength(1)
		},
	)
})
