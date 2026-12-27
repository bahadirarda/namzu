/**
 * A task whose runs are turns in the conversation it was made in. What is
 * pinned: the run is a turn there, with the history, and starts no
 * conversation, title or model of its own; it does nothing while that
 * conversation replies or waits for the person, and is queued again as the same
 * occurrence; an archived conversation pauses the task; a turn the run leaves
 * open is closed; and nothing that archives or deletes a run's own session ever
 * takes the person's conversation.
 */

import { rmSync } from 'node:fs'
import { NOOP_LOGGER, asSessionId, generateScheduleRunId } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { answerModelsListing } from '../../__fixtures__/models-endpoint.js'
import { createDesktopScheduleEdit } from '../../commands/desktop-host-schedule-edit.js'
import { scheduleBoundSessions } from '../../integrations/sessions/cleanup.js'
import {
	type CliSessions,
	archiveConversation,
	closeSessions,
	displayTitleOf,
	listRecent,
	openConversationLog,
	openSessions,
	readConversationRecords,
	startConversation,
} from '../../integrations/sessions/store.js'
import { __resetCliLoggerForTests } from '../../logging.js'
import { createAgentSession } from '../../tui/agent.js'
import { nextTimeEndsWait, waitEnd } from '../approval.js'
import {
	continuedConversationIds,
	conversationTaken,
	pauseTasksContinuing,
} from '../conversation.js'
import { type FireSpawnRequest, ScheduleDaemon, type SpawnedRun } from '../daemon/daemon.js'
import { sessionsToArchive } from '../daemon/retention.js'
import { sessionFacts } from '../daemon/sessions.js'
import { readSourceDeliveries } from '../delivery.js'
import { runFire } from '../fire/fire.js'
import { readRunResult, writeRunResult } from '../fire/result.js'
import { scheduledSessionElsewhere } from '../resume-command.js'
import { claimOccurrence } from '../store/claims.js'
import { foldHistory, readHistory } from '../store/history.js'
import { createJob, deleteJob, readJob, updateJob } from '../store/jobs.js'
import { readRunModel } from '../store/run-model.js'
import { readState, writeState } from '../store/state.js'
import type { ScheduleJob, ScheduleRunResult, SourceConversationDelivery } from '../types.js'
import {
	DEEPSEEK,
	type Sandbox,
	completion,
	confirmedJob,
	recordingContext,
	sandbox,
} from './fixtures.js'

// Passed through to the real one; a test reads what it answered, to act between two looks.
vi.mock('../conversation.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../conversation.js')>()
	return { ...actual, conversationTaken: vi.fn(actual.conversationTaken) }
})

let sb: Sandbox
let sessions: CliSessions
let delivery: SourceConversationDelivery
let responses: (() => Response)[]
let asked: string[]

beforeEach(async () => {
	sb = sandbox()
	sessions = await openSessions(sb.project, { stateRoot: sb.home })
	const sessionId = await startConversation(sessions)
	delivery = {
		kind: 'source-conversation',
		sessionId,
		projectSlug: sessions.slug,
		projectId: sessions.projectId,
		tenantId: sessions.tenantId,
		continues: true,
	}
	responses = []
	asked = []
	vi.stubGlobal(
		'fetch',
		answerModelsListing(
			vi.fn<typeof fetch>(async (_input, init) => {
				asked.push(String(init?.body))
				return responses.shift()?.() ?? completion()
			}),
		),
	)
})

afterEach(() => {
	closeSessions(sessions)
	vi.unstubAllGlobals()
	vi.unstubAllEnvs()
	vi.restoreAllMocks()
	__resetCliLoggerForTests()
	sb.cleanup()
})

const agent = {
	probeAgentSession: async () => ({
		preferences: null,
		needsRepickReason: null,
		detected: [DEEPSEEK],
		credentialGap: null,
	}),
	createAgentSession,
}

const continuing = (over: Parameters<typeof confirmedJob>[1] = {}, now?: Date): ScheduleJob =>
	confirmedJob(sb, { delivery, ...over }, now)

