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
 * Two ways a sandboxed command ends up on the host, neither of them unasked:
 *
 * - its line is covered by `sandbox.excludedCommands`;
 * - it failed inside the sandbox for a sandbox reason and the turn offers to
 *   run that same call outside it.
 *
 * Both go through the review an explicit request to leave the sandbox gets.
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

async function run(input: {
	readonly args: Record<string, unknown>
	readonly resumeHandler: ResumeHandler
	readonly sandboxResult?: FakeResult
	readonly sandboxEscape?: 'refuse' | 'review'
	readonly excluded?: readonly string[]
}) {
	const base = await mkdtemp(join(tmpdir(), 'namzu-excluded-'))
	dirs.push(base)
	const sandbox = fakeSandbox(
		input.sandboxResult ?? { exitCode: 0, stdout: 'SANDBOX_RAN', stderr: '' },
	)
	const tools = testToolset(BashTool)
	const call: MockTurn = {
		toolCalls: [{ id: 'b1', name: 'bash', args: input.args }],
		finishReason: 'tool_calls',
	}
	const sessionId = generateSessionId()
	const sessionLog = new InMemorySessionLog({ sessionId })
	const result = await drainQuery({
		provider: new MockLLMProvider({ turns: [call, { text: 'done' }] }),
		toolsets: [tools],
		turnConfig: { model: 'mock', timeoutMs: 20_000, tokenBudget: 200_000, maxIterations: 4 },
		agentId: 'a',
		agentName: 'A',
		messages: [createUserMessage('run it')],
		workingDirectory: base,
		sandboxEscape: input.sandboxEscape ?? 'review',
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
	const said = result.messages
		.filter((m) => m.role === 'user' && typeof m.content === 'string')
		.map((m) => m.content as string)
	return {
		text: [...toolTexts(result.messages), ...said].join('\n'),
		toolResults: toolTexts(result.messages),
		sandbox,
	}
}

const NO_NETWORK: FakeResult = {
	attribution: { kind: 'network-cut', message: 'the sandbox has no network' },
	exitCode: 128,
	stdout: '',
	stderr: 'fatal: unable to access x: Could not resolve host: example.com',
}

describe('a command named in sandbox.excludedCommands', () => {
	it('is asked about as a run outside the sandbox, and runs on the host only after a yes', async () => {
		const prompt = vi.fn<ToolReviewPrompt>(async () => ({ kind: 'approve' }))
		const { text, sandbox } = await run({
			args: { command: 'printf HOST_RAN' },
			excluded: ['printf'],
			resumeHandler: createReviewHandler({ mode: 'prompt', prompt }),
		})

		expect(prompt).toHaveBeenCalledTimes(1)
		expect(prompt.mock.calls[0]?.[0].toolCalls[0]?.escalation).toEqual({ sandboxEscape: true })
		expect(text).toContain('HOST_RAN')
		expect(sandbox.exec).not.toHaveBeenCalled()
	})

	it('does not run when the person says no', async () => {
		const prompt = vi.fn<ToolReviewPrompt>(async () => ({ kind: 'reject', feedback: 'no' }))
		const { text, sandbox } = await run({
			args: { command: 'printf HOST_RAN' },
			excluded: ['printf'],
			resumeHandler: createReviewHandler({ mode: 'prompt', prompt }),
		})

		expect(text).not.toContain('HOST_RAN')
		expect(sandbox.exec).not.toHaveBeenCalled()
	})

	it('is never run unasked in auto mode with nobody to ask', async () => {
		const { text, sandbox } = await run({
			args: { command: 'printf HOST_RAN' },
			excluded: ['printf'],
			resumeHandler: createReviewHandler({ mode: 'auto' }),
		})

		expect(text).not.toContain('HOST_RAN')
		expect(sandbox.exec).not.toHaveBeenCalled()
	})

	it('stays in the sandbox when the line is not wholly covered', async () => {
		const prompt = vi.fn<ToolReviewPrompt>(async () => ({ kind: 'approve' }))
		const { text, sandbox } = await run({
			args: { command: 'printf HOST_RAN; true' },
			excluded: ['printf'],
			resumeHandler: createReviewHandler({ mode: 'prompt', prompt }),
		})

		expect(text).toContain('SANDBOX_RAN')
		expect(text).not.toContain('HOST_RAN')
		expect(sandbox.exec).toHaveBeenCalledTimes(1)
	})

	it('does nothing on a turn that refuses escapes', async () => {
		const prompt = vi.fn<ToolReviewPrompt>(async () => ({ kind: 'approve' }))
		const { text, sandbox } = await run({
			args: { command: 'printf HOST_RAN' },
			excluded: ['printf'],
			sandboxEscape: 'refuse',
			resumeHandler: createReviewHandler({ mode: 'prompt', prompt }),
		})

		expect(text).toContain('SANDBOX_RAN')
		expect(sandbox.exec).toHaveBeenCalledTimes(1)
	})
})

describe('a call that failed inside the sandbox for a sandbox reason', () => {
	it('is offered again outside it, the same call, and its result replaces the failure after a yes', async () => {
		const prompt = vi.fn<ToolReviewPrompt>(async () => ({ kind: 'approve' }))
		const { text, toolResults, sandbox } = await run({
			args: { command: 'printf HOST_RAN' },
			sandboxResult: NO_NETWORK,
			resumeHandler: createReviewHandler({ mode: 'prompt', prompt }),
		})

		expect(sandbox.exec).toHaveBeenCalledTimes(1)
		expect(prompt).toHaveBeenCalledTimes(2)
		expect(prompt.mock.calls[0]?.[0].toolCalls[0]?.escalation).toBeUndefined()
		const asked = prompt.mock.calls[1]?.[0].toolCalls[0]
		expect(asked?.escalation).toEqual({ sandboxEscape: true, afterSandboxFailure: 'network-cut' })
		expect(asked?.input).toMatchObject({ command: 'printf HOST_RAN' })
		expect(text).toContain('Could not resolve host')
		expect(text).toContain('HOST_RAN')
		expect(toolResults).toHaveLength(1)
	})

	it('keeps the failure when the person says no, and runs nothing on the host', async () => {
		const prompt = vi.fn<ToolReviewPrompt>(async (request) =>
			request.toolCalls[0]?.escalation?.sandboxEscape === true
				? { kind: 'reject', feedback: 'no' }
				: { kind: 'approve' },
		)
		const { text } = await run({
			args: { command: 'printf HOST_RAN' },
			sandboxResult: NO_NETWORK,
			resumeHandler: createReviewHandler({ mode: 'prompt', prompt }),
		})

		expect(prompt).toHaveBeenCalledTimes(2)
		expect(text).toContain('Could not resolve host')
		expect(text).not.toContain('HOST_RAN')
	})

	it('is never run unasked in auto mode with nobody to ask', async () => {
		const { text } = await run({
			args: { command: 'printf HOST_RAN' },
			sandboxResult: NO_NETWORK,
			resumeHandler: createReviewHandler({ mode: 'auto' }),
		})

		expect(text).toContain('Could not resolve host')
		expect(text).not.toContain('HOST_RAN')
	})

	it('is not offered when the failure was not the sandbox', async () => {
		const prompt = vi.fn<ToolReviewPrompt>(async () => ({ kind: 'approve' }))
		await run({
			args: { command: 'printf x' },
			sandboxResult: { exitCode: 2, stdout: '', stderr: 'no such file' },
			resumeHandler: createReviewHandler({ mode: 'prompt', prompt }),
		})

		expect(prompt).toHaveBeenCalledTimes(1)
	})

	it('is not offered on a turn that refuses escapes', async () => {
		const prompt = vi.fn<ToolReviewPrompt>(async () => ({ kind: 'approve' }))
		const { text } = await run({
			args: { command: 'printf HOST_RAN' },
			sandboxResult: NO_NETWORK,
			sandboxEscape: 'refuse',
			resumeHandler: createReviewHandler({ mode: 'prompt', prompt }),
		})

		expect(prompt).toHaveBeenCalledTimes(1)
		expect(text).not.toContain('HOST_RAN')
	})

	it('is not offered twice for a call that already asked to leave the sandbox', async () => {
		const prompt = vi.fn<ToolReviewPrompt>(async () => ({ kind: 'approve' }))
		await run({
			args: { command: 'printf HOST_RAN', dangerously_disable_sandbox: true },
			sandboxResult: NO_NETWORK,
			resumeHandler: createReviewHandler({ mode: 'prompt', prompt }),
		})

		expect(prompt).toHaveBeenCalledTimes(1)
	})
})
