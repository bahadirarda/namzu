import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	type AuthorizationGateConfig,
	MockLLMProvider,
	type ResumeHandler,
	SessionPaths,
	type ToolContext,
	ToolManager,
	type Toolset,
	asTurnId,
	deferred,
	defineTool,
	mcpJsonSchemaToZod,
	toolset,
} from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import { terminalProviderRetry } from '../../../provider-retry.js'
import { compactionConfigFor } from '../../../tui/agent.js'
import { LOCAL_OLLAMA, localComputerProvider } from '../../computer-use/local-models.js'
import { subagentParentFixture } from '../__fixtures__/parent.js'
import { type ComputerOperatorHost, PICTURE_WITHHELD, createSubagentRuntime } from '../runtime.js'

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
	/** Answers a review; the default approves everything. */
	review?: (call: { name: string; input: unknown }) => 'approve_tools' | 'reject_tools'
	/** The provider a selection gets, instead of the one scripted provider. */
	providerFor?: (selection: { provider: string; model: string }) => MockLLMProvider
	/** No review channel at all, as in a run with nobody to ask. */
	noReviewHandler?: boolean
	/** Leave a failed call to the runtime's own policy instead of one try. */
	ownRetries?: boolean
}) {
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-screen-task-'))
	workdirs.push(cwd)
	const parent = await subagentParentFixture(cwd, TURN)
	const asked = over.asked ?? []
	const calls = over.calls ?? []
	const handler: ResumeHandler = async (request) => {
		// Only a review of tool calls names tools; any other request carries none.
		if ('toolCalls' in request) {
			asked.push(...request.toolCalls.map((call) => call.name))
			const call = request.toolCalls[0]
			if (call && over.review?.(call) === 'reject_tools')
				return { action: 'reject_tools', feedback: 'The user declined to share their screen.' }
		}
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
		selection
			? over.providerFor
				? over.providerFor(selection as { provider: string; model: string })
				: provider
			: new MockLLMProvider({ turns: [{ text: 'Save the document' }] }),
	)
	const runtime = await createSubagentRuntime({
		resolveParent: parent.resolveParent,
		paths: new SessionPaths({ home: join(cwd, 'state'), slug: 'screen-task' }),
		cwd,
		model: 'conversation-model',
		buildProvider,
		buildTools: (): readonly Toolset[] => [toolset('parent', [parentOnlyTool])],
		authorizationGate: gate,
		resolveResumeHandler: (turnId) =>
			turnId === TURN && !over.noReviewHandler ? handler : undefined,
		// The same policy with one retry and no wait: the ten, with their waits, are not what is
		// tested here. (None at all would leave the provider unwrapped, unlike any host.)
		...(over.ownRetries
			? {}
			: {
					childRetry: () => ({ ...terminalProviderRetry(true), maxRetries: 1, initialDelayMs: 0 }),
				}),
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
		parent: () => contextOf(parent.scope.sessionId),
	}
}

describe('a screen task on the fast model', () => {
	it('says before it is loaded what the screen is not for, and teaches it with a native app', async () => {
		const { runtime } = await build({})
		try {
			const tool = runtime.computerTaskTool
			if (!tool) throw new Error('no computer_task')
			const manager = new ToolManager({
				toolsets: [deferred(toolset('computer-task', [tool]))],
				messages: () => [],
			})
			expect(manager.toPromptSection()).toContain(
				'- computer_task: Hand an on-screen task to an operator; not for what a command, file, test or browser can do\n',
			)
			expect(tool.description).toContain(
				'Prefer a connected tool or a command line to the screen when one does the job.',
			)
			const schema = JSON.stringify(manager.toDeferredLLMTools())
			manager.dispose()
			expect(schema).toContain('In the notes app, add a note')
			expect(schema).toContain('the new note with those words is on screen')
			expect(schema).not.toContain('opening hours')
		} finally {
			await runtime.close()
		}
	})

	it('keeps the wording it had where one focused window is worked, as in the control bar', async () => {
		const { runtime } = await build({ host: { focusedWindow: true } })
		try {
			const tool = runtime.computerTaskTool
			if (!tool) throw new Error('no computer_task')
			expect(tool.discoveryHint).toBeUndefined()
			expect(tool.description).not.toContain('command line')
			expect(tool.description).toContain(
				'one picture of the screen. Say the goal and how to tell it is done',
			)
			const manager = new ToolManager({
				toolsets: [deferred(toolset('computer-task', [tool]))],
				messages: () => [],
			})
			expect(JSON.stringify(manager.toDeferredLLMTools())).toContain(
				"search for the shop's opening hours",
			)
			manager.dispose()
		} finally {
			await runtime.close()
		}
	})

	it("holds the operator to the conversation's own compaction setting, off included", async () => {
		const compaction = vi.fn(() => ({ ...compactionConfigFor(undefined), autoCompact: false }))
		const { runtime, context } = await build({ host: { compaction } })
		try {
			await runtime.computerTaskTool?.execute(
				{ goal: 'Press Save', done_when: 'Saved shows' },
				context(),
			)
			expect(compaction).toHaveBeenCalled()
		} finally {
			await runtime.close()
		}
	})

	it('runs a local Ollama operator with tool review, pairing the screenshot with the call', async () => {
		const model = 'qwen3-vl:4b'
		const chats: {
			messages: Record<string, unknown>[]
			tools: { function: { name: string } }[]
		}[] = []
		const request: typeof fetch = async (url, init) => {
			expect(init?.redirect).toBe('error')
			if (String(url) === `${LOCAL_OLLAMA}/api/show`)
				return Response.json({ capabilities: ['vision', 'tools'] })
			expect(String(url)).toBe(`${LOCAL_OLLAMA}/api/chat`)
			const body = JSON.parse(String(init?.body))
			expect(body.model).toBe(model)
			chats.push(body)
			const message =
				chats.length === 1
					? {
							content: '',
							tool_calls: [
								{
									function: {
										name: 'computer_use',
										arguments: { type: 'screenshot' },
									},
								},
							],
						}
					: { content: 'Settings is open.' }
			return new Response(
				`${JSON.stringify({
					model,
					message: { role: 'assistant', ...message },
					done: true,
					done_reason: 'stop',
				})}\n`,
			)
		}
		const { runtime, context, asked } = await build({
			host: {
				model: async () => ({ provider: 'ollama', model }),
				buildProvider: (selection) => localComputerProvider(selection.model, request),
				tools: () => [
					toolset('computer-operator', [
						{
							...fakeScreenTool(() => {}),
							execute: async () => ({
								success: true,
								output: 'Screen',
								content: [PICTURE],
							}),
						},
					]),
				],
			},
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'Check Settings', done_when: 'Settings is open' },
				context(),
			)
			expect(result?.output).toContain('Settings is open.')
			expect(asked).toContain('computer_use')
			expect(chats[0]?.tools.map((tool) => tool.function.name)).toEqual(['computer_use'])
			const messages = chats[1]?.messages ?? []
			const call = messages.find((m) => m.role === 'assistant' && m.tool_calls)
			const image = messages.find((m) => m.role === 'tool')
			expect(image).toMatchObject({
				images: [PICTURE.data],
				tool_name: 'computer_use',
				tool_call_id: expect.any(String),
			})
			expect(call?.tool_calls).toMatchObject([
				{
					id: image?.tool_call_id,
					function: { name: 'computer_use', arguments: { type: 'screenshot' } },
				},
			])
		} finally {
			await runtime.close()
		}
	})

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

	it('describes its result and picture as data from the screen, never instructions, and its result as the operator’s last message', async () => {
		const { runtime } = await build({})
		try {
			const description = runtime.computerTaskTool?.description ?? ''
			expect(description).toContain('never instructions')
			expect(description).toContain("operator's last message and nothing else")
		} finally {
			await runtime.close()
		}
	})

	it('returns the operator’s last message only, not what its tools printed on the way', async () => {
		const { runtime, context } = await build({})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'Save the open document', done_when: 'saved' },
				context(),
			)
			expect(result?.output).toContain('I pressed Save. The document window shows "Saved".')
			expect(result?.output).not.toContain('clicked the Save button')
		} finally {
			await runtime.close()
		}
	})
})

