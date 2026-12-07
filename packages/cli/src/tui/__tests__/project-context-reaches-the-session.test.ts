/**
 * What a desktop project's settings say reaches the model: the brief rides in every request of a
 * new conversation (request-only context, never a message in the history), and the model and effort
 * chosen for helper agents are what an agent the conversation starts runs on when the call names none.
 */
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	type ChatCompletionParams,
	MockLLMProvider,
	ProviderRegistry,
	createUserMessage,
} from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { createProjectContextHolder } from '../../commands/desktop-project-context.js'
import type { DetectedProvider, Preferences } from '../../integrations/providers/index.js'
import { ensureRegistered } from '../../integrations/providers/register.js'
import { PROVIDER_REGISTRY } from '../../integrations/providers/registry.js'
import { openSessions, startConversation } from '../../integrations/sessions/store.js'
import type { AgentSession, AgentSessionOptions } from '../agent.js'

let root: string
let appHome: string
let cwd: string
const requests: ChatCompletionParams[] = []
const sessions: AgentSession[] = []
const prefs: Preferences = {
	version: 3,
	providers: [{ id: 'anthropic', model: 'claude-sonnet-4-5' }],
	subagents: { active: [] },
}
const detected: DetectedProvider[] = [
	{
		entry: PROVIDER_REGISTRY['anthropic'],
		source: { kind: 'session' },
		apiKey: 'synthetic-not-a-real-key',
		alternatives: [],
	},
]

beforeEach(async () => {
	root = mkdtempSync(join(tmpdir(), 'namzu-project-context-'))
	appHome = join(root, 'app-home')
	cwd = join(root, 'checkout')
	mkdirSync(appHome)
	mkdirSync(join(cwd, '.git'), { recursive: true })
	mkdirSync(join(cwd, '.namzu'))
	vi.stubEnv('NAMZU_HOME', appHome)
	vi.stubEnv('NAMZU_SUBAGENT_MODEL', undefined as unknown as string)
	vi.stubEnv('NAMZU_EFFORT_LEVEL', undefined as unknown as string)
	vi.stubGlobal(
		'fetch',
		vi.fn(() => {
			throw new Error('Network forbidden in this test')
		}),
	)
	requests.length = 0
	await ensureRegistered('anthropic')
})

afterEach(async () => {
	await Promise.all(sessions.splice(0).map((session) => session.close()))
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
	vi.unstubAllEnvs()
	removeTempDir(root)
})

function script(turns: ConstructorParameters<typeof MockLLMProvider>[0]) {
	vi.spyOn(ProviderRegistry, 'createProvider').mockImplementation(
		() =>
			new MockLLMProvider({
				...turns,
				onRequest: (params) =>
					requests.push({ ...params, messages: structuredClone(params.messages) }),
			}),
	)
}

async function open(extra: Partial<AgentSessionOptions>) {
	const state = await openSessions(cwd, { stateRoot: appHome })
	const scope = {
		sessionId: await startConversation(state),
		topicId: state.topicId,
		projectId: state.projectId,
		tenantId: state.tenantId,
	}
	const { createAgentSession } = await import('../agent.js')
	const session = await createAgentSession(prefs, detected, {
		cwd,
		stateRoot: appHome,
		scope,
		sandbox: { enabled: false },
		permissionMode: 'auto',
		limits: { maxIterations: 4, tokenBudget: 100_000 },
		memory: { select: 'off' },
		...extra,
	})
	sessions.push(session)
	expect(session.hasProvider, session.errorHint ?? undefined).toBe(true)
	return session
}

async function say(session: AgentSession, text: string) {
	let durable = ''
	for await (const _ of session.send([createUserMessage(text)], {
		onConversationMessages: (messages) => {
			durable = JSON.stringify(messages)
		},
	})) {
		// The events are not the subject here.
	}
	return durable
}

const stepContext = (request: ChatCompletionParams): string =>
	request.messages
		.filter(
			(message) =>
				message.role === 'user' &&
				message.source?.type === 'runtime-context' &&
				message.source.kind === 'step-context',
		)
		.map((message) => String(message.content))
		.join('\n')

