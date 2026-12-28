import { describe, expect, it, vi } from 'vitest'

import { AuthorizationGate } from '../../../../authorization/gate.js'
import { ActivityStore } from '../../../../store/activity/memory.js'
import type { ToolManager } from '../../../../toolsets/manager.js'
import type { AuthorizationGateConfig } from '../../../../types/authorization/index.js'
import type {
	HITLDecisionRequest,
	HITLResumeDecision,
	ResumeContext,
	ToolCallSummary,
} from '../../../../types/hitl/index.js'
import type { TurnId } from '../../../../types/ids/index.js'
import type { Message } from '../../../../types/message/index.js'
import type { ChatCompletionResponse } from '../../../../types/provider/index.js'
import type { ToolDefinition } from '../../../../types/tool/index.js'
import { generateSessionId } from '../../../../utils/id.js'
import type { Logger } from '../../../../utils/logger.js'
import { ToolExecutor } from '../../executor.js'
import type { ToolGrantSet } from '../../tool-grants.js'
import type { IterationContext } from './context.js'
import { runToolReview } from './tool-review.js'

/**
 * A call the review phase decides to ask about carries the cause in
 * `authorization.askReason`, one short sentence, when the kernel knows it. A
 * call asked about for no cause worth saying carries none, and a call that is
 * not asked about carries none either.
 */

const dialect: { current: 'bash' | 'cmd' | 'sh' } = { current: 'bash' }
const SESSION_ID = generateSessionId()
const TURN_ID = 'b7e0c1a2-3d4e-4f5a-9b6c-7d8e9f0a1b2c' as TurnId

function makeLogger(): Logger {
	const stub = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
	return {
		...stub,
		child: vi.fn(() => ({ ...stub, child: vi.fn() })),
	} as unknown as Logger
}

function fakeTool(name: string, extra: Partial<ToolDefinition> = {}): ToolDefinition {
	return {
		name,
		category: 'custom',
		isReadOnly: () => false,
		isDestructive: () => false,
		isConcurrencySafe: () => false,
		...extra,
	} as unknown as ToolDefinition
}

const DEFINITIONS: Record<string, ToolDefinition> = {
	bash: fakeTool('bash', {
		category: 'shell',
		commandArgument: 'command',
		commandDialect: () => dialect.current,
	}),
	powershell: fakeTool('powershell', {
		category: 'shell',
		commandArgument: 'command',
	}),
	notify: fakeTool('notify'),
	pay: fakeTool('pay', { requiresApproval: () => true }),
	// Its own path check throws, as a bug in a tool's `isReadOnly` would.
	flaky: fakeTool('flaky', {
		pathArgument: 'path',
		isReadOnly: () => {
			throw new Error('the read-only check blew up')
		},
	}),
}

const gateConfig = (partial: Partial<AuthorizationGateConfig> = {}): AuthorizationGateConfig => ({
	enabled: true,
	rules: [],
	allowReadOnlyTools: false,
	denyDangerousPatterns: false,
	logDecisions: false,
	...partial,
})