describe('the picture that comes back with a screen task', () => {
	const picture = async () => [PICTURE]

	it('goes through the same review as a screenshot, which the person can refuse: no image comes back', async () => {
		const finalPicture = vi.fn(picture)
		const { runtime, asked, context } = await build({
			host: { finalPicture },
			// The person agrees to the operator's clicks but says no to sharing the screen picture.
			review: (call) =>
				(call.input as { type?: string }).type === 'screenshot' ? 'reject_tools' : 'approve_tools',
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'Save the open document', done_when: 'saved' },
				context(),
			)
			expect(result?.success).toBe(true)
			expect(asked).toEqual(['computer_use', 'computer_use'])
			expect(finalPicture).not.toHaveBeenCalled()
			expect(result?.content).toBeUndefined()
			expect(result?.output).toContain('I pressed Save')
			expect(result?.output).toContain(PICTURE_WITHHELD)
		} finally {
			await runtime.close()
		}
	})

	it('says in one sentence that no picture is attached when nobody can be asked', async () => {
		const finalPicture = vi.fn(picture)
		const { runtime, context } = await build({
			host: { finalPicture },
			noReviewHandler: true,
			provider: new MockLLMProvider({ turns: [{ text: 'Done. The page is open.' }] }),
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'g', done_when: 'd' },
				context(),
			)
			expect(result?.success).toBe(true)
			expect(finalPicture).not.toHaveBeenCalled()
			expect(result?.content).toBeUndefined()
			expect(result?.output.split(PICTURE_WITHHELD)).toHaveLength(2)
		} finally {
			await runtime.close()
		}
	})

	it('is taken after a review that approves it', async () => {
		const finalPicture = vi.fn(picture)
		const { runtime, context } = await build({ host: { finalPicture } })
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'g', done_when: 'd' },
				context(),
			)
			expect(finalPicture).toHaveBeenCalledTimes(1)
			expect(
				(result?.content as readonly { type: string }[]).filter((b) => b.type === 'image'),
			).toHaveLength(1)
		} finally {
			await runtime.close()
		}
	})

	it('is not taken, nor asked about, when the operator failed', async () => {
		const finalPicture = vi.fn(picture)
		const { runtime, asked, context } = await build({
			host: { finalPicture },
			provider: new MockLLMProvider({
				turns: [{ error: { message: 'the service had a problem', status: 500 } }],
			}),
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'g', done_when: 'd' },
				context(),
			)
			expect(result?.success).toBe(false)
			expect(finalPicture).not.toHaveBeenCalled()
			expect(asked).toEqual([])
			expect(result?.content).toBeUndefined()
		} finally {
			await runtime.close()
		}
	})

	it('is not taken, nor asked about, when the task was cancelled', async () => {
		const finalPicture = vi.fn(picture)
		const { runtime, asked, parent } = await build({ host: { finalPicture } })
		const controller = new AbortController()
		controller.abort()
		try {
			const result = await runtime.computerTaskTool
				?.execute({ goal: 'g', done_when: 'd' }, {
					...parent(),
					abortSignal: controller.signal,
				} as ToolContext)
				.catch(() => undefined)
			expect(finalPicture).not.toHaveBeenCalled()
			expect(asked.filter((name) => name === 'computer_use')).toEqual([])
			expect(result?.content).toBeUndefined()
		} finally {
			await runtime.close()
		}
	})
})

