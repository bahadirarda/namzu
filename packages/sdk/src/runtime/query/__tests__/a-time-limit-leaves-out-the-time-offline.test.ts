/**
 * A turn's time limit is for its work. While there is no connection nothing can be done, so that
 * time is left out of it. Only the date is faked: the script moves it forward at each try that
 * finds no connection, so the outage is as long as it says and no test waits for it.
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { testToolset } from '../../../test-support/toolset.js'
import { defineTool } from '../../../tools/defineTool.js'
import { createUserMessage } from '../../../types/message/index.js'
import type { ChatCompletionParams, LLMProvider, MockTurn } from '../../../types/provider/index.js'
import type { ToolDefinition } from '../../../types/tool/index.js'
import {
	generateProjectId,
	generateSessionId,
	generateTenantId,
	generateTopicId,
} from '../../../utils/id.js'
import { drainQuery } from '../index.js'

const dirs: string[] = []
afterEach(async () => {
	vi.useRealTimers()
	await removeTempDirs(dirs)
	dirs.length = 0
})

const MINUTE = 60_000

const look = defineTool({
	name: 'look',
	description: 'reads',
	inputSchema: z.object({}),
	category: 'filesystem',
	permissions: ['file_read'],
	readOnly: true,
	destructive: false,
	concurrencySafe: true,
	async execute() {
		return { success: true, output: 'seen' }
	},
})

const call = (id: string): MockTurn => ({ toolCalls: [{ id, name: 'look', args: {} }] }) as MockTurn

/**
 * Looks, then finds no connection `outage` times a minute apart before it looks again, then
 * answers. `error` is what each of those tries fails with.
 */
function provider(outage: number, error: () => Error, atLastTry?: () => void): LLMProvider {
	const turns: MockTurn[] = [call('first'), call('second'), { text: 'done' }]
	let answered = 0
	let refused = 0
	return {
		id: 'scripted',
		name: 'Scripted',
		async *chatStream(params: ChatCompletionParams) {
			if (answered === 1 && refused < outage) {
				refused++
				vi.setSystemTime(Date.now() + MINUTE)
				if (refused === outage && atLastTry) {
					atLastTry()
					// The message is noticed while this request is still unanswered.
					await new Promise((resolve) => setImmediate(resolve))
				}
				throw error()
			}
			const turn = turns[answered++] ?? { text: 'done' }
			yield* new MockLLMProvider({ nextTurn: () => turn }).chatStream(params)
		},
	}
}

/** A message the person writes while the request still has no connection. */
function person() {
	let wrote = false
	let taken = false
	const wakes: (() => void)[] = []
	return {
		write: () => {
			wrote = true
			for (const wake of wakes.splice(0)) wake()
		},
		waitForOperator: (signal: AbortSignal) =>
			new Promise<void>((resolve, reject) => {
				if (wrote && !taken) return resolve()
				wakes.push(resolve)
				signal.addEventListener('abort', () => reject(signal.reason), { once: true })
			}),
		inboundMessages: () => {
			if (!wrote || taken) return []
			taken = true
			return [createUserMessage('and this')]
		},
		taken: () => taken,
	}
}

async function run(error: () => Error, writer?: ReturnType<typeof person>) {
	const workingDirectory = await mkdtemp(join(tmpdir(), 'namzu-time-offline-'))
	dirs.push(workingDirectory)
	vi.useFakeTimers({ toFake: ['Date'] })
	return drainQuery({
		provider: provider(20, error, writer?.write),
		...(writer
			? { waitForOperator: writer.waitForOperator, inboundMessages: writer.inboundMessages }
			: {}),
		toolsets: [testToolset(look as unknown as ToolDefinition)],
		turnConfig: {
			model: 'mock-model',
			timeoutMs: 10 * MINUTE,
			tokenBudget: 0,
			maxIterations: 0,
			maxResponseTokens: 256,
		},
		retry: {
			maxRetries: 25,
			initialDelayMs: 1,
			maxDelayMs: 1,
			connectionWait: { maxDelayMs: 1 },
		},
		agentId: 'agent_time_offline',
		agentName: 'Time Offline',
		messages: [createUserMessage('look twice')],
		workingDirectory,
		sessionId: generateSessionId(),
		topicId: generateTopicId(),
		projectId: generateProjectId(),
		tenantId: generateTenantId(),
	})
}

describe('a time limit and twenty minutes of a ten minute limit spent offline', () => {
	it('is not ended for the time there was no connection', async () => {
		const unresolved = () =>
			Object.assign(new Error('getaddrinfo ENOTFOUND example.invalid'), {
				code: 'ENOTFOUND',
				syscall: 'getaddrinfo',
			})
		const turn = await run(unresolved)
		expect(turn.stopReason).toBe('end_turn')
		expect(turn.result).toBe('done')
	})

	it('is not ended for it when the person writes while the request waits', async () => {
		const unresolved = () =>
			Object.assign(new Error('getaddrinfo ENOTFOUND example.invalid'), {
				code: 'ENOTFOUND',
				syscall: 'getaddrinfo',
			})
		const writer = person()
		const turn = await run(unresolved, writer)
		expect(writer.taken()).toBe(true)
		expect(turn.stopReason).toBe('end_turn')
		expect(turn.result).toBe('done')
	})

	it('still counts the time of requests that may have arrived', async () => {
		const reset = () => Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })
		const turn = await run(reset)
		expect(turn.stopReason).toBe('timeout')
	})
})
