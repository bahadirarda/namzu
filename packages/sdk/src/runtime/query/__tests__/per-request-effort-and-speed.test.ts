import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { fixtureId } from '../../../test-support/ids.js'
import { testToolset } from '../../../test-support/toolset.js'
import { type Message, createUserMessage } from '../../../types/message/index.js'
import type { InferenceSpeed, ReasoningEffort } from '../../../types/provider/index.js'
import type { PrepareStep } from '../../../types/session/index.js'
import type { ToolDefinition } from '../../../types/tool/index.js'
import { drainQuery } from '../index.js'
import { serverCompactionParams } from '../iteration/phases/server-request.js'

/**
 * A person may change effort or speed while a turn runs. The host answers per
 * request through `prepareStep`; the turn's own configuration stays as it was.
 */

let workdirs: string[] = []

afterEach(async () => {
	await removeTempDirs(workdirs)
	workdirs = []
})

/** Two tool calls and an answer: three requests of one turn. */
async function run(
	prepareStep: PrepareStep | undefined,
	options: {
		onCall?: (count: number) => void
		inbox?: Message[]
		turns?: unknown[]
		levelsFor?: (model: string) => readonly ReasoningEffort[] | undefined
	} = {},
): Promise<MockLLMProvider> {
	let calls = 0
	const echo: ToolDefinition = {
		name: 'echo',
		description: 'Echo the text back.',
		inputSchema: z.object({}),
		execute: async () => {
			options.onCall?.(++calls)
			return { success: true, output: `ok ${calls}` }
		},
	}
	const provider = new MockLLMProvider({
		turns: (options.turns ?? [
			{ toolCalls: [{ id: 'c1', name: 'echo', rawArguments: '{}' }] },
			{ toolCalls: [{ id: 'c2', name: 'echo', rawArguments: '{}' }] },
			{ text: 'finished' },
		]) as never,
	})
	if (options.levelsFor) Object.assign(provider, { reasoningEffortLevelsFor: options.levelsFor })
	const dir = await mkdtemp(join(tmpdir(), 'namzu-step-effort-'))
	workdirs.push(dir)
	const { inbox } = options
	await drainQuery({
		provider,
		toolsets: [testToolset(echo)],
		turnConfig: {
			model: 'mock-model',
			timeoutMs: 30_000,
			tokenBudget: 100_000,
			maxIterations: 6,
			effort: 'low',
			speed: 'fast',
		},
		agentId: 'agent_step_effort',
		agentName: 'Step Effort Agent',
		workingDirectory: dir,
		sessionId: fixtureId.session('step-effort'),
		topicId: fixtureId.topic('step-effort'),
		projectId: fixtureId.project('step-effort'),
		tenantId: fixtureId.tenant('step-effort'),
		messages: [createUserMessage('go')],
		...(prepareStep ? { prepareStep } : {}),
		...(inbox
			? {
					inboundMessages: () => inbox.splice(0, inbox.length),
					waitForOperator: (signal: AbortSignal) =>
						inbox.length > 0
							? Promise.resolve()
							: new Promise<void>((_, reject) =>
									signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
								),
				}
			: {}),
	})
	return provider
}

const efforts = (provider: MockLLMProvider) => provider.requests.map((request) => request.effort)
const speeds = (provider: MockLLMProvider) => provider.requests.map((request) => request.speed)

describe('a step that sets effort and speed for its request', () => {
	it('changes them from the next request, and leaves the turn as configured before it', async () => {
		let effort: ReasoningEffort | undefined
		let speed: null | undefined
		const provider = await run(() => ({ effort, speed }), {
			onCall: (count) => {
				if (count !== 1) return
				effort = 'high'
				speed = null
			},
		})
		expect(efforts(provider)).toEqual(['low', 'high', 'high'])
		expect(speeds(provider)).toEqual(['fast', undefined, undefined])
	})

	it('sends none for null, with no field left on the request', async () => {
		const provider = await run(() => ({ effort: null, speed: null }))
		for (const request of provider.requests) {
			expect('effort' in request).toBe(false)
			expect('speed' in request).toBe(false)
		}
	})

	it('sends no level to a model the request moved to whose levels are not named', async () => {
		const provider = await run(
			({ stepNumber }) => (stepNumber > 1 ? { model: 'plain-model' } : undefined),
			{ levelsFor: (model) => (model === 'mock-model' ? ['low', 'high'] : undefined) },
		)
		expect(provider.requests.map((request) => request.model)).toEqual([
			'mock-model',
			'plain-model',
			'plain-model',
		])
		expect(efforts(provider)).toEqual(['low', undefined, undefined])
	})

	it('goes back to the turn when the next step says nothing', async () => {
		const provider = await run(({ stepNumber }) =>
			stepNumber === 2 ? { effort: 'high', speed: 'ultrafast' } : undefined,
		)
		expect(efforts(provider)).toEqual(['low', 'high', 'low'])
		expect(speeds(provider)).toEqual(['fast', 'ultrafast', 'fast'])
	})

	it('keeps the turn when a function answers nothing or throws', async () => {
		const provider = await run(() => ({
			effort: () => undefined,
			speed: () => {
				throw new Error('no answer')
			},
		}))
		expect(efforts(provider)).toEqual(['low', 'low', 'low'])
		expect(speeds(provider)).toEqual(['fast', 'fast', 'fast'])
	})

	it('asks a function after a message written during preparation joined the request', async () => {
		const inbox: Message[] = []
		let level: ReasoningEffort | undefined
		const provider = await run(
			({ stepNumber }) => {
				// Written while the second request is being prepared.
				if (stepNumber === 2) inbox.push(createUserMessage('think harder'))
				return { effort: () => level }
			},
			{
				inbox: Object.assign(inbox, {
					splice: (start: number, count: number) => {
						const taken = Array.prototype.splice.call(inbox, start, count) as Message[]
						if (taken.length > 0) level = 'high'
						return taken
					},
				}),
			},
		)
		const carrying = provider.requests.findIndex((request) =>
			request.messages.some((message) => String(message.content).includes('think harder')),
		)
		expect(carrying).toBe(1)
		expect(efforts(provider)).toEqual(['low', 'high', 'high'])
	})

	it('holds for the closing request asked after an empty reply', async () => {
		const provider = await run(() => ({ effort: 'high', speed: null }), {
			turns: [{ text: '' }, { text: '' }, { text: '' }, { text: 'closing words' }],
		})
		expect(provider.requests.length).toBeGreaterThan(1)
		expect(new Set(efforts(provider))).toEqual(new Set(['high']))
		expect(new Set(speeds(provider))).toEqual(new Set([undefined]))
	})
})

describe('a compaction made by the model service', () => {
	const ctx = (stepSettings?: { effort?: null; speed?: () => InferenceSpeed | null }) =>
		({
			turnConfig: { model: 'mock-model', effort: 'low', speed: 'fast' },
			provider: { id: 'mock' },
			tools: { toLLMTools: () => [] },
			recorder: { sessionId: 'session' },
			abortController: new AbortController(),
			...(stepSettings ? { stepSettings } : {}),
		}) as unknown as Parameters<typeof serverCompactionParams>[0]

	it('goes out as the last step did', () => {
		expect(serverCompactionParams(ctx(), [])).toMatchObject({ effort: 'low', speed: 'fast' })
		const params = serverCompactionParams(ctx({ effort: null, speed: () => null }), [])
		expect('effort' in params).toBe(false)
		expect('speed' in params).toBe(false)
	})
})
