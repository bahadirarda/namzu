import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateSessionId } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { openSessions } from '../../integrations/sessions/store.js'
import type { AgentSession, SendOptions } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

/**
 * A decision taken from an approval card is a person's. The engine's answer to
 * its review prompt names that person, so the journal records the decision as
 * theirs and not as the approval policy's. The id is random, minted once in the
 * state folder, and says nothing about the account.
 */

let root: string
let cwd: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-acp-screen-consent-'))
	cwd = join(root, 'project')
	mkdirSync(cwd)
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

const ordinary = { id: 'c1', name: 'bash', input: { command: 'ls' }, isDestructive: false }

async function answeredWith(outcome: { kind: 'approve' } | { kind: 'reject'; feedback?: string }) {
	const request = { toolCalls: [ordinary] }
	let review: unknown
	const send = vi.fn((_messages: unknown, options: SendOptions) =>
		(async function* () {
			review = await options.onPermission?.(request as never)
			yield { kind: 'done', stopReason: 'end_turn' } as const
		})(),
	) as unknown as AgentSession['send']
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			probe: async () => ({
				preferences: { version: 3, providers: [{ id: 'mock' }], subagents: { active: [] } },
				detected: [],
			}),
			decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
			resolveProjectContext: (value: unknown) => value,
			openSessions: (dir: string) =>
				openSessions(dir, { stateRoot: join(root, 'state'), indexBackend: 'scan' }),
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
		} as unknown as AcpRuntimeDependencies,
	)
	const ask = vi.fn(async () => outcome)
	try {
		await runtime.gateway.prompt({
			// A conversation id as the engine makes them: the reply looks in its folder.
			sessionId: generateSessionId(),
			cwd,
			prompt: 'Look at the screen',
			history: [],
			signal: new AbortController().signal,
			onEvent() {},
			ask,
			filesystem: undefined,
		})
	} finally {
		await runtime.close()
	}
	return { ask, review }
}

describe('the answer the engine gets for a card a person answered', () => {
	it('names the person on an approval and on a refusal', async () => {
		const approved = await answeredWith({ kind: 'approve' })
		expect(approved.review).toMatchObject({
			kind: 'approve',
			answeredBy: { kind: 'user', userId: expect.any(String), tenantId: expect.any(String) },
		})
		const refused = await answeredWith({ kind: 'reject', feedback: 'no' })
		expect(refused.review).toMatchObject({ kind: 'reject', feedback: 'no' })
		expect((refused.review as { answeredBy?: { kind: string } }).answeredBy?.kind).toBe('user')
	})

	it('uses the same id for both answers', async () => {
		const a = await answeredWith({ kind: 'approve' })
		const b = await answeredWith({ kind: 'approve' })
		expect((a.review as { answeredBy: { userId: string } }).answeredBy.userId).toBe(
			(b.review as { answeredBy: { userId: string } }).answeredBy.userId,
		)
	})
})
