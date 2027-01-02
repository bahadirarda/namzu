/**
 * The scheduler daemon: one per `NAMZU_HOME`, started by a user service.
 *
 * ## One owner
 *
 * Ownership is a fenced lease in `schedule/daemon/` — the session lease's own
 * store, `lease.<fence>.json` published with `link`, the highest fence owning,
 * renewed every 30 s with a 90 s expiry. A second daemon does not exit (a
 * supervisor would restart it in a loop): it waits on standby and takes a new
 * fence when the owner's expires. Before every claim the owner checks its
 * fence is still the highest, and one that was fenced out stops dispatching at
 * once. The occurrence claim (`claims/`, also `link`) is the final guarantee
 * that nothing starts twice, lease or no lease.
 *
 * ## The loop
 *
 * Every tick (at most 30 s, sooner when something is due, a job file changes
 * or a run ends): evaluate each job with the SDK's pure evaluator, append what
 * it decided to history, queue what is due, and dispatch the queue up to the
 * concurrency cap — one run at a time per folder for jobs that can write.
 * An occurrence is claimed when its run STARTS, never when it is queued, so a
 * restart re-derives a waiting run instead of losing it.
 *
 * ## Runs
 *
 * A run is a child process, `schedule __fire`, whose stdout and stderr are a
 * log FILE rather than pipes, so it outlives a daemon restart without dying of
 * EPIPE. It enforces its own wall clock. A run this daemon did not start (it
 * was started before a restart) is adopted: finalised from its result file,
 * or from its session log once its lease lapses. Nothing is ever killed by a
 * pid read from disk.
 *
 * ## Waiting for a person
 *
 * A run that stopped for a person stays the job's run in progress. An answer
 * from the app, or the end of its time (see `../approval.ts`), is carried out
 * by another fire child on the same run and session, under the job's rules.
 *
 * ## Upgrades
 *
 * Every tick compares the installed CLI with the one this daemon started
 * from. On a change it stops dispatching, waits for the runs it started and
 * exits 0; the supervisor starts the new code. The service manifest naming
 * another entry point (`schedule service install` run from a new copy of the
 * CLI) counts the same, see `pinned.ts`.
 */

