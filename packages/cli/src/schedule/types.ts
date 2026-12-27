/**
 * The scheduler's records. These are the CLI's on-disk format and not SDK
 * API: adding a status or a record kind here is a CLI change.
 *
 * Every file carries `v` and `kind`. A reader that finds a `v` it does not
 * know refuses and names the file; it never rewrites it.
 */

import type { ScheduleBrowserGrant, ScheduleJobLifecycle, ScheduleSpec } from '@namzu/sdk'
import type { PermissionsConfig } from '../permissions/rules.js'
import type { ScriptShellName } from './script-shell.js'

/** The format before `runKind`/`script`/`check-failed` existed. Always readable. */
export const SCHEDULE_FORMAT_VERSION_LEGACY = 1
/** Script jobs and results without the opt-in structured report. */
export const SCHEDULE_FORMAT_VERSION_SCRIPT = 2
/**
 * The current maximum readable format. New workspace, source delivery, or
 * structured-report jobs use v3; old jobs keep their original v1/v2 version.
 */
export const SCHEDULE_FORMAT_VERSION = 3
/**
 * A job with no schedule (`manual`). Only job files carry it: a scheduler that
 * does not know the kind refuses that one file and leaves it as it is.
 */
export const SCHEDULE_FORMAT_VERSION_MANUAL = 4
/**
 * A run that was a turn in the conversation its task was made in. Only run results and history
 * records carry it: its session id is a person's own conversation, which no older build may see and
 * then archive or delete as a run's.
 */
export const SCHEDULE_FORMAT_VERSION_CONVERSATION = 4
/** A job whose runs are turns in a conversation: above every version an earlier reader takes. */
export const SCHEDULE_FORMAT_VERSION_CONTINUING = 5

/** What a scheduled run may do. Required on every job; there is no default. */
export interface SchedulePermissionSet {
	/** A call no rule covers: `park` (wait for the operator), `deny`, or `allow`. */
	readonly unmatched: 'park' | 'deny' | 'allow'
	/** Where the run's commands execute. */
	readonly execution: 'host' | 'sandbox'
	/** The expanded rules, in the `[permissions]` vocabulary, stored verbatim. */
	readonly rules: PermissionsConfig
	/**
	 * Files allowed for the approved tool only, kept apart from {@link rules}: a file rule written
	 * under `read` or `edit` covers its sibling tools too (see `path-rules.ts`), which would allow
	 * what nobody was shown. An older Namzu ignores this and asks again.
	 */
	readonly exactPaths?: readonly ScheduleExactPath[]
	/** Extra roots besides the folder, canonical. */
	readonly additionalDirectories?: readonly string[]
	/** Where the rules came from, for display only. */
	readonly preset?: 'read-only' | 'edit-in-folder' | 'custom'
	/**
	 * Browser access. Absent: the `browser` and `browser_act` tools are
	 * denied. Present: the run drives the browser under `profile` (signed in
	 * beforehand with `namzu browser login`), reaches only the listed sites
	 * (canonical keys, never `*`) at their level, and every other site is
	 * denied. `ask` needs `unmatched: park`: each such call waits for the
	 * operator. No window unless `headed`.
	 */
	readonly browser?: ScheduleBrowserGrant
}

export interface ScheduleExactPath {
	/** Where the allowance would stand in `rules`: the key and the pattern. */
	readonly tool: string
	readonly pattern: string
	/** The tools a person approved for it. */
	readonly calls: readonly string[]
}

export interface ScheduleBudget {
	readonly maxIterations: number
	/** Nonnegative safe integer: 0 is unlimited; a positive value caps cumulative model tokens. */
	readonly tokenBudget: number
	/** Required above zero: an unattended run always has a wall clock. */
	readonly timeoutMs: number
	readonly waitForProviderMs: number
	/**
	 * How long the run's helpers still working get to save their work once the run's turn is
	 * stopping (its time limit, its token budget) before they are cancelled, in milliseconds. The
	 * turn is stopped this much before `timeoutMs`, so the grace sits inside it. Absent: 30 seconds
	 * (or a quarter of `timeoutMs` for a short job); 0: helpers are cancelled at once.
	 */
	readonly saveGraceMs?: number
}

