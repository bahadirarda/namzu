import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	type ChatCompletionParams,
	type LLMProvider,
	type Message,
	MockLLMProvider,
	SessionPaths,
	asTaskId,
	asTenantId,
	drainQuery,
	generateSessionId,
} from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { openSessionScope, openSessions } from '../../integrations/sessions/store.js'
import { subagentParentFixture } from '../../integrations/subagents/__fixtures__/parent.js'
import { createSubagentRuntime } from '../../integrations/subagents/runtime.js'
import { testToolset } from '../../test-support/toolset.js'
import type { AgentEvent, AgentSession, SendOptions } from '../../tui/agent.js'
import { withCliHarnesses } from '../acp-harness.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

function deferred<T>() {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((done) => {
		resolve = done
	})
	return { promise, resolve }
}
let root: string
let cwd: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-acp-live-input-'))
	cwd = join(root, 'project')
	mkdirSync(cwd)
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
})
afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllEnvs()
	removeTempDir(root)
})
function fixture(
	send: AgentSession['send'],
	overrides: Partial<AcpRuntimeDependencies> = {},
	announce?: (method: string, params: unknown) => void,
) {
	const deps = {
		probe: async () => ({
			preferences: { version: 3, providers: [{ id: 'mock' }], subagents: { active: [] } },
			detected: [],
		}),
		decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
		resolveProjectContext: (value: unknown) => value,
		resolveSession: async (sessionId: string) => ({ sessionId }),
		createSession: async () => ({
			hasProvider: true,
			errorHint: null,
			mcpFailed: [],
			send,
			close: async () => {},
			presenter: {
				presentCall: () => ({ kind: 'generic', label: 'Fixture' }),
				presentResult: () => ({ kind: 'generic', label: 'Fixture' }),
			},
			jobs: () => [],
		}),
		...overrides,
	} as unknown as AcpRuntimeDependencies
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		deps,
		announce ? { announce } : {},
	)
	const run = (sessionId: string, signal = new AbortController().signal) =>
		runtime.gateway.prompt({
			sessionId,
			cwd,
			prompt: 'Start work',
			history: [],
			signal,
			onEvent() {},
			ask: async () => ({ kind: 'approve' }),
			filesystem: undefined,
		})
	return { runtime, run }
}

