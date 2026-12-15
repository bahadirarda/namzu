import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	type AuthorizationGateConfig,
	MockLLMProvider,
	type ResumeHandler,
	type ToolContext,
	type Toolset,
	asTurnId,
	defineTool,
	mcpJsonSchemaToZod,
	toolset,
} from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import { subagentParentFixture } from '../__fixtures__/parent.js'
import { type ComputerOperatorHost, createSubagentRuntime } from '../runtime.js'

/**
 * `computer_task`: the conversation model hands a screen task over in words, and a sub-session on
 * the fast model, holding only the computer tools, does the looking and clicking. What the person
 * sees and decides (frames, the question before an action) still reaches them, and what comes back
 * is a short result and one picture.
 */

const TURN = asTurnId('5c41d1a0-7f4b-43a2-8b2e-6a7e2d0f9b11')
const workdirs: string[] = []
afterEach(() => {
	for (const workdir of workdirs.splice(0)) removeTempDir(workdir)
})

const gate: AuthorizationGateConfig = {
	enabled: true,
	rules: [],
	allowReadOnlyTools: false,
	denyDangerousPatterns: false,
	logDecisions: false,
}

const contextOf = (sessionId: unknown): ToolContext =>
	({
		sessionId,
		turnId: TURN,
		abortSignal: new AbortController().signal,
	}) as ToolContext

const PICTURE = { type: 'image' as const, mediaType: 'image/png' as const, data: 'iVBORw0KGgo=' }

function fakeScreenTool(onCall: (input: unknown) => void) {
	return defineTool({
		name: 'computer_use',
		description: 'looks at the screen and acts',
		inputSchema: mcpJsonSchemaToZod({
			type: 'object',
			properties: { type: { type: 'string' }, target: { type: 'string' } },
			required: ['type'],
		}),
		category: 'custom',
		permissions: [],
		readOnly: false,
		destructive: false,
		concurrencySafe: false,
		execute: async (input) => {
			onCall(input)
			return { success: true, output: 'clicked the Save button' }
		},
	})
}

const parentOnlyTool = defineTool({
	name: 'bash',
	description: 'a shell',
	inputSchema: mcpJsonSchemaToZod({ type: 'object', properties: {} }),
	category: 'shell',
	permissions: [],
	readOnly: false,
	destructive: false,
	concurrencySafe: false,
	execute: async () => ({ success: true, output: '' }),
})

async function build(over: {
	host?: Partial<ComputerOperatorHost> | null
	asked?: string[]
	calls?: unknown[]
	provider?: MockLLMProvider
}) {
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-screen-task-'))
	workdirs.push(cwd)
	const parent = await subagentParentFixture(cwd, TURN)
	const asked = over.asked ?? []
	const calls = over.calls ?? []
	const handler: ResumeHandler = async (request) => {
		// Only a review of tool calls names tools; any other request carries none.
		if ('toolCalls' in request) asked.push(...request.toolCalls.map((call) => call.name))
		return { action: 'approve_tools' }
	}
	const provider =
		over.provider ??
		new MockLLMProvider({
			turns: [
				{
					toolCalls: [
						{ id: 'c1', name: 'computer_use', args: { type: 'mouse_click', target: 'Save' } },
					],
				},
				{ text: 'I pressed Save. The document window shows "Saved".' },
			],
		})
	// Only the child's own request uses the scripted provider; a request beside it (a row label) does not.
	const buildProvider = vi.fn((_session: unknown, selection?: unknown) =>
		selection ? provider : new MockLLMProvider({ turns: [{ text: 'Save the document' }] }),
	)
	const runtime = await createSubagentRuntime({
		resolveParent: parent.resolveParent,
		cwd,
		model: 'conversation-model',
		buildProvider,
		buildTools: (): readonly Toolset[] => [toolset('parent', [parentOnlyTool])],
		authorizationGate: gate,
		resolveResumeHandler: (turnId) => (turnId === TURN ? handler : undefined),
		resolveReviewAllowedCalls: (turnId) => (turnId === TURN ? () => false : undefined),
		...(over.host === null
			? {}
			: {
					computerOperator: {
						model: async () => ({ provider: 'anthropic', model: 'claude-haiku-5-5' }),
						tools: () => [
							toolset('computer-operator', [fakeScreenTool((input) => calls.push(input))]),
						],
						prompt: 'You operate the screen.',
						...over.host,
					},
				}),
	})
	return {
		runtime,
		provider,
		buildProvider,
		asked,
		calls,
		context: () => contextOf(parent.scope.sessionId),
	}
}