/** A digest of the project config that executes code, pinned at confirmation. */
export interface ProjectDigest {
	readonly algo: 'sha256'
	/** Relative path → content digest, or `absent`. */
	readonly files: Readonly<Record<string, string>>
	/** The `namzu.config.json` sections covered. */
	readonly sections: readonly string[]
}

export type ConfirmationSurface =
	| 'cli-tty'
	| 'tui'
	| 'desktop'
	| 'tool-confirmed'
	| 'cli-noninteractive'

/** What a run does. Absent (a `v:1` file): `'agent'`. */
export type ScheduleRunKind = 'agent' | 'script' | 'script+agent'

/**
 * Why a gate skipped a run: it printed nothing, exited non-zero, ran out of
 * time, could not start, or was ended abnormally (printed past the output
 * limit, or killed by a signal). Only `start` counts toward the notice.
 */
export type GateSkipKind = 'silent' | 'exit' | 'timeout' | 'start' | 'abnormal'

/** The gate of an `agent` job: see {@link ScheduleJob.gate}. */
export interface ScheduleJobGate {
	/** The command text, verbatim. */
	readonly command: string
	readonly shell: 'bash' | 'sh'
	/** How long it may run before the run is skipped. */
	readonly timeoutMs: number
}

/** The conversation that created the job; its results post back into it as status rows. */
export interface SourceConversationDelivery {
	readonly kind: 'source-conversation'
	readonly sessionId: string
	readonly projectSlug: string
	readonly projectId: string
	readonly tenantId: string
	/**
	 * Each run is a new turn in that conversation, with its history, under the task's own
	 * permissions. `false`: the person switched it to a conversation per run; the conversation is
	 * kept to switch back to and no result is posted into it. Absent: a conversation per run.
	 */
	readonly continues?: boolean
}

/**
 * One live session the operator named when the job was confirmed. The ref is
 * that terminal's own (it ends with the terminal); `folder` is the canonical
 * folder both the job and the session were in, and a delivery to a session
 * that has moved to another folder is refused.
 */
export interface SessionDelivery {
	readonly kind: 'session'
	readonly ref: string
	readonly title: string
	readonly folder: string
}

export type ScheduleJobDelivery = SourceConversationDelivery | SessionDelivery

/**
 * What a watch job pins besides its spec (which names the server and the
 * resource): a digest of the tool server's own definition (command, address,
 * arguments, environment names) as it was when the job was confirmed. The
 * server a name points at can be changed by a settings file, so the daemon
 * compares before it subscribes, and a different server holds the watch.
 */
export interface ScheduleJobWatch {
	readonly serverDigest: string
	/** What the server was when confirmed, in one line a person reads (never its environment or headers). */
	readonly serverSummary: string
}

/**
 * A rule a person added while approving a run, so later runs of the job do not ask for the same
 * thing. The rule itself is in `permissions.rules`; this records which rules came from an answer, so
 * they can be listed and taken back. Kept outside the confirmation digest: an entry whose rule is no
 * longer there is not listed.
 */
export interface ScheduleAllowedForLater {
	readonly tool: string
	/** The pattern under the tool; `*` means every call of the tool. */
	readonly pattern: string
	readonly at: string
	/** What the rules said for this pattern before, put back when it is taken back. */
	readonly previous?: 'ask'
}

/**
 * Whether a run of the job reads messages while it works. `off`: it does not. `person`: it reads the
 * ones its owner sends from their own terminal (`namzu send schedule:<job>`, `namzu schedule say`, the
 * watcher's message key). `peers`: it also reads what another session on this machine sends, as
 * information only. Absent on a job made before the field existed, which reads as `off`.
 */
export type JobSteering = 'off' | 'person' | 'peers'

