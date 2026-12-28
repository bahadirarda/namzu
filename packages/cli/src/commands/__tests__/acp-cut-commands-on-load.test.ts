import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Message, asSessionId } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import type { Preferences } from '../../integrations/providers/index.js'
import {
	closeSessions,
	openSessions,
	startConversation,
} from '../../integrations/sessions/store.js'
import { JOBS_CUT_NOTIFICATION, WORKFLOW_CAPABILITY } from '../../integrations/workflows/desktop.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import type { SendOptions } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { createDesktopHostExtensions } from '../desktop-host.js'

/**
 * Commands that were cut off when a conversation was last closed are named to the app as it
 * opens: to one that draws the line, and once per session, not on a later load of the same one.
 */

// The engine that started the command is gone, whatever the machine's process table says.
vi.mock('../../integrations/extensions/proc-start.js', async (actual) => ({
	...(await actual<typeof import('../../integrations/extensions/proc-start.js')>()),
	pidAlive: () => false,
}))

let root: string
let cwd: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-cut-load-'))
	cwd = join(root, 'project')
	mkdirSync(join(cwd, '.git'), { recursive: true })
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
})
afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllEnvs()
	removeTempDir(root)
})

async function fixture(offers: boolean) {
	const preferences: Preferences = {
		version: 3,
		providers: [{ id: 'zen', model: 'selected' }],
		allowCapabilityMismatch: true,
		subagents: { active: [] },
	}
	const announced: Record<string, unknown>[] = []
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (wire: string) => ({ sessionId: asSessionId(wire) }),
			probe: async () => ({
				preferences,
				detected: [
					{ entry: { id: 'zen', label: 'Zen', defaultModel: 'selected' }, apiKey: 'synthetic' },
				],
				needsRepickReason: null,
			}),
			createSession: async () => ({
				hasProvider: true,
				errorHint: null,
				mcpFailed: [],
				close: async () => {},
				reasoningEffortLevels: ['low'] as const,
				reasoningEffortDefault: 'low' as const,
				jobs: () => [],
				send: (messages: readonly Message[], options: SendOptions) =>
					(async function* () {
						options.onConversationMessages?.(messages)
						yield { kind: 'done', stopReason: 'end_turn' } as const
					})(),
			}),
			describeReasoning: async () => ({ effortLevels: ['low'] as const, effortDefault: 'low' }),
			readPlugins: async () => ({ plugins: [], live: false, canChange: false }),
			resolveProjectContext: (ctx: unknown) => ctx,
		} as unknown as AcpRuntimeDependencies,
		{
			clientOffers: (name: string) => offers && name === WORKFLOW_CAPABILITY,
			announce: (method, params) => {
				if (method === JOBS_CUT_NOTIFICATION) announced.push(params)
			},
		},
	)
	createDesktopHostExtensions(runtime, cwd)['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state)
	const dir = state.paths.sessionDir({ sessionId })
	mkdirSync(dir, { recursive: true })
	appendFileSync(state.paths.sessionLog({ sessionId }), '')
	writeFileSync(
		join(dir, 'job-ends.jsonl'),
		`${JSON.stringify({ jobId: 'job_1', started: { command: 'make all', pid: 4242, at: 1 } })}\n`,
	)
	closeSessions(state)
	return { runtime, sessionId, announced }
}

it('names them as the conversation opens, to a client that draws the line', async () => {
	const f = await fixture(true)
	try {
		await f.runtime.gateway.load?.(f.sessionId, cwd)
		expect(f.announced).toEqual([{ sessionId: f.sessionId, commands: ['make all'] }])
	} finally {
		await f.runtime.close()
	}
})

it('says nothing to a client that does not', async () => {
	const f = await fixture(false)
	try {
		await f.runtime.gateway.load?.(f.sessionId, cwd)
		expect(f.announced).toEqual([])
	} finally {
		await f.runtime.close()
	}
})

it('says nothing when the conversation already has its session', async () => {
	const f = await fixture(true)
	try {
		await f.runtime.gateway.prompt({
			sessionId: f.sessionId,
			prompt: 'Go on',
			cwd,
			history: [],
			filesystem: undefined,
			signal: new AbortController().signal,
			onEvent: () => {},
			ask: async () => ({ kind: 'approve' }),
		})
		await f.runtime.gateway.load?.(f.sessionId, cwd)
		expect(f.announced).toEqual([])
	} finally {
		await f.runtime.close()
	}
})