it('releases an actual delegated wait at a valid query boundary without aborting or relaunching its child', async () => {
	const parent = await subagentParentFixture(cwd)
	const started = deferred<AbortSignal>()
	const releaseChild = deferred<void>()
	const waiting = deferred<void>()
	const secondRequest = deferred<ChatCompletionParams>()
	const releaseParent = deferred<void>()
	let sendOptions: SendOptions | undefined
	let childCalls = 0
	const child = await createSubagentRuntime({
		cwd,
		model: 'mock',
		resolveParent: parent.resolveParent,
		resolveWaitForInbound: () => sendOptions?.waitForInbound,
		buildTools: () => [],
		buildProvider: () =>
			({
				id: 'held-child',
				name: 'Held child',
				async *chatStream(params) {
					childCalls++
					started.resolve(params.signal as AbortSignal)
					await releaseChild.promise
					yield* new MockLLMProvider({ responseText: 'Child finished' }).chatStream(params)
				},
			}) satisfies LLMProvider,
	})
	let taskId = ''
	const script = new MockLLMProvider({
		nextTurn: (_params, index) =>
			index === 0
				? {
						toolCalls: [
							{
								id: 'launch',
								name: 'Agent',
								args: {
									description: 'Held worker',
									prompt: 'Complete the held work',
									run_in_background: true,
								},
							},
						],
					}
				: index === 1
					? { toolCalls: [{ id: 'wait', name: 'wait_for_task', args: { task_id: taskId } }] }
					: { text: 'Your correction reached this turn.' },
	})
	let request = 0
	const provider: LLMProvider = {
		id: 'parent',
		name: 'Parent',
		async *chatStream(params) {
			const current = request++
			if (current === 1) {
				taskId = (await child.gatewayForTurn(parent.scope.turnId)).listTasks()[0]?.taskId ?? ''
			}
			if (current === 2) {
				secondRequest.resolve(params)
				await releaseParent.promise
			}
			yield* script.chatStream(params)
		},
	}
	const owner = fixture(async function* (messages, options) {
		sendOptions = options
		const wake = options?.waitForInbound
		if (!wake) throw new Error('Missing live wake channel')
		sendOptions = {
			...options,
			waitForInbound: (signal) => {
				const pending = wake(signal)
				waiting.resolve()
				return pending
			},
		}
		const result = await drainQuery({
			provider,
			toolsets: [testToolset(child.agentTool, child.waitForTaskTool)],
			taskScheduler: await child.gatewayForTurn(parent.scope.turnId),
			completionInbox: await child.completionInboxForTurn(parent.scope.turnId),
			...parent.scope,
			agentId: 'parent',
			agentName: 'Parent',
			workingDirectory: cwd,
			messages: [...messages],
			inboundMessages: options?.inboundMessages,
			waitForInbound: wake,
			signal: options?.signal,
			turnConfig: {
				model: 'mock',
				maxIterations: 3,
				tokenBudget: 1_000_000,
				permissionMode: 'auto',
				timeoutMs: 30_000,
			},
		})
		options?.onConversationMessages?.(result.messages)
		yield { kind: 'done', stopReason: result.stopReason }
	})
	const running = owner.run(parent.scope.sessionId)
	try {
		const childSignal = await started.promise
		await waiting.promise
		const status = await owner.runtime.liveInputStatus?.(parent.scope.sessionId)
		if (!status?.scopeId) throw new Error('No active scope')
		const input = {
			scopeId: status.scopeId,
			inputId: 'correction',
			prompt: 'Answer my question while the worker continues.',
		}
		expect(await owner.runtime.liveInput?.(parent.scope.sessionId, input)).toEqual({
			accepted: true,
			scopeId: status.scopeId,
			inputId: 'correction',
		})
		await owner.runtime.liveInput?.(parent.scope.sessionId, input)
		const next = await secondRequest.promise
		const delivered = next.messages.filter(
			(message) => message.role === 'user' && message.content === input.prompt,
		)
		expect(delivered).toHaveLength(1)
		const waitResult = next.messages.findIndex(
			(message) => message.role === 'tool' && message.toolCallId === 'wait',
		)
		const inputIndex = next.messages.indexOf(delivered[0] as Message)
		expect(waitResult).toBeGreaterThan(-1)
		expect(inputIndex).toBeGreaterThan(waitResult)
		expect(String(next.messages[waitResult]?.content)).toContain('has not completed')
		expect(childSignal.aborted).toBe(false)
		expect(childCalls).toBe(1)
		expect(
			await owner.runtime.liveInputStatus?.(parent.scope.sessionId, status.scopeId),
		).toMatchObject({ available: true, inputs: [{ id: 'correction', status: 'delivered' }] })
		releaseChild.resolve()
		await (await child.gatewayForTurn(parent.scope.turnId)).waitForTask(asTaskId(taskId))
		releaseParent.resolve()
		const completed = await running
		expect(
			(completed.history as Message[]).filter(
				(message) =>
					message.role === 'user' &&
					message.source?.type === 'runtime-context' &&
					message.source.kind === 'task-completion',
			),
		).toHaveLength(1)
	} finally {
		releaseChild.resolve()
		releaseParent.resolve()
		await running.catch(() => {})
		await child.close()
		await owner.runtime.close()
	}
})