export interface ScheduleJob {
	readonly v: 1 | 2 | 3 | 4 | 5
	readonly kind: 'schedule-job'
	readonly id: string
	readonly name: string
	readonly revision: number
	readonly createdAt: string
	readonly updatedAt: string
	readonly createdBy: {
		readonly surface: 'cli' | 'tui' | 'tool'
		readonly sessionId?: string
	}
	/** The operator's instruction to the model. Empty for a pure `script` job. */
	readonly prompt: string
	/** What this job does. Absent on a `v:1` file, which is read as `'agent'`. */
	readonly runKind?: ScheduleRunKind
	/** Present for `runKind: 'script'` and as the wake-gate for `'script+agent'`. */
	readonly script?: {
		/** The confirmed script text, verbatim. */
		readonly body: string
		/** Recorded when the script was proposed, and bound by the confirmation digest. */
		readonly shell: ScriptShellName
		/** Separate from `budget.timeoutMs`. */
		readonly timeoutMs: number
		/** Pure scripts only; stdout follows the structured report protocol. */
		readonly report?: 'json-v1'
	}
	/** Present only for `runKind: 'script+agent'`. */
	readonly wakeGate?: {
		/** Cap on the gate's `context` string, cut with an explicit marker. */
		readonly maxContextChars: number
	}
	/**
	 * Agent jobs only: one shell command the operator wrote, run before every
	 * scheduled run. The model is called only when it exits 0 and prints
	 * something; otherwise the run is `skipped`. Bound by the confirmation
	 * digest like the script of a `script` job.
	 */
	readonly gate?: ScheduleJobGate
	/** Pure scripts only. Absent keeps the existing project-folder behavior. */
	readonly workspace?: 'none'
	/**
	 * Where a run's result goes: back to the conversation that created the
	 * job, or to one live session the operator named. Bound by the
	 * confirmation digest.
	 */
	readonly delivery?: ScheduleJobDelivery
	/** Exact pending run IDs whose source delivery the operator approved waiving. */
	readonly deliveryWaiverRunIds?: readonly string[]
	/** Present exactly when `schedule.kind` is `'watch'`. Bound by the confirmation digest. */
	readonly watch?: ScheduleJobWatch
	/**
	 * Whether a run reads messages (see {@link JobSteering}). Confirmed with the job: its digest is kept
	 * in `confirmation.steeringDigest`, beside the main digest, so a build that does not know the field
	 * still checks the main one as before.
	 */
	readonly steering?: JobSteering
	readonly allowedForLater?: readonly ScheduleAllowedForLater[]
	readonly folder: { readonly path: string; readonly canonical: string }
	readonly trust: {
		readonly canonical: string
		readonly grantedAt: string
		readonly by: 'operator-confirmation'
	} | null
	readonly schedule: ScheduleSpec
	readonly permissions: SchedulePermissionSet
	readonly budget: ScheduleBudget
	/** Required for agent and script+agent jobs; unused and absent on new pure script jobs. */
	readonly model?: {
		readonly provider: string
		readonly model?: string
		readonly effort?: string
	}
	/**
	 * Agent jobs only: other providers the run's helpers (subagents, teammates)
	 * may use beside the job's own `model.provider`, by provider id. Their
	 * credentials come from the job's own home exactly as the main provider's
	 * do; a provider not listed here is not available to a helper. Bound by
	 * the confirmation digest.
	 */
	readonly childProviders?: readonly string[]
	readonly catchUp: { readonly windowMs: number }
	/**
	 * The job's time box, ISO-8601 UTC: it never runs at or after this instant
	 * and ends as `expired`. Always absolute: `in 7d` was resolved when the job
	 * was made. Bound by the confirmation digest.
	 */
	readonly expiresAt?: string
	readonly notify: {
		readonly finished: boolean
		readonly failed: boolean
		readonly awaitingApproval: boolean
		readonly includeSummary: boolean
	}
	readonly failurePolicy: { readonly pauseAfterFailures: number }
	readonly retention: { readonly keepSessions: number }
	readonly state: ScheduleJobLifecycle
	readonly pausedAt?: string
	readonly pausedBy?:
		| 'operator'
		| 'auto-failure-streak'
		| 'auto-event-rate'
		| 'conversation-archived'
		| 'tool'
		| 'run'
	/** How long a run may stay parked on a decision before it is abandoned. */
	readonly approvalTtlMs: number
	/**
	 * `true`: the person set {@link approvalTtlMs} themselves, kept even when it equals a default.
	 * `false`: it is the default filled in. Absent on an older job, see `approval.ts`.
	 */
	readonly approvalTtlChosen?: boolean
	readonly projectDigest: ProjectDigest
	/** Null until confirmed on a terminal or in the TUI. */
	readonly confirmation: {
		readonly at: string
		readonly surface: ConfirmationSurface
		/** sha256 of the security fields at confirmation. */
		readonly digest: string
		/** Present when the job carries `steering`: sha256 of that value as confirmed. */
		readonly steeringDigest?: string
	} | null
}

