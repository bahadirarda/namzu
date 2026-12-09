/**
 * The Overview's first turn offers a short list of tools, enforced where the turn's tool list is built:
 * whatever the model might try, no tool that starts a thread, edits a file or runs a command is offered or
 * callable in that turn, and the session's own list is back for the next one.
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
import { OVERVIEW_FIRST_TURN_TOOLS } from '../../integrations/threads/first-turn.js'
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

const toolNames = (request: ChatCompletionParams): string[] =>
	(request.tools ?? []).map((tool) => tool.function.name)

async function sayWith(session: AgentSession, text: string, onlyTools?: readonly string[]) {
	for await (const _ of session.send([createUserMessage(text)], {
		...(onlyTools ? { onlyTools } : {}),
	})) {
		// The events are not the subject here.
	}
}

const NEVER_IN_THE_FIRST_TURN = [
	'start_thread',
	'message_thread',
	'stop_thread',
	'bash',
	'write',
	'edit',
	'agent',
	'workflow',
	'search_tools',
]

describe('the Overview first turn tool list', () => {
	it('is the looking tools and one memory note, and nothing that starts, edits or runs', () => {
		expect([...OVERVIEW_FIRST_TURN_TOOLS].sort()).toEqual([
			'glob',
			'grep',
			'ls',
			'read',
			'save_memory',
		])
	})

	it('offers only those tools to the model, with the thread tools mounted on the session', async () => {
		script({ responseText: 'Hello.' })
		const session = await open({
			askUser: true,
			overview: { enabled: () => true, of: () => ({ id: 'p1', name: 'Website' }) },
		})
		await sayWith(session, 'Greet.', OVERVIEW_FIRST_TURN_TOOLS)
		const offered = toolNames(requests[0] as ChatCompletionParams)
		expect(offered).toContain('read')
		for (const name of offered) expect(OVERVIEW_FIRST_TURN_TOOLS).toContain(name)
		for (const name of NEVER_IN_THE_FIRST_TURN) expect(offered).not.toContain(name)
	})

	it('leaves the session’s own tool list alone for the next turn', async () => {
		script({ responseText: 'Hello.' })
		const session = await open({
			askUser: true,
			toolLoading: 'eager',
			overview: { enabled: () => true, of: () => ({ id: 'p1', name: 'Website' }) },
		})
		await sayWith(session, 'Greet.', OVERVIEW_FIRST_TURN_TOOLS)
		await sayWith(session, 'Now work.')
		const next = toolNames(requests[1] as ChatCompletionParams)
		for (const name of ['start_thread', 'bash', 'read']) expect(next).toContain(name)
	})
})