it('keeps pending receipts after cancellation, drains once, and refuses idle, foreign, and stale scopes', async () => {
	const starts = [deferred<SendOptions>(), deferred<SendOptions>()]
	const releases = [deferred<void>(), deferred<void>()]
	let run = 0
	const said: unknown[] = []
	const owner = fixture(
		async function* (_messages, options) {
			const index = run++
			starts[index]?.resolve(options as SendOptions)
			await releases[index]?.promise
			yield { kind: 'done', stopReason: options?.signal?.aborted ? 'cancelled' : 'end_turn' }
		},
		{},
		(method, params) => {
			if (method === 'namzu/session/turn-notice') said.push(params)
		},
	)
	const id = generateSessionId()
	const cancel = new AbortController()
	const first = owner.run(id, cancel.signal)
	try {
		const options = await starts[0]!.promise
		const status = await owner.runtime.liveInputStatus?.(id)
		if (!status?.scopeId) throw new Error('No active scope')
		const input = {
			scopeId: status.scopeId,
			inputId: 'first',
			prompt: 'Delivered text',
			pasted: [{ start: 10, end: 14 }],
		}
		await owner.runtime.liveInput?.(id, input)
		// What was pasted is still marked as pasted in a message added to a running reply.
		expect(options.inboundMessages?.()).toMatchObject([
			{
				role: 'user',
				content: 'Delivered text',
				pasted: [{ start: 10, end: 14, nonce: expect.any(String) }],
			},
		])
		expect(options.inboundMessages?.()).toEqual([])
		// The app is told once, as the reply takes the message, and not for an empty read.
		expect(said).toEqual([
			{ sessionId: id, kind: 'input-delivered', scopeId: status.scopeId, inputIds: ['first'] },
		])
		await owner.runtime.liveInput?.(id, {
			...input,
			inputId: 'pending',
			prompt: 'Preserve pending text',
		})
		await expect(
			owner.runtime.liveInput?.(id, { ...input, prompt: 'Changed payload' }),
		).rejects.toThrow('different message')
		await expect(owner.runtime.liveInput?.(generateSessionId(), input)).rejects.toThrow('no active')
		cancel.abort()
		expect(await owner.runtime.liveInputStatus?.(id, input.scopeId)).toMatchObject({
			available: false,
			inputs: [
				{ id: 'first', status: 'delivered' },
				{ id: 'pending', status: 'pending' },
			],
		})
		await expect(owner.runtime.liveInput?.(id, { ...input, inputId: 'too late' })).rejects.toThrow(
			'wasn’t sent',
		)
		expect(options.inboundMessages?.()).toEqual([])
		releases[0]!.resolve()
		await first
		expect(await owner.runtime.liveInputStatus?.(id, input.scopeId)).toEqual({
			available: false,
			pasted: true,
			settings: true,
			scopeId: input.scopeId,
			inputs: [
				{ id: 'first', status: 'delivered' },
				{ id: 'pending', status: 'pending' },
			],
		})
		await expect(owner.runtime.liveInput?.(id, input)).rejects.toThrow('wasn’t sent')
		const second = owner.run(id)
		const next = await starts[1]!.promise
		expect(next.inboundMessages?.()).toEqual([])
		await expect(owner.runtime.liveInputStatus?.(id, input.scopeId)).rejects.toThrow('scope')
		await expect(owner.runtime.liveInput?.(id, input)).rejects.toThrow('wasn’t sent')
		releases[1]!.resolve()
		await second
	} finally {
		for (const release of releases) release.resolve()
		await first.catch(() => {})
		await owner.runtime.close()
	}
})

it('gives the reply the effort and speed a message was sent with, once it reads the message', async () => {
	const start = deferred<SendOptions>()
	const release = deferred<void>()
	const owner = fixture(
		async function* (_messages, options) {
			start.resolve(options as SendOptions)
			await release.promise
			yield { kind: 'done', stopReason: 'end_turn' }
		},
		{
			createSession: (async () => ({
				hasProvider: true,
				errorHint: null,
				mcpFailed: [],
				reasoningEffortLevels: ['low', 'high'],
				send: async function* (_messages: readonly Message[], options?: SendOptions) {
					start.resolve(options as SendOptions)
					await release.promise
					yield { kind: 'done', stopReason: 'end_turn' }
				},
				close: async () => {},
				presenter: {
					presentCall: () => ({ kind: 'generic', label: 'Fixture' }),
					presentResult: () => ({ kind: 'generic', label: 'Fixture' }),
				},
				jobs: () => [],
			})) as unknown as AcpRuntimeDependencies['createSession'],
		},
	)
	const id = generateSessionId()
	const running = owner.runtime.gateway.prompt({
		sessionId: id,
		cwd,
		prompt: 'Start work',
		history: [],
		options: { effort: 'low' },
		signal: new AbortController().signal,
		onEvent() {},
		ask: async () => ({ kind: 'approve' }),
		filesystem: undefined,
	} as Parameters<typeof owner.runtime.gateway.prompt>[0])
	try {
		const options = await start.promise
		const scopeId = (await owner.runtime.liveInputStatus?.(id))?.scopeId as string
		const send = (inputId: string, settings: Record<string, unknown>) =>
			owner.runtime.liveInput?.(id, { scopeId, inputId, prompt: inputId, ...settings })
		await send('unchanged', { effort: 'low', speed: null })
		options.inboundMessages?.()
		expect(options.liveEffort?.()).toBeUndefined()
		expect(options.liveSpeed?.()).toBeUndefined()

		await send('harder', { effort: 'high' })
		// Not before the reply reads the message.
		expect(options.liveEffort?.()).toBeUndefined()
		options.inboundMessages?.()
		expect(options.liveEffort?.()).toBe('high')

		// A level of another model is left out; the message still goes.
		await send('other', { effort: 'max' })
		expect(options.inboundMessages?.()).toMatchObject([{ content: 'other' }])
		expect(options.liveEffort?.()).toBe('high')

		// Back to what the reply began with is a change too: what follows it hears of it.
		await send('as before', { effort: 'low' })
		options.inboundMessages?.()
		expect(options.liveEffort?.()).toBe('low')

		await send('default', { effort: null })
		options.inboundMessages?.()
		expect(options.liveEffort?.()).toBeNull()
	} finally {
		release.resolve()
		await running
		await owner.runtime.close()
	}
})

