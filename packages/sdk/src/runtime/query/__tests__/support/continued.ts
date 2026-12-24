/**
 * Test support for replies that pause, or are cut off, and go on.
 *
 * Not a test file: a scripted provider, a read-only tool it calls and a
 * conversation over an in-memory session log, so a suite can send, pause and
 * resume.
 */
import { z } from 'zod'

import type { PluginLifecycleManager } from '../../../../plugin/lifecycle.js'
import { MockLLMProvider } from '../../../../provider/mock.js'
import { testToolset } from '../../../../test-support/toolset.js'
import { defineTool } from '../../../../tools/defineTool.js'
import type { TurnId } from '../../../../types/ids/index.js'
import { type Message, createRuntimeContextMessage } from '../../../../types/message/index.js'
import type {
	PluginHookContext,
	PluginHookEvent,
	PluginHookResult,
} from '../../../../types/plugin/index.js'
import { ProviderError } from '../../../../types/provider/errors.js'
import type {
	ChatCompletionParams,
	LLMProvider,
	MockTurn,
} from '../../../../types/provider/index.js'
import type { SessionEvent } from '../../../../types/session/events.js'
import { generateTurnId } from '../../../../utils/id.js'
import { abandonTurn } from '../../abandon-turn.js'
import { type QueryParams, drainQuery } from '../../index.js'
import { type ResumeSessionParams, resumeSession } from '../../resume-session.js'
import { heldCheckpointStore, memorySession, records } from './session.js'

/** One answer of the scripted provider. */
export type Step = (
	| { readonly text: string; readonly cut?: boolean }
	| { readonly tool: string }
	/** A rate limit the turn pauses on. */
	| { readonly limit: true }
) & {
	/** Runs when the request arrives, before anything is answered. */
	readonly before?: () => void | Promise<void>
}

export const limit: Step = { limit: true }
export const say = (text: string): Step => ({ text })
export const call: Step = { tool: 'touch' }

export interface Script extends LLMProvider {
	/** The messages of every request, as they were when it was made. */
	readonly requests: Message[][]
}

export function script(steps: readonly Step[]): Script {
	const capabilities = new MockLLMProvider({ turns: [{ text: '' }] }).capabilities
	const left = [...steps]
	const requests: Message[][] = []
	let calls = 0
	return {
		id: 'mock',
		name: 'Mock',
		capabilities,
		requests,
		async *chatStream(params: ChatCompletionParams) {
			requests.push(structuredClone(params.messages) as Message[])
			const step = left.shift() ?? { text: 'DONE' }
			await step.before?.()
			if ('limit' in step) {
				throw new ProviderError({
					code: 'rate_limit',
					message: 'the provider said 429',
					providerId: 'mock',
					status: 429,
				})
			}
			const turn: MockTurn =
				'tool' in step
					? {
							toolCalls: [{ id: `call_${++calls}`, name: step.tool, args: {} }],
							finishReason: 'tool_calls',
						}
					: { text: step.text, ...(step.cut ? { finishReason: 'length' as const } : {}) }
			yield* new MockLLMProvider({ turns: [turn] }).chatStream(params)
		},
	}
}

/** A request's messages other than the system prompt, as `role: text`. */
export function said(messages: readonly Message[] | undefined): string[] {
	return (messages ?? [])
		.filter((message) => message.role !== 'system')
		.map((message) => `${message.role}: ${String(message.content ?? '')}`)
}

export interface HookCall {
	readonly event: PluginHookEvent
	readonly prompt?: string
}

/** A plugin manager that notes what it was asked and answers from `answer`. */
export function hooks(answer: (event: PluginHookEvent) => PluginHookResult[] = () => []) {
	const asked: HookCall[] = []
	const manager = {
		executeHooks: async (event: PluginHookEvent, ctx: Partial<PluginHookContext>) => {
			asked.push({ event, ...(ctx.prompt !== undefined ? { prompt: ctx.prompt } : {}) })
			return answer(event)
		},
	} as unknown as PluginLifecycleManager
	return {
		manager,
		asked,
		count: (event: PluginHookEvent) => asked.filter((entry) => entry.event === event).length,
		prompts: () =>
			asked.filter((entry) => entry.event === 'user_prompt_submit').map((entry) => entry.prompt),
	}
}

export type Extra = Partial<Omit<QueryParams, 'turnConfig'>> & {
	readonly turnConfig?: Partial<QueryParams['turnConfig']>
}

/** A conversation in memory: `send` begins a turn, `resume` goes on with it. */
export function conversation(provider: Script, always: Extra = {}) {
	const session = memorySession()
	const events: SessionEvent[] = []
	const touched: number[] = []
	const tools = testToolset(
		// Never called. With a tool that writes on offer, a step that only looked
		// is a step that changed nothing.
		defineTool({
			name: 'change',
			description: 'changes something',
			inputSchema: z.object({}),
			category: 'custom',
			permissions: [],
			readOnly: false,
			destructive: false,
			concurrencySafe: false,
			execute: async () => ({ success: true, output: 'changed' }),
		}),
		defineTool({
			name: 'touch',
			description: 'touches nothing',
			inputSchema: z.object({}),
			category: 'custom',
			permissions: [],
			readOnly: true,
			destructive: false,
			concurrencySafe: true,
			execute: async () => {
				touched.push(provider.requests.length)
				return { success: true, output: 'touched' }
			},
		}),
	)
	let turnId = generateTurnId()
	const params = (extra: Extra) => ({
		provider,
		toolsets: [tools],
		...session,
		agentId: 'agent_continued',
		agentName: 'Continued agent',
		workingDirectory: process.cwd(),
		retry: false as const,
		resumeHandler: async () => ({ action: 'continue' as const }),
		...always,
		...extra,
		turnConfig: {
			model: 'mock-model',
			timeoutMs: 600_000,
			tokenBudget: 1_000_000,
			maxIterations: 20,
			maxResponseTokens: 256,
			...always.turnConfig,
			...extra.turnConfig,
		},
	})
	const listen = (event: SessionEvent) => {
		events.push(event)
	}
	const begin = (messages: Message[], extra: Extra) => {
		turnId = generateTurnId()
		return drainQuery({ ...params(extra), turnId, messages } as unknown as QueryParams, listen)
	}
	return {
		session,
		log: session.sessionLog,
		events,
		/** The request count at each run of the tool. */
		touched,
		get turnId(): TurnId {
			return turnId
		},
		records: () => records(session.sessionLog),
		send: (text: string, extra: Extra = {}) => begin([{ role: 'user', content: text }], extra),
		/** Give the paused turn up and begin another with the runtime's reminder. */
		async goOn(extra: Extra = {}) {
			await abandonTurn(session.sessionId, turnId, 'cut off', { log: session.sessionLog })
			return begin([createRuntimeContextMessage('Go on.', 'reminder')], extra)
		},
		async resume(extra: Extra = {}) {
			const outcome = await resumeSession({
				...params(extra),
				scope: { ...session, turnId },
				checkpointStore: await heldCheckpointStore(session.sessionLog),
				listener: listen,
			} as unknown as ResumeSessionParams)
			if (!outcome.resumed) throw new Error(`not resumed: ${outcome.reason}`)
			return outcome.turn
		},
	}
}
