import { describe, expect, it } from 'vitest'

import { MockLLMProvider } from '../../../provider/mock.js'
import { testToolset } from '../../../test-support/toolset.js'
import { createBrowserTools } from '../../../tools/builtins/browser.js'
import type { BrowserHost } from '../../../types/browser/index.js'
import type { HITLResumeDecision, ResumeHandler } from '../../../types/hitl/index.js'
import type { ToolDefinition } from '../../../types/tool/index.js'
import { generateTurnId } from '../../../utils/id.js'
import { type QueryParams, drainQuery } from '../index.js'
import { memorySession } from './support/session.js'

/**
 * A host that already knows a browser call would be refused says so before
 * anyone is asked about it. It can only say so about the page as it is: a call
 * that follows another browser call in the same reply is left to run time.
 */

const PAGE = {
	origin: 'https://shop.example.com',
	url: 'https://shop.example.com/cart',
	title: 'Cart',
	tab: 't1',
}

async function reply(clicks: string[]) {
	const checked: string[] = []
	const acted: string[] = []
	const host: BrowserHost = {
		id: 'fake-browser',
		capabilities: { engine: 'fake', headless: true, screenshot: true, upload: true },
		observe: async () => ({ page: PAGE }),
		act: async (action) => {
			acted.push((action as { ref: string }).ref)
			return { page: PAGE, message: 'clicked' }
		},
		describeRef: () => ({ role: 'button', name: 'Buy' }),
		session: () => ({ profile: 'work', origin: PAGE.origin }),
		checkBeforeReview: async (action) => {
			const { ref } = action as { ref: string }
			checked.push(ref)
			if (ref !== 'e1') throw new Error('that control is covered')
		},
	}
	const asked: string[] = []
	const provider = new MockLLMProvider({
		turns: [
			{
				toolCalls: clicks.map((ref) => ({
					id: `call_${ref}`,
					name: 'browser_act',
					args: { action: 'click', ref, origin: PAGE.origin },
				})),
				finishReason: 'tool_calls',
			},
			{ text: 'done' },
		],
	})
	await drainQuery({
		...memorySession(),
		turnId: generateTurnId(),
		provider,
		toolsets: [testToolset(...(createBrowserTools(host) as ToolDefinition[]))],
		agentId: 'a',
		agentName: 'A',
		workingDirectory: process.cwd(),
		messages: [{ role: 'user', content: 'buy it' }],
		turnConfig: { model: 'mock', timeoutMs: 30_000, tokenBudget: 200_000, maxIterations: 4 },
		authorizationGate: {
			enabled: true,
			rules: [],
			allowReadOnlyTools: true,
			denyDangerousPatterns: false,
			logDecisions: false,
		},
		resumeHandler: async (request: Parameters<ResumeHandler>[0]) => {
			if (request.type === 'tool_review') asked.push(...request.toolCalls.map((call) => call.id))
			return { action: 'approve_tools' } as HITLResumeDecision
		},
	} as unknown as QueryParams)
	const answer = JSON.stringify(provider.requests[1]?.messages)
	return { checked, asked, acted, answer }
}

describe('a browser call the host would refuse', () => {
	it('is answered without asking anybody and without acting', async () => {
		const t = await reply(['e9'])

		expect(t.asked).toEqual([])
		expect(t.acted).toEqual([])
		expect(t.answer).toContain('that control is covered')
	})

	it('is asked about as usual when the host has no objection', async () => {
		const t = await reply(['e1'])

		expect(t.asked).toEqual(['call_e1'])
		expect(t.acted).toEqual(['e1'])
	})

	it('is not judged early behind another browser call of the same reply', async () => {
		// The first click may change the page the second is judged on.
		const t = await reply(['e1', 'e9'])

		expect(t.checked).toEqual(['e1'])
		expect(t.asked).toEqual(['call_e1', 'call_e9'])
	})
})