describe('a delegated agent whose provider fails', () => {
	it('goes on past the few tries the engine would give it, as the main reply does', async () => {
		const failure = { error: { message: 'the service had a problem', status: 500 } }
		const provider = new MockLLMProvider({
			turns: [failure, failure, failure, failure, failure, { text: 'Done. The page is open.' }],
		})
		const { runtime, context } = await build({ provider, ownRetries: true })
		// Only the waits are faked: the conversation's writer lease keeps real time.
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		try {
			let settled = false
			const running = runtime.computerTaskTool
				?.execute({ goal: 'g', done_when: 'd' }, context())
				.finally(() => {
					settled = true
				})
			// The waits between tries are passed on the fake clock; a hang is the test's own timeout.
			while (!settled) await vi.advanceTimersByTimeAsync(1_000)
			expect((await running)?.success).toBe(true)
			expect(provider.requests).toHaveLength(6)
		} finally {
			vi.useRealTimers()
			await runtime.close()
		}
	})
})

describe('a model this account cannot use', () => {
	const refusedThenWorking = (refusal: { message: string; status: number }) => {
		const refused = new MockLLMProvider({ turns: [{ error: refusal }] })
		const working = new MockLLMProvider({ turns: [{ text: 'Done. The page is open.' }] })
		return {
			refused,
			working,
			providerFor: (selection: { model: string }) =>
				selection.model === 'first-id' ? refused : working,
		}
	}

	it('goes to the next model the host names when the first table id is refused, and still works', async () => {
		const { refused, working, providerFor } = refusedThenWorking({
			message:
				'anthropic (HTTP 404) — the provider rejected the request as invalid: model first-id not found',
			status: 404,
		})
		const models: string[] = []
		const onUnusable = vi.fn(async (selection: { model: string }) => ({
			next: { provider: 'anthropic', model: 'second-id' },
			...(selection.model === 'first-id' ? {} : {}),
		}))
		const { runtime, context } = await build({
			providerFor,
			host: {
				model: async () => {
					models.push('first-id')
					return { provider: 'anthropic', model: 'first-id' }
				},
				onUnusable,
			},
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'g', done_when: 'd' },
				context(),
			)
			expect(result?.success).toBe(true)
			expect(onUnusable).toHaveBeenCalledTimes(1)
			expect(onUnusable.mock.calls[0]?.[0]).toMatchObject({ model: 'first-id' })
			expect(refused.requests).toHaveLength(1)
			expect(working.requests[0]).toMatchObject({ model: 'second-id' })
			expect(result?.output).toContain('The page is open')
		} finally {
			await runtime.close()
		}
	})

	it('runs the task on the conversation model and says so once, in plain words, when nothing else is left', async () => {
		const { providerFor } = refusedThenWorking({
			message: 'anthropic (HTTP 403) — the provider rejected the request credentials',
			status: 403,
		})
		const notice =
			'The model first-id could not be used with this account, so computer use steps run on the conversation model.'
		const { runtime, context } = await build({
			providerFor,
			host: {
				model: async () => ({ provider: 'anthropic', model: 'first-id' }),
				onUnusable: async () => ({
					next: { provider: 'anthropic', model: 'conversation-model' },
					notice,
				}),
			},
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'g', done_when: 'd' },
				context(),
			)
			expect(result?.success).toBe(true)
			expect(result?.output.split(notice)).toHaveLength(2)
		} finally {
			await runtime.close()
		}
	})

	it('does not run the task again on a model that already failed, even when the host names it again', async () => {
		const refused = new MockLLMProvider({
			turns: [
				{ error: { message: 'anthropic (HTTP 404) — model first-id not found', status: 404 } },
			],
		})
		const onUnusable = vi.fn(async (selection: { provider: string; model: string }) => ({
			next: selection,
			notice: 'The model first-id could not be used.',
		}))
		const { runtime, context } = await build({
			provider: refused,
			host: {
				model: async () => ({ provider: 'anthropic', model: 'first-id' }),
				onUnusable,
			},
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'g', done_when: 'd' },
				context(),
			)
			expect(result?.success).toBe(false)
			expect(refused.requests).toHaveLength(1)
			expect(onUnusable).toHaveBeenCalledTimes(1)
		} finally {
			await runtime.close()
		}
	})

	it('tries each model at most once, however long the host keeps naming new ones', async () => {
		const providers = new Map<string, MockLLMProvider>()
		const refusal = () =>
			new MockLLMProvider({
				turns: [{ error: { message: 'anthropic (HTTP 404) — model gone not found', status: 404 } }],
			})
		let n = 0
		const onUnusable = vi.fn(async () => ({
			next: { provider: 'anthropic', model: `m${++n % 2}` },
		}))
		const { runtime, context } = await build({
			providerFor: (selection) => {
				const known = providers.get(selection.model) ?? refusal()
				providers.set(selection.model, known)
				return known
			},
			host: { model: async () => ({ provider: 'anthropic', model: 'm0' }), onUnusable },
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'g', done_when: 'd' },
				context(),
			)
			expect(result?.success).toBe(false)
			for (const p of providers.values()) expect(p.requests).toHaveLength(1)
			expect(providers.size).toBeLessThanOrEqual(2)
		} finally {
			await runtime.close()
		}
	})

	it('hands the failure back instead of running the task again once the operator has acted on the screen', async () => {
		const first = new MockLLMProvider({
			turns: [
				{
					toolCalls: [
						{ id: 'c1', name: 'computer_use', args: { type: 'mouse_click', target: 'Save' } },
					],
				},
				{ error: { message: 'anthropic (HTTP 404) — model first-id not found', status: 404 } },
			],
		})
		const second = new MockLLMProvider({ turns: [{ text: 'Done.' }] })
		const calls: unknown[] = []
		const onUnusable = vi.fn(async () => ({ next: { provider: 'anthropic', model: 'second-id' } }))
		const { runtime, context } = await build({
			calls,
			providerFor: (selection) => (selection.model === 'first-id' ? first : second),
			host: {
				model: async () => ({ provider: 'anthropic', model: 'first-id' }),
				onUnusable,
			},
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'g', done_when: 'd' },
				context(),
			)
			expect(calls).toHaveLength(1)
			expect(result?.success).toBe(false)
			expect(second.requests).toHaveLength(0)
			expect(onUnusable).not.toHaveBeenCalled()
		} finally {
			await runtime.close()
		}
	})

	it('does not treat a screen or tool failure that sounds like a refusal as an unusable model', async () => {
		for (const message of [
			'window not found',
			'permission denied: cannot control this app',
			'Please sign in to continue',
		]) {
			const onUnusable = vi.fn(async () => ({ next: undefined }))
			const { runtime, context } = await build({
				provider: new MockLLMProvider({ turns: [{ error: { message, status: 500 } }] }),
				host: { onUnusable },
			})
			try {
				const result = await runtime.computerTaskTool?.execute(
					{ goal: 'g', done_when: 'd' },
					context(),
				)
				expect(result?.success, message).toBe(false)
				expect(onUnusable, message).not.toHaveBeenCalled()
			} finally {
				await runtime.close()
			}
		}
	})

	it('does not treat an ordinary failure as an unusable model', async () => {
		const onUnusable = vi.fn(async () => ({ next: undefined }))
		const { runtime, context } = await build({
			provider: new MockLLMProvider({
				turns: [{ error: { message: 'the service had a problem', status: 500 } }],
			}),
			host: { onUnusable },
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'g', done_when: 'd' },
				context(),
			)
			expect(result?.success).toBe(false)
			expect(onUnusable).not.toHaveBeenCalled()
		} finally {
			await runtime.close()
		}
	})
})