async function fire(job: ScheduleJob, deps: Partial<Parameters<typeof runFire>[3]> = {}) {
	const runId = generateScheduleRunId()
	// Not the time the scheduler tests come due at, which would then be taken already.
	const key = String(Date.parse('2026-09-22T03:00:00Z') + asked.length)
	claimOccurrence(sb.paths, {
		jobId: job.id,
		key,
		runId,
		daemonEpoch: 'test',
		at: new Date().toISOString(),
	})
	await runFire(
		recordingContext(),
		sb.paths,
		{ jobId: job.id, runId, key, revision: job.revision, trigger: 'scheduled' },
		{ agent, keepLogging: true, env: { HOME: sb.osHome }, ...deps },
	)
	const result = readRunResult(sb.paths, job.id, runId)
	if (!result) throw new Error('the run left no result')
	return result
}

const ref = () => ({
	home: sb.home,
	projectSlug: delivery.projectSlug,
	sessionId: delivery.sessionId,
})
const conversation = async () => {
	const read = await readConversationRecords(sessions, asSessionId(delivery.sessionId), 'tolerant')
	if (!read) throw new Error('the conversation cannot be read')
	return read
}
/** A tool call the job's rules hold for a person. */
const heldWrite = () => completion({ name: 'write', input: { path: 'note.txt', content: 'x' } })
const holdsWrites = {
	permissions: { rules: { read: 'allow' as const }, unmatched: 'park' as const },
}

describe('a run that goes on in its conversation', () => {
	it('is the next turn there: the history is sent, and no conversation, title or model is made', async () => {
		const job = continuing()
		responses = [() => completion()]
		const first = await fire(job)
		expect(first).toMatchObject({
			status: 'completed',
			inConversation: true,
			sessionId: delivery.sessionId,
			v: 4,
		})
		const title = displayTitleOf(await conversation())
		const second = await fire(job)
		expect(second).toMatchObject({ status: 'completed', sessionId: delivery.sessionId })
		// The reply of the first turn is part of what the second is asked with.
		expect(asked.at(-1)).toContain('All dependencies are current.')
		expect(await listRecent(sessions, 10)).toHaveLength(1)
		expect(displayTitleOf(await conversation())).toBe(title)
		expect(title).not.toContain('Scheduled:')
		expect(readRunModel(sb.paths, delivery.sessionId)).toBeUndefined()
	})

	it('runs under the task permissions, and its question waits in the conversation', async () => {
		const job = continuing(holdsWrites)
		responses = [heldWrite]
		const parked = await fire(job)
		expect(parked).toMatchObject({ status: 'awaiting-approval', sessionId: delivery.sessionId })
		expect((await sessionFacts(ref()))?.activeTurn?.paused).toBeTruthy()

		// The next time neither asks the model nor touches the question that waits.
		const before = asked.length
		const next = await fire(job)
		expect(next).toMatchObject({ status: 'cancelled', transient: 'conversation-busy' })
		expect(next.reason).toContain('waiting for you')
		expect(asked).toHaveLength(before)
		expect((await sessionFacts(ref()))?.activeTurn?.turnId).toBe(parked.turnId)
	})

	it('does nothing while a reply is running there', async () => {
		const job = continuing()
		const log = openConversationLog(sessions, asSessionId(delivery.sessionId))
		const lease = await log.claim({ holder: 'the person', ttlMs: 60_000 })
		if (!lease) throw new Error('no lease')
		try {
			const result = await fire(job)
			expect(result).toMatchObject({ status: 'cancelled', transient: 'conversation-busy' })
			expect(result.reason).toContain('still replying')
			expect(asked).toHaveLength(0)
		} finally {
			await log.release(lease)
		}
	})

	it('waits where it is when the conversation is taken after its gate ran', async () => {
		const job = continuing({
			gate: { command: 'ls inbox' },
			permissions: { rules: {}, unmatched: 'deny' },
		})
		const log = openConversationLog(sessions, asSessionId(delivery.sessionId))
		let lease: Awaited<ReturnType<typeof log.claim>>
		let gates = 0
		const actual = await vi.importActual<typeof import('../conversation.js')>('../conversation.js')
		let found = 0
		vi.mocked(conversationTaken).mockImplementation(async (home, source) => {
			const by = await actual.conversationTaken(home, source)
			// The reply ends once the run has seen it going on.
			if (by && found++ === 0 && lease) await log.release(lease)
			return by
		})
		const result = await fire(job, {
			env: { ...process.env, HOME: sb.osHome },
			gateRunner: async () => {
				gates += 1
				// The person starts a reply while the gate runs.
				lease = await log.claim({ holder: 'the person', ttlMs: 60_000 })
				return { stdout: 'one item', stderr: '', exitCode: 0, timedOut: false }
			},
		})
		// Queued again it would run its gate again, and what the gate took would be lost.
		expect(result.status).toBe('completed')
		expect(gates).toBe(1)
		expect(found).toBe(1)
	})

	it('asks the model nothing once the conversation is archived, and says why', async () => {
		const job = continuing()
		await archiveConversation(sessions, asSessionId(delivery.sessionId))
		const result = await fire(job)
		expect(result.status).toBe('blocked-config')
		expect(result.reason).toContain('archived or deleted')
		expect(asked).toHaveLength(0)
	})
})