it('takes back only a message the reply has not read, and frees the room it held', async () => {
	const start = deferred<SendOptions>()
	const release = deferred<void>()
	const owner = fixture(async function* (_messages, options) {
		start.resolve(options as SendOptions)
		await release.promise
		yield { kind: 'done', stopReason: 'end_turn' }
	})
	const id = generateSessionId()
	const run = owner.run(id)
	try {
		const options = await start.promise
		const status = await owner.runtime.liveInputStatus?.(id)
		if (!status?.scopeId) throw new Error('No scope')
		const scopeId = status.scopeId
		const send = (inputId: string, prompt = inputId) =>
			owner.runtime.liveInput?.(id, { scopeId, inputId, prompt })
		const take = (inputId: string, scope = scopeId) =>
			owner.runtime.liveInputWithdraw?.(id, { scopeId: scope, inputId })
		await send('read')
		expect(options.inboundMessages?.()).toHaveLength(1)
		await send('kept')
		await send('taken back')
		await expect(take('taken back')).resolves.toEqual({ withdrawn: true })
		await expect(take('taken back')).resolves.toEqual({ withdrawn: false })
		await expect(take('read')).resolves.toEqual({ withdrawn: false })
		await expect(take('never sent')).resolves.toEqual({ withdrawn: false })
		await expect(take('kept', 'another-scope')).rejects.toThrow('no longer available')
		await expect(
			owner.runtime.liveInputWithdraw?.(generateSessionId(), { scopeId, inputId: 'kept' }),
		).rejects.toThrow('no active')
		// The reply reads what was left and never what was taken back.
		expect(options.inboundMessages?.()).toMatchObject([{ content: 'kept' }])
		expect((await owner.runtime.liveInputStatus?.(id))?.inputs.map((input) => input.id)).toEqual([
			'read',
			'kept',
		])
		// The room of a message taken back is free for another.
		for (let index = 0; index < 18; index++) await send(`fill ${index}`)
		await expect(send('one too many')).rejects.toThrow('too many messages')
		await take('fill 0')
		await expect(send('one too many')).resolves.toMatchObject({ accepted: true })
	} finally {
		release.resolve()
		await run
		await owner.runtime.close()
	}
})

it('tells the reply a message waits without taking it, only until the reply reads it', async () => {
	const start = deferred<SendOptions>()
	const release = deferred<void>()
	const owner = fixture(async function* (_messages, options) {
		start.resolve(options as SendOptions)
		await release.promise
		yield { kind: 'done', stopReason: 'end_turn' }
	})
	const id = generateSessionId()
	const run = owner.run(id)
	try {
		const options = await start.promise
		const scopeId = (await owner.runtime.liveInputStatus?.(id))?.scopeId
		if (!scopeId) throw new Error('No scope')
		expect(options.operatorWaiting?.()).toBe(false)
		await owner.runtime.liveInput?.(id, { scopeId, inputId: 'one', prompt: 'Change course' })
		expect(options.operatorWaiting?.()).toBe(true)
		expect(options.operatorWaiting?.()).toBe(true)
		expect(options.inboundMessages?.()).toMatchObject([{ content: 'Change course' }])
		expect(options.operatorWaiting?.()).toBe(false)
	} finally {
		release.resolve()
		await run
		await owner.runtime.close()
	}
})