export type ScheduleRunStatus =
	| 'running'
	| 'completed'
	| 'failed'
	| 'awaiting-approval'
	| 'approval-expired'
	| 'interrupted'
	| 'timed-out'
	| 'blocked-config'
	| 'cancelled'
	/**
	 * `runKind: 'script'` or `'script+agent'` only: the script (or the
	 * wake-gate) itself malfunctioned — non-zero exit, its own timeout, or
	 * stdout that is not the wake-gate's contract. Independent of whether an
	 * agent phase would have succeeded.
	 */
	| 'check-failed'
	/**
	 * An `agent` job's gate said not to run: it printed nothing, exited
	 * non-zero, ran out of time or could not start. No model was called. Not a
	 * failure of the job.
	 */
	| 'skipped'
	/**
	 * `runKind: 'agent'` or `'script+agent'`, with `handBack.enabled` on: the model
	 * could not do the task as specified and handed it back to a person
	 * (`handedBack` says why). Surfaced as a failing run is: it counts toward the
	 * failure streak, is told once per cause and can pause the job, because a
	 * task that was handed back will be handed back again until a person decides.
	 */
	| 'needs-a-person'

/** v3 marks new ownership and report fields; ordinary old jobs stay v1/v2. */
export function jobFormatVersion(job: {
	readonly schedule?: { readonly kind: string }
	readonly runKind?: ScheduleRunKind
	readonly script?: { readonly report?: 'json-v1' }
	readonly workspace?: 'none'
	readonly gate?: ScheduleJob['gate']
	readonly childProviders?: ScheduleJob['childProviders']
	readonly delivery?: ScheduleJob['delivery']
	readonly deliveryWaiverRunIds?: readonly string[]
	readonly expiresAt?: string
	readonly watch?: ScheduleJobWatch
}): 1 | 2 | 3 | 4 | 5 {
	// A reader that does not know a task goes on in a conversation would start one per run.
	if (job.delivery && continuedConversation(job)) return SCHEDULE_FORMAT_VERSION_CONTINUING
	if (job.schedule?.kind === 'manual') return SCHEDULE_FORMAT_VERSION_MANUAL
	if (
		job.script?.report === 'json-v1' ||
		job.watch ||
		job.expiresAt ||
		job.gate ||
		job.childProviders?.length ||
		job.workspace ||
		job.delivery ||
		job.deliveryWaiverRunIds?.length
	)
		return SCHEDULE_FORMAT_VERSION
	return job.runKind !== undefined && job.runKind !== 'agent'
		? SCHEDULE_FORMAT_VERSION_SCRIPT
		: SCHEDULE_FORMAT_VERSION_LEGACY
}

