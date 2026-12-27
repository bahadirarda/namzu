import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'

import { MockLLMProvider, registerMock } from '../../../provider/index.js'
import { InMemorySessionLog } from '../../../store/session-log/index.js'
import { testToolset } from '../../../test-support/toolset.js'
import { buildAskUserQuestionTool } from '../../../tools/coordinator/ask-user-question.js'
import { defineTool } from '../../../tools/defineTool.js'
import type { HITLDecisionRequest, HITLResumeDecision } from '../../../types/hitl/index.js'
import type { SessionId, TenantId, TurnId } from '../../../types/ids/index.js'
import type { ProjectId, TopicId } from '../../../types/session/ids.js'
import { NOT_RUN_BEHIND_QUESTION } from '../behind-question.js'
import { readParks } from '../checkpoint.js'
import { drainQuery } from '../index.js'
import { PendingAnswers, QuestionParkBinding } from '../question-park.js'
import { resumeSession } from '../resume-session.js'
import type { TurnStateScope } from '../turn-state.js'
import { heldCheckpointStore, rewriteSession } from './support/session.js'

/**
 * A reply that asks the person something was written before the answer. Whatever
 * it calls after the question was planned without it, so it must not run: not in
 * the turn that asked, and not when the turn is taken up again after a restart.
 */

registerMock()

const SCOPE: TurnStateScope = {
	tenantId: '0f1b7c52-31d4-4f0e-9a53-6a1c2f7b9d10' as TenantId,
	projectId: '1a2c8d63-42e5-4a1f-8b64-7b2d3a8c0e21' as ProjectId,
	sessionId: '2b3d9e74-53f6-4b2a-9c75-8c3e4b9d1f32' as SessionId,
	turnId: '3c4e0f85-64a7-4c3b-8d86-9d4f5c0e2a43' as TurnId,
	topicId: '4d5f1a96-75b8-4d4c-9e97-0e5a6d1f3b54' as TopicId,
}

const QUESTION = {
	questions: [
		{
			question: 'Which file?',
			options: [
				{ label: 'Draft', description: 'the working copy' },
				{ label: 'Final', description: 'the published one' },
			],
		},
	],
}

let workdirs: string[] = []

afterEach(async () => {
	await removeTempDirs(workdirs)
	workdirs = []
})

/** The tools of one runtime, and what they did. */
function runtime(answer: (request: HITLDecisionRequest) => Promise<HITLResumeDecision>) {
	const ran: string[] = []
	const effect = (name: string, readOnly: boolean) =>
		defineTool({
			name,
			description: name,
			inputSchema: z.object({}),
			category: 'custom',
			permissions: [],
			readOnly,
			destructive: !readOnly,
			concurrencySafe: false,
			execute: async () => {
				ran.push(name)
				return { success: true, output: `${name} done` }
			},
		})
	const questionParks = new QuestionParkBinding()
	const pendingAnswers = new PendingAnswers()
	const ask = buildAskUserQuestionTool({ resumeHandler: answer, questionParks, pendingAnswers })
	return {
		ran,
		questionParks,
		pendingAnswers,
		toolsets: [testToolset(effect('look', true), ask, effect('save', false))],
	}
}

async function params(sessionLog: InMemorySessionLog) {
	const workingDirectory = await mkdtemp(join(tmpdir(), 'namzu-behind-question-'))
	workdirs.push(workingDirectory)
	return {
		sessionLog,
		checkpointStore: await heldCheckpointStore(sessionLog),
		turnConfig: {
			model: 'mock-model',
			timeoutMs: 30_000,
			tokenBudget: 100_000,
			maxIterations: 3,
			maxResponseTokens: 256,
			permissionMode: 'auto' as const,
		},
		agentId: 'asker',
		agentName: 'Asker',
		workingDirectory,
		sessionId: SCOPE.sessionId,
		topicId: SCOPE.topicId,
		projectId: SCOPE.projectId,
		tenantId: SCOPE.tenantId,
	}
}

const answered: HITLResumeDecision = {
	action: 'answer_question',
	questionId: 'ask',
	selectedOptionIds: ['opt_1'],
}