it('bounds all accepted entries and characters, and removes cancelled wake listeners', async () => {
	const start = deferred<SendOptions>()
	const release = deferred<void>()
	const owner = fixture(async function* (_messages, options) {
		start.resolve(options as SendOptions)
		await release.promise
		yield { kind: 'done', stopReason: 'end_turn' }
	})
	const id = generateSessionId()
	const run = owner.run(id)
	try {
		const options = await start.promise
		const status = await owner.runtime.liveInputStatus?.(id)
		if (!status?.scopeId) throw new Error('No scope')
		const aborted = new AbortController()
		const remove = vi.spyOn(aborted.signal, 'removeEventListener')
		const failedWait = options.waitForInbound?.(aborted.signal)
		const rejection = expect(failedWait).rejects.toBe('cancel waiter')
		aborted.abort('cancel waiter')
		await rejection
		expect(remove).toHaveBeenCalledTimes(1)
		const wake = options.waitForInbound?.(new AbortController().signal)
		await expect(
			owner.runtime.liveInput?.(id, {
				scopeId: status.scopeId,
				inputId: 'oversize',
				prompt: 'x'.repeat(1_000_001),
			}),
		).rejects.toThrow('too many messages')
		expect((await owner.runtime.liveInputStatus?.(id))?.inputs).toEqual([])
		for (let index = 0; index < 20; index++)
			await owner.runtime.liveInput?.(id, {
				scopeId: status.scopeId,
				inputId: String(index),
				prompt: 'x'.repeat(50_000),
			})
		await wake
		await expect(
			owner.runtime.liveInput?.(id, { scopeId: status.scopeId, inputId: 'extra', prompt: 'x' }),
		).rejects.toThrow('too many messages')
		await owner.runtime.liveInput?.(id, {
			scopeId: status.scopeId,
			inputId: '0',
			prompt: 'x'.repeat(50_000),
		})
		expect((await owner.runtime.liveInputStatus?.(id))?.inputs).toHaveLength(20)
		expect(options.inboundMessages?.()).toHaveLength(20)
		await expect(
			owner.runtime.liveInput?.(id, {
				scopeId: status.scopeId,
				inputId: 'after drain',
				prompt: 'x',
			}),
		).rejects.toThrow('too many messages')
	} finally {
		release.resolve()
		await run
		await owner.runtime.close()
	}
})

it('rejects a live record after application-home or trust replacement and rejects closed connections', async () => {
	const start = deferred<void>()
	const release = deferred<void>()
	let trusted = true
	const owner = fixture(
		async function* () {
			start.resolve()
			await release.promise
			yield { kind: 'done', stopReason: 'end_turn' }
		},
		{
			decideTrust: (({ cwd }: { cwd: string }) => ({
				allowed: trusted,
				cwd,
			})) as AcpRuntimeDependencies['decideTrust'],
		},
	)
	const id = generateSessionId()
	const run = owner.run(id)
	try {
		await start.promise
		const status = await owner.runtime.liveInputStatus?.(id)
		if (!status?.scopeId) throw new Error('No scope')
		const input = { scopeId: status.scopeId, inputId: 'first', prompt: 'Exact owner' }
		trusted = false
		await expect(owner.runtime.liveInput?.(id, input)).rejects.toThrow('trusted project')
		trusted = true
		mkdirSync(join(root, 'replacement'))
		vi.stubEnv('NAMZU_HOME', join(root, 'replacement'))
		await expect(owner.runtime.liveInputStatus?.(id)).rejects.toThrow('application home')
		vi.stubEnv('NAMZU_HOME', join(root, 'state'))
		release.resolve()
		await run
		await owner.runtime.close()
		await expect(owner.runtime.liveInputStatus?.(id)).rejects.toThrow('closed')
		await expect(owner.runtime.liveInput?.(id, input)).rejects.toThrow('no active')
	} finally {
		release.resolve()
		await run.catch(() => {})
		await owner.runtime.close()
	}
})

