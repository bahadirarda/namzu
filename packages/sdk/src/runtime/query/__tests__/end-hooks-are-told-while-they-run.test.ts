import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import type { PluginLifecycleManager } from '../../../plugin/lifecycle.js'
import { MockLLMProvider, registerMock } from '../../../provider/index.js'
import { testToolset } from '../../../test-support/toolset.js'
import type { PluginId } from '../../../types/ids/index.js'
import type { PluginHookContext, PluginHookEvent } from '../../../types/plugin/index.js'
import type { SessionEvent } from '../../../types/session/events.js'
import {
	generateProjectId,
	generateSessionId,
	generateTenantId,
	generateTopicId,
} from '../../../utils/id.js'
import { drainQuery } from '../index.js'

registerMock()

/**
 * A reader is told that a `turn_end` hook runs while it runs, on both ways a turn ends. The hook
 * here ends only once the reader has been told, so a kernel that held the word back until the
 * hooks were done would never finish this turn.
 */

async function run(maxIterations: number, answers: 'skip' | 'continue') {
	let told: () => void = () => {}
	let waiting: Promise<void> = Promise.resolve()
	const order: string[] = []
	const manager = {
		executeHooks: async (
			event: PluginHookEvent,
			context: Partial<PluginHookContext>,
			emit?: (event: SessionEvent) => Promise<void>,
		) => {
			if (event !== 'turn_end' || !emit) return []
			const common = {
				sessionId: context.sessionId as SessionEvent['sessionId'],
				...(context.turnId ? { turnId: context.turnId } : {}),
				pluginId: 'config:hooks' as PluginId,
				hookEvent: event,
			}
			waiting = new Promise<void>((resolve) => {
				told = resolve
			})
			await emit({ ...common, type: 'plugin_hook_executing' } as SessionEvent)
			await waiting
			order.push('hook ended')
			const result =
				answers === 'skip'
					? { action: 'skip' as const, reason: 'again' }
					: { action: 'continue' as const }
			await emit({ ...common, type: 'plugin_hook_completed', result } as SessionEvent)
			return [result]
		},
	} as unknown as PluginLifecycleManager
	const turn = await drainQuery(
		{
			provider: new MockLLMProvider({
				turns: Array.from({ length: 5 }, (_, i) => ({ text: `say ${i}` })),
			}),
			toolsets: [
				testToolset({
					name: 'probe',
					description: 'probe',
					inputSchema: z.object({}),
					execute: () => Promise.resolve({ success: true, output: 'ok' }),
				}),
			],
			agentId: 'a',
			agentName: 'A',
			messages: [{ role: 'user', content: 'go' }],
			workingDirectory: process.cwd(),
			turnConfig: {
				model: 'mock-model',
				tokenBudget: 10_000_000,
				timeoutMs: 60_000,
				maxIterations,
				maxResponseTokens: 512,
			},
			projectId: generateProjectId(),
			sessionId: generateSessionId(),
			topicId: generateTopicId(),
			tenantId: generateTenantId(),
			pluginManager: manager,
		} as Parameters<typeof drainQuery>[0],
		(event) => {
			if (event.type !== 'plugin_hook_executing') return
			order.push('reader told')
			told()
		},
	)
	return { turn, order }
}

describe('a turn_end hook that is still running', () => {
	it('is told of before it ends when the model finishes', async () => {
		const { order } = await run(10, 'continue')
		expect(order).toEqual(['reader told', 'hook ended'])
	})

	it('is told of before it ends when the finalizer asks', async () => {
		// Refused each time, so the turn runs out of iterations and the last ask is the finalizer's.
		const { turn, order } = await run(2, 'skip')
		expect(turn.stopReason).toBe('max_iterations')
		expect(order.length).toBeGreaterThanOrEqual(4)
		expect(order.slice(-2)).toEqual(['reader told', 'hook ended'])
	})
})
