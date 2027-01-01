/**
 * A reply the provider finished and billed, and said must not be used, fails its turn: none of its
 * calls runs, nothing of it is sent again, and what it spent is on the turn with its price.
 */

import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { ProviderRequestError } from '../../../provider/errors.js'
import { testToolset } from '../../../test-support/toolset.js'
import type { SessionId, TenantId } from '../../../types/ids/index.js'
import { createUserMessage } from '../../../types/message/index.js'
import type { LLMProvider } from '../../../types/provider/index.js'
import type { ProjectId, TopicId } from '../../../types/session/ids.js'
import type { SessionEvent } from '../../../types/session/index.js'
import { drainQuery } from '../index.js'

let workdirs: string[] = []

afterEach(async () => {
	await removeTempDirs(workdirs)
	workdirs = []
})

describe('a reply that is billed and must not be used', () => {
	it('fails the turn, runs none of its calls and keeps its usage and cost', async () => {
		const workingDirectory = await mkdtemp(join(tmpdir(), 'namzu-unusable-'))
		workdirs.push(workingDirectory)
		let asked = 0
		const provider: LLMProvider = {
			id: 'anthropic',
			name: 'Anthropic',
			async *chatStream() {
				asked += 1
				yield { id: 'msg_1', delta: { content: '{"answer":' } }
				yield {
					id: 'msg_1',
					delta: {
						toolCalls: [{ index: 0, id: 'call_1', function: { name: 'save', arguments: '{}' } }],
					},
				}
				yield { id: 'msg_1', delta: { toolCallEnd: { index: 0, id: 'call_1' } } }
				yield {
					id: 'msg_1',
					delta: {},
					usage: {
						promptTokens: 1_000,
						completionTokens: 500,
						totalTokens: 1_500,
						cachedTokens: 0,
						cacheWriteTokens: 0,
					},
				}
				// As the driver reports `stop_reason: "schema_enforcement_failed"`.
				throw new ProviderRequestError({
					kind: 'server',
					providerId: 'anthropic',
					providerCode: 'schema_enforcement_failed',
					shouldRetry: false,
					detail: 'the reply could not be made to match the requested schema',
				})
			},
		}
		const ran = vi.fn()
		const events: SessionEvent[] = []

		const run = await drainQuery(
			{
				provider,
				toolsets: [
					testToolset({
						name: 'save',
						description: 'Save the answer.',
						inputSchema: z.object({}),
						execute: async () => {
							ran()
							return { success: true, output: 'saved' }
						},
					}),
				],
				turnConfig: {
					model: 'claude-opus-5-6',
					timeoutMs: 30_000,
					tokenBudget: 100_000,
					maxIterations: 4,
					maxResponseTokens: 2_048,
					costLimitUsd: 1,
				},
				agentId: 'agent_unusable',
				agentName: 'Unusable Reply Agent',
				workingDirectory,
				sessionId: '8454c61f-e508-4890-8aeb-04697ca304c0' as SessionId,
				topicId: '1c50dba0-29e5-4831-a6cb-40db4762fc08' as TopicId,
				projectId: '56565325-bc46-4cec-9996-009317a06a3d' as ProjectId,
				tenantId: '789b0bf1-9d8a-40b0-9476-1699ce591d09' as TenantId,
				messages: [createUserMessage('hello')],
			},
			(event) => {
				events.push(event)
			},
		)

		expect(run.status).toBe('failed')
		expect(run.lastError).toContain('could not be made to match')
		expect(asked).toBe(1)
		expect(ran).not.toHaveBeenCalled()
		expect(events.some((event) => event.type === 'tool_executing')).toBe(false)
		expect(run.tokenUsage.totalTokens).toBe(1_500)
		// $4 a million in and $20 a million out, from the price list alone.
		expect(run.costInfo.totalCost).toBeCloseTo(0.014, 6)
		expect(run.messages.filter((message) => message.role === 'assistant')).toEqual([])
	})
})