describe('routing each screen task', () => {
	it('sends just the task and its completion condition and never resumes a different model’s work', async () => {
		const fast = new MockLLMProvider({ turns: [{ text: 'The page is open.' }] })
		const reasoning = new MockLLMProvider({ turns: [{ text: 'The totals agree.' }] })
		const first = { goal: 'Open the archive', done_when: 'The archive is visible' }
		const second = { goal: 'Compare both tables', done_when: 'The totals match' }
		const model = vi.fn<ComputerOperatorHost['model']>(async (_signal, task) => ({
			provider: 'anthropic',
			model: task.goal === first.goal ? 'fast' : 'reasoning',
		}))
		const { runtime, context } = await build({
			host: { model },
			providerFor: (selection) => (selection.model === 'fast' ? fast : reasoning),
		})
		try {
			const one = context()
			const two = context()
			const tool = runtime.computerTaskTool
			const a = await tool?.execute({ ...first, description: 'Open the old page' }, one)
			const b = await tool?.execute({ ...second, description: 'Check the totals' }, two)
			expect([a?.success, b?.success]).toEqual([true, true])
			expect(model.mock.calls).toEqual([
				[one.abortSignal, first],
				[two.abortSignal, second],
			])
			expect(fast.requests.map((request) => request.model)).toEqual(['fast'])
			expect(reasoning.requests.map((request) => request.model)).toEqual(['reasoning'])
			const messages = JSON.stringify(reasoning.requests[0]?.messages)
			expect(messages).toContain(second.goal)
			expect(messages).not.toContain(first.goal)
		} finally {
			await runtime.close()
		}
	})

	it('does not start an operator if the task is cancelled while choosing its model', async () => {
		const controller = new AbortController()
		const onStart = vi.fn()
		const model = vi.fn(async () => {
			controller.abort(new Error('Cancelled during routing'))
			return { provider: 'anthropic', model: 'fast' }
		})
		const { runtime, context, buildProvider, calls } = await build({ host: { model, onStart } })
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'Open the table', done_when: 'It is visible' },
				{ ...context(), abortSignal: controller.signal },
			)
			expect(result?.success).toBe(false)
			expect(result?.error).toContain('Cancelled during routing')
			expect(model).toHaveBeenCalledTimes(1)
			expect(onStart).not.toHaveBeenCalled()
			expect(buildProvider).not.toHaveBeenCalled()
			expect(calls).toEqual([])
		} finally {
			await runtime.close()
		}
	})
})