/** New report fields require v3; ordinary script results stay v2. */
export function runResultVersion(fields: {
	readonly status: ScheduleRunStatus
	readonly gateResult?: unknown
	readonly scriptOutput?: unknown
	readonly scriptReport?: unknown
	readonly scriptStateRevision?: unknown
	readonly inConversation?: true
}): 1 | 2 | 3 | 4 {
	if (fields.inConversation) return SCHEDULE_FORMAT_VERSION_CONVERSATION
	if (
		fields.scriptReport !== undefined ||
		fields.scriptStateRevision !== undefined ||
		fields.status === 'skipped'
	)
		return SCHEDULE_FORMAT_VERSION
	return fields.status === 'check-failed' ||
		fields.status === 'needs-a-person' ||
		fields.gateResult !== undefined ||
		fields.scriptOutput !== undefined
		? SCHEDULE_FORMAT_VERSION_SCRIPT
		: SCHEDULE_FORMAT_VERSION_LEGACY
}

/** `event`: a watch's resource changed. */
export type ScheduleRunTrigger = 'scheduled' | 'late' | 'catch-up' | 'manual' | 'event'

/** Why a due run waited: no free slot, its folder in use, or its conversation replying. */
export type ScheduleDelayReason = 'concurrency-cap' | 'folder-busy' | 'conversation-busy'

/** The conversation a task's runs are turns in, when it runs in one. */
export function continuedConversation(
	job: Pick<ScheduleJob, 'delivery'>,
): SourceConversationDelivery | undefined {
	return job.delivery?.kind === 'source-conversation' && job.delivery.continues
		? job.delivery
		: undefined
}

/**
 * Tool calls of one run that were refused (never ran) or failed (ran and
 * returned an error): how many, and the first one's tool and reason, in one
 * line. Written by the CLI, but a refusal's reason may quote the command the
 * model wrote.
 */
export interface ScheduleCallTally {
	readonly count: number
	readonly first: { readonly tool: string; readonly reason: string }
}

export interface ActiveRun {
	readonly runId: string
	readonly key: string
	readonly trigger: ScheduleRunTrigger
	readonly scheduledFor?: string
	readonly startedAt: string
	readonly daemonEpoch: string
	/** Pinned at dispatch: a script has no session lease during its script phase. */
	readonly noSessionGraceMs?: number
	readonly status: 'running' | 'awaiting-approval'
	/** Which another try this run is (1, 2 or 3); absent for a first try. */
	readonly retry?: number
	/** For another try: the occurrence key of the run first tried. */
	readonly retryOf?: string
	/** The job revision the run was started under: a later one is not tried again for it. */
	readonly revision?: number
	/** The folder the run works in, kept with its record: the task may move later. */
	readonly folder?: string
	/** When a parked run was last started again. */
	readonly resumedAt?: string
	/** The task as it was when the run was started (`jobSecurityDigest`). */
	readonly digest?: string
	/** Source binding captured at dispatch, so later edits do not redirect this run. */
	readonly delivery?: NonNullable<ScheduleJob['delivery']>
	readonly sessionId?: string
	/** The session's project directory name under `projects/`. */
	readonly projectSlug?: string
	readonly turnId?: string
	readonly parkedAt?: string
	readonly delayedMs?: number
	readonly delayReason?: ScheduleDelayReason
	/**
	 * Set when the run is parked because a tool asked for a person (a
	 * sign-in, a CAPTCHA) rather than on a batch waiting for approval: what
	 * the person has to do.
	 */
	readonly handoff?: { readonly reason: string }
	/** When the current wait for a person began being counted. */
	readonly waitingSince?: string
	/** The answer a park was given, until the run parks again or ends. */
	readonly answer?: ScheduleRunAnswer
	/** Why the last answer could not be carried out; the run still waits. */
	readonly resumeBlocked?: string
}

/**
 * What a parked run was told: a person's answer, or `unanswered` when its
 * time ran out and the held calls are to be declined.
 */
export interface ScheduleRunAnswer {
	readonly kind: 'approve' | 'decline' | 'continue' | 'abandon' | 'unanswered'
	/** What the person wrote with a decline, in their own words. */
	readonly feedback?: string
	readonly at: string
	/** The park the person was shown (`parkToken`); absent for `unanswered`. */
	readonly token?: string
	/** When the answered park began, put back if the run cannot go on after all. */
	readonly parkedAt?: string
}