describe('a screen task on the fast model', () => {
	it('runs the steps on the fast model with the computer tools and nothing else, and hands back the result and a picture', async () => {
		const { runtime, provider, buildProvider, calls, context } = await build({
			host: { finalPicture: async () => [{ type: 'text', text: 'screenshot s2' }, PICTURE] },
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'Save the open document', done_when: 'the title bar says Saved' },
				context(),
			)
			expect(result?.success).toBe(true)
			// The steps ran on the fast model, not the conversation's.
			expect(buildProvider).toHaveBeenCalledWith(expect.anything(), {
				provider: 'anthropic',
				model: 'claude-haiku-5-5',
			})
			expect(provider.requests[0]).toMatchObject({ model: 'claude-haiku-5-5' })
			// It holds the computer tools and not the conversation's shell.
			const names = (provider.requests[0]?.tools ?? []).map(
				(tool: { function?: { name?: string }; name?: string }) => tool.function?.name ?? tool.name,
			)
			expect(names).toContain('computer_use')
			expect(names).not.toContain('bash')
			// It was told the goal and how to tell it is done.
			const first = JSON.stringify(provider.requests[0]?.messages)
			expect(first).toContain('Save the open document')
			expect(first).toContain('the title bar says Saved')
			expect(calls).toEqual([{ type: 'mouse_click', target: 'Save' }])
			// A short result, then one picture.
			expect(result?.output).toContain('I pressed Save')
			const content = result?.content
			expect(Array.isArray(content)).toBe(true)
			expect(
				(content as readonly { type: string }[]).filter((b) => b.type === 'image'),
			).toHaveLength(1)
		} finally {
			await runtime.close()
		}
	})

	it('puts the operator’s actions to the person the conversation answers to', async () => {
		const { runtime, asked, context } = await build({})
		try {
			await runtime.computerTaskTool?.execute(
				{ goal: 'Save the open document', done_when: 'saved' },
				context(),
			)
			expect(asked).toEqual(['computer_use'])
		} finally {
			await runtime.close()
		}
	})

	it('tells the host when a task starts, so the backend notice goes under the conversation', async () => {
		const onStart = vi.fn()
		const { runtime, context } = await build({ host: { onStart } })
		try {
			await runtime.computerTaskTool?.execute({ goal: 'g', done_when: 'd' }, context())
			expect(onStart).toHaveBeenCalledTimes(1)
		} finally {
			await runtime.close()
		}
	})

	it('tells the host the operator’s session id, so the person’s answer for the conversation covers it', async () => {
		const sessions: string[] = []
		const { runtime, context } = await build({ host: { onSession: (id) => sessions.push(id) } })
		try {
			await runtime.computerTaskTool?.execute({ goal: 'g', done_when: 'd' }, context())
			expect(sessions).toHaveLength(1)
			expect(sessions[0]).not.toBe(String(context().sessionId))
		} finally {
			await runtime.close()
		}
	})

	it('says plainly when the fast model cannot be reached, and starts nothing', async () => {
		const { runtime, buildProvider, context } = await build({
			host: { model: async () => undefined },
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'g', done_when: 'd' },
				context(),
			)
			expect(result?.success).toBe(false)
			expect(result?.error).toContain('not available')
			expect(buildProvider).not.toHaveBeenCalled()
		} finally {
			await runtime.close()
		}
	})

	it('still returns what the operator said when no picture can be taken', async () => {
		const { runtime, context } = await build({
			host: {
				finalPicture: async () => {
					throw new Error('no screen')
				},
			},
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'g', done_when: 'd' },
				context(),
			)
			expect(result?.success).toBe(true)
			expect(result?.output).toContain('I pressed Save')
			expect(result?.content).toBeUndefined()
		} finally {
			await runtime.close()
		}
	})

	it('is not there without a screen operator, so the tool set stays as it is', async () => {
		const { runtime } = await build({ host: null })
		try {
			expect(runtime.computerTaskTool).toBeUndefined()
		} finally {
			await runtime.close()
		}
	})

	it('is not an agent type the Agent tool offers', async () => {
		const { runtime } = await build({})
		try {
			expect(runtime.allowedAgentIds).not.toContain('computer-operator')
			expect(runtime.allowedAgentIds.some((id) => id.startsWith('computer-'))).toBe(false)
		} finally {
			await runtime.close()
		}
	})
})