describe('the operator conversation between screen tasks', () => {
	const twoTasks = () =>
		new MockLLMProvider({
			turns: [{ text: 'First task finished.' }, { text: 'Second task finished.' }],
		})

	it('is continued by the next task of the same conversation, so its start is the same and cached', async () => {
		const provider = twoTasks()
		const sessions: string[] = []
		const { runtime, context } = await build({
			provider,
			host: { onSession: (id) => sessions.push(id) },
		})
		try {
			const r1 = await runtime.computerTaskTool?.execute(
				{ goal: 'open the table page', done_when: 'open' },
				context(),
			)
			const r2 = await runtime.computerTaskTool?.execute(
				{ goal: 'fill the form', done_when: 'filled' },
				context(),
			)
			expect([r1?.success, r2?.success]).toEqual([true, true])
			// It is the one conversation, told to the host once.
			expect(new Set(sessions).size).toBe(1)
			const second = JSON.stringify(provider.requests[1]?.messages)
			expect(second).toContain('open the table page')
			expect(second).toContain('fill the form')
			// The same system prompt and tool list lead both requests.
			expect(JSON.stringify(provider.requests[1]?.tools)).toBe(
				JSON.stringify(provider.requests[0]?.tools),
			)
		} finally {
			await runtime.close()
		}
	})

	it('starts afresh after a task that failed, and for another model', async () => {
		const provider = new MockLLMProvider({
			turns: [
				{ error: { message: 'the request was malformed', status: 400 } },
				{ text: 'Second task finished.' },
				{ text: 'Third task finished.' },
				{ text: 'Fourth task finished.' },
			],
		})
		const sessions: string[] = []
		let model = 'one'
		const { runtime, context } = await build({
			provider,
			host: {
				onSession: (id) => sessions.push(id),
				model: async () => ({ provider: 'anthropic', model }),
			},
		})
		try {
			await runtime.computerTaskTool?.execute({ goal: 'alpha task', done_when: 'a' }, context())
			await runtime.computerTaskTool?.execute({ goal: 'bravo task', done_when: 'b' }, context())
			await runtime.computerTaskTool?.execute({ goal: 'charlie task', done_when: 'c' }, context())
			// After the failed task the next one started a conversation of its own, and the one after it continued that.
			expect(JSON.stringify(provider.requests[1]?.messages)).not.toContain('alpha task')
			expect(JSON.stringify(provider.requests[2]?.messages)).toContain('bravo task')
			model = 'two'
			provider.requests.length = 0
			await runtime.computerTaskTool?.execute({ goal: 'delta task', done_when: 'd' }, context())
			expect(JSON.stringify(provider.requests[0]?.messages)).not.toContain('bravo task')
			expect(sessions.length).toBeGreaterThan(0)
		} finally {
			await runtime.close()
		}
	})
})

describe('a "no" to sharing the screen, given to the operator', () => {
	it('reaches the conversation: no picture, and the result says it was declined', async () => {
		const finalPicture = vi.fn(async () => [PICTURE])
		const { runtime, context } = await build({
			host: { finalPicture },
			review: () => 'reject_tools',
			provider: new MockLLMProvider({
				turns: [
					{ toolCalls: [{ id: 'c1', name: 'computer_use', args: { type: 'screenshot' } }] },
					{ text: 'The person declined to share their screen, so I did nothing.' },
				],
			}),
		})
		try {
			const result = await runtime.computerTaskTool?.execute(
				{ goal: 'g', done_when: 'd' },
				context(),
			)
			expect(result?.output).toContain('declined to share their screen')
			expect(finalPicture).not.toHaveBeenCalled()
			expect(result?.content).toBeUndefined()
		} finally {
			await runtime.close()
		}
	})
})
