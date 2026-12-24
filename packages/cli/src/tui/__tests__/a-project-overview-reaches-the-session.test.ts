/**
 * A project's Overview: with the setting on, the conversation the app named as the Overview is told what it
 * is and offered the five thread tools; any other conversation of the project, and the Overview itself once
 * the setting is off, is neither told nor offered.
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

const toolNames = (request: ChatCompletionParams): string[] =>
	(request.tools ?? []).map((tool) => tool.function.name)

const THREAD_TOOLS = [
	'list_threads',
	'message_thread',
	'read_thread',
	'start_thread',
	'stop_thread',
]

describe('a project Overview conversation', () => {
	it('is told what it is, in every request, and is offered the thread tools', async () => {
		script({ responseText: 'ok' })
		const session = await open({
			askUser: true,
			overview: { enabled: () => true, of: () => ({ id: 'p1', name: 'Website' }) },
		})
		await say(session, 'Hello.')
		const request = requests[0] as ChatCompletionParams
		expect(stepContext(request)).toContain('project conversation of the project "Website"')
		expect(toolNames(request)).toEqual(expect.arrayContaining(THREAD_TOOLS))
	})

	it('is not told and not offered anything when the setting is off', async () => {
		script({ responseText: 'ok' })
		const session = await open({
			askUser: true,
			overview: { enabled: () => false, of: () => ({ id: 'p1', name: 'Website' }) },
		})
		await say(session, 'Hello.')
		const request = requests[0] as ChatCompletionParams
		expect(stepContext(request)).not.toContain('Overview')
		for (const name of THREAD_TOOLS) expect(toolNames(request)).not.toContain(name)
	})

	it('leaves every other conversation of the project alone', async () => {
		script({ responseText: 'ok' })
		const session = await open({
			askUser: true,
			overview: { enabled: () => true, of: () => undefined },
		})
		await say(session, 'Hello.')
		const request = requests[0] as ChatCompletionParams
		expect(stepContext(request)).not.toContain('Overview')
		for (const name of THREAD_TOOLS) expect(toolNames(request)).not.toContain(name)
	})

	it('stops telling the model once the setting is turned off between turns', async () => {
		script({ responseText: 'ok' })
		let on = true
		const session = await open({
			askUser: true,
			overview: { enabled: () => on, of: () => ({ id: 'p1', name: 'Website' }) },
		})
		await say(session, 'One.')
		on = false
		await say(session, 'Two.')
		expect(stepContext(requests[0] as ChatCompletionParams)).toContain(
			'project conversation of the project',
		)
		expect(stepContext(requests[1] as ChatCompletionParams)).not.toContain(
			'project conversation of the project',
		)
	})
})
