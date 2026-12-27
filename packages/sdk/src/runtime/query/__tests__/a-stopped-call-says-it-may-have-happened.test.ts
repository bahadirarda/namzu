import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { ActivityStore } from '../../../store/activity/memory.js'
import { testToolset } from '../../../test-support/toolset.js'
import { defineTool } from '../../../tools/defineTool.js'
import { ToolManager } from '../../../toolsets/manager.js'
import type { ToolContext } from '../../../types/tool/index.js'
import { generateSessionId, generateTurnId } from '../../../utils/id.js'
import type { Logger } from '../../../utils/logger.js'
import { offerPrintedOutput } from '../../../utils/printed-output.js'
import { ToolExecutor } from '../executor.js'

/**
 * A call that had started and was stopped may have done part or all of what it
 * was for. The model is told so, with what the call had printed, so it does not
 * simply do it again. A call that only reads, or one that never started, is not
 * given that warning.
 */

afterEach(() => {
	vi.useRealTimers()
})

function harness(options: { readOnly?: boolean; toolTimeoutMs?: number } = {}) {
	const stop = new AbortController()
	const log = {
		info: vi.fn(),
		debug: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
		child: () => log,
	} as unknown as Logger
	let started!: () => void
	const running = new Promise<void>((resolve) => {
		started = resolve
	})
	const execute = vi.fn(async (_input: unknown, context: ToolContext) => {
		offerPrintedOutput(context.abortSignal as AbortSignal, () => ({
			sequence: 1,
			stdout: { lines: ['3 of 10 sent'], omitted: 0 },
			stderr: { lines: [], omitted: 0 },
		}))
		started()
		return new Promise<never>(() => {})
	})
	const turnId = generateTurnId()
	const executor = new ToolExecutor(
		{
			tools: new ToolManager({
				toolsets: [
					testToolset(
						defineTool({
							name: 'send',
							description: 'sends a batch',
							inputSchema: z.object({}),
							category: 'custom',
							permissions: [],
							readOnly: options.readOnly === true,
							destructive: false,
							concurrencySafe: false,
							execute,
						}),
					),
				],
				messages: () => [],
			}),
			sessionId: generateSessionId(),
			turnId,
			workingDirectory: '/tmp',
			env: {},
			permissionMode: 'auto',
			abortSignal: stop.signal,
			...(options.toolTimeoutMs ? { toolTimeoutMs: options.toolTimeoutMs } : {}),
		},
		new ActivityStore(turnId, { enabled: false, trackToolCalls: false, trackLlmTurns: false }),
		async () => {},
		log,
	)
	const run = async () => {
		const batch = await executor.executeBatch({
			id: 'r',
			model: 'mock',
			message: {
				role: 'assistant',
				content: null,
				toolCalls: [{ id: 'c0', type: 'function', function: { name: 'send', arguments: '{}' } }],
			},
			finishReason: 'tool_calls',
			usage: {
				promptTokens: 0,
				completionTokens: 0,
				totalTokens: 0,
				cachedTokens: 0,
				cacheWriteTokens: 0,
			},
		})
		return batch.results[0]?.output ?? ''
	}
	return { run, stop, running, execute }
}

describe('what the model is told about a call that was stopped', () => {
	it('says it may have taken effect, and shows what it printed', async () => {
		const h = harness()
		const answer = h.run()
		await h.running
		h.stop.abort()

		const told = await answer
		expect(told).toContain('may have taken effect in part or in full')
		expect(told).toContain('3 of 10 sent')
	})

	it('gives a call that only reads no such warning', async () => {
		const h = harness({ readOnly: true })
		const answer = h.run()
		await h.running
		h.stop.abort()

		const told = await answer
		expect(told).toContain('was cancelled')
		expect(told).not.toContain('may have taken effect')
	})

	it('says a call that never started did not run', async () => {
		const h = harness()
		h.stop.abort()

		const told = await h.run()

		expect(h.execute).not.toHaveBeenCalled()
		expect(told).toContain('was not started')
		expect(told).not.toContain('may have taken effect')
	})

	it('says the same of a call abandoned at its time limit', async () => {
		vi.useFakeTimers()
		const h = harness({ toolTimeoutMs: 5_000 })
		const answer = h.run()
		await h.running
		await vi.advanceTimersByTimeAsync(5_000)

		const told = await answer
		expect(told).toContain('timed out after 5000ms')
		expect(told).toContain('may have taken effect in part or in full')
		expect(told).toContain('3 of 10 sent')
	})
})