/** Why a run that did nothing failed, when trying again may succeed. */
export type ScheduleTransientFailure =
	| 'sign-in'
	| 'network'
	| 'tool-server'
	| 'provider'
	// Nothing ran: the conversation the task goes on in was replying or waiting.
	| 'conversation-busy'

/**
 * Another try owed after a run that failed before it did anything. An older
 * Namzu keeps it without acting on it, so it is checked against `after`.
 */
export interface ScheduleRetry {
	readonly attempt: number
	readonly notBefore: string
	/** The occurrence key and time of the run first tried. */
	readonly key: string
	readonly scheduledFor?: string
	readonly trigger: ScheduleRunTrigger
	/** When the run first tried began: a one-time job's time was used by it. */
	readonly since: string
	/** The run that failed last; another run since means the try is no longer owed. */
	readonly after: string
	readonly revision: number
}

/** An occurrence decided but not yet started. */
export interface ScheduleQueuedOccurrence {
	readonly key: string
	readonly scheduledFor: string
	readonly trigger: ScheduleRunTrigger
	readonly queuedAt: string
	/** Another try of a run that failed before it did anything (see `ActiveRun`). */
	readonly retry?: number
	readonly retryOf?: string
	/** For another try: the job revision it is owed for. */
	readonly retryRevision?: number
	/** For a run a person asked for: the task as it was then (`jobSecurityDigest`). */
	readonly digest?: string
}

export interface ScheduleJobState {
	readonly v: 1
	readonly kind: 'schedule-state'
	readonly jobId: string
	readonly jobRevision?: number
	readonly lastEvaluatedAt?: string
	readonly nextFireAt?: string
	/** An occurrence decided but not yet started (waiting for a slot or a lane). Claimed at dispatch. */
	readonly queued?: ScheduleQueuedOccurrence
	/**
	 * An occurrence an older Namzu must neither start nor drop, apart from `queued`: one that waits
	 * for `activeRun` to settle (it then becomes `queued`), and, until it is dispatched, a run a
	 * person asked for or another try. An older Namzu starts what is queued over a waiting run,
	 * drops a run asked for on a task that is off, and runs a try on a task edited since.
	 */
	readonly queuedNext?: ScheduleQueuedOccurrence
	readonly activeRun?: ActiveRun
	/** Finalized runs awaiting source delivery and/or a durable script-state commit. */
	readonly deliveryPending?: readonly {
		readonly result: ScheduleRunResult
		readonly delivery?: NonNullable<ScheduleJob['delivery']>
	}[]
	readonly lastRun?: {
		readonly runId: string
		readonly scheduledFor?: string
		readonly status: ScheduleRunStatus
		readonly endedAt: string
		readonly sessionId?: string
		/** `sessionId` is the person's own conversation: the run was a turn there. */
		readonly inConversation?: true
		/** How many of its calls were refused, when any were. */
		readonly refusedCalls?: number
		/** How many of its calls failed, when any did. */
		readonly failedCalls?: number
		/** For a `skipped` run: why, in plain words. */
		readonly reason?: string
		/** Which another try it was; absent for a first try. */
		readonly retry?: number
		/** A retry that failed the same passing way: the failure was already told. */
		readonly repeat?: true
	}
	/** Another try waiting for its time. */
	readonly retry?: ScheduleRetry
	readonly counters: {
		readonly runs: number
		readonly failures: number
		readonly failureStreak: number
		/** Runs a gate skipped. Absent before the first one. */
		readonly skips?: number
		/** Runs in a row whose gate could not start; any other outcome clears it. */
		readonly gateStartFailures?: number
	}
	readonly quotaHoldUntil?: string
	/** A watch job's memory between updates. */
	readonly watch?: ScheduleWatchState
	/** The last failure signature notified, so the same failure is told once. */
	readonly lastIncident?: { readonly signature: string; readonly at: string }
	/** The last definition-change notification, by digest, so it is told once. */
	readonly lastHoldNotice?: string
	/** Last source-delivery issue already surfaced, keyed to avoid repeat notices. */
	readonly lastDeliveryIssue?: { readonly key: string; readonly reason: string }
	/** Sessions of this job's runs already archived by retention, newest last. */
	readonly archivedSessions?: readonly string[]
}