describe('the project brief', () => {
	it('is in the request of a new conversation and not in its history', async () => {
		script({ responseText: 'ok' })
		const holder = createProjectContextHolder()
		holder.extensions['namzu/project/context']?.({ brief: 'BRIEF_MARKER ship the invoice export' })
		const session = await open({ projectBrief: () => holder.read().brief })
		const durable = await say(session, 'Hello there.')
		expect(requests).toHaveLength(1)
		expect(stepContext(requests[0] as ChatCompletionParams)).toContain(
			'BRIEF_MARKER ship the invoice export',
		)
		// It is context for the model, not a message the person sent.
		expect(durable).not.toContain('BRIEF_MARKER')
	})

	it('is in each request of the conversation once, and a helper agent it starts does not repeat it', async () => {
		script({
			turns: [
				{ toolCalls: [{ name: 'Agent', args: { description: 'probe', prompt: 'Report done.' } }] },
				{ text: 'child done' },
				{ text: 'parent done' },
			],
		})
		const session = await open({ projectBrief: () => 'ONCE_MARKER write the report' })
		await say(session, 'Start a helper.')
		const counts = requests.map((request) => stepContext(request).split('Project goal:').length - 1)
		expect(counts.length).toBeGreaterThanOrEqual(3)
		// The conversation's own requests carry it exactly once each; the helper's request carries it at most once.
		for (const [index, count] of counts.entries())
			expect(count, `request ${index}`).toBeLessThanOrEqual(1)
		expect(counts[0]).toBe(1)
		expect(JSON.stringify(requests.map((request) => request.messages))).not.toContain(
			'ONCE_MARKERONCE_MARKER',
		)
	})
	it('follows a change the app makes between turns, and a cleared brief is gone', async () => {
		script({ responseText: 'ok' })
		const holder = createProjectContextHolder()
		holder.extensions['namzu/project/context']?.({ brief: 'FIRST_BRIEF' })
		const session = await open({ projectBrief: () => holder.read().brief })
		await say(session, 'One.')
		holder.extensions['namzu/project/context']?.({ brief: 'SECOND_BRIEF' })
		await say(session, 'Two.')
		holder.extensions['namzu/project/context']?.({})
		await say(session, 'Three.')
		expect(stepContext(requests[0] as ChatCompletionParams)).toContain('Project goal:')
		expect(stepContext(requests[0] as ChatCompletionParams)).toContain('FIRST_BRIEF')
		expect(stepContext(requests[1] as ChatCompletionParams)).toContain('SECOND_BRIEF')
		expect(stepContext(requests[2] as ChatCompletionParams)).not.toContain('BRIEF')
	})

	it('adds nothing when the host holds no project brief', async () => {
		script({ responseText: 'ok' })
		const session = await open({})
		await say(session, 'Hello.')
		expect(stepContext(requests[0] as ChatCompletionParams)).not.toContain('Project goal:')
	})
})

describe('the helper agents choice', () => {
	it('is the model and effort of an agent the conversation starts when the call names none', async () => {
		script({
			turns: [
				{
					toolCalls: [
						{
							name: 'Agent',
							args: { description: 'probe', prompt: 'Report the word done.' },
						},
					],
				},
				{ text: 'child done' },
				{ text: 'parent done' },
			],
		})
		const session = await open({
			helperModel: () => ({ model: 'anthropic/claude-haiku-4-5', effort: 'low' }),
		})
		await say(session, 'Start a helper.')
		const child = requests.find((request) => request.model === 'claude-haiku-4-5')
		expect(child, JSON.stringify(requests.map((r) => r.model))).toBeDefined()
		expect(child?.effort).toBe('low')
		// The conversation's own request keeps its own model.
		expect(requests[0]?.model).toBe('claude-sonnet-4-5')
	})

	it('leaves agents on the conversation model when the project chose nothing', async () => {
		script({
			turns: [
				{ toolCalls: [{ name: 'Agent', args: { description: 'probe', prompt: 'Report.' } }] },
				{ text: 'child done' },
				{ text: 'parent done' },
			],
		})
		const session = await open({})
		await say(session, 'Start a helper.')
		expect(new Set(requests.map((request) => request.model))).toEqual(
			new Set(['claude-sonnet-4-5']),
		)
	})
})

describe('the folder the app chose for a conversation', () => {
	it('rides in each request of that conversation, as context and not as history', async () => {
		script({ responseText: 'ok' })
		const holder = createProjectContextHolder()
		holder.extensions['namzu/project/session-folder']?.({
			sessionId: 'one',
			folder: '/work/api-server',
		})
		const session = await open({ projectFolder: () => holder.sessionFolder('one') })
		const durable = await say(session, 'Hello there.')
		const context = stepContext(requests[0] as ChatCompletionParams)
		expect(context).toContain('Work folder:')
		expect(context).toContain('/work/api-server')
		expect(durable).not.toContain('/work/api-server')
	})

	it('is another conversation’s own, and a cleared choice is gone', () => {
		const holder = createProjectContextHolder()
		holder.extensions['namzu/project/session-folder']?.({ sessionId: 'a', folder: '/work/a' })
		holder.extensions['namzu/project/session-folder']?.({ sessionId: 'b', folder: '/work/b' })
		expect(holder.sessionFolder('a')).toBe('/work/a')
		expect(holder.sessionFolder('b')).toBe('/work/b')
		holder.extensions['namzu/project/session-folder']?.({ sessionId: 'a' })
		expect(holder.sessionFolder('a')).toBeUndefined()
		expect(holder.sessionFolder('b')).toBe('/work/b')
	})

	it('refuses a folder that is not an absolute path', () => {
		const holder = createProjectContextHolder()
		expect(() =>
			holder.extensions['namzu/project/session-folder']?.({ sessionId: 'a', folder: 'relative' }),
		).toThrow(/absolute/)
		expect(() =>
			holder.extensions['namzu/project/session-folder']?.({ folder: '/work/a' }),
		).toThrow(/not valid/)
	})

	it('adds nothing when no folder was chosen', async () => {
		script({ responseText: 'ok' })
		const session = await open({ projectFolder: () => undefined })
		await say(session, 'Hello.')
		expect(stepContext(requests[0] as ChatCompletionParams)).not.toContain('Work folder:')
	})
})