import { type ChildProcess, spawn } from 'node:child_process'
import {
	type FSWatcher,
	closeSync,
	existsSync,
	openSync,
	rmSync,
	statSync,
	watch,
	writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import {
	DiskSessionLeaseStore,
	type Logger,
	type ScheduleEvaluationState,
	type SessionLease,
	evaluateJob,
	generateScheduleRunId,
} from '@namzu/sdk'
import { summaryOf } from '../../integrations/notifications/desktop/sanitize.js'
import { admitNotification } from '../../integrations/notifications/desktop/throttle.js'
import { jobLayers, laterOffer, saveAllowed } from '../allow-later.js'
import { approvalWaitMs, nextTimeEndsWait, waitEnd } from '../approval.js'
import { settingsChanges, settingsRefusal } from '../blocked.js'
import {
	CONVERSATION_GONE,
	conversationLogExists,
	pauseForGoneConversation,
} from '../conversation.js'
import { deliverRunToSource } from '../delivery.js'
import { childEnvironment } from '../env.js'
import { isFinal, readRunResult, writeRunResult } from '../fire/result.js'
import { GATE_START_FAILURES_BEFORE_NOTICE } from '../gate.js'
import { parkToken, readScheduledPark, waitKey } from '../park.js'
import type { SchedulePaths } from '../paths.js'
import { allowsWrites } from '../policy.js'
import { resumeCommand } from '../resume-command.js'
import { deliverRunToSession, setWaitingWordApart } from '../session-target.js'
import { PRIVATE_FILE_MODE, ensureDir, writeJsonAtomic } from '../store/atomic.js'
import { claimAnswer, claimOccurrence, isClaimed, pruneClaims } from '../store/claims.js'
import { appendHistory, compactHistory, readHistory } from '../store/history.js'
import {
	confirmationHolds,
	jobSecurityDigest,
	listJobs,
	readJob,
	updateJob,
} from '../store/jobs.js'
import { writeScriptState } from '../store/script-state.js'
import {
	pastEndDate,
	readState,
	startableByHand,
	withoutOccurrence,
	withoutUndefined,
	writeState,
} from '../store/state.js'
import {
	type ActiveRun,
	SCHEDULE_FORMAT_VERSION_CONVERSATION,
	type ScheduleDelayReason,
	type ScheduleJob,
	type ScheduleJobState,
	type ScheduleQueuedOccurrence,
	type ScheduleRetry,
	type ScheduleRunAnswer,
	type ScheduleRunResult,
	type ScheduleRunStatus,
	type ScheduleRunTrigger,
	type SourceConversationDelivery,
	continuedConversation,
	runResultVersion,
} from '../types.js'
import { pruneWatchEvents } from '../watch/event.js'
import { type WatchConnector, type WatchEventInput, WatchHub } from '../watch/hub.js'
import { type EndpointServer, callEndpoint, readEndpoint, startEndpoint } from './endpoint.js'
import { EXIT_STOP_REQUESTED } from './exit.js'
import { pruneDaemonLogs } from './log.js'
import { type NoticeKind, failureSignature, noticeText, scriptSummaryOf } from './notify.js'
import { archiveOldRuns } from './retention.js'
import {
	type RunSessionRef,
	abandonParkedTurn,
	sessionFacts,
	sessionLeaseLive,
	turnAnswer,
	turnOutcome,
} from './sessions.js'
import {
	acceptWatchUpdate,
	promoteWatchRun,
	recordWatchStatus,
	watchPromotionDue,
} from './watch.js'

export { EXIT_STOP_REQUESTED }

/** The person's conversation a run is a turn in, as its tracked entry names it. */
function conversationOf(run: Pick<ActiveRun, 'delivery'>): { conversation?: string } {
	const source = continuedConversation(run)
	return source ? { conversation: source.sessionId } : {}
}

export const LEASE_TTL_MS = 90_000
export const LEASE_RENEW_MS = 30_000
export const TICK_MS = 30_000
/** How long after each failure that did nothing the run is tried again; three tries at most. */
const RETRY_DELAYS_MS = [5 * 60_000, 15 * 60_000, 30 * 60_000] as const
/** A run with no result and no session this long after it started is gone. */
const START_GRACE_MS = 120_000
/** Who the scheduler is to `claimAnswer`, whichever process of it holds the home. */
const SCHEDULER_ANSWER = 'scheduler'

/** Another scheduler took the home during an await: nothing read before it may be written. */
class OwnershipLost extends Error {
	constructor() {
		super('another scheduler has taken this home over')
	}
}

/** Why a run that lost its process says so, in words a person reads on the run card. */
export const RUN_STOPPED_BEFORE_START =
	'Namzu was closed, restarted or updated before this run got going, so it never started. Run it again when you are ready.'
export const RUN_STOPPED_WORKING =
	'Namzu was closed, restarted or updated while this run was working, so it stopped part way. Run it again to finish it.'
export const RUN_ENDED_SILENT =
	'This run ended without saying how it went. Namzu may have been closed, restarted or updated. Run it again.'
export const RUN_NEVER_STARTED =
	'This run never got going: its process started but did nothing, so Namzu stopped it. Run it again.'
const SCRIPT_EXIT_MARGIN_MS = 60_000
const CLAIM_RETENTION_EXTRA_MS = 24 * 60 * 60 * 1000
const HOUSEKEEPING_MS = 24 * 60 * 60 * 1000
const GAP_MS = 60_000
/** How long a folder may take to answer before its job's run is left for a later tick. */
const FOLDER_ANSWER_MS = 3_000
/** How many folders are waited for side by side. */
const FOLDERS_AT_ONCE = 8
/** How long an answer that came after that limit still stands for the folder's next look. */
const LATE_ANSWER_MS = 5 * 60_000

export interface SpawnedRun {
	/** Resolves with the exit code (or null when a signal ended it). */
	readonly exited: Promise<number | null>
	/** Only for a child this daemon started and still holds. */
	terminate(): void
}

export interface FireSpawnRequest {
	readonly job: ScheduleJob
	readonly runId: string
	readonly key: string
	readonly trigger: ScheduleRunTrigger
	readonly scheduledFor?: string
	readonly epoch: string
	/** Carry on the run's parked turn, with the answer the job's state records, instead of a new one. */
	readonly resume?: boolean
}

/** What a person answered on a run that waits for them. */
export interface ParkAnswerRequest {
	readonly jobId: string
	readonly runId: string
	/** What they were shown (`parkToken`). */
	readonly token: string
	readonly answer: 'approve' | 'decline' | 'continue' | 'abandon'
	readonly feedback?: string
	/** With `approve`: also save these rules for later runs (`LaterOffer.token`, as shown). */
	readonly later?: string
}

export interface DaemonNotice {
	readonly jobId: string
	readonly title: string
	readonly body: string
}

export interface DaemonOptions {
	readonly paths: SchedulePaths
	readonly log: Logger
	readonly version: string
	readonly epoch: string
	readonly maxConcurrentRuns: number
	readonly notifications: boolean
	/** The app owns this loop independently of operating-system service controls. */
	readonly desktop?: boolean
	/** Start a fire child. */
	readonly spawnFire: (request: FireSpawnRequest) => SpawnedRun
	/**
	 * Opens a job's folder before a run is started in it, and says whether that worked. One that
	 * does not answer never settles. Absent, runs are started without a look.
	 */
	readonly lookAtFolder?: (folder: string) => Promise<boolean>
	/**
	 * False for a caller that starts no runs (a foreground `run-now` settling state): waiting runs
	 * are then left to a scheduler. Default true.
	 */
	readonly resumesParks?: boolean
	/** Show a desktop notification. Never throws. */
	readonly notify: (notice: DaemonNotice) => Promise<void>
	/** The installed CLI, cheaply: a change means an upgrade happened. */
	readonly fingerprint: () => string
	/**
	 * The service now pins another entry point than the one this daemon runs:
	 * treated like an upgrade. Never throws; absent means no service to follow.
	 */
	readonly repinned?: () => boolean
	readonly now?: () => number
	readonly monotonic?: () => number
	readonly tickMs?: number
	readonly leaseTtlMs?: number
	readonly standbyPollMs?: number
	/** Exit 75 instead of waiting on standby (tests, and `--once-or-exit`). */
	readonly onceOrExit?: boolean
	/** Status the endpoint reports about notifications. */
	readonly notificationBackend?: string
	/** Watch `jobs/` for changes; off in tests that drive ticks by hand. */
	readonly watchJobs?: boolean
	/**
	 * How a watch job listens to its tool server. Absent: watch jobs are not
	 * listened for (a host that cannot reach tool servers leaves them idle).
	 */
	readonly watchConnector?: WatchConnector
	/** How long after a lost or refused watch it is tried again; default one minute. */
	readonly watchRetryMs?: number
	/** The least time between two reads of one watched resource; default five seconds. */
	readonly watchReadGapMs?: number
}

interface Tracked {
	readonly jobId: string
	readonly runId: string
	readonly folder: string
	readonly writes: boolean
	/** The conversation this run is a turn in, when it is one of the person's. */
	readonly conversation?: string
	readonly run?: SpawnedRun
}

/** The `summary` of a turn that completed, read from its log. */
function answered(
	facts: NonNullable<Awaited<ReturnType<typeof sessionFacts>>>,
	turnId: string | undefined,
): { summary?: string } {
	const summary = summaryOf(turnAnswer(facts, turnId))
	return summary ? { summary } : {}
}

function pendingResultKey(item: NonNullable<ScheduleJobState['deliveryPending']>[number]): string {
	return JSON.stringify([
		item.result.runId,
		item.result.status,
		item.result.endedAt,
		item.delivery?.kind === 'session' ? item.delivery.ref : item.delivery?.sessionId,
	])
}

function runSession(home: string, run: ActiveRun): RunSessionRef | undefined {
	return run.sessionId && run.projectSlug
		? { home, projectSlug: run.projectSlug, sessionId: run.sessionId }
		: undefined
}

/** When the run's session was last written to, or 0 when its records carry no time. */
function lastActivity(records: readonly unknown[]): number {
	const ts = (records.at(-1) as { ts?: unknown } | undefined)?.ts
	const at = typeof ts === 'string' ? Date.parse(ts) : Number.NaN
	return Number.isNaN(at) ? 0 : at
}

/** Wait through a script's own timeout before treating a run without a session as lost. */
export function noSessionStartGraceMs(job: Pick<ScheduleJob, 'runKind' | 'script'>): number {
	if (job.runKind !== 'script' && job.runKind !== 'script+agent') return START_GRACE_MS
	const timeout = job.script?.timeoutMs
	if (!timeout || !Number.isSafeInteger(timeout) || timeout <= 0) return START_GRACE_MS
	return Math.max(
		START_GRACE_MS,
		Math.min(timeout, Number.MAX_SAFE_INTEGER - SCRIPT_EXIT_MARGIN_MS) + SCRIPT_EXIT_MARGIN_MS,
	)
}

export class ScheduleDaemon {
	readonly #o: DaemonOptions
	readonly #now: () => number
	readonly #mono: () => number
	readonly #leaseStore: DiskSessionLeaseStore
	#lease: SessionLease | null = null
	#leaseRenewedAt = 0
	#endpoint: EndpointServer | undefined
	#watcher: FSWatcher | undefined
	/** Runs in progress: ours (with a handle) and adopted ones (without). */
	readonly #running = new Map<string, Tracked>()
	#stopping = false
	/** The stop came from `schedule service stop`'s file, not a signal or the endpoint. */
	#stopRequestedByFile = false
	#draining = false
	#standby = false
	#wake: (() => void) | undefined
	#lastWall = 0
	#lastMono = 0
	#startedAt = 0
	#observedGap:
		| { from: Date; to: Date; kind: 'asleep' | 'clock-forward' | 'clock-backward' }
		| undefined
	#startFingerprint = ''
	#lastHousekeeping = 0
	/** Why a queued run is waiting, for its run record once it starts. */
	readonly #delayReasons = new Map<string, ScheduleDelayReason>()
	/** Folders a look is still out for: one look each, however many ticks pass. */
	readonly #unanswered = new Set<string>()
	/** When a folder answered that had not within the limit: a slow one would never do so in time. */
	readonly #answeredLate = new Map<string, number>()
	#finalizing: Promise<void>[] = []
	/** Keep exit finalization behind a tick that still holds an older state snapshot. */
	#stateTail: Promise<void> = Promise.resolve()
	readonly #hub: WatchHub | undefined

	constructor(options: DaemonOptions) {
		this.#o = options
		this.#hub = options.watchConnector
			? new WatchHub({
					connector: options.watchConnector,
					now: () => this.#now(),
					...(options.watchRetryMs !== undefined ? { retryMs: options.watchRetryMs } : {}),
					...(options.watchReadGapMs !== undefined ? { readGapMs: options.watchReadGapMs } : {}),
					onDeferred: () => this.wake(),
					onEvent: (input) => this.#watchEvent(input),
					onStatus: (jobId, revision, status) => void this.#watchStatus(jobId, revision, status),
					log: (message, error) => this.#o.log.warn(message, { 'exception.message': error }),
				})
			: undefined
		this.#now = options.now ?? Date.now
		this.#mono = options.monotonic ?? (() => performance.now())
		this.#leaseStore = new DiskSessionLeaseStore(options.paths.daemon)
	}

	get standby(): boolean {
		return this.#standby
	}

	get lease(): SessionLease | null {
		return this.#lease
	}

	/** Ask the loop to stop at its next wake. Running children are left running. */
	stop(): void {
		this.#stopping = true
		this.#wake?.()
	}

	/** Stop dispatching, wait for our own runs, then stop (an upgrade restart). */
	drainAndRestart(): void {
		this.#draining = true
		this.#wake?.()
	}

	wake(): void {
		this.#wake?.()
	}

	/** Try once to own the home (for a caller driving {@link tick} itself). */
	async claimOwnership(): Promise<boolean> {
		this.#startFingerprint ||= this.#o.fingerprint()
		this.#startedAt ||= this.#now()
		const lease = await this.#leaseStore.claim({
			holder: this.#o.epoch,
			ttlMs: this.#o.leaseTtlMs ?? LEASE_TTL_MS,
			now: this.#now(),
		})
		if (lease) {
			this.#lease = lease
			this.#leaseRenewedAt = this.#now()
		}
		return lease !== null
	}

	/** Give the home up (a caller driving {@link tick} itself). */
	async releaseOwnership(): Promise<void> {
		await this.#hub?.closeAll()
		if (this.#lease) await this.#leaseStore.release(this.#lease)
		this.#lease = null
	}

	/** Run until stopped. Returns the process exit code. */
	async run(): Promise<number> {
		ensureDir(this.#o.paths.daemon)
		this.#startedAt = this.#now()
		this.#startFingerprint = this.#o.fingerprint()
		for (;;) {
			const acquired = await this.#acquire()
			if (acquired === 'exit75') return 75
			if (acquired === 'stopped') return this.#stopRequestedByFile ? EXIT_STOP_REQUESTED : 0
			const outcome = await this.#own()
			if (outcome === 'standby') continue
			return this.#stopRequestedByFile ? EXIT_STOP_REQUESTED : 0
		}
	}

	async #acquire(): Promise<'owned' | 'exit75' | 'stopped'> {
		let announced = false
		for (;;) {
			if (this.#stopRequested()) this.#stopping = true
			if (this.#stopping) return 'stopped'
			const answering = this.#o.desktop ? readEndpoint(this.#o.paths.endpoint) : undefined
			const lease =
				answering && (await callEndpoint(answering, 'status'))
					? null
					: await this.#leaseStore.claim({
							holder: this.#o.epoch,
							ttlMs: this.#o.leaseTtlMs ?? LEASE_TTL_MS,
							now: this.#now(),
						})
			if (this.#stopping) {
				if (lease) await this.#leaseStore.release(lease)
				return 'stopped'
			}
			if (lease) {
				this.#lease = lease
				this.#leaseRenewedAt = this.#now()
				this.#standby = false
				this.#o.log.info('scheduler owns this home', {
					'namzu.schedule.epoch': this.#o.epoch,
					'namzu.schedule.fence': lease.fence,
				})
				return 'owned'
			}
			if (this.#o.onceOrExit) {
				this.#o.log.warn('another scheduler owns this home', {
					'namzu.schedule.epoch': this.#o.epoch,
				})
				return 'exit75'
			}
			this.#standby = true
			if (!announced) {
				announced = true
				this.#o.log.info('scheduler on standby', { 'namzu.schedule.epoch': this.#o.epoch })
			}
			this.#standbyHeartbeat()
			await this.#sleep(this.#o.standbyPollMs ?? LEASE_RENEW_MS)
		}
	}

	/**
	 * A daemon waiting behind the app's own scheduler says it is alive, in a file of its own: the
	 * app writes the main heartbeat file, so sharing it would erase the word of either side.
	 */
	#standbyHeartbeat(): void {
		if (this.#o.desktop) return
		try {
			writeJsonAtomic(this.#o.paths.standbyHeartbeat, {
				v: 1,
				kind: 'schedule-heartbeat',
				at: new Date(this.#now()).toISOString(),
				pid: process.pid,
				epoch: this.#o.epoch,
				version: this.#o.version,
				standby: true,
			})
		} catch {}
	}

	async #own(): Promise<'standby' | 'stopped'> {
		this.#endpoint = await startEndpoint(
			this.#o.paths.endpoint,
			this.#o.epoch,
			{
				status: () => this.status(),
				reload: () => this.wake(),
				runNow: (jobId, revision, runId) => this.requestRunNow(jobId, revision, runId),
				answer: (request) => this.answerPark(request),
				stop: () => {
					if (!this.#o.desktop) this.stop()
				},
				drainAndRestart: () => {
					if (!this.#o.desktop) this.drainAndRestart()
				},
			},
			this.#o.desktop,
		)
		if (this.#o.watchJobs !== false) {
			try {
				ensureDir(this.#o.paths.jobs)
				this.#watcher = watch(this.#o.paths.jobs, () => this.wake())
				this.#watcher.on('error', () => {})
			} catch {}
		}
		this.#lastWall = this.#now()
		this.#lastMono = this.#mono()
		try {
			for (;;) {
				if (this.#stopRequested()) this.#stopping = true
				if (this.#stopping) return 'stopped'
				if (!(await this.#holdLease())) {
					this.#o.log.warn('scheduler lost its lease; standing by', {
						'namzu.schedule.epoch': this.#o.epoch,
					})
					return 'standby'
				}
				await this.tick()
				if (this.#stopping) return 'stopped'
				if (this.#draining && this.#ownRuns() === 0) {
					this.#o.log.info('scheduler drained for a restart', {
						'namzu.schedule.epoch': this.#o.epoch,
					})
					this.#stopping = true
					return 'stopped'
				}
				await this.#sleep(this.#nextSleep())
			}
		} finally {
			await this.#hub?.closeAll()
			this.#watcher?.close()
			await this.#endpoint?.close()
			this.#endpoint = undefined
			await this.#stateTail
			await Promise.allSettled(this.#finalizing)
			if (this.#lease && this.#stopping) {
				await this.#leaseStore.release(this.#lease).catch(() => undefined)
				this.#lease = null
			}
			this.#heartbeat()
		}
	}

	/**
	 * `schedule service stop` and `uninstall` leave `daemon/stop.json`; `start` and
	 * `install` remove it. It reaches a daemon the service manager cannot: one
	 * on standby (it has no endpoint), or one under WSL, whose Windows task
	 * ending does not end the Linux process. A daemon that finds it exits
	 * {@link EXIT_STOP_REQUESTED}.
	 */
	#stopRequested(): boolean {
		if (this.#o.desktop || !existsSync(stopRequestPath(this.#o.paths))) return false
		this.#stopRequestedByFile = true
		this.#o.log.info('scheduler stop requested', { 'namzu.schedule.epoch': this.#o.epoch })
		return true
	}

	#ownRuns(): number {
		let n = 0
		for (const t of this.#running.values()) if (t.run) n++
		return n
	}

	/** Renew when due; true while this daemon's fence is still the highest. */
	async #holdLease(): Promise<boolean> {
		const lease = this.#lease
		if (!lease) return false
		if (this.#now() - this.#leaseRenewedAt >= LEASE_RENEW_MS) {
			const renewed = await this.#leaseStore.claim(
				{ holder: this.#o.epoch, ttlMs: this.#o.leaseTtlMs ?? LEASE_TTL_MS, now: this.#now() },
				{ renew: lease },
			)
			if (!renewed) {
				this.#lease = null
				return false
			}
			this.#lease = renewed
			this.#leaseRenewedAt = this.#now()
		}
		return this.#stillOwner()
	}

	/** Stops the step under way once the home is no longer ours (see {@link OwnershipLost}). */
	async #ensureOwner(): Promise<void> {
		if (this.#lease && !(await this.#stillOwner())) throw new OwnershipLost()
	}

	async #stillOwner(): Promise<boolean> {
		const lease = this.#lease
		return lease !== null && (await this.#leaseStore.fence()) === lease.fence
	}

	#sleep(ms: number): Promise<void> {
		return new Promise((resolve) => {
			const timer = setTimeout(
				() => {
					this.#wake = undefined
					resolve()
				},
				Math.max(10, ms),
			)
			this.#wake = () => {
				clearTimeout(timer)
				this.#wake = undefined
				resolve()
			}
		})
	}

	#nextSleep(): number {
		const tick = this.#o.tickMs ?? TICK_MS
		let soonest = this.#now() + tick
		for (const job of listJobs(this.#o.paths).jobs) {
			try {
				const state = readState(this.#o.paths, job.id)
				if (state.nextFireAt) soonest = Math.min(soonest, Date.parse(state.nextFireAt) + 50)
				const retryAt = state.retry ? Date.parse(state.retry.notBefore) : undefined
				// One already due waits for something else (a lane, a reply); the tick looks again.
				if (retryAt !== undefined && retryAt > this.#now())
					soonest = Math.min(soonest, retryAt + 50)
				const due = watchPromotionDue(job, state)
				// As above: a held watch's update is past due for as long as it is held.
				if (due !== undefined && due > this.#now()) soonest = Math.min(soonest, due + 50)
			} catch {}
		}
		const read = this.#hub?.nextReadDue()
		if (read !== undefined) soonest = Math.min(soonest, read + 50)
		return Math.max(50, Math.min(tick, soonest - this.#now()))
	}

	/** What the endpoint's `status` reports. */
	status(): Record<string, unknown> {
		return {
			epoch: this.#o.epoch,
			pid: process.pid,
			version: this.#o.version,
			// This scheduler takes answers to waiting runs; an older one has no such field.
			answers: 1,
			// And can save what an approval allows for later runs.
			allowsLater: 1,
			fence: this.#lease?.fence,
			standby: this.#standby,
			draining: this.#draining,
			runs: [...this.#running.values()].map((t) => ({
				jobId: t.jobId,
				runId: t.runId,
				adopted: t.run === undefined,
			})),
			notifications: this.#o.notificationBackend ?? 'unknown',
		}
	}

	/**
	 * Queue a manual run (`schedule run-now`). Refused while the job has a run. It is on disk before
	 * the caller is told so: whoever schedules next starts it, this daemon or another.
	 * `revision`: the job as the caller was shown it; a job changed since is refused.
	 * `runId`: the caller's name for the run, so that it can look for it if no answer reaches it.
	 */
	requestRunNow(
		jobId: string,
		revision?: number,
		runId?: string,
	): Promise<{ ok: boolean; message: string }> {
		return this.#serializeState(async () => {
			const paths = this.#o.paths
			const refuse = (message: string) => ({ ok: false, message })
			const job = readJob(paths, jobId)
			if (!job) return refuse(`no job ${jobId}`)
			if (revision !== undefined && job.revision !== revision)
				return refuse(`${job.name} changed since you were asked, so it was not queued. Ask again.`)
			if (!startableByHand(job) || !confirmationHolds(job))
				return refuse(`${job.name} is awaiting confirmation`)
			if (pastEndDate(job, new Date(this.#now()))) return refuse(`${job.name} is past its end date`)
			// What the folder holds is read by this process. One that does not answer is not waited for:
			// the run looks at the same things when it starts.
			if ((await this.#folderAnswers(job.folder.canonical)) && settingsChanges(job).length > 0)
				return refuse(settingsRefusal(job))
			if (this.#lease && !(await this.#stillOwner()))
				return refuse('Another scheduler has just taken over. Try again in a moment.')
			const state = readState(paths, job.id)
			if (state.activeRun || state.queued || state.queuedNext)
				return refuse(`${job.name} already has a run`)
			const at = new Date(this.#now()).toISOString()
			writeState(paths, {
				...state,
				queuedNext: {
					key: `${MANUAL_KEY_PREFIX}${runId ?? generateScheduleRunId()}`,
					scheduledFor: at,
					trigger: 'manual',
					queuedAt: at,
					digest: jobSecurityDigest(job),
				},
			})
			if (this.#draining)
				return {
					ok: true,
					message: `${job.name} queued; the scheduler is restarting for an upgrade and starts it once it is back`,
				}
			this.wake()
			return { ok: true, message: `${job.name} queued` }
		})
	}

	/**
	 * Take a person's answer to a waiting run: record it, and carry it out now when the folder and
	 * the concurrency cap allow, else as soon as they do.
	 */
	answerPark(request: ParkAnswerRequest): Promise<{ ok: boolean; message: string }> {
		return this.#serializeState(async () => {
			const paths = this.#o.paths
			const refuse = (message: string) => ({ ok: false, message })
			if (this.#draining || this.#stopping)
				return refuse('The scheduler is restarting for an update. Try again in a moment.')
			let job = readJob(paths, request.jobId)
			if (!job) return refuse('This task no longer exists.')
			const state = readState(paths, job.id)
			const run = state.activeRun
			if (run?.runId !== request.runId || run.status !== 'awaiting-approval')
				return refuse('This run is no longer waiting for you.')
			// Nobody answered in time is an answer: the terminal refuses a late one, and so does this.
			if (run.answer)
				return refuse(
					run.answer.kind === 'unanswered'
						? 'Nobody answered in time, so your answer was not used and nothing was approved.'
						: 'This run already has an answer and is about to carry on.',
				)
			const park = await readScheduledPark(paths.home, job, run)
			if (!park || parkToken(park, run) !== request.token)
				return refuse('What this run is waiting for has changed. Look at it again.')
			const fits = park.handoff
				? request.answer === 'continue' || request.answer === 'abandon'
				: request.answer !== 'continue'
			if (!fits) return refuse('That answer does not fit what the run is waiting for.')
			const carriesOn = request.answer !== 'abandon'
			if (carriesOn && (job.state === 'pending-confirmation' || !confirmationHolds(job)))
				return refuse('This task changed since you confirmed it. Confirm it again first.')
			const ref = runSession(paths.home, run)
			const now = this.#now()
			if (!ref || (await sessionLeaseLive(ref, now)))
				return refuse(
					'This run is open somewhere else, such as a terminal. Answer it there, or close it and try again.',
				)
			let token = request.token
			let offer: ReturnType<typeof laterOffer>
			if (request.later !== undefined) {
				if (request.answer !== 'approve')
					return refuse('Only an approval can be allowed for later runs.')
				offer = laterOffer(job, park.toolCalls, {
					layers: jobLayers(job, paths.home),
					namzuHome: paths.home,
				})
				if (offer?.token !== request.later)
					return refuse('What would be allowed for later runs has changed. Look at this run again.')
			}
			if (this.#lease && !(await this.#stillOwner()))
				return refuse('Another scheduler has just taken over. Try again in a moment.')
			// A terminal answers the same wait from another process: only one answer is taken.
			if (!claimAnswer(paths, job.id, waitKey(park, run), SCHEDULER_ANSWER, now))
				return refuse('This run was just answered in a terminal. Look at it again in a moment.')
			if (offer) {
				const saved = saveAllowed(paths, job, offer.rules, 'desktop', new Date(now))
				if (!saved.ok) return refuse(saved.message)
				job = saved.job
				// The saved rule changed the job, so what the run waits on is named anew.
				token = parkToken({ ...park, job }, run)
			}
			const answer: ScheduleRunAnswer = {
				kind: request.answer,
				at: new Date(now).toISOString(),
				token,
				...(request.feedback ? { feedback: request.feedback } : {}),
			}
			const answered: ScheduleJobState = {
				...state,
				activeRun: withoutUndefined({ ...run, answer, resumeBlocked: undefined }),
			}
			writeState(paths, answered)
			let next: ScheduleJobState
			try {
				next = await this.#reconcile(job, answered, now)
			} catch (error) {
				if (!(error instanceof OwnershipLost)) throw error
				return {
					ok: true,
					message:
						'Your answer is recorded. Another scheduler has just taken over and carries it out.',
				}
			}
			const waits = next.activeRun?.status === 'awaiting-approval'
			const said = {
				approve: request.later
					? 'Approved. Later runs will not ask for what you allowed.'
					: 'Approved.',
				decline: 'Declined.',
				continue: 'Continuing.',
				abandon: 'Run abandoned.',
			}[request.answer]
			this.wake()
			// A run is only called abandoned once it has ended that way.
			if (request.answer === 'abandon') {
				const latest = readState(paths, job.id)
				const left = latest.activeRun
				if (left?.runId === run.runId) {
					// Withdrawn, so nothing stops the run later without the person knowing.
					writeState(paths, {
						...latest,
						activeRun: withoutUndefined({ ...left, answer: undefined }),
					})
					return refuse(
						'The run was not abandoned and is still waiting. If it is open somewhere else, such as a terminal, close it there and try again.',
					)
				}
				if (latest.lastRun?.runId !== run.runId || latest.lastRun.status !== 'cancelled')
					return refuse('This run had already ended, so there was nothing to abandon.')
			}
			return {
				ok: true,
				message:
					request.answer === 'abandon'
						? said
						: waits
							? `${said} The run carries on once its folder is free.`
							: `${said} The run is carrying on.`,
			}
		})
	}

	#heartbeat(): void {
		try {
			writeJsonAtomic(this.#o.paths.heartbeat, {
				v: 1,
				kind: 'schedule-heartbeat',
				...(this.#o.desktop ? { desktop: true } : {}),
				at: new Date(this.#now()).toISOString(),
				pid: process.pid,
				epoch: this.#o.epoch,
				version: this.#o.version,
				standby: this.#standby,
				draining: this.#draining,
				runsInFlight: this.#running.size,
				notifications: this.#o.notificationBackend ?? 'unknown',
			})
		} catch {}
	}

	#observeClock(): void {
		const wall = this.#now()
		const mono = this.#mono()
		const wallDelta = wall - this.#lastWall
		const monoDelta = mono - this.#lastMono
		if (wallDelta - monoDelta > GAP_MS) {
			this.#observedGap = {
				from: new Date(this.#lastWall),
				to: new Date(wall),
				kind: monoDelta < wallDelta / 2 ? 'asleep' : 'clock-forward',
			}
			this.#o.log.info('scheduler observed a clock gap', {
				'namzu.schedule.gap_ms': wallDelta - monoDelta,
				'namzu.schedule.gap_kind': this.#observedGap.kind,
			})
		} else if (monoDelta - wallDelta > GAP_MS) {
			this.#observedGap = {
				from: new Date(this.#lastWall),
				to: new Date(wall),
				kind: 'clock-backward',
			}
			this.#o.log.info('scheduler observed the clock going back', {
				'namzu.schedule.gap_ms': monoDelta - wallDelta,
			})
		}
		this.#lastWall = wall
		this.#lastMono = mono
	}

	/** One pass: every job evaluated, the queue dispatched. Public for tests. */
	tick(): Promise<void> {
		return this.#serializeState(() => this.#tick())
	}

	#serializeState<T>(operation: () => Promise<T> | T): Promise<T> {
		const result = this.#stateTail.then(operation)
		// A failed operation must not prevent later exits or ticks from settling.
		this.#stateTail = result.then(
			() => undefined,
			() => undefined,
		)
		return result
	}

	async #tick(): Promise<void> {
		this.#observeClock()
		if (!this.#draining) {
			const reason =
				this.#o.fingerprint() !== this.#startFingerprint
					? 'installed CLI changed'
					: this.#o.repinned?.()
						? 'service now names another entry point'
						: undefined
			if (reason) {
				this.#o.log.info('installed CLI or service entry point changed; draining for a restart', {
					'namzu.schedule.epoch': this.#o.epoch,
					'namzu.schedule.drain_reason': reason,
				})
				this.#draining = true
			}
		}
		const now = this.#now()
		const { jobs, errors } = listJobs(this.#o.paths)
		for (const error of errors) {
			this.#o.log.warn('scheduled job file unreadable', {
				'namzu.schedule.path': error.path,
				'exception.message': error.message,
			})
		}
		// Listening goes on in the background; a draining daemon listens to nothing,
		// and the one that takes over reads what changed since.
		this.#hub?.sync(this.#draining ? [] : jobs)
		for (const job of jobs) {
			try {
				await this.#tickJob(job, now)
			} catch (error) {
				if (error instanceof OwnershipLost) {
					this.#o.log.warn('scheduler lost its lease during a tick; nothing more is written', {
						'namzu.schedule.epoch': this.#o.epoch,
					})
					return
				}
				this.#o.log.error('scheduled job evaluation failed', {
					'namzu.schedule.job_id': job.id,
					'exception.message': error instanceof Error ? error.message : String(error),
				})
			}
		}
		this.#observedGap = undefined
		if (!this.#draining) await this.#dispatch(now)
		if (now - this.#lastHousekeeping > HOUSEKEEPING_MS) {
			this.#lastHousekeeping = now
			for (const job of jobs) {
				try {
					compactHistory(this.#o.paths, job.id, now)
					pruneWatchEvents(
						this.#o.paths,
						job.id,
						job.catchUp.windowMs + CLAIM_RETENTION_EXTRA_MS,
						now,
					)
					pruneClaims(this.#o.paths, job.id, job.catchUp.windowMs + CLAIM_RETENTION_EXTRA_MS, now)
				} catch {}
			}
			pruneDaemonLogs(this.#o.paths.daemonLog, new Date(now))
		}
		this.#heartbeat()
	}

	async #notice(
		kind: NoticeKind,
		job: ScheduleJob,
		extra: Parameters<typeof noticeText>[2],
	): Promise<void> {
		if (!this.#o.notifications) return
		const flags = job.notify
		const wanted =
			kind === 'finished'
				? flags.finished
				: kind === 'awaiting-approval'
					? flags.awaitingApproval
					: kind === 'catch-up'
						? flags.finished
						: flags.failed || kind === 'held' || kind === 'needs-confirmation'
		if (!wanted) return
		// What needs the person is never throttled: each happens at most once
		// per run or per change, and a dropped one is never sent again. A park
		// right after a catch-up notice would otherwise sit unannounced until
		// its approval expired, with every later occurrence skipped.
		const always =
			kind === 'held' ||
			kind === 'needs-confirmation' ||
			kind === 'auto-paused' ||
			kind === 'watch-held' ||
			kind === 'awaiting-approval' ||
			kind === 'approval-expired'
		if (
			!always &&
			!admitNotification(join(this.#o.paths.daemon, 'notify.json'), job.id, this.#now())
		)
			return
		const text = noticeText(kind, job, extra)
		await this.#o.notify({ jobId: job.id, ...text })
		this.#o.log.info('scheduled run notification', {
			'namzu.schedule.job_id': job.id,
			'namzu.schedule.notice': kind,
		})
	}

	async #tickJob(loaded: ScheduleJob, now: number): Promise<void> {
		const paths = this.#o.paths
		let job = loaded
		let state = readState(paths, job.id)

		// A confirmed job whose file no longer matches its confirmation was
		// edited behind the CLI's back: hold it, say so once.
		if (job.state === 'active' && !confirmationHolds(job)) {
			job = updateJob(paths, job.id, job.revision, (j) => ({ ...j, state: 'pending-confirmation' }))
			appendHistory(paths, job.id, {
				v: 1,
				kind: 'job',
				at: new Date(now).toISOString(),
				action: 'tampered',
				by: 'daemon',
				detail: 'the job file changed outside namzu; it waits for confirmation',
			})
			state = { ...state, lastHoldNotice: jobSecurityDigest(job) }
			writeState(paths, state)
			await this.#notice('held', job, { at: new Date(now) })
		} else if (job.state === 'pending-confirmation') {
			const digest = jobSecurityDigest(job)
			if (state.lastHoldNotice !== digest) {
				state = { ...state, lastHoldNotice: digest }
				writeState(paths, state)
				await this.#notice('needs-confirmation', job, { at: new Date(now) })
			}
		}

		// A wait an earlier version recorded starts counting at this first look, so the job's
		// next time does not end it in the same breath, before anybody was shown it.
		const firstLook =
			state.activeRun?.status === 'awaiting-approval' && !state.activeRun.waitingSince
		state = await this.#reconcile(job, state, now)
		job = readJob(paths, job.id) ?? job
		state = await this.#deliverPending(job, state)
		// The computer may have slept through any of that, and another scheduler gone on from here.
		await this.#ensureOwner()
		state = this.#promoteNext(state)

		// A draining daemon does not evaluate. Evaluating would move
		// `lastEvaluatedAt` past an occurrence it cannot queue, so the daemon
		// that takes over would never see it: no run, no `missed`, and a
		// one-shot left active with nothing to fire. Left alone, the successor
		// evaluates from where this daemon stopped and runs it (late, as a
		// scheduled or catch-up run under the job's own policy).
		if (this.#draining) return

		state = this.#keepRetry(job, state, now)
		job = readJob(paths, job.id) ?? job

		// A waiting run does not silence the job: its next time declines the older ask and runs.
		// Not while somebody has the run open, who may be answering it.
		const waiting = state.activeRun
		const session = waiting && runSession(paths.home, waiting)
		const yields =
			this.#o.resumesParks !== false &&
			!firstLook &&
			waiting?.status === 'awaiting-approval' &&
			!waiting.answer &&
			session !== undefined &&
			nextTimeEndsWait(job, waiting) &&
			!(await sessionLeaseLive(session, now))
		// The ask was already declined for want of an answer, the computer having slept past both
		// times or the folder being busy: the time due now waits for that run instead of being skipped.
		const declined = waiting?.answer?.kind === 'unanswered' && nextTimeEndsWait(job, waiting)
		const evaluationState: ScheduleEvaluationState = {
			...(state.lastEvaluatedAt ? { lastEvaluatedAt: state.lastEvaluatedAt } : {}),
			...(state.jobRevision !== undefined ? { jobRevision: state.jobRevision } : {}),
			...(state.activeRun && !yields && !declined
				? { activeRun: { status: state.activeRun.status } }
				: state.queued ||
						state.queuedNext ||
						// A one-time job owed another try has not missed its time.
						(state.retry && job.schedule.kind === 'at')
					? { activeRun: { status: 'queued' as const } }
					: {}),
			...(state.quotaHoldUntil ? { quotaHoldUntil: state.quotaHoldUntil } : {}),
		}
		const decision = evaluateJob({
			job: {
				spec: job.schedule,
				state: job.state,
				catchUp: job.catchUp,
				...(job.expiresAt ? { expiresAt: job.expiresAt } : {}),
				// A job no scheduler has looked at yet counts from its last change, its
				// confirmation included: what came due before the person said yes is not run.
				createdAt: state.lastEvaluatedAt
					? job.createdAt
					: latestOf(job.createdAt, job.confirmation?.at, job.updatedAt),
				updatedAt: job.updatedAt,
				revision: job.revision,
			},
			state: evaluationState,
			now: new Date(now),
			daemon: {
				startedAt: new Date(this.#startedAt),
				...(this.#observedGap ? { observedGap: this.#observedGap } : {}),
			},
			isClaimed: (key) => isClaimed(paths, job.id, key),
		})
		const at = new Date(now).toISOString()
		for (const skip of decision.skip) {
			appendHistory(paths, job.id, {
				v: 1,
				kind: 'skip',
				at,
				scheduledFor: skip.scheduledFor.toISOString(),
				reason: skip.reason,
				count: skip.count,
			})
		}
		if (decision.missed) {
			appendHistory(paths, job.id, {
				v: 1,
				kind: 'missed',
				at,
				from: decision.missed.from.toISOString(),
				to: decision.missed.to.toISOString(),
				count: decision.missed.count,
				...(decision.missed.capped ? { capped: true } : {}),
				reason: decision.missed.reason,
				...(decision.fire ? { caughtUpBy: decision.fire.key } : {}),
			})
		}
		let next: ScheduleJobState = withoutUndefined({
			...state,
			lastEvaluatedAt: decision.nextState.lastEvaluatedAt.toISOString(),
			jobRevision: decision.nextState.jobRevision,
			nextFireAt: decision.nextState.nextFireAt?.toISOString(),
			quotaHoldUntil:
				state.quotaHoldUntil && Date.parse(state.quotaHoldUntil) > now
					? state.quotaHoldUntil
					: undefined,
		})
		if (decision.fire) {
			const due: ScheduleQueuedOccurrence = {
				key: decision.fire.key,
				scheduledFor: decision.fire.scheduledFor.toISOString(),
				trigger: decision.fire.trigger,
				queuedAt: at,
			}
			// Beside a run that has not ended it is held apart, where an older Namzu does not start it.
			next = next.activeRun ? { ...next, queuedNext: due } : { ...next, queued: due }
			if (decision.fire.trigger === 'catch-up') {
				await this.#notice('catch-up', job, {
					at: new Date(now),
					scheduledFor: decision.fire.scheduledFor,
					...(decision.missed ? { missed: decision.missed.count } : {}),
				})
			}
		}
		if (job.schedule.kind === 'watch') {
			// What was seen is kept, not run, while the watch's server may not be listened to.
			const held = next.watch?.pending !== undefined && this.#hub?.refusal(job) !== undefined
			next = promoteWatchRun(paths, job, next, now, held || next.queuedNext !== undefined)
		}
		const owed = next.retry
		if (owed) {
			// The job's next time, or what a watch saw, takes the place of the other try.
			if (next.queued || next.queuedNext) next = withoutUndefined({ ...next, retry: undefined })
			else if (!next.activeRun && Date.parse(owed.notBefore) <= now) {
				next = withoutUndefined({
					...next,
					retry: undefined,
					queuedNext: {
						// An instant, the only kind of key besides a manual run an older Namzu accepts.
						key: String(Date.parse(owed.notBefore)),
						scheduledFor: owed.scheduledFor ?? owed.notBefore,
						trigger: owed.trigger,
						queuedAt: at,
						retry: owed.attempt,
						retryOf: owed.key,
						retryRevision: owed.revision,
					},
				})
			}
		}
		await this.#ensureOwner()
		const ends = yields && decision.fire !== undefined
		if (ends && next.activeRun) {
			next = {
				...next,
				activeRun: { ...next.activeRun, answer: { kind: 'unanswered', at } },
			}
		}
		writeState(paths, next)
		if (ends) next = this.#promoteNext(await this.#reconcile(job, next, now))
		if (decision.jobTransition && decision.jobTransition !== job.state) {
			const transition = decision.jobTransition
			// A one-shot that fired completes once its run is dispatched; one
			// that expired is done now.
			if (transition === 'expired' || !decision.fire) {
				updateJob(paths, job.id, job.revision, (j) => ({ ...j, state: transition }))
				appendHistory(paths, job.id, {
					v: 1,
					kind: 'job',
					at,
					action: transition,
					by: 'daemon',
					...(transition === 'expired' && job.expiresAt && Date.parse(job.expiresAt) <= now
						? { detail: `reached its expiry, ${job.expiresAt}; it does not run again` }
						: transition === 'expired' && job.schedule.kind === 'at'
							? { detail: `its time, ${job.schedule.at}, passed; it does not run again` }
							: {}),
				})
			}
		}
	}

	/**
	 * The scheduled occurrence held beside a run is queued once that run has ended. A run asked for
	 * by hand and another try stay held: an older Namzu reads what is queued.
	 */
	#promoteNext(state: ScheduleJobState): ScheduleJobState {
		const held = state.queuedNext
		if (!held || held.trigger === 'manual' || held.retry !== undefined) return state
		if (state.activeRun || state.queued) return state
		const next = withoutUndefined({ ...state, queued: state.queuedNext, queuedNext: undefined })
		writeState(this.#o.paths, next)
		return next
	}

	/**
	 * Record how a run this daemon did not start has ended — a foreground
	 * `schedule run-now` — exactly as a run it started is recorded. False,
	 * and nothing written, when the job's state no longer names that run (a
	 * daemon that adopted it recorded it first).
	 */
	async finalizeRun(jobId: string, runId: string, result: ScheduleRunResult): Promise<boolean> {
		const recorded = await this.#serializeState(async () => {
			const job = readJob(this.#o.paths, jobId)
			const run = readState(this.#o.paths, jobId).activeRun
			if (!job || run?.runId !== runId) return false
			this.#finalize(job, run, result, this.#now())
			await this.#deliverPending(job, readState(this.#o.paths, job.id))
			return true
		})
		await this.settled()
		return recorded
	}

	/**
	 * Settle the job's run in progress if its process is gone, as a tick
	 * would, without evaluating the schedule. For a foreground `run-now`
	 * finding a run no scheduler is left to settle.
	 */
	async reconcileJob(jobId: string): Promise<ScheduleJobState | undefined> {
		const state = await this.#serializeState(async () => {
			const job = readJob(this.#o.paths, jobId)
			if (!job) return undefined
			const reconciled = await this.#reconcile(job, readState(this.#o.paths, jobId), this.#now())
			return this.#deliverPending(job, reconciled)
		})
		await this.settled()
		return state
	}

	/** Retry durable source deliveries after a busy source turn or daemon restart. */
	async #deliverPending(job: ScheduleJob, state: ScheduleJobState): Promise<ScheduleJobState> {
		const pending = state.deliveryPending ?? []
		if (pending.length === 0) return state
		const handled = new Set<string>()
		for (const item of pending.slice(0, 20)) {
			// An operator can explicitly detach a lost source conversation by
			// confirming a definition with no delivery. The old run keeps its
			// pinned binding for audit, but its pending notice is waived so a
			// checkpoint can advance and the job can run again.
			const waived = Boolean(
				item.delivery &&
					!job.delivery &&
					confirmationHolds(job) &&
					job.deliveryWaiverRunIds?.includes(item.result.runId),
			)
			const outcome = waived
				? { kind: 'quiet' as const }
				: item.delivery?.kind === 'session'
					? await deliverRunToSession(
							this.#o.paths,
							{ ...job, delivery: item.delivery },
							item.result,
							{ home: this.#o.paths.home, version: this.#o.version },
						)
					: item.delivery
						? await deliverRunToSource(
								this.#o.paths,
								{ ...job, delivery: item.delivery },
								item.result,
							)
						: { kind: 'quiet' as const }
			await this.#ensureOwner()
			if (outcome.kind === 'retry') continue
			if (outcome.kind === 'delivered' && 'held' in outcome && outcome.held)
				appendHistory(this.#o.paths, job.id, {
					v: 1,
					kind: 'job',
					at: new Date(this.#now()).toISOString(),
					action: 'delivery-held',
					by: 'scheduler',
					detail: `${item.result.runId}: the session holds the message until its next turn accepts it; it may expire`,
				})
			if (outcome.kind === 'rejected' && item.delivery?.kind === 'session') {
				// A session that is gone, moved or full will not come back by waiting:
				// say so once in the history. A run that only reports and carries no script
				// checkpoint is released so the job runs again, its output kept in the run record.
				const key = pendingResultKey(item)
				const latest = readState(this.#o.paths, job.id)
				if (latest.lastDeliveryIssue?.key !== key) {
					this.#o.log.warn('scheduled result could not reach its session', {
						'namzu.schedule.job_id': job.id,
						'namzu.schedule.run_id': item.result.runId,
						'exception.message': outcome.reason,
					})
					appendHistory(this.#o.paths, job.id, {
						v: 1,
						kind: 'job',
						at: new Date(this.#now()).toISOString(),
						action: 'delivery-refused',
						by: 'scheduler',
						detail: `${item.result.runId}: ${outcome.reason}`,
					})
					writeState(this.#o.paths, {
						...latest,
						lastDeliveryIssue: { key, reason: outcome.reason },
					})
				}
				// A script run that carries a checkpoint stays pending: advancing it here
				// would lose the change this run was meant to report. The operator releases
				// it by detaching the session from the job.
				if (item.result.scriptReport?.nextState !== undefined) continue
			} else if (outcome.kind === 'rejected') {
				const latest = readState(this.#o.paths, job.id)
				const key = pendingResultKey(item)
				if (latest.lastDeliveryIssue?.key !== key) {
					this.#o.log.warn('scheduled result could not reach its source conversation', {
						'namzu.schedule.job_id': job.id,
						'namzu.schedule.run_id': item.result.runId,
						'exception.message': outcome.reason,
					})
					writeState(this.#o.paths, {
						...latest,
						lastDeliveryIssue: { key, reason: outcome.reason },
					})
				}
				// A missing or archived source did not receive the report. Keep it
				// pending; advancing a script checkpoint here would lose the change.
				continue
			}
			const nextState = item.result.scriptReport?.nextState
			if (nextState !== undefined) {
				const revision = item.result.scriptStateRevision
				if (revision === undefined) {
					this.#o.log.error('scheduled script state revision is missing', {
						'namzu.schedule.job_id': job.id,
						'namzu.schedule.run_id': item.result.runId,
					})
					continue
				}
				try {
					const written = writeScriptState(
						this.#o.paths,
						job.id,
						revision,
						item.result.runId,
						nextState,
					)
					if (written.kind === 'conflict') {
						this.#o.log.error('scheduled script state changed before its result settled', {
							'namzu.schedule.job_id': job.id,
							'namzu.schedule.run_id': item.result.runId,
						})
						continue
					}
				} catch (error) {
					this.#o.log.error('scheduled script state could not be saved', {
						'namzu.schedule.job_id': job.id,
						'namzu.schedule.run_id': item.result.runId,
						'exception.message': error instanceof Error ? error.message : String(error),
					})
					continue
				}
			}
			if (
				waived &&
				!readHistory(this.#o.paths, job.id).some(
					(record) =>
						record.kind === 'job' &&
						record.action === 'delivery-waived' &&
						record.detail === item.result.runId,
				)
			) {
				appendHistory(this.#o.paths, job.id, {
					v: 1,
					kind: 'job',
					at: new Date(this.#now()).toISOString(),
					action: 'delivery-waived',
					by: 'operator',
					detail: item.result.runId,
				})
			}
			handled.add(pendingResultKey(item))
		}
		if (handled.size === 0) return readState(this.#o.paths, job.id)
		// A child can finish while a source lease is being checked. Filter the
		// latest state, preserving any delivery appended during the await.
		const latest = readState(this.#o.paths, job.id)
		const remaining = (latest.deliveryPending ?? []).filter(
			(item) => !handled.has(pendingResultKey(item)),
		)
		const next = withoutUndefined({
			...latest,
			deliveryPending: remaining.length > 0 ? remaining : undefined,
			lastDeliveryIssue:
				latest.lastDeliveryIssue && handled.has(latest.lastDeliveryIssue.key)
					? undefined
					: latest.lastDeliveryIssue,
		})
		writeState(this.#o.paths, next)
		return next
	}

	/** Finalise or adopt the job's run in progress, if it has one. */
	async #reconcile(
		job: ScheduleJob,
		state: ScheduleJobState,
		now: number,
	): Promise<ScheduleJobState> {
		// A run adopted earlier that the job no longer names was recorded by
		// someone else (a foreground `run-now` finishing): stop counting it.
		for (const [runId, tracked] of this.#running) {
			if (tracked.jobId === job.id && !tracked.run && state.activeRun?.runId !== runId)
				this.#running.delete(runId)
		}
		const run = state.activeRun
		if (!run) return state
		const tracked = this.#running.get(run.runId)
		if (tracked?.run) {
			// A child we spawned that is alive but never wrote anything (not even the first
			// "running" record) is not a run: it is a process that never reached the scheduler's
			// code. Waiting for it forever kept a run "running" for the whole morning.
			if (
				run.status === 'running' &&
				!readRunResult(this.#o.paths, job.id, run.runId) &&
				now - Date.parse(run.startedAt) >= (run.noSessionGraceMs ?? noSessionStartGraceMs(job))
			) {
				tracked.run.terminate()
				this.#running.delete(run.runId)
				return this.#finalize(
					job,
					run,
					{
						...this.#emptyResult(job, run),
						status: 'failed',
						exitCode: 1,
						reason: RUN_NEVER_STARTED,
					},
					now,
				)
			}
			return state
		}
		const result = readRunResult(this.#o.paths, job.id, run.runId)
		if (run.status === 'running') {
			if (isFinal(result)) return this.#finalize(job, run, result as ScheduleRunResult, now)
			const slug = result?.projectSlug ?? run.projectSlug
			const sessionId = result?.sessionId ?? run.sessionId
			const ref =
				slug && sessionId ? { home: this.#o.paths.home, projectSlug: slug, sessionId } : undefined
			const open = ref !== undefined && (await sessionLeaseLive(ref, now))
			await this.#ensureOwner()
			if (open) {
				this.#running.set(run.runId, {
					jobId: job.id,
					runId: run.runId,
					folder: job.folder.canonical,
					writes: allowsWrites(job.permissions),
					...conversationOf(run),
				})
				return state
			}
			// A continued run takes the session's lease only once it has started up, and its record
			// already names the session: it gets the same grace a new run does.
			const resumedFor = run.resumedAt ? now - Date.parse(run.resumedAt) : Number.NaN
			if (
				(resumedFor >= 0 && resumedFor < START_GRACE_MS) ||
				// A run in a person's conversation names it before it takes that conversation's lease.
				((!ref || (result?.inConversation === true && !result.turnId)) &&
					now - Date.parse(run.startedAt) < (run.noSessionGraceMs ?? noSessionStartGraceMs(job)))
			) {
				this.#running.set(run.runId, {
					jobId: job.id,
					runId: run.runId,
					folder: job.folder.canonical,
					writes: allowsWrites(job.permissions),
					...conversationOf(run),
				})
				return state
			}
			this.#running.delete(run.runId)
			// The process is gone. The session log says how far the turn got.
			const facts = ref ? await sessionFacts(ref) : null
			await this.#ensureOwner()
			// In a person's own conversation only the run's turn speaks for the run.
			const turn = run.turnId ?? result?.turnId
			const theirs =
				result?.inConversation === true && (!turn || facts?.activeTurn?.turnId !== turn)
			if (facts?.activeTurn?.paused && !theirs) {
				return this.#finalize(
					job,
					run,
					{
						...(result ?? this.#emptyResult(job, run)),
						status: 'awaiting-approval',
						exitCode: 0,
						turnId: facts.activeTurn.turnId,
						...(ref ? { sessionId: ref.sessionId, projectSlug: ref.projectSlug } : {}),
					},
					now,
				)
			}
			const outcome =
				facts && (result?.inConversation ? turn !== undefined : !facts.activeTurn)
					? turnOutcome(facts, turn)
					: undefined
			return this.#finalize(
				job,
				run,
				{
					...(result ?? this.#emptyResult(job, run)),
					status: outcome?.status ?? 'interrupted',
					exitCode: outcome?.status === 'completed' ? 0 : 1,
					reason:
						outcome?.reason ?? (ref && facts ? RUN_STOPPED_WORKING : RUN_STOPPED_BEFORE_START),
					...(outcome?.status === 'completed' && facts
						? answered(facts, run.turnId ?? result?.turnId)
						: {}),
				},
				now,
			)
		}
		// Parked on a decision.
		if (!run.sessionId || !run.projectSlug) {
			return this.#finalize(
				job,
				run,
				{ ...this.#emptyResult(job, run), status: 'interrupted', exitCode: 1 },
				now,
			)
		}
		const ref = { home: this.#o.paths.home, projectSlug: run.projectSlug, sessionId: run.sessionId }
		const facts = await sessionFacts(ref)
		await this.#ensureOwner()
		if (!facts) {
			return this.#finalize(
				job,
				run,
				{
					...this.#emptyResult(job, run),
					status: 'interrupted',
					exitCode: 1,
					reason: 'the parked session is gone',
				},
				now,
			)
		}
		const active = facts.activeTurn
		if (active && active.turnId === run.turnId) {
			if (!active.paused) {
				// Someone continued it: theirs while their writer is there. Gone, nobody ends it.
				if (await sessionLeaseLive(ref, now)) return state
				await this.#ensureOwner()
				try {
					await abandonParkedTurn(
						ref,
						active.turnId,
						'Scheduled run: the program that continued it stopped',
					)
				} catch {
					// Taken or settled meanwhile: the next look says which.
					return state
				}
				await this.#ensureOwner()
				return this.#finalize(
					job,
					run,
					{
						...this.#emptyResult(job, run),
						status: 'interrupted',
						exitCode: 1,
						reason: RUN_STOPPED_WORKING,
					},
					now,
				)
			}
			return this.#settleWait(job, state, run, ref, lastActivity(facts.records), now)
		}
		if (active) return state
		const outcome = turnOutcome(facts, run.turnId)
		if (!outcome) return state
		return this.#finalize(
			job,
			run,
			{
				...this.#emptyResult(job, run),
				status: outcome.status,
				exitCode: outcome.status === 'completed' ? 0 : 1,
				...(outcome.reason ? { reason: outcome.reason } : {}),
				...answered(facts, run.turnId),
			},
			now,
		)
	}

	/** Keep the word an earlier version gave that `run` waits apart from the run's result. */
	#setEarlierWordApart(job: ScheduleJob, run: ActiveRun): void {
		let told: ScheduleRunResult | undefined
		try {
			told = readRunResult(this.#o.paths, job.id, run.runId)
		} catch {}
		setWaitingWordApart(
			this.#o.paths,
			job.id,
			run.runId,
			told?.endedAt ?? run.parkedAt ?? run.startedAt,
		)
	}

	/** A parked run: carry out its answer, or end a wait nobody came to in time. */
	async #settleWait(
		job: ScheduleJob,
		state: ScheduleJobState,
		parked: ActiveRun,
		ref: RunSessionRef,
		lastRecordAt: number,
		now: number,
	): Promise<ScheduleJobState> {
		const paths = this.#o.paths
		if (this.#o.resumesParks === false) return state
		let run = parked
		let current = state
		if (!run.waitingSince) {
			// A park recorded by an earlier version counts its time from the first look at it, so
			// it is still there to be answered after an update.
			this.#setEarlierWordApart(job, run)
			run = { ...run, waitingSince: new Date(now).toISOString() }
			current = { ...current, activeRun: run }
			writeState(paths, current)
		}
		const open = await sessionLeaseLive(ref, now)
		await this.#ensureOwner()
		if (open) return current
		let answer = run.answer
		// A decline kept while the folder was busy says nothing about a later ask: the run has been
		// answered elsewhere since and asks again, with its own time to be answered.
		if (answer?.kind === 'unanswered' && lastRecordAt > Date.parse(answer.at)) {
			const since = new Date(now).toISOString()
			current = {
				...current,
				activeRun: withoutUndefined({
					...run,
					answer: undefined,
					parkedAt: since,
					waitingSince: since,
				}),
			}
			writeState(paths, current)
			return current
		}
		if (!answer) {
			const since = Math.max(Date.parse(run.waitingSince as string), lastRecordAt || 0)
			if (now - since < approvalWaitMs(job)) return current
			answer = { kind: 'unanswered', at: new Date(now).toISOString() }
		}
		const park = await readScheduledPark(paths.home, job, run)
		await this.#ensureOwner()
		if (answer.token && (!park || parkToken(park, run) !== answer.token)) {
			// The person answered something that is no longer what waits: they are told, and have
			// the whole time again.
			current = {
				...current,
				activeRun: withoutUndefined({
					...run,
					answer: undefined,
					resumeBlocked:
						'the task, or what it waits for, changed after you answered. Look again and answer',
					waitingSince: new Date(now).toISOString(),
				}),
			}
			writeState(paths, current)
			return current
		}
		// A terminal that has taken this wait is about to carry the run on.
		if (park && !claimAnswer(paths, job.id, waitKey(park, run), SCHEDULER_ANSWER, now))
			return current
		// Nothing to decline: a tool paused the run for a person, or the log records nothing open.
		if (answer.kind === 'abandon' || (answer.kind === 'unanswered' && (!park || park.handoff))) {
			return this.#endWait(job, current, run, ref, answer.kind, now)
		}
		if (this.#draining || this.#stopping) return current
		run = { ...run, answer }
		current = { ...current, activeRun: run }
		const writes = allowsWrites(job.permissions)
		const busyLane =
			writes &&
			[...this.#running.values()].some((t) => t.writes && t.folder === job.folder.canonical)
		if (
			this.#running.size >= this.#o.maxConcurrentRuns ||
			busyLane ||
			!(await this.#folderAnswers(job.folder.canonical))
		) {
			writeState(paths, current)
			return current
		}
		if (!(await this.#stillOwner())) return current
		// The result file still says how the first part ended; the resumed part writes its own.
		const first = readRunResult(paths, job.id, run.runId)
		writeRunResult(
			paths,
			withoutUndefined({
				...(first ?? this.#emptyResult(job, run)),
				v: first?.inConversation ? SCHEDULE_FORMAT_VERSION_CONVERSATION : 1,
				status: 'running',
				exitCode: 0,
				// The run has not ended: what delivery reads as its end time is the next one.
				endedAt: undefined,
			}),
		)
		const resumed: ActiveRun = withoutUndefined({
			...run,
			status: 'running' as const,
			daemonEpoch: this.#o.epoch,
			resumedAt: new Date(now).toISOString(),
			answer: withoutUndefined({ ...answer, parkedAt: run.parkedAt }),
			parkedAt: undefined,
			waitingSince: undefined,
			resumeBlocked: undefined,
		})
		const next: ScheduleJobState = { ...current, activeRun: resumed }
		writeState(paths, next)
		if (answer.kind === 'unanswered')
			await this.#notice('approval-expired', job, { at: new Date(now), declined: true })
		await this.#ensureOwner()
		let spawned: SpawnedRun
		try {
			spawned = this.#o.spawnFire({
				job,
				runId: run.runId,
				key: run.key,
				trigger: run.trigger,
				...(run.scheduledFor ? { scheduledFor: run.scheduledFor } : {}),
				epoch: this.#o.epoch,
				resume: true,
			})
		} catch (error) {
			this.#o.log.error('a waiting run could not be continued', {
				'namzu.schedule.job_id': job.id,
				'namzu.schedule.run_id': run.runId,
				'exception.message': error instanceof Error ? error.message : String(error),
			})
			await this.#resumeLost(job, resumed)
			return readState(paths, job.id)
		}
		this.#track(job, resumed, spawned, writes)
		this.#o.log.info('waiting run continued', {
			'namzu.schedule.job_id': job.id,
			'namzu.schedule.run_id': run.runId,
			'namzu.schedule.answer': answer.kind,
		})
		return next
	}

	/** Close a parked turn that will not be continued, and record how the run ended. */
	async #endWait(
		job: ScheduleJob,
		state: ScheduleJobState,
		run: ActiveRun,
		ref: RunSessionRef,
		why: 'abandon' | 'unanswered',
		now: number,
	): Promise<ScheduleJobState> {
		try {
			await abandonParkedTurn(
				ref,
				run.turnId as string,
				why === 'abandon'
					? 'Scheduled run: the person abandoned it'
					: 'Scheduled run: approval expired',
			)
		} catch (error) {
			this.#o.log.warn('could not abandon a parked run', {
				'namzu.schedule.job_id': job.id,
				'exception.message': error instanceof Error ? error.message : String(error),
			})
			return state
		}
		await this.#ensureOwner()
		return this.#finalize(
			job,
			run,
			{
				...this.#emptyResult(job, run),
				status: why === 'abandon' ? 'cancelled' : 'approval-expired',
				exitCode: 1,
				reason:
					why === 'abandon'
						? 'you abandoned the run while it waited for you'
						: 'nobody answered in time, so the run was stopped',
			},
			now,
		)
	}

	/**
	 * A continued run whose process ended without a result. While the turn is still parked the run
	 * keeps waiting and says why; one that nobody answered is stopped, so it cannot start over and
	 * over.
	 */
	async #resumeLost(job: ScheduleJob, run: ActiveRun): Promise<boolean> {
		const answer = run.answer
		const ref = runSession(this.#o.paths.home, run)
		if (!answer || !ref) return false
		const active = (await sessionFacts(ref))?.activeTurn
		await this.#ensureOwner()
		if (!active?.paused) return false
		if (answer.kind === 'unanswered') {
			await this.#endWait(
				job,
				readState(this.#o.paths, job.id),
				run,
				ref,
				'unanswered',
				this.#now(),
			)
			return true
		}
		this.#finalize(
			job,
			run,
			{
				...this.#emptyResult(job, run),
				status: 'awaiting-approval',
				exitCode: 0,
				resumeBlocked: 'the run could not be started again',
			},
			this.#now(),
		)
		return true
	}

	#emptyResult(job: ScheduleJob, run: ActiveRun): ScheduleRunResult {
		// What an earlier part of a continued run refused or failed stays with it, however it ends.
		let earlier: ScheduleRunResult | undefined
		try {
			earlier = readRunResult(this.#o.paths, job.id, run.runId)
		} catch {}
		return {
			...(earlier?.refusedCalls ? { refusedCalls: earlier.refusedCalls } : {}),
			...(earlier?.failedCalls ? { failedCalls: earlier.failedCalls } : {}),
			...(earlier?.inConversation
				? { inConversation: true as const, sessionId: earlier.sessionId }
				: {}),
			v: earlier?.inConversation ? 4 : 1,
			kind: 'schedule-run-result',
			runId: run.runId,
			jobId: job.id,
			status: 'interrupted',
			exitCode: 1,
			startedAt: run.startedAt,
			...(run.sessionId ? { sessionId: run.sessionId } : {}),
			...(run.projectSlug ? { projectSlug: run.projectSlug } : {}),
			...(run.turnId ? { turnId: run.turnId } : {}),
		}
	}

	/**
	 * The other try a failed run earns: only one that failed before any tool call, for a reason
	 * that may pass, and only while it would come before the job's next time.
	 */
	#retryAfter(
		job: ScheduleJob,
		run: ActiveRun,
		result: ScheduleRunResult,
		state: ScheduleJobState,
		now: number,
	): ScheduleRetry | undefined {
		// A person who started the run is there to start it again.
		if (!result.transient || run.trigger === 'manual') return undefined
		const attempt = (run.retry ?? 0) + 1
		const delay = RETRY_DELAYS_MS[attempt - 1]
		const latest = readJob(this.#o.paths, job.id)
		if (delay === undefined || !latest || latest.state !== 'active') return undefined
		if (!confirmationHolds(latest) || state.queued || state.queuedNext) return undefined
		// Edited since this run started: what failed is not what would be tried again.
		if (run.revision !== undefined && latest.revision !== run.revision) return undefined
		const notBefore = now + Math.max(delay, result.retryAfterMs ?? 0)
		if (pastEndDate(latest, new Date(notBefore))) return undefined
		if (state.nextFireAt && Date.parse(state.nextFireAt) <= notBefore) return undefined
		return withoutUndefined({
			attempt,
			notBefore: new Date(notBefore).toISOString(),
			key: run.retryOf ?? run.key,
			scheduledFor: run.scheduledFor,
			trigger: run.trigger,
			since: run.startedAt,
			after: run.runId,
			revision: latest.revision,
		})
	}

	/**
	 * Drop another try that is no longer owed: the job was switched off, edited or ended, or has
	 * run since. A one-time job whose time the first try used is then complete.
	 */
	#keepRetry(job: ScheduleJob, state: ScheduleJobState, now: number): ScheduleJobState {
		const retry = state.retry
		if (!retry) return state
		if (
			job.state === 'active' &&
			job.revision === retry.revision &&
			!pastEndDate(job, new Date(now)) &&
			state.lastRun?.runId === retry.after &&
			!state.activeRun &&
			!state.queued &&
			!state.queuedNext
		)
			return state
		const paths = this.#o.paths
		const next: ScheduleJobState = withoutUndefined({ ...state, retry: undefined })
		writeState(paths, next)
		if (
			job.schedule.kind === 'at' &&
			Date.parse(job.schedule.at) <= Date.parse(retry.since) &&
			job.state !== 'completed' &&
			job.state !== 'pending-confirmation' &&
			!state.activeRun
		) {
			updateJob(paths, job.id, job.revision, (j) => ({ ...j, state: 'completed' }))
			const at = new Date(now).toISOString()
			appendHistory(paths, job.id, { v: 1, kind: 'job', at, action: 'completed', by: 'daemon' })
		}
		return next
	}

	/** Record how a run ended, update counters, notify. Returns the new state (already written). */
	#finalize(
		job: ScheduleJob,
		run: ActiveRun,
		result: ScheduleRunResult,
		now: number,
	): ScheduleJobState {
		const paths = this.#o.paths
		const at = new Date(now).toISOString()
		const status: ScheduleRunStatus = result.status === 'running' ? 'interrupted' : result.status
		// A park an earlier version recorded can end before it is ever looked at here: a person
		// answered it in a terminal.
		if (run.status === 'awaiting-approval' && !run.waitingSince) this.#setEarlierWordApart(job, run)
		this.#running.delete(run.runId)
		// A turn left open in a person's conversation is closed whatever ended the run: gone on with
		// from there, it would run under that conversation's permissions.
		const turn = result.turnId ?? run.turnId
		const slug = result.projectSlug ?? run.projectSlug
		const sessionId = result.sessionId ?? run.sessionId
		if (
			result.inConversation === true &&
			status !== 'awaiting-approval' &&
			status !== 'completed' &&
			turn &&
			slug &&
			sessionId
		)
			this.#finalizing.push(
				abandonParkedTurn(
					{ home: paths.home, projectSlug: slug, sessionId },
					turn,
					RUN_STOPPED_WORKING,
				).catch(() => undefined),
			)
		const current = readState(paths, job.id)
		// It found its conversation taken, so nothing ran: the same occurrence waits in the queue,
		// as one that found it so before it started does. A newer one already there replaces it.
		if (result.transient === 'conversation-busy') {
			const waits = withoutUndefined({
				...current,
				activeRun: undefined,
				queuedNext:
					current.queued || current.queuedNext
						? current.queuedNext
						: withoutUndefined({
								// An instant, the only kind of key besides a manual run an older Namzu accepts.
								key: String(now),
								scheduledFor: run.scheduledFor ?? run.startedAt,
								trigger: run.trigger,
								queuedAt: at,
								retry: run.retry,
								// The occurrence it is: a watched update is read by this name.
								retryOf: run.retryOf ?? run.key,
								retryRevision: run.retry === undefined ? undefined : run.revision,
								digest: run.digest,
							}),
			})
			appendRunRecord(paths, job.id, run, result, at, undefined)
			writeState(paths, waits)
			this.#delayReasons.set(job.id, 'conversation-busy')
			return waits
		}
		const failed =
			status === 'failed' ||
			status === 'blocked-config' ||
			status === 'timed-out' ||
			status === 'interrupted' ||
			status === 'approval-expired' ||
			status === 'check-failed' ||
			status === 'needs-a-person'
		const retry = failed ? this.#retryAfter(job, run, result, current, now) : undefined
		appendRunRecord(paths, job.id, run, result, at, retry?.notBefore)
		// Failing again for the same kind of reason is one failure, already counted and told.
		// The last of the tries is not one of them: nothing follows it, so it is told.
		const repeated =
			failed && run.retry !== undefined && result.transient !== undefined && retry !== undefined
		const gaveUp = failed && run.retry !== undefined && !retry
		// A gate that said not to run is neither a failure nor a success: the
		// streak is left as it was, and only a gate that cannot start is counted.
		const skipped = status === 'skipped'
		const gateStartFailures =
			skipped && result.skipKind === 'start'
				? (current.counters.gateStartFailures ?? 0) + 1
				: status === 'awaiting-approval'
					? (current.counters.gateStartFailures ?? 0)
					: 0
		const skips = (current.counters.skips ?? 0) + (skipped ? 1 : 0)
		const counters = {
			runs: current.counters.runs + (status === 'awaiting-approval' ? 0 : 1),
			failures: current.counters.failures + (failed ? 1 : 0),
			failureStreak: failed
				? // A run and its other tries count once toward the automatic pause.
					current.counters.failureStreak + (run.retry === undefined ? 1 : 0)
				: status === 'completed'
					? 0
					: current.counters.failureStreak,
			...(skips > 0 ? { skips } : {}),
			...(gateStartFailures > 0 ? { gateStartFailures } : {}),
		}
		const quotaHold =
			status === 'failed' &&
			result.retryAfterMs !== undefined &&
			result.retryAfterMs > job.budget.waitForProviderMs
				? new Date(now + result.retryAfterMs).toISOString()
				: current.quotaHoldUntil
		let next: ScheduleJobState
		if (status === 'awaiting-approval') {
			next = withoutUndefined({
				...current,
				counters,
				retry: undefined,
				activeRun: withoutUndefined({
					...run,
					status: 'awaiting-approval' as const,
					sessionId: result.sessionId ?? run.sessionId,
					projectSlug: result.projectSlug ?? run.projectSlug,
					turnId: result.turnId ?? run.turnId,
					// A run that could not be continued still waits for what it waited for before.
					parkedAt: run.parkedAt ?? (result.resumeBlocked ? run.answer?.parkedAt : undefined) ?? at,
					// The time starts again with every new wait, and after an answer that did not go through.
					waitingSince: at,
					resumedAt: undefined,
					answer: undefined,
					resumeBlocked: result.resumeBlocked,
					handoff: result.handoff ? { reason: result.handoff.reason } : undefined,
				}),
			})
		} else {
			next = withoutUndefined({
				...current,
				counters,
				activeRun: undefined,
				retry,
				quotaHoldUntil: quotaHold,
				lastRun: withoutUndefined({
					runId: run.runId,
					scheduledFor: run.scheduledFor,
					status,
					endedAt: result.endedAt ?? at,
					sessionId: result.sessionId,
					inConversation: result.inConversation,
					refusedCalls: result.refusedCalls?.count,
					failedCalls: result.failedCalls?.count,
					// A completed run has a reason only when a step was left out for want of an answer.
					reason: skipped || status === 'completed' ? result.reason : undefined,
					retry: run.retry,
					repeat: repeated ? (true as const) : undefined,
				}),
			})
		}
		// A skipped run has nothing to deliver to a source conversation.
		// Nor a run that only failed to be continued: it waits as it did, and that was delivered.
		// Nor a run whose turn is in that conversation: what it did is there to read.
		// Nor one whose conversation is gone: there is nowhere to tell it.
		const said =
			(result.inConversation === true &&
				(result.turnId !== undefined || result.reason === CONVERSATION_GONE)) ||
			// Nor one switched away from its conversation: that posts nothing into it.
			(run.delivery?.kind === 'source-conversation' && run.delivery.continues === false)
		if (
			(run.delivery && !skipped && !repeated && !result.resumeBlocked && !said) ||
			result.scriptReport?.nextState !== undefined
		) {
			const snapshot: ScheduleRunResult = {
				...result,
				status,
				endedAt: result.endedAt ?? at,
			}
			next = {
				...next,
				deliveryPending: [
					...(current.deliveryPending ?? []),
					{ result: snapshot, ...(run.delivery ? { delivery: run.delivery } : {}) },
				],
			}
		}
		// The same failure is told once; a success clears it.
		let incident = next.lastIncident
		let tell: NoticeKind | undefined
		if (status === 'completed') {
			incident = undefined
			if (result.scriptReport?.state !== 'quiet') tell = 'finished'
		} else if (status === 'awaiting-approval') {
			if (!result.resumeBlocked) tell = 'awaiting-approval'
		} else if (skipped) {
			// Told once, when the gate has failed to start enough runs in a row;
			// any other skip means the gate started and ends that incident.
			if (result.skipKind === 'start') {
				if (gateStartFailures >= GATE_START_FAILURES_BEFORE_NOTICE) {
					const signature = failureSignature('skipped', result.reason)
					if (incident?.signature !== signature) {
						tell = 'gate-cannot-start'
						incident = { signature, at }
					}
				}
			} else if (incident?.signature.startsWith('skipped:')) {
				incident = undefined
			}
		} else if (failed && status !== 'approval-expired' && !repeated) {
			const signature = failureSignature(status, result.reason)
			if (incident?.signature !== signature || gaveUp) {
				tell =
					status === 'blocked-config'
						? 'blocked-config'
						: status === 'timed-out'
							? 'timed-out'
							: status === 'interrupted'
								? 'interrupted'
								: status === 'check-failed'
									? 'check-failed'
									: status === 'needs-a-person'
										? 'needs-a-person'
										: 'failed'
				incident = { signature, at }
			}
		}
		next = withoutUndefined({ ...next, lastIncident: incident })
		writeState(paths, next)

		// A one-time job that ran for its time is complete, switched off meanwhile or not: its one
		// time is used, so there is nothing a resume could bring back. One given a new, later time
		// while the run went keeps that time.
		// One owed another try is complete only when the tries are over.
		if (
			job.schedule.kind === 'at' &&
			status !== 'awaiting-approval' &&
			run.trigger !== 'manual' &&
			!retry
		) {
			const latest = readJob(paths, job.id)
			if (
				latest &&
				latest.state !== 'completed' &&
				latest.state !== 'pending-confirmation' &&
				latest.schedule.kind === 'at' &&
				Date.parse(latest.schedule.at) <= Date.parse(run.startedAt)
			) {
				updateJob(paths, job.id, latest.revision, (j) => ({ ...j, state: 'completed' }))
				appendHistory(paths, job.id, { v: 1, kind: 'job', at, action: 'completed', by: 'daemon' })
			}
		}
		// A failing job pauses itself rather than failing every tick forever.
		const pauseAfter = job.failurePolicy.pauseAfterFailures
		let autoPaused = false
		if (failed && !retry && pauseAfter > 0 && counters.failureStreak >= pauseAfter) {
			const latest = readJob(paths, job.id)
			if (latest && latest.state === 'active') {
				updateJob(paths, job.id, latest.revision, (j) => ({
					...j,
					state: 'paused',
					pausedAt: at,
					pausedBy: 'auto-failure-streak',
				}))
				appendHistory(paths, job.id, {
					v: 1,
					kind: 'job',
					at,
					action: 'paused',
					by: 'auto-failure-streak',
					detail: `${counters.failureStreak} failed runs in a row`,
				})
				autoPaused = true
			}
		}
		const notices: Promise<void>[] = []
		if (tell) {
			const summary = result.summary ?? scriptSummaryOf(result)
			notices.push(
				this.#notice(tell, job, {
					at: new Date(now),
					...(summary ? { summary } : {}),
					...(result.refusedCalls ? { refused: result.refusedCalls } : {}),
					...(retry ? { retryAt: new Date(retry.notBefore) } : {}),
					...(gaveUp ? { gaveUp: true } : {}),
					...(tell === 'awaiting-approval' && next.activeRun
						? {
								until: new Date(
									waitEnd(
										job,
										{
											waitingSince: next.activeRun.waitingSince,
											nextFireAt: next.nextFireAt,
											run: next.activeRun,
										},
										now,
									).at,
								),
							}
						: {}),
					...((tell === 'check-failed' || tell === 'needs-a-person') && result.reason
						? { reason: result.reason }
						: {}),
					...(tell === 'gate-cannot-start' ? { failures: gateStartFailures } : {}),
					...(tell === 'awaiting-approval' && next.activeRun?.sessionId
						? { resumeCommand: resumeCommand(job, next.activeRun.sessionId) }
						: {}),
					...(tell === 'awaiting-approval' && result.handoff
						? { handoff: result.handoff.reason }
						: {}),
				}),
			)
		}
		// Nobody answered, and the run did not go on: said even where it was announced that it would.
		if (status === 'approval-expired')
			notices.push(this.#notice('approval-expired', job, { at: new Date(now) }))
		if (autoPaused)
			notices.push(
				this.#notice('auto-paused', job, { at: new Date(now), failures: counters.failureStreak }),
			)
		if (status === 'completed') {
			notices.push(
				archiveOldRuns(paths, job, next).then(
					(archived) => {
						if (archived.length > 0) {
							const latest = readState(paths, job.id)
							writeState(paths, {
								...latest,
								archivedSessions: [...(latest.archivedSessions ?? []), ...archived].slice(-200),
							})
						}
					},
					() => undefined,
				),
			)
		}
		this.#finalizing.push(Promise.allSettled(notices).then(() => undefined))
		this.#o.log.info('scheduled run recorded', {
			'namzu.schedule.job_id': job.id,
			'namzu.schedule.run_id': run.runId,
			'namzu.schedule.status': status,
		})
		return next
	}

	/**
	 * Whether a task's run can be a turn of its conversation now. A reply running there, or a turn
	 * waiting for the person, is never cut into.
	 */
	async #conversationState(
		source: SourceConversationDelivery,
		jobId: string,
		now: number,
	): Promise<'free' | 'busy' | 'gone'> {
		const home = this.#o.paths.home
		if (!conversationLogExists(home, source)) return 'gone'
		if ([...this.#running.values()].some((t) => t.conversation === source.sessionId)) return 'busy'
		const ref = { home, projectSlug: source.projectSlug, sessionId: source.sessionId }
		if (await sessionLeaseLive(ref, now)) return 'busy'
		const facts = await sessionFacts(ref)
		// A log that cannot be read just now is looked at again, not taken for gone.
		if (!facts) return 'busy'
		if (facts.archived) return 'gone'
		if (!facts.activeTurn) return 'free'
		// A run of this task that died leaves its turn open: closed, or nothing would run here again.
		const last = readState(this.#o.paths, jobId).lastRun
		const turn = facts.activeTurn.turnId
		if (last?.inConversation && readRunResult(this.#o.paths, jobId, last.runId)?.turnId === turn) {
			await abandonParkedTurn(ref, turn, RUN_STOPPED_WORKING).catch(() => undefined)
			await this.#ensureOwner()
		}
		return 'busy'
	}

	/** Start queued runs, oldest first, within the cap and the folder lanes. */
	async #dispatch(now: number): Promise<void> {
		const paths = this.#o.paths
		const queue: { job: ScheduleJob; queued: ScheduleQueuedOccurrence; held: boolean }[] = []
		for (const job of listJobs(paths).jobs) {
			const state = readState(paths, job.id)
			const queued = state.queued ?? (state.activeRun ? undefined : state.queuedNext)
			const held = Boolean(state.activeRun || state.deliveryPending?.length)
			if (queued) queue.push({ job, queued, held })
		}
		queue.sort((a, b) => a.queued.queuedAt.localeCompare(b.queued.queuedAt))
		const answers = new Map<string, boolean>()
		for (const [at, { job, queued, held }] of queue.entries()) {
			// Waited for before anything about the job is read, so that what changes meanwhile counts,
			// and with the next few, so that several that do not answer cost one limit.
			if (
				!held &&
				this.#running.size < this.#o.maxConcurrentRuns &&
				!answers.has(job.folder.canonical)
			) {
				const near = queue.slice(at, at + FOLDERS_AT_ONCE).filter((other) => !other.held)
				await Promise.all(
					[...new Set(near.map((other) => other.job.folder.canonical))]
						.filter((folder) => !answers.has(folder))
						.map(async (folder) => answers.set(folder, await this.#folderAnswers(folder))),
				)
			}
			if (!(await this.#stillOwner())) {
				this.#o.log.warn('scheduler fenced out; not dispatching', {
					'namzu.schedule.epoch': this.#o.epoch,
				})
				return
			}
			const latest = readJob(paths, job.id)
			// A run a person asked for starts though the task is switched off or finished.
			const byHand = queued.trigger === 'manual'
			const drop = () => writeState(paths, withoutOccurrence(readState(paths, job.id), queued.key))
			// What was asked for is the task as it was then; after an edit it is not run.
			if (latest && queued.digest !== undefined && queued.digest !== jobSecurityDigest(latest)) {
				drop()
				appendHistory(paths, job.id, {
					v: 1,
					kind: 'skip',
					at: new Date(now).toISOString(),
					scheduledFor: queued.scheduledFor,
					reason: 'changed-after-asked',
					count: 1,
				})
				continue
			}
			if (
				!latest ||
				// A task made to run only when asked starts nothing that was due before.
				(byHand
					? !startableByHand(latest)
					: latest.state !== 'active' || latest.schedule.kind === 'manual') ||
				!confirmationHolds(latest)
			) {
				drop()
				continue
			}
			// An update queued before its server was switched off, removed or changed waits for it.
			if (queued.trigger === 'event' && this.#hub?.refusal(latest) !== undefined) continue
			// A try owed for the task as it was before an edit is not owed for what it is now.
			if (queued.retryRevision !== undefined && latest.revision !== queued.retryRevision) {
				drop()
				// A one-time job whose time the first try used is then complete.
				if (
					latest.schedule.kind === 'at' &&
					latest.state === 'active' &&
					Date.parse(latest.schedule.at) <= Date.parse(queued.scheduledFor)
				) {
					updateJob(paths, job.id, latest.revision, (j) => ({ ...j, state: 'completed' }))
					appendHistory(paths, job.id, {
						v: 1,
						kind: 'job',
						at: new Date(now).toISOString(),
						action: 'completed',
						by: 'daemon',
					})
				}
				continue
			}
			// A result still belongs to its source conversation or carries a
			// script checkpoint. Keep one unresolved result per job so a busy
			// source cannot create an unbounded backlog of repeat polls.
			if (readState(paths, job.id).deliveryPending?.length) continue
			// A job's next run waits for the one still in progress (a wait its next time ended).
			if (readState(paths, job.id).activeRun) {
				this.#delayReasons.set(job.id, 'folder-busy')
				continue
			}
			const writes = allowsWrites(latest.permissions)
			const busyLane =
				writes &&
				[...this.#running.values()].some((t) => t.writes && t.folder === latest.folder.canonical)
			if (this.#running.size >= this.#o.maxConcurrentRuns || busyLane) {
				this.#delayReasons.set(job.id, busyLane ? 'folder-busy' : 'concurrency-cap')
				continue
			}
			// One not looked at, as after an edit just now, is looked at by the next tick.
			if (!answers.get(latest.folder.canonical)) {
				this.#delayReasons.set(job.id, 'folder-busy')
				continue
			}
			const source = continuedConversation(latest)
			if (source) {
				const state = await this.#conversationState(source, job.id, now)
				// A run a person asked for still starts, and says why it cannot go on there.
				if (state === 'gone' && !byHand) {
					pauseForGoneConversation(paths, job.id, new Date(now))
					drop()
					continue
				}
				if (state === 'busy') {
					this.#delayReasons.set(job.id, 'conversation-busy')
					continue
				}
			}
			const delayReason = this.#delayReasons.get(job.id)
			this.#delayReasons.delete(job.id)
			// A manual run keeps the run id its key names.
			const runId =
				byHand && queued.key.startsWith(MANUAL_KEY_PREFIX)
					? queued.key.slice(MANUAL_KEY_PREFIX.length)
					: generateScheduleRunId()
			const key = queued.key
			const trigger: ScheduleRunTrigger = queued.trigger
			if (
				!claimOccurrence(paths, {
					jobId: job.id,
					key,
					runId,
					daemonEpoch: this.#o.epoch,
					at: new Date(now).toISOString(),
				})
			) {
				// Somebody already started this occurrence.
				drop()
				continue
			}
			const delayedMs = byHand ? 0 : Math.max(0, now - Date.parse(queued.queuedAt))
			const run: ActiveRun = withoutUndefined({
				runId,
				key,
				trigger,
				scheduledFor: byHand ? undefined : queued.scheduledFor,
				startedAt: new Date(now).toISOString(),
				daemonEpoch: this.#o.epoch,
				status: 'running' as const,
				noSessionGraceMs: noSessionStartGraceMs(latest),
				delivery: latest.delivery,
				revision: latest.revision,
				digest: jobSecurityDigest(latest),
				folder: latest.folder.canonical,
				retry: queued.retry,
				retryOf: queued.retryOf,
				delayedMs: delayedMs >= 1_000 ? delayedMs : undefined,
				delayReason: delayedMs >= 1_000 ? (delayReason ?? 'concurrency-cap') : undefined,
			})
			writeState(
				paths,
				withoutUndefined({
					...withoutOccurrence(readState(paths, job.id), key),
					// A run of any kind takes the place of a try still waiting.
					retry: undefined,
					activeRun: run,
				}),
			)
			appendHistory(paths, job.id, {
				v: 1,
				kind: 'run',
				at: run.startedAt,
				runId,
				key,
				trigger,
				...(run.scheduledFor ? { scheduledFor: run.scheduledFor } : {}),
				startedAt: run.startedAt,
				...(run.folder ? { folder: run.folder } : {}),
				...(run.retry ? { retry: run.retry } : {}),
				...(run.delayedMs
					? { delayedMs: run.delayedMs, delayReason: run.delayReason ?? 'concurrency-cap' }
					: {}),
				status: 'running',
			})
			let spawned: SpawnedRun
			try {
				spawned = this.#o.spawnFire({
					job: latest,
					runId,
					key,
					trigger,
					...(run.scheduledFor ? { scheduledFor: run.scheduledFor } : {}),
					epoch: this.#o.epoch,
				})
			} catch (error) {
				this.#finalize(
					latest,
					run,
					{
						...this.#emptyResult(latest, run),
						status: 'failed',
						exitCode: 1,
						reason: `the run could not be started: ${error instanceof Error ? error.message : String(error)}`,
					},
					now,
				)
				continue
			}
			this.#track(latest, run, spawned, writes)
			this.#o.log.info('scheduled run started', {
				'namzu.schedule.job_id': job.id,
				'namzu.schedule.run_id': runId,
				'namzu.schedule.trigger': trigger,
			})
		}
	}

	/**
	 * Whether the folder answers; a look that fails in time is an answer, and the run says why it
	 * cannot go on there. A run is started inside its folder, so on a drive that has stopped
	 * answering the start itself would hold this process, and with it every other job.
	 */
	async #folderAnswers(folder: string): Promise<boolean> {
		if (!this.#o.lookAtFolder) return true
		if (this.#now() - (this.#answeredLate.get(folder) ?? Number.NEGATIVE_INFINITY) < LATE_ANSWER_MS)
			return true
		if (this.#unanswered.has(folder)) return false
		const look = this.#o.lookAtFolder(folder).catch(() => false)
		let timer: ReturnType<typeof setTimeout> | undefined
		const late = new Promise<false>((resolve) => {
			timer = setTimeout(() => resolve(false), FOLDER_ANSWER_MS)
		})
		const answered = await Promise.race([look.then(() => true), late])
		clearTimeout(timer)
		if (!answered) {
			this.#unanswered.add(folder)
			void look.then((opened) => {
				this.#unanswered.delete(folder)
				if (!opened) return
				this.#answeredLate.set(folder, this.#now())
				this.wake()
			})
			this.#o.log.warn('a scheduled task folder did not answer; its run waits', {
				'namzu.schedule.path': folder,
			})
		}
		return answered
	}

	/** Hold a child this daemon started, and record how its run ended when it exits. */
	#track(job: ScheduleJob, run: ActiveRun, spawned: SpawnedRun, writes: boolean): void {
		const paths = this.#o.paths
		const { runId } = run
		this.#running.set(runId, {
			jobId: job.id,
			runId,
			folder: job.folder.canonical,
			writes,
			...conversationOf(run),
			run: spawned,
		})
		void spawned.exited
			.then(() =>
				this.#serializeState(async () => {
					const tracked = this.#running.get(runId)
					// A later child of the same run (it was continued) is not this one.
					if (tracked?.run && tracked.run !== spawned) return
					// A scheduler that has taken over since records how this run goes; what it
					// continued under the same id is not this child's to end.
					const current = readState(paths, job.id).activeRun
					if (
						!(await this.#stillOwner()) ||
						(current?.runId === runId && current.daemonEpoch !== this.#o.epoch)
					) {
						this.#running.delete(runId)
						return
					}
					if (tracked) this.#running.set(runId, { ...tracked, run: undefined })
					const jobNow = readJob(paths, job.id) ?? job
					const state = readState(paths, job.id)
					if (state.activeRun?.runId === runId) {
						// Already recorded as waiting; a continued child has its own exit.
						if (state.activeRun.status === 'awaiting-approval') return
						const result = readRunResult(paths, job.id, runId)
						if (!isFinal(result) && (await this.#resumeLost(jobNow, state.activeRun))) return
						this.#finalize(
							jobNow,
							state.activeRun,
							isFinal(result)
								? (result as ScheduleRunResult)
								: {
										...this.#emptyResult(jobNow, state.activeRun),
										...(result ?? {}),
										status: 'interrupted',
										exitCode: 1,
										reason: RUN_ENDED_SILENT,
									},
							this.#now(),
						)
					} else {
						this.#running.delete(runId)
						// The job was removed (`remove --force`) while this run went on:
						// nothing will ever settle it, so its end is written here, where
						// `prune` finds it.
						if (!readJob(paths, job.id)) {
							const result = readRunResult(paths, job.id, runId)
							// Nobody can answer a question of a task that is gone.
							if (result?.inConversation && result.turnId && result.sessionId && result.projectSlug)
								await abandonParkedTurn(
									{
										home: paths.home,
										projectSlug: result.projectSlug,
										sessionId: result.sessionId,
									},
									result.turnId,
									RUN_STOPPED_WORKING,
								).catch(() => undefined)
							appendRunRecord(
								paths,
								job.id,
								run,
								isFinal(result)
									? (result as ScheduleRunResult)
									: {
											...this.#emptyResult(job, run),
											...(result ?? {}),
											status: 'interrupted',
											exitCode: 1,
											reason: RUN_ENDED_SILENT,
										},
								new Date(this.#now()).toISOString(),
							)
						}
					}
					this.wake()
				}),
			)
			.catch((error: unknown) => {
				this.#o.log.error('scheduled run exit could not be recorded', {
					'namzu.schedule.job_id': job.id,
					'namzu.schedule.run_id': runId,
					'exception.message': error instanceof Error ? error.message : String(error),
				})
				this.wake()
			})
	}

	/** An update of a watched resource was read: decide whether it is news (see `watch.ts`). */
	#watchEvent(input: WatchEventInput): Promise<void> {
		return this.#serializeState(async () => {
			if (!this.#lease || this.#stopping || this.#draining) return
			const now = this.#now()
			const outcome = acceptWatchUpdate(this.#o.paths, input, now)
			if (outcome.kind === 'accepted') this.wake()
			if (outcome.kind === 'paused') {
				const job = readJob(this.#o.paths, input.jobId)
				if (job) {
					await this.#notice('auto-paused', job, { at: new Date(now), reason: outcome.reason })
				}
			}
		})
	}

	#watchStatus(
		jobId: string,
		revision: number,
		status: Parameters<typeof recordWatchStatus>[3],
	): Promise<void> {
		return this.#serializeState(async () => {
			const now = this.#now()
			const reason = recordWatchStatus(this.#o.paths, jobId, revision, status, now)
			if (!reason) return
			const job = readJob(this.#o.paths, jobId)
			if (job) await this.#notice('watch-held', job, { at: new Date(now), reason })
		})
	}

	/** For tests: wait until notifications and archiving started by finalisation are done. */
	async settled(): Promise<void> {
		await this.#hub?.settled()
		await this.#stateTail
		await Promise.allSettled(this.#finalizing.splice(0))
	}
}

