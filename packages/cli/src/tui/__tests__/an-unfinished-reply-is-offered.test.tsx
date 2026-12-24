/**
 * Opening a conversation whose last reply never ended, because the program was closed or killed,
 * says so and offers to go on. Enter continues it in a new reply that reads the whole saved
 * conversation; Esc only takes the offer away; nothing runs by itself.
 *
 * The store is real: the cut turn is a log with a start, the person's message and no end.
 */

import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	type Message,
	createUserMessage,
	generateMessageId,
	generateScheduleRunId,
	generateTurnId,
} from '@namzu/sdk'
import { render } from 'ink-testing-library'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import type { Preferences } from '../../integrations/providers/index.js'
import {
	openConversationLog,
	openSessions,
	readConversationRecords,
	startConversation,
} from '../../integrations/sessions/store.js'
import { confirmedJob, sandbox } from '../../schedule/__tests__/fixtures.js'
import { readState, writeState } from '../../schedule/store/state.js'
import { fakeAgentSession } from '../__fixtures__/agent-session.js'
import type { AgentEvent } from '../agent.js'
import { CUT_REPLY_CONTINUATION, continuationOf } from '../unfinished-reply.js'

const PREFS: Preferences = { version: 3, providers: [{ id: 'openai' }], subagents: { active: [] } }
const OFFER = 'The last reply did not finish. Press Enter'

const sends: (readonly Message[])[] = []

vi.mock('../../integrations/trust/store.js', () => ({ isTrusted: () => true, trustDir: () => {} }))
vi.mock('../../integrations/updates.js', () => ({ checkUpdates: async () => [] }))
vi.mock('../../user-commands/store.js', () => ({ discoverUserCommands: () => [] }))
vi.mock('../agent.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../agent.js')>()),
	probeAgentSession: async () => ({ preferences: PREFS, needsRepickReason: null, detected: [] }),
	createAgentSession: async () =>
		fakeAgentSession({
			send: async function* (messages): AsyncIterable<AgentEvent> {
				sends.push([...messages])
				yield { kind: 'delta', text: 'Carried on.' } as AgentEvent
				yield { kind: 'done', stopReason: 'end_turn' } as AgentEvent
			},
		}),
}))

const { App } = await import('../App.js')

const roots: string[] = []
const mounted: Array<{ unmount: () => void }> = []
afterEach(() => {
	for (const harness of mounted.splice(0)) harness.unmount()
	for (const root of roots.splice(0)) removeTempDir(root)
	sends.length = 0
})

const flat = (frame: string | undefined) => (frame ?? '').replace(/\s+/g, ' ')

/** A conversation that holds one turn with the person's message and no end. */
async function cutTurn(sessions: Awaited<ReturnType<typeof openSessions>>) {
	const sessionId = await startConversation(sessions)
	const log = openConversationLog(sessions, sessionId)
	const lease = await log.claim({ holder: 'fixture', ttlMs: 30_000 })
	if (!lease) throw new Error('fixture requires the writer lease')
	const turnId = generateTurnId()
	const messageId = generateMessageId()
	await log.beginTurn(lease, {
		turnId,
		userMessageId: messageId,
		config: { model: 'test-model', tokenBudget: 100_000, timeoutMs: 600_000 },
	})
	await log.append(lease, {
		type: 'message',
		turnId,
		messageId,
		role: 'user',
		kind: 'prompt',
		content: createUserMessage('write the report'),
	})
	await log.release(lease)
	return { sessionId, turnId }
}

/** Open the terminal on such a conversation. */
async function openCutConversation() {
	const cwd = await mkdtemp(join(tmpdir(), 'namzu-cut-reply-'))
	roots.push(cwd)
	const sessions = await openSessions(cwd)
	const { sessionId, turnId } = await cutTurn(sessions)

	const harness = render(
		<App ctx={{ cwd, version: '0.0.0-test', initialConversationId: sessionId }} />,
	)
	mounted.push(harness)
	await vi.waitFor(() => expect(flat(harness.lastFrame())).toContain(OFFER))
	const activeTurn = async () =>
		(await readConversationRecords(sessions, sessionId, 'tolerant'))?.activeTurn?.turnId
	return { harness, turnId, activeTurn }
}

describe('a reply that did not finish', () => {
	it('is offered on opening, and Enter goes on with it in a new reply', async () => {
		const { harness, turnId, activeTurn } = await openCutConversation()
		expect(sends).toHaveLength(0)
		expect(await activeTurn()).toBe(turnId)

		harness.stdin.write('\r')

		await vi.waitFor(() => expect(flat(harness.lastFrame())).toContain('Carried on.'))
		expect(sends).toHaveLength(1)
		expect(sends[0]?.map((message) => message.content)).toEqual(
			expect.arrayContaining(['write the report', expect.stringContaining(CUT_REPLY_CONTINUATION)]),
		)
		// The cut turn is closed; the new reply is not a second run of it.
		expect(await activeTurn()).toBeUndefined()
	})

	it('is left alone once Esc takes the offer away, and a message starts a reply of its own', async () => {
		const { harness, turnId, activeTurn } = await openCutConversation()
		await vi.waitFor(() => expect(flat(harness.lastFrame())).toContain('esc dismiss'))
		harness.stdin.write('\u001b')
		await vi.waitFor(() => expect(flat(harness.lastFrame())).not.toContain('esc dismiss'))
		// Enter on the empty box no longer goes on with it.
		harness.stdin.write('\r')
		expect(await activeTurn()).toBe(turnId)

		harness.stdin.write('something else')
		await vi.waitFor(() => expect(flat(harness.lastFrame())).toContain('❯ something else'))
		harness.stdin.write('\r')
		await vi.waitFor(() => expect(flat(harness.lastFrame())).toContain('Carried on.'))
		expect(sends).toHaveLength(1)
		expect(sends[0]?.at(-1)?.content).toBe('something else')
		expect(JSON.stringify(sends[0])).not.toContain(CUT_REPLY_CONTINUATION.slice(0, 40))
	})
})

describe('a reply a scheduled run is still on', () => {
	it('is left to the scheduler, not continued under this terminal', async () => {
		const sb = sandbox()
		roots.push(sb.root)
		const sessions = await openSessions(sb.project, { stateRoot: sb.home })
		const { sessionId, turnId } = await cutTurn(sessions)
		// A run waiting out its service reads as paused.
		const turn = { turnId, paused: true }
		// With no run on it, such a reply goes on from its saved step.
		expect(await continuationOf(sessions, sessionId, turn)).toEqual({ from: 'saved-step' })

		const job = confirmedJob(sb)
		writeState(sb.paths, {
			...readState(sb.paths, job.id),
			activeRun: {
				runId: generateScheduleRunId(),
				key: 'manual-test',
				trigger: 'manual',
				startedAt: new Date().toISOString(),
				daemonEpoch: 'test',
				status: 'running',
				sessionId,
			},
		})

		expect(await continuationOf(sessions, sessionId, turn)).toEqual({
			from: 'nowhere',
			why: 'This reply belongs to a scheduled run, so it is left to its task. /schedule shows it.',
		})
	})
})
