/**
 * What a turn carries for a question that does not wait and for a command's password. `query` is
 * stubbed to keep its params; the session, the providers and the toolsets are the real ones.
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ASK_USER_QUESTION_ASYNC_TOOL_NAME, type LLMProvider, ToolManager } from '@namzu/sdk'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import type { DetectedProvider, Preferences } from '../../integrations/providers/index.js'
import type { SendOptions } from '../agent.js'

interface Seen {
	provider: LLMProvider
	toolsets: ConstructorParameters<typeof ToolManager>[0]['toolsets']
	fallbackProviders?: readonly { provider: LLMProvider; model?: string }[]
	turnConfig: { env?: Record<string, string> }
}
const queryCalls: Seen[] = []

vi.mock('@namzu/sdk', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@namzu/sdk')>()
	return {
		...actual,
		query: (params: Seen) => {
			queryCalls.push(params)
			return (async function* () {})()
		},
	}
})

vi.mock('../../integrations/subagents/runtime.js', () => ({
	createSubagentRuntime: async () => ({
		gatewayForTurn: async () => ({}) as never,
		completionInboxForTurn: async () => new (await import('@namzu/sdk')).CompletionInbox(),
		releaseTurn: async () => {},
		liveChildSessionIds: () => new Set<string>(),
		agentTool: {
			name: 'Agent',
			description: 'stub',
			inputSchema: { type: 'object', properties: {} },
			execute: async () => ({ success: true, output: '' }),
		},
		waitForTaskTool: {
			name: 'wait_for_task',
			description: 'stub',
			inputSchema: { type: 'object', properties: {} },
			execute: async () => ({ success: true, output: '' }),
		},
		allowedAgentIds: [],
	}),
}))

let workDir: string

beforeEach(() => {
	queryCalls.length = 0
	workDir = mkdtempSync(join(tmpdir(), 'namzu-aside-turn-'))
})

afterEach(() => {
	removeTempDir(workDir)
	vi.unstubAllGlobals()
})

function detected(): DetectedProvider[] {
	return (['openai', 'anthropic'] as const).map(
		(id) =>
			({
				entry: {
					id,
					label: id,
					defaultModel: id === 'anthropic' ? 'claude-sonnet-4-5' : 'gpt-4o',
					requiresApiKey: true,
					envVars: [id === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY'],
				},
				source: 'env',
				apiKey: `not-a-real-${id}-key`,
				alternatives: [],
			}) as unknown as DetectedProvider,
	)
}

async function turn(model: string, opts: SendOptions = {}): Promise<Seen> {
	const { createAgentSession } = await import('../agent.js')
	const session = await createAgentSession(
		{
			version: 3,
			providers: [
				{ id: 'openai', model },
				{ id: 'anthropic', model: 'claude-opus-4-7' },
			],
		} as Preferences,
		detected(),
		{ cwd: workDir, asideQuestions: true, secretPrompts: true },
	)
	expect(session.hasProvider).toBe(true)
	for await (const _ of session.send([], opts)) {
		// drain
	}
	await session.close()
	return queryCalls.at(-1) as Seen
}

const offered = (seen: Seen) =>
	new ToolManager({ toolsets: seen.toolsets, messages: () => [] })
		.listNames()
		.includes(ASK_USER_QUESTION_ASYNC_TOOL_NAME)

describe('the question that does not wait, per turn', () => {
	it('is offered to a model that takes it, only where its questions can be shown', async () => {
		const onAsyncQuestions = () => {}
		expect(offered(await turn('gpt-6', { onAsyncQuestions }))).toBe(true)
		expect(offered(await turn('gpt-6'))).toBe(false)
		expect(offered(await turn('gpt-4o', { onAsyncQuestions }))).toBe(false)
	})

	it('is taken from the request of a fallback that does not take it', async () => {
		const bodies: string[] = []
		vi.stubGlobal('fetch', async (_url: unknown, init?: { body?: unknown }) => {
			bodies.push(String(init?.body ?? ''))
			return new Response('{"error":{"type":"invalid_request_error","message":"no"}}', {
				status: 400,
				headers: { 'content-type': 'application/json' },
			})
		})
		const seen = await turn('gpt-6', { onAsyncQuestions: () => {} })
		const fallback = seen.fallbackProviders?.[0]
		const tools = [ASK_USER_QUESTION_ASYNC_TOOL_NAME, 'another_tool'].map((name) => ({
			type: 'function' as const,
			function: { name, description: 'x', parameters: { type: 'object', properties: {} } },
		}))
		const request = async () => {
			for await (const _ of (fallback?.provider as LLMProvider).chatStream({
				model: fallback?.model as string,
				messages: [{ role: 'user', content: 'hello' }],
				tools,
			} as never)) {
				// drain
			}
		}
		// The stubbed service refuses every request; what was sent to it is what is read.
		await expect(request()).rejects.toThrow()
		expect(bodies.length).toBeGreaterThan(0)
		expect(bodies.join('\n')).toContain('another_tool')
		expect(bodies.join('\n')).not.toContain(ASK_USER_QUESTION_ASYNC_TOOL_NAME)
	})
})

describe('a password prompt, per turn', () => {
	it.skipIf(process.platform === 'win32')(
		'gives commands the helper only on a turn that has somebody to ask',
		async () => {
			const without = await turn('gpt-4o')
			expect(without.turnConfig.env?.SSH_ASKPASS).toBe(undefined)
			const attended = await turn('gpt-4o', { onSecret: async () => undefined })
			// A helper of the person's own, set around this test run, is left alone.
			if (!process.env.SSH_ASKPASS) expect(attended.turnConfig.env?.SSH_ASKPASS).toBeTruthy()
			if (!process.env.SUDO_ASKPASS) expect(attended.turnConfig.env?.SUDO_ASKPASS).toBeTruthy()
		},
	)
})
