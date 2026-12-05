import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider, registerMock } from '../../../provider/index.js'
import { InMemorySessionLog } from '../../../store/session-log/index.js'
import { testToolset } from '../../../test-support/toolset.js'
import { forgetCarriedDirectories } from '../../../tools/builtins/bash-cwd.js'
import { BashTool } from '../../../tools/builtins/bash.js'
import type { AuthorizationRule } from '../../../types/authorization/index.js'
import type { TenantId } from '../../../types/ids/index.js'
import { createUserMessage } from '../../../types/message/index.js'
import type { MockTurn } from '../../../types/provider/index.js'
import type { ProjectId, TopicId } from '../../../types/session/ids.js'
import type { ToolDefinition } from '../../../types/tool/index.js'
import { generateSessionId } from '../../../utils/id.js'
import { type QueryParams, drainQuery } from '../index.js'
import { type ReviewMode, type ToolReviewPrompt, createReviewHandler } from '../review-policy.js'

/**
 * A `review` rule the host supplied as a default (`fallback: true`) is an ordinary
 * question: every mode asks it as before, and bypass answers it. The same rule
 * written by the person (no `fallback`) is an ask rule, which bypass keeps.
 * Run through `query()`, so the gate, the kernel's marks and the policy all take part.
 */

registerMock()

const dirs: string[] = []

afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
	forgetCarriedDirectories()
})

const ids = {
	topicId: '78bd1b88-07a8-43ba-b3c1-cc02468a3781' as TopicId,
	projectId: '38018058-7f48-4a66-8cac-67bc513451f4' as ProjectId,
	tenantId: '56b14123-e653-4cef-ac96-21f2d79d9bbd' as TenantId,
}

async function run(input: {
	readonly mode: ReviewMode
	readonly fallback: boolean
	readonly prompt: ToolReviewPrompt
}) {
	const cwd = await mkdtemp(join(tmpdir(), 'namzu-default-ask-'))
	dirs.push(cwd)
	const ran: string[] = []
	const shell = {
		...BashTool,
		execute: async (toolInput: { command: string }) => {
			ran.push(toolInput.command)
			return { success: true, output: 'ran' }
		},
	} as unknown as ToolDefinition
	const rule: AuthorizationRule = {
		type: 'argument_pattern',
		toolNames: ['bash'],
		argument: 'command',
		pattern: '^echo',
		decision: 'review',
		...(input.fallback ? { fallback: true } : {}),
	}
	const call: MockTurn = {
		toolCalls: [{ id: 'c1', name: 'bash', args: { command: 'echo hi' } }],
		finishReason: 'tool_calls',
	}
	const sessionId = generateSessionId()
	await drainQuery({
		provider: new MockLLMProvider({ turns: [call, { text: 'done' }] }),
		toolsets: [testToolset(shell)],
		turnConfig: { model: 'mock', timeoutMs: 20_000, tokenBudget: 200_000, maxIterations: 4 },
		agentId: 'a',
		agentName: 'A',
		messages: [createUserMessage('do it')],
		workingDirectory: cwd,
		authorizationGate: {
			enabled: true,
			allowReadOnlyTools: false,
			denyDangerousPatterns: false,
			logDecisions: false,
			rules: [rule],
		},
		approvalPolicyName: input.mode,
		resumeHandler: createReviewHandler({ mode: input.mode, prompt: input.prompt }),
		sessionId,
		sessionLog: new InMemorySessionLog({ sessionId }),
		...ids,
	} as QueryParams)
	return { ran }
}

const reject = () => vi.fn<ToolReviewPrompt>(async () => ({ kind: 'reject' }))

describe('a question the host supplied as a default', () => {
	it('is answered by bypass, and asked in prompt', async () => {
		const bypass = reject()
		expect((await run({ mode: 'bypass', fallback: true, prompt: bypass })).ran).toEqual(['echo hi'])
		expect(bypass).not.toHaveBeenCalled()

		const prompt = reject()
		expect((await run({ mode: 'prompt', fallback: true, prompt })).ran).toEqual([])
		expect(prompt).toHaveBeenCalledTimes(1)
	})

	it('is an ask rule when the person wrote it, which bypass keeps asking', async () => {
		const bypass = reject()
		expect((await run({ mode: 'bypass', fallback: false, prompt: bypass })).ran).toEqual([])
		expect(bypass).toHaveBeenCalledTimes(1)
	})
})