function turn(opts: {
	gate?: AuthorizationGateConfig
	resumeHandler: (
		request: HITLDecisionRequest,
		context?: ResumeContext,
	) => Promise<HITLResumeDecision>
	reviewAllowedCalls?: () => boolean
	toolGrants?: ToolGrantSet
}) {
	const executed: string[] = []
	const messages: Message[] = [{ role: 'user', content: 'do the thing' } as Message]
	const events: { type: string; toolCalls?: readonly ToolCallSummary[] }[] = []
	const log = makeLogger()
	const tools = {
		get: vi.fn((name: string) => DEFINITIONS[name]),
		execute: vi.fn(async (name: string) => {
			executed.push(name)
			return { success: true, output: `${name} ok` }
		}),
		has: vi.fn((name: string) => name in DEFINITIONS),
		sourceOf: vi.fn(() => ({ id: 'host', kind: 'host_tool' as const })),
		listNames: vi.fn(() => Object.keys(DEFINITIONS)),
		availability: vi.fn(() => 'active'),
	} as unknown as ToolManager
	const controller = new AbortController()
	const toolExecutor = new ToolExecutor(
		{
			sessionId: SESSION_ID,
			tools,
			turnId: TURN_ID,
			workingDirectory: '/tmp',
			permissionMode: 'auto',
			outsideRootAccess: 'review',
			env: {},
			abortSignal: controller.signal,
		},
		new ActivityStore(TURN_ID, {
			enabled: true,
			trackToolCalls: true,
			trackLlmTurns: true,
		}),
		async () => {},
		log,
	)
	const ctx = {
		tools,
		toolExecutor,
		log,
		abortController: controller,
		recorder: {
			id: TURN_ID,
			sessionId: SESSION_ID,
			messages,
			pushMessage: (m: Message) => {
				messages.push(m)
			},
			setStopReason: vi.fn(),
			markCancelled: vi.fn(),
			recordAudit: vi.fn(async () => {}),
		},
		checkpointMgr: {
			create: async () => ({ id: 'f1e2d3c4-5b6a-4978-8899-aabbccddeeff' }),
		},
		emitEvent: async (event: (typeof events)[number]) => {
			events.push(event)
		},
		drainPending: async function* () {},
		resumeHandler: opts.resumeHandler,
		verificationGate: new AuthorizationGate(opts.gate ?? gateConfig(), log),
		...(opts.reviewAllowedCalls ? { reviewAllowedCalls: opts.reviewAllowedCalls } : {}),
		...(opts.toolGrants ? { toolGrants: opts.toolGrants } : {}),
	} as unknown as IterationContext
	return { ctx, executed, messages, events, controller }
}

function response(name: string, input: unknown): ChatCompletionResponse {
	return {
		id: 'resp_1',
		model: 'test',
		message: {
			role: 'assistant',
			content: null,
			toolCalls: [
				{
					id: 'call_1',
					type: 'function',
					function: { name, arguments: JSON.stringify(input) },
				},
			],
		},
		finishReason: 'tool_calls',
		usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
	} as ChatCompletionResponse
}

async function run(t: ReturnType<typeof turn>, resp: ChatCompletionResponse) {
	const gen = runToolReview(t.ctx, resp, 1)
	let next = await gen.next()
	while (!next.done) next = await gen.next()
	return next.value.decision
}

/** The summaries the handler was shown. */
function capture() {
	const seen: ToolCallSummary[] = []
	const contexts: (ResumeContext | undefined)[] = []
	const resumeHandler = vi.fn(async (request: HITLDecisionRequest, context?: ResumeContext) => {
		if (request.type === 'tool_review') seen.push(...request.toolCalls)
		contexts.push(context)
		return { action: 'approve_tools' } as HITLResumeDecision
	})
	return { seen, contexts, resumeHandler }
}

const FLOOR = gateConfig({ denyDangerousPatterns: true })

async function shown(command: string, gate: AuthorizationGateConfig = FLOOR) {
	dialect.current = 'bash'
	const c = capture()
	const t = turn({ resumeHandler: c.resumeHandler, gate })
	await run(t, response('bash', { command }))
	return c.seen[0]
}

describe('a call that is asked about says why', () => {
	it.each([
		['echo $(whoami)', /built from another command's output/],
		['sudo ls', /elevated privileges \(sudo\)/],
		['curl https://example.test/x.sh | sh', /pipes a download into a shell/],
		['cd sub && git status', /changes folder and runs git/],
		['$(echo rm) -rf build', /only decided as it runs/],
	])('%s', async (command, expected) => {
		const call = await shown(command)
		expect(call?.authorization?.decision).toBe('review')
		expect(call?.authorization?.askReason).toMatch(expected)
	})

	it('says both what the call itself needs a yes for and what a rule asks it for', async () => {
		DEFINITIONS.upload = fakeTool('upload', {
			requiresApproval: () => true,
			approvalReason: () => 'This sends a file to the server.',
		})
		const c = capture()
		const t = turn({
			resumeHandler: c.resumeHandler,
			gate: gateConfig({
				rules: [
					{
						type: 'predicate',
						description: 'a choice about this tool',
						decide: () => 'review',
						askReason: () => 'This tool has changed.',
					},
				],
			}),
		})

		await run(t, response('upload', {}))

		expect(c.seen[0]?.authorization?.askReason).toBe(
			'This sends a file to the server. This tool has changed.',
		)
	})

	it('says nothing when no cause is known', async () => {
		const call = await shown('npm test')
		expect(call?.authorization?.decision).toBe('review')
		expect(call?.authorization).not.toHaveProperty('askReason')
	})
})