/** A manual run's occurrence key is this and its run id. */
export const MANUAL_KEY_PREFIX = 'manual-'

/**
 * Append the record of how a run ended (or parked) to its job's history. A
 * run still `running` is recorded `interrupted`: the record is final.
 */
export function appendRunRecord(
	paths: SchedulePaths,
	jobId: string,
	run: ActiveRun,
	result: ScheduleRunResult,
	at: string,
	retryAt?: string,
): void {
	const status: ScheduleRunStatus = result.status === 'running' ? 'interrupted' : result.status
	// Whatever wrote the result: a session that is the person's conversation is never a run's.
	const inConversation: true | undefined =
		result.inConversation ||
		(result.sessionId !== undefined &&
			continuedConversation(run)?.sessionId === result.sessionId) ||
		undefined
	appendHistory(paths, jobId, {
		v: runResultVersion({
			status,
			gateResult: result.gateResult,
			scriptOutput: result.scriptOutput,
			inConversation,
		}),
		kind: 'run',
		at,
		runId: run.runId,
		key: run.key,
		trigger: run.trigger,
		...(run.scheduledFor ? { scheduledFor: run.scheduledFor } : {}),
		startedAt: run.startedAt,
		...(run.folder ? { folder: run.folder } : {}),
		...(status === 'awaiting-approval' ? {} : { endedAt: result.endedAt ?? at }),
		...(run.retry ? { retry: run.retry } : {}),
		...(retryAt ? { retryAt } : {}),
		...(run.delayedMs
			? { delayedMs: run.delayedMs, delayReason: run.delayReason ?? 'concurrency-cap' }
			: {}),
		...(result.sessionId ? { sessionId: result.sessionId } : {}),
		...(inConversation ? { inConversation } : {}),
		status,
		...(result.reason ? { reason: result.reason } : {}),
		exitCode: result.exitCode,
		...(result.summary ? { summary: result.summary } : {}),
		...(result.usage ? { usage: result.usage } : {}),
		...(result.warnings ? { warnings: result.warnings } : {}),
		...(result.refusedCalls ? { refusedCalls: result.refusedCalls } : {}),
		...(result.failedCalls ? { failedCalls: result.failedCalls } : {}),
		...(result.handedBack ? { handedBack: result.handedBack } : {}),
		...(result.gateResult ? { gateResult: result.gateResult } : {}),
		...(result.skipKind ? { skipKind: result.skipKind } : {}),
		...(result.scriptOutput ? { scriptOutput: result.scriptOutput } : {}),
	})
}

