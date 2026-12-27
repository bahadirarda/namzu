import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { MockLLMProvider } from '../../../provider/mock.js'
import { testToolset } from '../../../test-support/toolset.js'
import { defineTool } from '../../../tools/defineTool.js'
import type { AuthorizationRule } from '../../../types/authorization/index.js'
import type {
	HITLResumeDecision,
	ResumeHandler,
	ToolCallSummary,
} from '../../../types/hitl/index.js'
import type { ToolResult } from '../../../types/tool/index.js'
import { generateTurnId } from '../../../utils/id.js'
import { type QueryParams, drainQuery } from '../index.js'
import { memorySession } from './support/session.js'

/**
 * A tool that asks for review of its own calls (`review: true`) has each one put
 * to the person as a call of the model's is: nothing runs before the answer, a
 * No reaches the tool with what was said, and a No that stops the turn stops it.
 */

async function program(
	answer: (calls: ToolCallSummary[]) => HITLResumeDecision,
	options: { rules?: AuthorizationRule[]; calls?: string[] } = {},
) {
	const ran: string[] = []
	const results: ToolResult[] = []
	const asked: string[] = []
	const calls = options.calls ?? ['first']
	const parent = defineTool({
		name: 'program',
		description: 'makes calls of its own',
		inputSchema: z.object({}),
		category: 'analysis',
		permissions: [],
		readOnly: true,
		destructive: false,
		concurrencySafe: true,
		execute: async (_input, context) => {
			for (const command of calls) {
				const result = await context.dispatchTool?.('send', { command }, { review: true })
				results.push(result as ToolResult)
			}
			return { success: true, output: 'finished' }
		},
	})
	const send = defineTool({
		name: 'send',
		description: 'sends something that cannot be taken back',
		inputSchema: z.object({ command: z.string() }),
		category: 'custom',
		permissions: [],
		readOnly: false,
		destructive: true,
		concurrencySafe: false,
		execute: async ({ command }) => {
			ran.push(command)
			return { success: true, output: `sent ${command}` }
		},
	})
	const provider = new MockLLMProvider({
		turns: [
			{ toolCalls: [{ id: 'call_p', name: 'program', args: {} }], finishReason: 'tool_calls' },
			{ text: 'done' },
		],
	})
	const turn = await drainQuery({
		...memorySession(),
		turnId: generateTurnId(),
		provider,
		toolsets: [testToolset(parent, send)],
		agentId: 'a',
		agentName: 'A',
		workingDirectory: process.cwd(),
		messages: [{ role: 'user', content: 'go' }],
		turnConfig: { model: 'mock', timeoutMs: 30_000, tokenBudget: 200_000, maxIterations: 4 },
		authorizationGate: {
			enabled: true,
			rules: options.rules ?? [],
			allowReadOnlyTools: true,
			denyDangerousPatterns: false,
			logDecisions: false,
		},
		resumeHandler: async (request: Parameters<ResumeHandler>[0]) => {
			if (request.type !== 'tool_review') return { action: 'continue' } as HITLResumeDecision
			asked.push(...request.toolCalls.map((call) => (call.input as { command: string }).command))
			// The person is still deciding here: nothing may have run for this call.
			for (const call of request.toolCalls) {
				expect(ran).not.toContain((call.input as { command: string }).command)
			}
			return answer(request.toolCalls)
		},
	} as unknown as QueryParams)
	return { turn, ran, results, asked, requests: provider.requests.length }
}

describe("a call a tool makes, put to the turn's review", () => {
	it('is asked about and runs once after Yes', async () => {
		const t = await program(() => ({ action: 'approve_tools' }))

		expect(t.asked).toEqual(['first'])
		expect(t.ran).toEqual(['first'])
		expect(t.results[0]).toMatchObject({ success: true, output: 'sent first' })
	})

	it('does not run after No, and the tool is told what was said', async () => {
		const t = await program(() => ({ action: 'reject_tools', feedback: 'not to that address' }))

		expect(t.ran).toEqual([])
		expect(t.results[0]?.success).toBe(false)
		expect(t.results[0]?.error).toContain('not to that address')
		expect(t.requests).toBe(2)
	})

	it('stops the turn when the No ends it, and makes no further call', async () => {
		const t = await program(
			() => ({ action: 'reject_tools', feedback: 'stop there', endTurn: true }),
			{ calls: ['first', 'second'] },
		)

		expect(t.asked).toEqual(['first'])
		expect(t.ran).toEqual([])
		expect(t.turn.stopReason).toBe('cancelled')
		expect(t.requests).toBe(1)
	})

	it('runs only the call that was approved', async () => {
		const t = await program(
			(calls) =>
				(calls[0]?.input as { command: string }).command === 'first'
					? { action: 'approve_tools' }
					: { action: 'reject_tools', feedback: 'only the first' },
			{ calls: ['first', 'second'] },
		)

		expect(t.asked).toEqual(['first', 'second'])
		expect(t.ran).toEqual(['first'])
	})

	it('is refused by a deny rule without asking', async () => {
		const t = await program(() => ({ action: 'approve_tools' }), {
			rules: [{ type: 'deny_by_name', toolNames: ['send'] }],
		})

		expect(t.asked).toEqual([])
		expect(t.ran).toEqual([])
		expect(t.results[0]?.success).toBe(false)
	})

	it('does not run when the answer is to pause, since a program cannot wait that way', async () => {
		const t = await program(() => ({ action: 'pause', reason: 'later' }) as HITLResumeDecision)

		expect(t.ran).toEqual([])
		expect(t.results[0]?.success).toBe(false)
	})
})