describe('the task itself', () => {
	it('is saved in a format an older scheduler leaves alone, and read back the same', () => {
		const job = continuing()
		expect(job.v).toBe(5)
		expect(readJob(sb.paths, job.id)).toEqual(job)
		const elsewhere = confirmedJob(sb, {
			name: 'posts-back',
			delivery: { ...delivery, continues: false },
		})
		expect(elsewhere.v).toBeLessThan(4)
	})

	it('cannot be a pure script, which has no reply', () => {
		expect(() =>
			continuing({
				runKind: 'script',
				script: { body: 'echo check', shell: 'sh' },
				permissions: { rules: { bash: 'allow' }, unmatched: 'deny' },
			}),
		).toThrow(/cannot go on in a conversation/)
	})

	it('can be switched to a conversation per run and back, but not moved while it goes on', async () => {
		const job = continuing()
		vi.stubEnv('NAMZU_HOME', sb.home)
		const edit = createDesktopScheduleEdit({ pal: () => false })
		const save = async (changes: Record<string, unknown>) => {
			const review = await edit.methods['namzu/schedule/edit/review']({ id: job.id, changes })
			if (!review.ok) return review.message
			await edit.methods['namzu/schedule/edit/save']({
				id: job.id,
				changes,
				token: review.token,
				at: review.at,
			})
			return 'saved'
		}
		expect(await save({ folder: sb.home })).toMatch(/stays in that folder/)
		expect(await save({ newConversationEachRun: true })).toBe('saved')
		expect(readJob(sb.paths, job.id)?.delivery).toMatchObject({ continues: false })
		expect(await save({ newConversationEachRun: false })).toBe('saved')
		expect(readJob(sb.paths, job.id)?.delivery).toMatchObject({ continues: true })
	})

	it('holds its conversation from the cleanup only while its runs go there', () => {
		const job = continuing()
		expect(continuedConversationIds(sb.paths)).toEqual(new Set([delivery.sessionId]))
		expect(scheduleBoundSessions(sb.home)).toContain(delivery.sessionId)
		deleteJob(sb.paths, job.id)
		createJob(sb.paths, { ...job, delivery: { ...delivery, continues: false } })
		expect(continuedConversationIds(sb.paths).size).toBe(0)
		expect(scheduleBoundSessions(sb.home)).not.toContain(delivery.sessionId)
	})

	it('is paused when the person archives its conversation, and only then', () => {
		const job = continuing()
		expect(pauseTasksContinuing(sb.paths, crypto.randomUUID(), new Date())).toBe(0)
		expect(readJob(sb.paths, job.id)?.state).toBe('active')
		expect(pauseTasksContinuing(sb.paths, delivery.sessionId, new Date())).toBe(1)
		expect(readJob(sb.paths, job.id)).toMatchObject({
			state: 'paused',
			pausedBy: 'conversation-archived',
		})
	})

	it('lets its question wait for the person, whatever the task was changed to since', () => {
		const job = continuing()
		const own = { ...job, delivery: undefined }
		expect(nextTimeEndsWait(job)).toBe(false)
		expect(nextTimeEndsWait(own)).toBe(true)
		// A run already waiting in the conversation keeps waiting after a switch away.
		expect(nextTimeEndsWait(own, { delivery })).toBe(false)
		const now = Date.parse('2026-09-23T03:00:00Z')
		const times = { nextFireAt: '2026-09-23T03:30:00.000Z' }
		expect(waitEnd(own, times, now).nextRun).toBe(true)
		expect(waitEnd(own, { ...times, run: { delivery } }, now).nextRun).toBe(false)
	})
})

