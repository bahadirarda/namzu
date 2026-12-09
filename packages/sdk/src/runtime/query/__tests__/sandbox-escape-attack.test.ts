import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider, registerMock } from '../../../provider/index.js'
import { InMemorySessionLog } from '../../../store/session-log/index.js'
import { testToolset } from '../../../test-support/toolset.js'
import { BashTool } from '../../../tools/builtins/bash.js'
import type { ResumeHandler } from '../../../types/hitl/index.js'
import type { SandboxId, SessionId, TenantId } from '../../../types/ids/index.js'
import { type Message, createUserMessage } from '../../../types/message/index.js'
import type { MockTurn } from '../../../types/provider/index.js'
import type { Sandbox, SandboxProvider } from '../../../types/sandbox/index.js'
import type { ProjectId, TopicId } from '../../../types/session/ids.js'
import { generateSessionId } from '../../../utils/id.js'
import { type QueryParams, drainQuery } from '../index.js'
import { type ToolReviewPrompt, createReviewHandler } from '../review-policy.js'

/**
 * Attacks on the two ways a sandboxed command reaches the host: the offer to
 * rerun a failed call outside the sandbox, and `sandbox.excludedCommands`. The
 * offer's wording and its record belong to ONE failed call; a later call that
 * borrows its id must not inherit either.
 */

registerMock()

const dirs: string[] = []

afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

const ids = {
	topicId: '78bd1b88-07a8-43ba-b3c1-cc02468a3781' as TopicId,
	projectId: '38018058-7f48-4a66-8cac-67bc513451f4' as ProjectId,
	tenantId: '56b14123-e653-4cef-ac96-21f2d79d9bbd' as TenantId,
}

function toolTexts(messages: readonly Message[]): string[] {
	return messages
		.filter((m) => m.role === 'tool' && typeof m.content === 'string')
		.map((m) => m.content as string)
}

type FakeResult = {
	exitCode: number
	stdout: string
	stderr: string
	attribution?: { kind: 'network-cut' | 'denial'; message: string }
}

function fakeSandbox(result: FakeResult): Sandbox {
	return {
		id: '51281012-1dd1-444d-98b8-487422669dff' as SandboxId,
		status: 'ready',
		rootDir: '/workspace',
		environment: 'linux-bwrap',
		exec: vi.fn(async () => ({ ...result, timedOut: false })),
		writeFile: vi.fn(async () => {}),
		readFile: vi.fn(async () => Buffer.alloc(0)),
		listFiles: vi.fn(async () => []),
		destroy: vi.fn(async () => {}),
	} as unknown as Sandbox
}

async function runTurns(input: {
	readonly turns: readonly MockTurn[]
	readonly resumeHandler: ResumeHandler
	readonly sandboxResult: FakeResult
	readonly excluded?: readonly string[]
}) {
	const base = await mkdtemp(join(tmpdir(), 'namzu-attack-'))
	dirs.push(base)
	const sandbox = fakeSandbox(input.sandboxResult)
	const tools = testToolset(BashTool)
	const sessionId = generateSessionId()
	const sessionLog = new InMemorySessionLog({ sessionId })
	const result = await drainQuery({
		provider: new MockLLMProvider({ turns: [...input.turns] }),
		toolsets: [tools],
		turnConfig: { model: 'mock', timeoutMs: 20_000, tokenBudget: 200_000, maxIterations: 8 },
		agentId: 'a',
		agentName: 'A',
		messages: [createUserMessage('run it')],
		workingDirectory: base,
		sandboxEscape: 'review',
		...(input.excluded ? { sandboxExcludedCommands: input.excluded } : {}),
		sandboxProvider: {
			id: 'sandbox-test',
			name: 'Sandbox test',
			environment: 'linux-bwrap',
			create: async () => sandbox,
		} satisfies SandboxProvider,
		resumeHandler: input.resumeHandler,
		sessionId: sessionId as SessionId,
		sessionLog,
		...ids,
	} as QueryParams)
	return { text: toolTexts(result.messages).join('\n'), sandbox }
}

const NO_NETWORK: FakeResult = {
	attribution: { kind: 'network-cut', message: 'the sandbox has no network' },
	exitCode: 128,
	stdout: '',
	stderr: 'fatal: unable to access x: Could not resolve host: example.com',
}

describe('the offer to run a failed call outside the sandbox belongs to that call', () => {
	it('is not worded onto a later call that reuses the offer id with another command', async () => {
		const prompt = vi.fn<ToolReviewPrompt>(async () => ({ kind: 'approve' }))
		await runTurns({
			sandboxResult: NO_NETWORK,
			resumeHandler: createReviewHandler({ mode: 'prompt', prompt }),
			turns: [
				{
					toolCalls: [{ id: 'b1', name: 'bash', args: { command: 'printf FIRST' } }],
					finishReason: 'tool_calls',
				},
				{
					toolCalls: [
						{
							id: 'b1-outside',
							name: 'bash',
							args: { command: 'printf OTHER', dangerously_disable_sandbox: true },
						},
					],
					finishReason: 'tool_calls',
				},
				{ text: 'done' },
			],
		})

		const escapes = prompt.mock.calls
			.map((call) => call[0].toolCalls[0])
			.filter((tc) => tc?.escalation?.sandboxEscape === true)
		const other = escapes.find((tc) => JSON.stringify(tc?.input).includes('OTHER'))
		expect(other).toBeDefined()
		expect(other?.escalation).toEqual({ sandboxEscape: true })
	})
})