/** Where `schedule service stop` leaves its request. See `ScheduleDaemon#stopRequested`. */
export function stopRequestPath(paths: SchedulePaths): string {
	return join(paths.daemon, 'stop.json')
}

/** Ask every daemon of this home, owner or standby, to stop; or clear the request. */
export function requestStop(paths: SchedulePaths, stop: boolean): void {
	if (stop)
		writeJsonAtomic(stopRequestPath(paths), {
			v: 1,
			kind: 'schedule-stop',
			at: new Date().toISOString(),
		})
	else rmSync(stopRequestPath(paths), { force: true })
}

/** Opens a folder and reads one name: what a run does first. */
const LOOK =
	"const d = require('node:fs').opendirSync(process.argv[1]); d.readSync(); d.closeSync()"

/**
 * {@link DaemonOptions.lookAtFolder} in a process of its own. A folder on a drive that stopped
 * answering can hold a look for ever: made here, each would keep one of this process's four file
 * threads, which four such folders use up, and would keep the process from ending.
 */
export function lookAtFolderProcess(options: {
	readonly node: string
	readonly env: NodeJS.ProcessEnv
}): (folder: string) => Promise<boolean> {
	return (folder) =>
		new Promise((resolve) => {
			const child = spawn(options.node, ['-e', LOOK, folder], {
				env: options.env,
				stdio: 'ignore',
				detached: process.platform !== 'win32',
				windowsHide: true,
			})
			child.once('exit', (code) => resolve(code === 0))
			child.once('error', () => resolve(false))
			child.unref()
		})
}