const reply = (...calls: { id: string; name: string; args: Record<string, unknown> }[]) =>
	new MockLLMProvider({
		turns: [{ toolCalls: calls, finishReason: 'tool_calls' }, { text: 'done' }],
	})

const toolResults = (messages: readonly { role: string }[]) =>
	new Map(
		(messages as { role: string; toolCallId?: string; content: unknown }[])
			.filter((message) => message.role === 'tool')
			.map((message) => [message.toolCallId, String(message.content)]),
	)

describe('a call written after a question in the same reply', () => {
	it('does not run, and the model is told so beside the answer', async () => {
		const host = runtime(async () => answered)
		const provider = reply(
			{ id: 'look', name: 'look', args: {} },
			{ id: 'ask', name: 'ask_user_question', args: QUESTION },
			{ id: 'save', name: 'save', args: {} },
		)

		await drainQuery({
			...(await params(new InMemorySessionLog({ sessionId: SCOPE.sessionId }))),
			turnId: SCOPE.turnId,
			provider,
			toolsets: host.toolsets,
			questionParks: host.questionParks,
			pendingAnswers: host.pendingAnswers,
			messages: [{ role: 'user', content: 'save it' }],
			resumeHandler: async () => ({ action: 'continue' }) as HITLResumeDecision,
		})

		// What came before the question ran as it always has; what came after did not.
		expect(host.ran).toEqual(['look'])
		const results = toolResults(provider.requests[1]?.messages ?? [])
		expect(results.get('save')).toContain(NOT_RUN_BEHIND_QUESTION)
		expect(results.get('ask')).toContain('Draft')
		expect(results.get('look')).toContain('look done')
	})

	it('does not start while the reply arrives, though rules allow it and what came before did', async () => {
		const host = runtime(async () => answered)
		const provider = reply(
			{ id: 'save', name: 'save', args: {} },
			{ id: 'ask', name: 'ask_user_question', args: QUESTION },
			{ id: 'look', name: 'look', args: {} },
		)
		const log = new InMemorySessionLog({ sessionId: SCOPE.sessionId })

		await drainQuery({
			...(await params(log)),
			turnId: SCOPE.turnId,
			provider,
			toolsets: host.toolsets,
			questionParks: host.questionParks,
			pendingAnswers: host.pendingAnswers,
			messages: [{ role: 'user', content: 'save it' }],
			resumeHandler: async () => ({ action: 'continue' }) as HITLResumeDecision,
			authorizationGate: {
				enabled: true,
				rules: [{ type: 'allow_by_name', toolNames: ['save', 'look', 'ask_user_question'] }],
				allowReadOnlyTools: false,
				denyDangerousPatterns: false,
				logDecisions: false,
			},
		})

		const early: string[] = []
		for await (const { record } of log.read({ mode: 'tolerant' })) {
			if (record.type === 'tool_executing' && record.beforeReply === true)
				early.push(record.toolUseId)
		}
		expect(early).toEqual(['save'])
		expect(host.ran).toEqual(['save'])
		expect(toolResults(provider.requests[1]?.messages ?? []).get('look')).toContain(
			NOT_RUN_BEHIND_QUESTION,
		)
	})

	it('runs when the question before it could not be put at all', async () => {
		const host = runtime(async () => answered)
		const provider = reply(
			{ id: 'ask', name: 'ask_user_question', args: {} },
			{ id: 'save', name: 'save', args: {} },
		)

		await drainQuery({
			...(await params(new InMemorySessionLog({ sessionId: SCOPE.sessionId }))),
			turnId: SCOPE.turnId,
			provider,
			toolsets: host.toolsets,
			messages: [{ role: 'user', content: 'save it' }],
			resumeHandler: async () => ({ action: 'continue' }) as HITLResumeDecision,
		})

		// Nobody was asked anything, so there is no answer to wait for.
		expect(host.ran).toEqual(['save'])
	})

	/** Run the reply once and keep the log as a process killed at the park would leave it. */
	async function killedAt(
		parkType: 'user_question' | 'tool_review',
		start: Partial<Parameters<typeof drainQuery>[0]>,
		host: ReturnType<typeof runtime>,
		provider: MockLLMProvider,
	) {
		const sessionLog = new InMemorySessionLog({ sessionId: SCOPE.sessionId })
		// The handler answers only once the park is on the record, so the cut
		// below always finds it.
		let recorded: () => void = () => {}
		const parked = new Promise<void>((resolve) => {
			recorded = resolve
		})
		const append = sessionLog.append.bind(sessionLog)
		sessionLog.append = async (lease, draft) => {
			const entry = await append(lease, draft)
			if (
				draft.type === 'decision_requested' &&
				(draft.request as { type?: string }).type === parkType
			) {
				recorded()
			}
			return entry
		}
		const base = await params(sessionLog)
		await drainQuery({
			...base,
			turnId: SCOPE.turnId,
			provider,
			toolsets: host.toolsets,
			questionParks: host.questionParks,
			pendingAnswers: host.pendingAnswers,
			messages: [{ role: 'user', content: 'save it' }],
			parkRecordDelayMs: 0,
			resumeHandler: async () => {
				// A question's park is written before anybody is asked; only the
				// review's is delayed.
				if (parkType === 'tool_review') await parked
				return { action: 'approve_tools' } as HITLResumeDecision
			},
			...start,
		})
		const log = await rewriteSession(sessionLog, [SCOPE], (draft) => draft, {
			through: (draft) =>
				draft.type === 'decision_requested' &&
				(draft.request as { type?: string } | undefined)?.type === parkType,
		})
		const park = (await readParks(log)).find(
			(candidate) => candidate.pending.request.type === parkType,
		)
		if (!park || park.pending.resolvedAt !== undefined) {
			throw new Error(`no outstanding ${parkType} park to resume`)
		}
		return { log, park }
	}

	it('still does not run when the question is answered after a restart', async () => {
		const first = runtime(async () => answered)
		const { log } = await killedAt(
			'user_question',
			{},
			first,
			reply(
				{ id: 'ask', name: 'ask_user_question', args: QUESTION },
				{ id: 'save', name: 'save', args: {} },
			),
		)

		const second = runtime(async () => answered)
		const provider = new MockLLMProvider({ turns: [{ text: 'done' }] })
		const outcome = await resumeSession({
			...(await params(log)),
			scope: SCOPE,
			provider,
			toolsets: second.toolsets,
			pendingDecision: answered,
			resumeHandler: async () => ({ action: 'continue' }) as HITLResumeDecision,
		})

		expect(outcome.resumed).toBe(true)
		expect(second.ran).toEqual([])
		expect(toolResults(provider.requests[0]?.messages ?? []).get('save')).toContain(
			NOT_RUN_BEHIND_QUESTION,
		)
	})

	it('is not approved along with what the review showed before the question', async () => {
		// The review parks on the call ahead of the question. The one behind it
		// was never shown, so a yes to the review is not a yes to it.
		const first = runtime(async () => answered)
		const { log, park } = await killedAt(
			'tool_review',
			{
				authorizationGate: {
					enabled: true,
					rules: [],
					allowReadOnlyTools: true,
					denyDangerousPatterns: false,
					logDecisions: false,
				},
			},
			first,
			reply(
				{ id: 'save', name: 'save', args: {} },
				{ id: 'ask', name: 'ask_user_question', args: QUESTION },
				{ id: 'again', name: 'save', args: {} },
			),
		)
		const request = park.pending.request
		const shown = request.type === 'tool_review' ? request.toolCalls.map((call) => call.id) : []
		expect(shown).toContain('save')
		expect(shown).not.toContain('again')

		const second = runtime(async () => answered)
		const provider = new MockLLMProvider({ turns: [{ text: 'done' }] })
		const outcome = await resumeSession({
			...(await params(log)),
			scope: SCOPE,
			provider,
			toolsets: second.toolsets,
			pendingDecision: { action: 'approve_tools' },
			resumeHandler: async () => answered,
		})

		expect(outcome.resumed).toBe(true)
		expect(second.ran).toEqual(['save'])
		expect(toolResults(provider.requests[0]?.messages ?? []).get('again')).toContain(
			NOT_RUN_BEHIND_QUESTION,
		)
	})
})