/**
 * What the daemon keeps of a watch job. The server's update says only that a
 * resource changed, so the marker is a digest of the content last accepted:
 * a daemon that restarts reads the resource again and runs only when the
 * digest differs, and an update that leaves the content as it was is dropped.
 */
export interface ScheduleWatchState {
	/**
	 * Which resource the rest of this state was kept for: a digest of the
	 * server name, the resource and the pinned server definition. State kept
	 * for another source is dropped, never run under the new one's label.
	 */
	readonly source?: string
	/** The content last accepted (queued for a run, or the baseline when the watch began). */
	readonly lastSeen?: { readonly digest: string; readonly at: string }
	/** Updates accepted since the last run was queued, waiting out the gap between runs. */
	readonly pending?: {
		readonly count: number
		readonly firstAt: string
		readonly lastAt: string
		/** The newest content, capped. Absent when the resource could not be read. */
		readonly payload?: string
		/** The content was cut to fit the cap. */
		readonly truncated?: boolean
		/** The newest update could not be read back. */
		readonly unreadable?: boolean
	}
	/** When the last event run was queued, for the gap between runs. */
	readonly lastRunAt?: string
	/** The hour the rate limit counts in. */
	readonly window?: { readonly startedAt: string; readonly count: number }
	/** Whether the subscription is live, and why not when it is not. */
	readonly status?: {
		readonly kind: 'watching' | 'held'
		readonly reason?: string
		readonly at: string
	}
}

export type ScheduleHistoryRecord =
	| {
			readonly v: 1 | 2 | 3 | 4
			readonly kind: 'run'
			readonly at: string
			readonly runId: string
			readonly key: string
			readonly trigger: ScheduleRunTrigger
			readonly scheduledFor?: string
			readonly startedAt: string
			readonly endedAt?: string
			/** The folder the run worked in; absent on older records. */
			readonly folder?: string
			readonly delayedMs?: number
			readonly delayReason?: ScheduleDelayReason
			/** The run was a turn in the person's own conversation, which is never archived or deleted as a run's. */
			readonly inConversation?: true
			readonly sessionId?: string
			readonly status: ScheduleRunStatus
			/** Which another try this run is, and when the next one is due after it failed. */
			readonly retry?: number
			readonly retryAt?: string
			readonly reason?: string
			readonly exitCode?: number
			readonly summary?: string
			readonly usage?: {
				readonly totalTokens?: number
				readonly costUsd?: number
			}
			readonly warnings?: readonly string[]
			readonly refusedCalls?: ScheduleCallTally
			readonly failedCalls?: ScheduleCallTally
			/** `needs-a-person` only: what the model said when it handed the task back. */
			readonly handedBack?: NonNullable<ScheduleRunResult['handedBack']>
			/** `runKind: 'script+agent'` only: what its wake-gate decided. */
			readonly gateResult?: {
				readonly wake: boolean
				readonly contextChars: number
			}
			/** `status: 'skipped'` only: which way the job's gate said not to run. */
			readonly skipKind?: GateSkipKind
			/** `runKind: 'script'` or `'script+agent'` only: the script's captured output, capped. */
			readonly scriptOutput?: {
				readonly stdout: string
				readonly stderr: string
			}
	  }
	| {
			readonly v: 1
			readonly kind: 'skip'
			readonly at: string
			readonly scheduledFor: string
			readonly reason: string
			readonly count: number
			readonly detail?: string
	  }
	| {
			readonly v: 1
			readonly kind: 'missed'
			readonly at: string
			readonly from: string
			readonly to: string
			readonly count: number
			readonly capped?: boolean
			readonly reason: string
			readonly caughtUpBy?: string
	  }
	| {
			readonly v: 1
			readonly kind: 'job'
			readonly at: string
			readonly action:
				| 'created'
				| 'edited'
				| 'confirmed'
				| 'paused'
				| 'resumed'
				| 'removed'
				| 'delivery-waived'
				| 'delivery-refused'
				| 'delivery-held'
				| 'completed'
				| 'expired'
				| 'tampered'
				| 'blocked'
				| 'note-added'
				| 'note-used'
				| 'note-removed'
				| 'edit-staged'
				| 'edit-staged-applied'
				| 'edit-staged-dropped'
				| 'steer-queued'
				| 'steer-delivered'
				| 'steer-refused'
				| 'steer-noted'
				| 'proposal-added'
				| 'proposal-accepted'
				| 'proposal-rejected'
			readonly by: string
			readonly detail?: string
			/** For `edited`: the preview lines that differ, `+ added` and `- removed`. */
			readonly changes?: readonly string[]
	  }