it.each<Extract<AgentEvent, { kind: 'done' | 'error' | 'paused' }>>([
	{ kind: 'done', stopReason: 'end_turn' },
	{ kind: 'error', message: 'Fixture failure' },
	{
		kind: 'paused',
		turnId: 'fixture-turn',
		checkpointId: 'fixture-checkpoint',
		reason: 'Fixture pause',
	},
])(
	'closes a $kind mailbox before generator cleanup while retaining pending receipts',
	async (terminal) => {
		const start = deferred<SendOptions>()
		const publishTerminal = deferred<void>()
		const cleaningUp = deferred<void>()
		const releaseCleanup = deferred<void>()
		const owner = fixture(async function* (_messages, options) {
			start.resolve(options ?? {})
			await publishTerminal.promise
			yield terminal
			cleaningUp.resolve()
			await releaseCleanup.promise
		})
		const id = generateSessionId()
		const run = owner.run(id).catch((error: unknown) => error)
		try {
			const options = await start.promise
			const status = await owner.runtime.liveInputStatus?.(id)
			if (!status?.scopeId) throw new Error('No scope')
			const input = {
				scopeId: status.scopeId,
				inputId: 'pending',
				prompt: 'Retain this authored text',
			}
			await owner.runtime.liveInput?.(id, input)
			publishTerminal.resolve()
			await cleaningUp.promise
			expect(await owner.runtime.liveInputStatus?.(id, status.scopeId)).toEqual({
				available: false,
				pasted: true,
				settings: true,
				scopeId: status.scopeId,
				inputs: [{ id: input.inputId, status: 'pending' }],
			})
			await expect(owner.runtime.liveInput?.(id, input)).rejects.toThrow('wasn’t sent')
			expect(options.inboundMessages?.()).toEqual([])
		} finally {
			publishTerminal.resolve()
			releaseCleanup.resolve()
			await run
			await owner.runtime.close()
		}
	},
)

it('binds host handoff to the actual admitted tenant and journal layout before admitting text', async () => {
	const admitted = await openSessions(cwd, { stateRoot: join(root, 'state'), indexBackend: 'scan' })
	const fresh = await openSessionScope(cwd, { stateRoot: admitted.root })
	const start = deferred<SendOptions>()
	const release = deferred<void>()
	const owner = fixture(
		async function* (_messages, options) {
			start.resolve(options ?? {})
			await release.promise
			yield { kind: 'done', stopReason: 'end_turn' }
		},
		{ openSessions: async () => admitted },
	)
	const id = generateSessionId()
	const run = owner.run(id)
	try {
		const options = await start.promise
		const status = await owner.runtime.liveInputStatus?.(id, undefined, fresh)
		if (!status?.scopeId) throw new Error('No scope')
		const input = { scopeId: status.scopeId, inputId: 'owned-input', prompt: 'Admitted owner only' }
		for (const wrong of [
			{ ...fresh, tenantId: asTenantId(generateSessionId()) },
			{ ...fresh, projectRoot: join(root, 'foreign-project') },
			{ ...fresh, paths: new SessionPaths({ home: fresh.paths.home, slug: 'foreign-project' }) },
		]) {
			await expect(owner.runtime.liveInput?.(id, input, wrong)).rejects.toThrow(
				'admitted session scope',
			)
			await expect(owner.runtime.liveInputStatus?.(id, status.scopeId, wrong)).rejects.toThrow(
				'admitted session scope',
			)
		}
		expect((await owner.runtime.liveInputStatus?.(id, status.scopeId, fresh))?.inputs).toEqual([])
		await owner.runtime.liveInput?.(id, input, fresh)
		expect(options.inboundMessages?.().map((message) => message.content)).toEqual([input.prompt])
	} finally {
		release.resolve()
		await run.catch(() => {})
		await owner.runtime.close()
	}
})