describe('the scheduler', () => {
	let clock: number
	let spawned: FireSpawnRequest[]
	let answer: (req: FireSpawnRequest) => Partial<ScheduleRunResult>

	beforeEach(() => {
		clock = Date.parse('2026-09-23T02:59:50Z')
		spawned = []
		answer = () => ({ status: 'completed' })
	})

	const spawnFire = (req: FireSpawnRequest): SpawnedRun => {
		spawned.push(req)
		writeRunResult(sb.paths, {
			v: 4,
			kind: 'schedule-run-result',
			runId: req.runId,
			jobId: req.job.id,
			status: 'completed',
			exitCode: 0,
			inConversation: true,
			sessionId: delivery.sessionId,
			projectSlug: delivery.projectSlug,
			startedAt: new Date(clock).toISOString(),
			endedAt: new Date(clock).toISOString(),
			...answer(req),
		})
		return { exited: Promise.resolve(0), terminate: () => {} }
	}

	const daemon = () =>
		new ScheduleDaemon({
			paths: sb.paths,
			log: NOOP_LOGGER,
			version: 'test',
			epoch: crypto.randomUUID(),
			maxConcurrentRuns: 2,
			notifications: false,
			spawnFire,
			notify: async () => {},
			fingerprint: () => 'same',
			now: () => clock,
			monotonic: () => clock,
			watchJobs: false,
		})

	const due = async () => {
		const job = continuing({}, new Date(clock - 60_000))
		const d = daemon()
		await d.claimOwnership()
		await d.tick()
		clock = Date.parse('2026-09-23T03:00:02Z')
		return { job, d }
	}
	const tick = async (d: ScheduleDaemon) => {
		await d.tick()
		await d.settled()
	}
	const runsOf = (job: ScheduleJob) =>
		foldHistory(readHistory(sb.paths, job.id)).filter((r) => r.kind === 'run')

	it('waits while the conversation replies, then starts and says why it waited', async () => {
		const { job, d } = await due()
		const log = openConversationLog(sessions, asSessionId(delivery.sessionId))
		const lease = await log.claim({ holder: 'the person', ttlMs: 24 * 3_600_000 })
		if (!lease) throw new Error('no lease')
		await tick(d)
		expect(spawned).toHaveLength(0)
		await log.release(lease)
		clock += 60_000
		await tick(d)
		expect(spawned).toHaveLength(1)
		expect(runsOf(job)[0]).toMatchObject({
			delayReason: 'conversation-busy',
			inConversation: true,
			v: 4,
		})
		// The person's conversation is never archived as an old run's session.
		expect(sessionsToArchive(sb.paths, { ...job, retention: { keepSessions: 0 } }, {})).toEqual([])
		expect(readState(sb.paths, job.id).lastRun?.inConversation).toBe(true)
		// Nor, after a switch away, is its old run a reason to send the person to another folder.
		updateJob(sb.paths, job.id, readJob(sb.paths, job.id)?.revision ?? 0, (current) => ({
			...current,
			delivery: { ...delivery, continues: false },
		}))
		expect(scheduledSessionElsewhere(sb.home, delivery.sessionId, sb.osHome)).toBeUndefined()
	})

	it('keeps the occurrence of a run that found the conversation taken', async () => {
		const { job, d } = await due()
		answer = () =>
			spawned.length === 1 ? { status: 'cancelled', transient: 'conversation-busy' } : {}
		await tick(d)
		const state = readState(sb.paths, job.id)
		expect(state.queued ?? state.queuedNext).toMatchObject({
			scheduledFor: '2026-09-23T03:00:00.000Z',
			retryOf: spawned[0]?.key,
		})
		expect(state.counters).toMatchObject({ failures: 0, failureStreak: 0 })
		clock += 60_000
		await tick(d)
		expect(spawned).toHaveLength(2)
		expect(spawned[1]?.scheduledFor).toBe('2026-09-23T03:00:00.000Z')
		// The history is read newest first.
		expect(runsOf(job).map((run) => run.status)).toEqual(['completed', 'cancelled'])
	})

	it.each([
		['archived', () => archiveConversation(sessions, asSessionId(delivery.sessionId))],
		[
			'deleted',
			async () => rmSync(sessions.paths.sessionLog({ sessionId: asSessionId(delivery.sessionId) })),
		],
	])('pauses the task, and starts nothing, when the conversation was %s', async (_how, remove) => {
		const { job, d } = await due()
		await remove()
		await tick(d)
		expect(spawned).toHaveLength(0)
		expect(readJob(sb.paths, job.id)?.pausedBy).toBe('conversation-archived')
	})

	it('posts nothing back into a conversation the task was switched away from', async () => {
		const job = confirmedJob(sb, { delivery: { ...delivery, continues: false } })
		const runId = generateScheduleRunId()
		const startedAt = '2026-09-30T08:00:00.000Z'
		writeState(sb.paths, {
			...readState(sb.paths, job.id),
			activeRun: {
				runId,
				key: 'manual-test',
				trigger: 'manual',
				startedAt,
				daemonEpoch: 'test',
				status: 'running',
				delivery: { ...delivery, continues: false },
			},
		})
		const d = daemon()
		await d.finalizeRun(job.id, runId, {
			v: 1,
			kind: 'schedule-run-result',
			jobId: job.id,
			runId,
			status: 'completed',
			exitCode: 0,
			startedAt,
			summary: 'Done.',
		})
		expect(readState(sb.paths, job.id).deliveryPending).toBeUndefined()
		expect(await readSourceDeliveries(sb.paths, delivery)).toEqual([])
	})

	/** A real parked turn of the job in the person's conversation, and the run recorded as going. */
	const parkedRun = async () => {
		const job = continuing(holdsWrites)
		responses = [heldWrite]
		const result = await fire(job)
		writeState(sb.paths, {
			...readState(sb.paths, job.id),
			activeRun: {
				runId: result.runId,
				key: 'manual-test',
				trigger: 'manual',
				startedAt: result.startedAt,
				daemonEpoch: 'test',
				status: 'running',
				sessionId: delivery.sessionId,
				projectSlug: delivery.projectSlug,
				turnId: result.turnId,
				delivery,
			},
		})
		return { job, result }
	}

	it('closes the turn a dead run of its own left there, so the next one can run', async () => {
		const job = continuing(holdsWrites, new Date(clock - 60_000))
		responses = [heldWrite]
		const left = await fire(job)
		writeState(sb.paths, {
			...readState(sb.paths, job.id),
			lastRun: {
				runId: left.runId,
				status: 'interrupted',
				endedAt: new Date(clock).toISOString(),
				sessionId: delivery.sessionId,
				inConversation: true,
			},
		})
		const d = daemon()
		await d.claimOwnership()
		await d.tick()
		clock = Date.parse('2026-09-23T03:00:02Z')
		await tick(d)
		expect((await sessionFacts(ref()))?.activeTurn).toBeFalsy()
		clock += 60_000
		await tick(d)
		expect(spawned).toHaveLength(1)
	})

	it('closes the turn a run leaves open there when the run is interrupted', async () => {
		const { job, result } = await parkedRun()
		const d = daemon()
		await d.claimOwnership()
		await d.finalizeRun(job.id, result.runId, {
			...result,
			status: 'interrupted',
			exitCode: 1,
		})
		await d.settled()
		expect((await sessionFacts(ref()))?.activeTurn).toBeFalsy()
	})

	it('leaves a question that waits for the person open', async () => {
		const { job, result } = await parkedRun()
		const d = daemon()
		await d.claimOwnership()
		await d.finalizeRun(job.id, result.runId, result)
		await d.settled()
		expect((await sessionFacts(ref()))?.activeTurn?.turnId).toBe(result.turnId)
	})
})