/** Spawn `node <bin> schedule __fire …` with its output going to a log file, not a pipe. */
export function spawnFireProcess(options: {
	readonly node: string
	readonly bin: string
	readonly paths: SchedulePaths
	readonly env: NodeJS.ProcessEnv
	readonly electron?: boolean
	readonly nodeArgs?: readonly string[]
}): (request: FireSpawnRequest) => SpawnedRun {
	// Desktop's own program is the node here: started without this switch it is the app, not a
	// node, and a run would open a second Desktop (refused by its single-instance lock) instead of
	// running. So the default follows the daemon's own mode.
	const electron = options.electron ?? options.env.ELECTRON_RUN_AS_NODE === '1'
	return (request) => {
		const logPath = options.paths.runLog(request.job.id, request.runId)
		ensureDir(dirname(logPath))
		writeFileSync(logPath, '', { flag: 'a', mode: PRIVATE_FILE_MODE })
		const fd = openSync(logPath, 'a', PRIVATE_FILE_MODE)
		let child: ChildProcess
		try {
			child = spawn(
				options.node,
				[
					...(options.nodeArgs ?? []),
					options.bin,
					'schedule',
					'__fire',
					'--home',
					options.paths.home,
					'--job',
					request.job.id,
					'--run',
					request.runId,
					// An older CLI knows no `--resume` and refuses a fire without `--key`, rather
					// than running the job's prompt again under the same run.
					request.resume ? '--resume' : '--key',
					request.key,
					'--revision',
					String(request.job.revision),
					'--trigger',
					request.trigger,
					...(request.scheduledFor ? ['--scheduled-for', request.scheduledFor] : []),
					'--epoch',
					request.epoch,
				],
				{
					cwd: request.job.folder.canonical,
					env: {
						...childEnvironment(options.env, options.paths.home),
						...(electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
					},
					stdio: ['ignore', fd, fd],
					detached: process.platform !== 'win32',
					windowsHide: true,
				},
			)
		} finally {
			closeSync(fd)
		}
		const exited = new Promise<number | null>((resolve) => {
			child.once('exit', (code) => resolve(code))
			child.once('error', () => resolve(null))
		})
		child.unref()
		return {
			exited,
			terminate: () => {
				try {
					child.kill('SIGTERM')
				} catch {}
			},
		}
	}
}

/**
 * The CLI as installed, cheaply: its version file, its entry point and the
 * scheduler's own modules, by size and time. An npm install rewrites every
 * file; a rebuild rewrites the modules that changed.
 */
export function installedFingerprint(bin: string): () => string {
	const dist = dirname(bin)
	const watched = [
		join(dist, '..', 'package.json'),
		bin,
		join(dist, 'schedule', 'daemon', 'daemon.js'),
		join(dist, 'schedule', 'fire', 'fire.js'),
	]
	return () => {
		const parts: string[] = []
		for (const path of watched) {
			try {
				const st = statSync(path)
				parts.push(`${st.size}:${st.mtimeMs}`)
			} catch {
				parts.push('missing')
			}
		}
		return parts.join('|')
	}
}

/** The latest of the instants given; the absent and the unreadable are ignored. */
function latestOf(first: string, ...rest: (string | undefined)[]): string {
	let latest = first
	for (const at of rest) if (at && Date.parse(at) > Date.parse(latest)) latest = at
	return latest
}