it('never forwards native-engine live input to a base Namzu route', async () => {
	const owner = fixture(async function* () {
		yield { kind: 'done', stopReason: 'end_turn' }
	})
	const status = vi
		.spyOn(owner.runtime, 'liveInputStatus')
		.mockResolvedValue({ available: true, scopeId: 'base-scope', inputs: [] })
	const input = vi
		.spyOn(owner.runtime, 'liveInput')
		.mockResolvedValue({ accepted: true, scopeId: 'base-scope', inputId: 'input' })
	const wrapped = withCliHarnesses(owner.runtime, cwd, {
		decideTrust: (({ cwd }: { cwd: string }) => ({
			allowed: true,
			cwd,
		})) as AcpRuntimeDependencies['decideTrust'],
		isPal: () => false,
		installed: async () => true,
		models: async () => [{ id: 'mock-native', label: 'Mock native' }],
		adapter: async () => {
			throw new Error('Native adapter must not run')
		},
	})
	try {
		const id = generateSessionId()
		await wrapped.selectHarness(id, 'codex-cli')
		expect(await wrapped.liveInputStatus?.(id)).toEqual({ available: false, inputs: [] })
		await expect(
			wrapped.liveInput?.(id, { scopeId: 'base-scope', inputId: 'input', prompt: 'Correction' }),
		).rejects.toThrow('unavailable')
		expect(status).not.toHaveBeenCalled()
		expect(input).not.toHaveBeenCalled()
	} finally {
		await wrapped.close()
	}
})

it('stops only the requested child and lets its parent finish the reply', async () => {
	const parent = await subagentParentFixture(cwd)
	const childStarted = deferred<AbortSignal>()
	const parentStarted = deferred<AbortSignal>()
	const releaseChild = deferred<void>()
	const sub = await createSubagentRuntime({
		cwd,
		model: 'mock',
		resolveParent: parent.resolveParent,
		buildTools: () => [],
		buildProvider: () => ({
			id: 'child',
			name: 'Child',
			async *chatStream(params) {
				const signal = params.signal as AbortSignal
				childStarted.resolve(signal)
				await Promise.race([
					releaseChild.promise,
					new Promise<void>((done) =>
						signal.addEventListener('abort', () => done(), { once: true }),
					),
				])
				signal.throwIfAborted()
				yield* new MockLLMProvider({ responseText: 'Child finished' }).chatStream(params)
			},
		}),
	})
	const sendChildFixture: AgentSession['send'] = async function* (messages, options) {
		parentStarted.resolve(options?.signal as AbortSignal)
		const result = await drainQuery({
			...parent.scope,
			agentId: 'parent',
			agentName: 'Parent',
			provider: new MockLLMProvider({
				nextTurn: (_params, index) =>
					index === 0
						? {
								toolCalls: [
									{
										id: 'launch',
										name: 'Agent',
										args: {
											description: 'Read fixture',
											prompt: 'Read the child fixture',
											run_in_background: false,
										},
									},
								],
							}
						: { text: 'Parent continued.' },
			}),
			toolsets: [testToolset(sub.agentTool)],
			taskScheduler: await sub.gatewayForTurn(parent.scope.turnId),
			workingDirectory: cwd,
			messages: [...messages],
			signal: options?.signal,
			turnConfig: {
				model: 'mock',
				maxIterations: 3,
				tokenBudget: 1_000_000,
				permissionMode: 'auto',
				timeoutMs: 30_000,
			},
		})
		options?.onConversationMessages?.(result.messages)
		yield { kind: 'done', stopReason: result.stopReason }
	}
	const owner = fixture(sendChildFixture, {
		createSession: async () =>
			({
				hasProvider: true,
				errorHint: null,
				mcpFailed: [],
				send: sendChildFixture,
				subagents: sub.activity,
				stopSubagent: sub.stopChild,
				close: async () => {},
			}) as unknown as AgentSession,
	})
	// The fixture wires the same activity source and stop callback as a native session.
	const running = owner.run(parent.scope.sessionId)
	try {
		const childSignal = await childStarted.promise
		const parentSignal = await parentStarted.promise
		const [child] = owner.runtime.liveAgents?.(parent.scope.sessionId) ?? []
		if (!child?.sessionId) throw new Error('Missing live child identity')
		expect(owner.runtime.stopAgent?.(generateSessionId(), child.sessionId)).toBe(false)
		expect(childSignal.aborted).toBe(false)
		expect(owner.runtime.stopAgent?.(parent.scope.sessionId, child.sessionId)).toBe(true)
		const completed = await running
		expect(childSignal.aborted).toBe(true)
		expect(parentSignal.aborted).toBe(false)
		expect(completed.history).toContainEqual(
			expect.objectContaining({
				role: 'assistant',
				content: 'Parent continued.',
			}),
		)
	} finally {
		releaseChild.resolve()
		await running.catch(() => {})
		await sub.close()
		await owner.runtime.close()
	}
})