/** What a fire child leaves behind. Authoritative over its exit code. */
export interface ScheduleRunResult {
	readonly v: 1 | 2 | 3 | 4
	readonly kind: 'schedule-run-result'
	readonly runId: string
	readonly jobId: string
	readonly sessionId?: string
	/** The session's project directory name under `projects/`. */
	readonly projectSlug?: string
	readonly turnId?: string
	/**
	 * `sessionId` is the conversation the task was made in: the run was a turn there. `turnId` is
	 * set once that turn was recorded.
	 */
	readonly inConversation?: true
	readonly status: ScheduleRunStatus
	readonly exitCode: number
	readonly reason?: string
	readonly summary?: string
	readonly usage?: { readonly totalTokens?: number; readonly costUsd?: number }
	/** A provider asked to be left alone this long. */
	readonly retryAfterMs?: number
	/**
	 * Set on `awaiting-approval` when a tool asked for a person rather than a
	 * batch waiting for approval: what the person has to do. Continuing the
	 * run needs no approval, only that.
	 */
	readonly handoff?: { readonly reason: string }
	/** An answered park that could not be carried on; the run still waits, and this says why. */
	readonly resumeBlocked?: string
	/** Set on a failure that came before any tool call and may not come again. */
	readonly transient?: ScheduleTransientFailure
	readonly credentialSource?: string
	readonly warnings?: readonly string[]
	/**
	 * Calls the run's permissions refused. The status says how the turn
	 * ended; a `completed` run with refused calls did not do all it was
	 * asked, and says so wherever the run is shown.
	 */
	readonly refusedCalls?: ScheduleCallTally
	/** Calls that ran and returned an error. */
	readonly failedCalls?: ScheduleCallTally
	/**
	 * Set on `needs-a-person`: what the model said when it handed the task back
	 * (`kind`, what blocks it, what it tried, what a person has to decide or
	 * provide). The text is the model's, clipped, and is shown as the model's.
	 */
	readonly handedBack?: {
		readonly kind: 'conflict' | 'missing' | 'decision'
		readonly blocker: string
		readonly tried: string
		readonly needed: string
	}
	/** `runKind: 'script+agent'` only: what its wake-gate decided. */
	readonly gateResult?: {
		readonly wake: boolean
		readonly contextChars: number
	}
	/** `status: 'skipped'` only: which way the job's gate said not to run. */
	readonly skipKind?: GateSkipKind
	/** `runKind: 'script'` or `'script+agent'` only: the script's captured output, capped. */
	readonly scriptOutput?: { readonly stdout: string; readonly stderr: string }
	/** Opt-in pure script report parsed from stdout. */
	readonly scriptReport?: {
		readonly v: 1
		readonly state: 'quiet' | 'changed'
		readonly summary?: string
		readonly nextState?: string
	}
	/** Nonnegative safe integer revision of scheduler-owned state used by a report-enabled run. */
	readonly scriptStateRevision?: number
	readonly startedAt: string
	readonly endedAt?: string
}
