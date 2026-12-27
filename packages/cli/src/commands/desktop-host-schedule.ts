/**
 * The Scheduled screen's reads over the desktop host: the job list, one job with its state, a job's
 * recent history, and what the schedule service is doing. Every rule about a job lives in
 * `schedule/` (`listJobs`, `readJob`, `readState`, `readHistory`, `readManifest`); this file only
 * validates the request, picks the fields a screen shows and bounds them.
 *
 * Read-only by construction: nothing here writes a file, takes a lease, calls the daemon or starts a
 * scheduler. The one thing it asks the system is why an installed Windows service is not running (a
 * query of the task's last result, see `desktop-host-schedule-service.ts`). A request names a job by id and nothing else; the id has
 * to be a UUID, so no path ever comes from the app, and the files read are the ones `SchedulePaths`
 * derives from the Namzu home.
 */

import { existsSync, readFileSync } from 'node:fs'
import { describeSchedule, hostTimeZone } from '@namzu/sdk'
import { sanitizeLine } from '../integrations/notifications/desktop/sanitize.js'
import { namzuHomePath } from '../integrations/state/home.js'
import { allowedRules } from '../schedule/allow-later.js'
import { type DigestReader, settingsChanges, stopOf } from '../schedule/blocked.js'
import { type SourceDelivery, readSessionDeliveries } from '../schedule/delivery.js'
import { readRunResult, storedRunFolder } from '../schedule/fire/result.js'
import { type SchedulePaths, schedulePaths } from '../schedule/paths.js'
import { readManifest } from '../schedule/service/manifest.js'
import { computeProjectDigest } from '../schedule/store/digest.js'
import { foldHistory, readHistory, readHistoryTail } from '../schedule/store/history.js'
import { confirmationHolds, listJobs, readJob } from '../schedule/store/jobs.js'
import { MAX_NOTE_BYTES, readNotes } from '../schedule/store/notes.js'
import { readPendingEdit } from '../schedule/store/pending-edit.js'
import { isOpen, readProposals } from '../schedule/store/proposals.js'
import {
	emptyState,
	nextFireOf,
	pastEndDate,
	readState,
	startableByHand,
} from '../schedule/store/state.js'
import {
	type ScheduleHistoryRecord,
	type ScheduleJob,
	type ScheduleJobState,
	continuedConversation,
} from '../schedule/types.js'
import { serviceReason } from './desktop-host-schedule-service.js'
import { withoutCommands } from './desktop-host-schedule-words.js'

export { type DigestReader, settingsChanges }

/** Job ids are UUIDs (version 7 today); the pattern is the whole of what a request may name. */
export const SCHEDULE_JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const SCHEDULE_JOBS_MAX = 500
export const SCHEDULE_HISTORY_DEFAULT = 50
export const SCHEDULE_HISTORY_MAX = 200
export const SCHEDULE_PROBLEMS_MAX = 20
export const SCHEDULE_PAL_MESSAGE = 'Pals do not read the host schedule.'
/** A heartbeat younger than this counts as a running service (the command line uses the same limit). */
export const SCHEDULE_HEARTBEAT_FRESH_MS = 90_000

const PROMPT_MAX = 8_000
const SCRIPT_MAX = 8_000
const LINE_MAX = 300
/** The history read stops here: the newest part of a file is what a screen shows. */
const HISTORY_READ_BYTES = 1024 * 1024
const PROBLEM_UNREADABLE = 'This job file cannot be read.'
const STATE_UNREADABLE = 'This job state cannot be read.'

export type ScheduleStateCode =
	| 'pending-confirmation'
	| 'active'
	| 'held'
	| 'paused'
	| 'completed'
	| 'expired'

export interface ScheduleLastRunAnswer {
	runId: string
	status: string
	endedAt: string
	sessionId?: string
	/** `sessionId` is the person's own conversation: the run was a turn there. */
	inConversation?: true
	refusedCalls?: number
	failedCalls?: number
	reason?: string
	/** Which another try it was; absent for a first try. */
	retry?: number
	/** A retry that failed the same way as before: nothing new to tell. */
	repeat?: true
}

export interface ScheduleJobSummaryAnswer {
	id: string
	name: string
	state: ScheduleStateCode
	pausedBy?:
		| 'operator'
		| 'auto-failure-streak'
		| 'auto-event-rate'
		| 'conversation-archived'
		| 'tool'
		| 'run'
	/** The conversation each run is a turn in, when the task goes on in one. */
	conversation?: string
	schedule: string
	tz: string
	folder?: string
	workspace?: 'none'
	kind?: 'script' | 'script+agent'
	gated?: true
	/** Set when the task cannot do its work until something is put right. */
	blocked?: ScheduleBlockedAnswer
	/** A task waiting for its first confirmation that was made with the app's form. */
	form?: true
	/** What the task itself asks to be told about. */
	notify?: { finished: boolean; failed: boolean; awaitingApproval: boolean }
	nextFireAt?: string
	lastRun?: ScheduleLastRunAnswer
	activeRun?: {
		status: 'running' | 'awaiting-approval'
		sessionId?: string
		handoff?: string
		/** For a waiting run: when this wait began, which tells one wait of a run from its next. */
		since?: string
		/** The wait was already answered; the run carries on once it can. */
		answered?: true
	}
	/** This task is switched off or finished and Run now still starts it. */
	runsByHand?: true
	/** It has no schedule: it runs only when someone runs it. */
	manual?: true
	/** When a run that failed before it did anything is tried again. */
	retryAt?: string
}

/** What keeps a task that is switched on from doing its work. */
export interface ScheduleBlockedAnswer {
	/** The folder's Namzu settings changed, its watch is on hold, or its check cannot start. */
	kind: 'settings' | 'watch' | 'gate'
	/** What changed, or why, in one line. */
	detail?: string
	/** A watch whose server changed: reviewing and confirming the task in the app puts it right. */
	confirm?: true
}

export interface ScheduleProblemAnswer {
	id?: string
	name?: string
	message: string
}

export interface ScheduleJobsAnswer {
	v: 1
	jobs: ScheduleJobSummaryAnswer[]
	problems: ScheduleProblemAnswer[]
	truncated?: true
}

export interface ScheduleJobDetailAnswer extends ScheduleJobSummaryAnswer {
	/**
	 * Where its runs happen, for a task made in a conversation that can choose: `same`, that
	 * conversation; `new`, one of their own.
	 */
	runsIn?: 'same' | 'new'
	createdAt: string
	updatedAt: string
	createdBy: 'cli' | 'tui' | 'tool'
	/** By the app's form, asked for in a conversation, or typed in a terminal. */
	made?: 'form' | 'conversation' | 'terminal'
	prompt: string
	promptTruncated?: true
	script?: {
		shell: 'bash' | 'sh' | 'powershell'
		timeoutMs: number
		body: string
		truncated?: true
	}
	gate?: { command: string; shell: 'bash' | 'sh'; timeoutMs: number }
	permissions: {
		preset?: 'read-only' | 'edit-in-folder' | 'custom'
		unmatched: 'park' | 'deny' | 'allow'
		execution: 'host' | 'sandbox'
		rules: number
		directories: number
		browserSites?: string[]
	}
	budget: { maxIterations: number; tokenBudget: number; timeoutMs: number }
	model?: { provider: string; model?: string }
	notify: { finished: boolean; failed: boolean; awaitingApproval: boolean }
	pauseAfterFailures: number
	confirmedAt?: string
	counters: { runs: number; failures: number; failureStreak: number }
	pausedAt?: string
	/** What approvals allowed for later runs, each with the key that takes it back. Absent when none. */
	allowed?: { key: string; words: string }[]
	/**
	 * The schedule as `schedule edit --when` reads it back, for the edit form; absent for a watch,
	 * which is not a time.
	 */
	when?: string
	/** The task's end date, when it has one. */
	expiresAt?: string
	/** Notes a person left for the next run, oldest first, text bounded. Absent when there are none. */
	notes?: ScheduleNoteAnswer[]
	/**
	 * An edit staged while a run was in progress, waiting for its confirmation. `stale`: the task
	 * was changed since, so it no longer applies. Absent when none.
	 */
	pendingEdit?: { stagedAt: string; baseRevision: number; words: number; stale?: true }
	/** Changes the job's own runs suggested and nobody has answered; nothing has changed. Absent when none. */
	proposals?: ScheduleProposalAnswer[]
}

/** One run's result as it was posted to the conversation its task was made in. */
export interface ScheduleResultAnswer {
	jobId: string
	jobName: string
	runId: string
	status: string
	at: string
	/** The run's own conversation, when it had one. */
	sessionId?: string
	/** The folder that conversation is kept with; absent once the task is gone. */
	folder?: string
	summary?: string
	reason?: string
}

export interface ScheduleResultsAnswer {
	v: 1
	results: ScheduleResultAnswer[]
	/** Why posted results cannot be shown, in plain words. */
	problem?: string
}

export interface ScheduleProposalAnswer {
	id: string
	runId: string
	at: string
	reason: string
	/** Which fields it would change, never their values. */
	fields: ('prompt' | 'when' | 'budget')[]
}

export interface ScheduleNoteAnswer {
	id: string
	text: string
	at: string
	surface: 'cli' | 'tui' | 'desktop' | 'tool' | 'run'
	sticky: boolean
}

export interface ScheduleJobAnswer {
	v: 1
	job: ScheduleJobDetailAnswer
}

export type ScheduleHistoryEntryAnswer =
	| {
			kind: 'run'
			at: string
			runId: string
			status: string
			trigger: string
			startedAt: string
			endedAt?: string
			sessionId?: string
			/** The folder the run worked in, when the record says: the task may have moved since. */
			folder?: string
			reason?: string
			summary?: string
			totalTokens?: number
			refusedCalls?: number
			failedCalls?: number
			skipKind?: string
			handedBack?: string
			/** Which another try a run is, and when the next one was set after it failed. */
			retry?: number
			retryAt?: string
	  }
	| { kind: 'skip'; at: string; count: number; reason: string }
	| { kind: 'missed'; at: string; count: number; reason: string }
	| { kind: 'job'; at: string; action: string; by: string; detail?: string }

export interface ScheduleHistoryAnswer {
	v: 1
	jobId: string
	entries: ScheduleHistoryEntryAnswer[]
	/** Older records the answer left out because of the limit. */
	more: number
}

export type ScheduleServiceStatus = 'running' | 'installed' | 'not-installed'

export interface ScheduleServiceAnswer {
	v: 1
	status: ScheduleServiceStatus
	/** True when an operating-system service was installed with `schedule service install`. */
	installed: boolean
	platform?: string
	name?: string
	/** The last time the daemon wrote its heartbeat, when it has. */
	heartbeatAt?: string
	/** Why an installed service is not running, in plain words, when the system's task list says. */
	reason?: string
	/** True when the service is installed and waiting for the app to close (the app runs the tasks until then). */
	waiting?: boolean
	/** True when something runs tasks although no service is running: the app's own scheduler. */
	scheduling?: true
}

export interface ScheduleHostDeps {
	/** True when the host serves a Pal workspace. */
	readonly pal: () => boolean
	/** The OS home folder (tests); absent means `NAMZU_HOME` and the real home. */
	readonly home?: string
	readonly now?: () => number
	/** Why an installed service is not running (tests); default asks the system's task list. */
	readonly reason?: (paths: SchedulePaths) => Promise<string | undefined>
}

const line = (text: unknown, max = LINE_MAX): string => sanitizeLine(String(text), max)

function exactKeys(
	params: unknown,
	allowed: readonly string[],
	required: readonly string[],
	what: string,
): Record<string, unknown> {
	const given = params === undefined ? {} : params
	if (!given || typeof given !== 'object' || Array.isArray(given))
		throw new Error(`Invalid ${what} request.`)
	const record = given as Record<string, unknown>
	if (Object.keys(record).some((key) => !allowed.includes(key)))
		throw new Error(`Invalid ${what} request.`)
	for (const key of required)
		if (record[key] === undefined) throw new Error(`Invalid ${what} request.`)
	return record
}

function jobIdOf(record: Record<string, unknown>): string {
	const id = record.id
	if (typeof id !== 'string' || !SCHEDULE_JOB_ID.test(id)) throw new Error('Invalid job id.')
	return id
}

function tzOf(job: ScheduleJob): string {
	return job.schedule.kind === 'cron' ? job.schedule.tz : hostTimeZone()
}

/**
 * `held` is a task that was confirmed once and no longer matches that confirmation: the scheduler
 * sets such a task back to waiting, which would otherwise read as one nobody ever confirmed. A task
 * switched off before anybody confirmed it still waits for that, and is shown as doing so, since
 * confirming is its only way on.
 */
function stateCode(job: ScheduleJob): ScheduleStateCode {
	if (job.state === 'completed' || job.state === 'expired') return job.state
	if (job.confirmation)
		return job.state === 'pending-confirmation' || !confirmationHolds(job) ? 'held' : job.state
	if (job.state === 'active') return 'held'
	return 'pending-confirmation'
}

function lastRunOf(state: ScheduleJobState): ScheduleLastRunAnswer | undefined {
	const run = state.lastRun
	if (!run) return undefined
	return {
		runId: run.runId,
		status: run.status,
		endedAt: run.endedAt,
		...(run.sessionId ? { sessionId: run.sessionId } : {}),
		...(run.inConversation ? { inConversation: true as const } : {}),
		...(run.refusedCalls ? { refusedCalls: run.refusedCalls } : {}),
		...(run.failedCalls ? { failedCalls: run.failedCalls } : {}),
		...(run.reason ? { reason: line(withoutCommands(run.reason), 500) } : {}),
		...(run.retry ? { retry: run.retry } : {}),
		...(run.repeat ? { repeat: true as const } : {}),
	}
}

/** What stops every run of a task that looks switched on, or undefined. */
export function blockedOf(
	job: ScheduleJob,
	state: ScheduleJobState,
	digest: DigestReader,
): ScheduleBlockedAnswer | undefined {
	const stop = stopOf(job, state, digest)
	if (!stop) return undefined
	return {
		kind: stop.kind,
		...(stop.detail ? { detail: line(withoutCommands(stop.detail), 300) } : {}),
		// A settings change is always confirmed; the screen knows that from its kind.
		...(stop.confirm && stop.kind !== 'settings' ? { confirm: true as const } : {}),
	}
}

function summaryOf(
	job: ScheduleJob,
	state: ScheduleJobState,
	now: Date,
	paths: SchedulePaths,
	digest: DigestReader,
): ScheduleJobSummaryAnswer {
	const tz = tzOf(job)
	const next = nextFireOf(job, state, now)
	const last = lastRunOf(state)
	const active = state.activeRun
	const blocked = blockedOf(job, state, digest)
	const form = job.state === 'pending-confirmation' && madeWith(paths, job).made === 'form'
	const conversation = continuedConversation(job)?.sessionId
	// A run in the person's conversation is there from its start, before the state has heard of it.
	const runningIn =
		active?.sessionId ??
		(active?.status === 'running' ? continuedConversation(active)?.sessionId : undefined)
	// Its conversation is the person's: what the run says, or the task it was claimed as.
	const inTheirs =
		active !== undefined &&
		runningIn !== undefined &&
		(continuedConversation(active)?.sessionId === runningIn ||
			readRunResult(paths, job.id, active.runId)?.inConversation === true)
	return {
		id: job.id,
		name: line(job.name, 64),
		state: stateCode(job),
		...(job.state === 'paused' && job.pausedBy ? { pausedBy: job.pausedBy } : {}),
		schedule: line(describeSchedule(job.schedule, { tz }), 200),
		tz,
		...(job.workspace === 'none'
			? { workspace: 'none' as const }
			: { folder: line(job.folder.canonical, 1_024) }),
		...(job.runKind && job.runKind !== 'agent' ? { kind: job.runKind } : {}),
		...(job.gate ? { gated: true as const } : {}),
		...(blocked ? { blocked } : {}),
		...(form ? { form: true as const } : {}),
		...(job.state !== 'active' &&
		startableByHand(job) &&
		confirmationHolds(job) &&
		!pastEndDate(job, now)
			? { runsByHand: true as const }
			: {}),
		...(job.schedule.kind === 'manual' ? { manual: true as const } : {}),
		...(conversation ? { conversation } : {}),
		notify: {
			finished: job.notify.finished,
			failed: job.notify.failed,
			awaitingApproval: job.notify.awaitingApproval,
		},
		...(next ? { nextFireAt: next } : {}),
		...(job.state === 'active' && state.retry ? { retryAt: state.retry.notBefore } : {}),
		...(last ? { lastRun: last } : {}),
		...(active
			? {
					activeRun: {
						status: active.status,
						...(runningIn ? { sessionId: runningIn } : {}),
						...(inTheirs ? { inConversation: true as const } : {}),
						...(active.status === 'awaiting-approval' && active.handoff
							? { handoff: line(active.handoff.reason, 300) }
							: {}),
						...(active.status === 'awaiting-approval' && active.parkedAt
							? { since: active.parkedAt }
							: {}),
						...(active.status === 'awaiting-approval' && active.answer
							? { answered: true as const }
							: {}),
					},
				}
			: {}),
	}
}

function clipped(text: string, max: number): { text: string; truncated: boolean } {
	const chars = [...text].filter((ch) => {
		const code = ch.codePointAt(0) ?? 0
		if (code === 0x0a || code === 0x09) return true
		return !(
			code <= 0x1f ||
			(code >= 0x7f && code <= 0x9f) ||
			(code >= 0xd800 && code <= 0xdfff) ||
			(code >= 0x200b && code <= 0x200f) ||
			(code >= 0x2028 && code <= 0x202e) ||
			(code >= 0x2060 && code <= 0x206f) ||
			code === 0xfeff
		)
	})
	return chars.length > max
		? { text: chars.slice(0, max).join(''), truncated: true }
		: { text: chars.join(''), truncated: false }
}

/**
 * How the task was made, where the history still says. The form and a conversation both leave
 * `tool` in the job; only the form's `created` record is written by the app.
 */
function madeWith(
	paths: SchedulePaths,
	job: ScheduleJob,
): { made?: 'form' | 'conversation' | 'terminal' } {
	if (job.createdBy.surface !== 'tool') return { made: 'terminal' }
	const created = readHistory(paths, job.id).find(
		(record) => record.kind === 'job' && record.action === 'created',
	)
	if (created?.kind !== 'job') return {}
	return { made: created.by === 'desktop' ? 'form' : 'conversation' }
}

/** A spec in the words the schedule parser reads again, so an unchanged form changes nothing. */
function whenOf(job: ScheduleJob): string | undefined {
	const spec = job.schedule
	switch (spec.kind) {
		case 'cron':
			return spec.expr
		case 'manual':
			return 'manual'
		case 'every': {
			const units: [number, string][] = [
				[86_400_000, 'd'],
				[3_600_000, 'h'],
				[60_000, 'm'],
				[1_000, 's'],
			]
			const [size, unit] = units.find(([ms]) => spec.everyMs % ms === 0) ?? [1_000, 's']
			return `every ${Math.round(spec.everyMs / size)}${unit}`
		}
		case 'at': {
			const parts = new Intl.DateTimeFormat('en-CA', {
				timeZone: spec.tz ?? hostTimeZone(),
				year: 'numeric',
				month: '2-digit',
				day: '2-digit',
				hour: '2-digit',
				minute: '2-digit',
				hourCycle: 'h23',
			}).formatToParts(new Date(spec.at))
			const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
			return `at ${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}`
		}
		case 'watch':
			return undefined
	}
}

function detailOf(
	job: ScheduleJob,
	state: ScheduleJobState,
	now: Date,
	paths: SchedulePaths,
	digest: DigestReader,
): ScheduleJobDetailAnswer {
	const notes = readNotes(paths, job.id)
	const staged = readPendingEdit(paths, job.id)
	const allowed = allowedRules(job)
		.slice(0, 100)
		.map((entry) => ({ key: entry.key, words: line(entry.words, LINE_MAX + 40) }))
	const proposals = readProposals(paths, job.id).filter((p) => isOpen(p, job.revision))
	const prompt = clipped(job.prompt, PROMPT_MAX)
	const script = job.script ? clipped(job.script.body, SCRIPT_MAX) : undefined
	const sites = job.permissions.browser
		? Object.keys(job.permissions.browser.sites).sort()
		: undefined
	return {
		...summaryOf(job, state, now, paths, digest),
		...(job.delivery?.kind === 'source-conversation' &&
		job.runKind !== 'script' &&
		job.workspace !== 'none'
			? { runsIn: job.delivery.continues ? ('same' as const) : ('new' as const) }
			: {}),
		createdAt: job.createdAt,
		updatedAt: job.updatedAt,
		createdBy: job.createdBy.surface,
		...madeWith(paths, job),
		prompt: prompt.text,
		...(prompt.truncated ? { promptTruncated: true as const } : {}),
		...(job.script && script
			? {
					script: {
						shell: job.script.shell,
						timeoutMs: job.script.timeoutMs,
						body: script.text,
						...(script.truncated ? { truncated: true as const } : {}),
					},
				}
			: {}),
		...(job.gate
			? {
					gate: {
						command: clipped(job.gate.command, 2_000).text,
						shell: job.gate.shell,
						timeoutMs: job.gate.timeoutMs,
					},
				}
			: {}),
		permissions: {
			...(job.permissions.preset ? { preset: job.permissions.preset } : {}),
			unmatched: job.permissions.unmatched,
			execution: job.permissions.execution,
			rules: Object.keys(job.permissions.rules).length,
			directories: job.permissions.additionalDirectories?.length ?? 0,
			...(sites ? { browserSites: sites.slice(0, 50).map((site) => line(site, 200)) } : {}),
		},
		budget: {
			maxIterations: job.budget.maxIterations,
			tokenBudget: job.budget.tokenBudget,
			timeoutMs: job.budget.timeoutMs,
		},
		...(job.model
			? {
					model: {
						provider: line(job.model.provider, 100),
						...(job.model.model ? { model: line(job.model.model, 200) } : {}),
					},
				}
			: {}),
		notify: {
			finished: job.notify.finished,
			failed: job.notify.failed,
			awaitingApproval: job.notify.awaitingApproval,
		},
		pauseAfterFailures: job.failurePolicy.pauseAfterFailures,
		...(job.confirmation ? { confirmedAt: job.confirmation.at } : {}),
		...(allowed.length > 0 ? { allowed } : {}),
		...(whenOf(job) !== undefined ? { when: whenOf(job) } : {}),
		...(job.expiresAt ? { expiresAt: job.expiresAt } : {}),
		counters: {
			runs: state.counters.runs,
			failures: state.counters.failures,
			failureStreak: state.counters.failureStreak,
		},
		...(job.pausedAt ? { pausedAt: job.pausedAt } : {}),
		...(notes.length > 0
			? {
					notes: notes.map((n) => ({
						id: n.id,
						text: clipped(n.text, MAX_NOTE_BYTES).text,
						at: n.at,
						surface: n.surface,
						sticky: n.sticky,
					})),
				}
			: {}),
		...(proposals.length > 0
			? {
					proposals: proposals.map((p) => ({
						id: p.id,
						runId: p.runId,
						at: p.at,
						reason: clipped(p.reason, 500).text,
						fields: (['prompt', 'when', 'budget'] as const).filter(
							(f) => p.changes[f] !== undefined,
						),
					})),
				}
			: {}),
		...(staged
			? {
					pendingEdit: {
						stagedAt: staged.at,
						baseRevision: staged.baseRevision,
						words: staged.argv.length,
						...(staged.baseRevision !== job.revision ? { stale: true as const } : {}),
					},
				}
			: {}),
	}
}

function entryOf(
	record: ScheduleHistoryRecord,
	paths: SchedulePaths,
	jobId: string,
): ScheduleHistoryEntryAnswer {
	switch (record.kind) {
		case 'run': {
			// The task may have moved since: an older line's folder is read from its stored result.
			const folder = record.folder ?? storedRunFolder(paths, jobId, record.runId)
			return {
				kind: 'run',
				at: record.at,
				runId: record.runId,
				status: record.status,
				trigger: record.trigger,
				startedAt: record.startedAt,
				...(record.endedAt ? { endedAt: record.endedAt } : {}),
				...(record.sessionId ? { sessionId: record.sessionId } : {}),
				...(record.inConversation ? { inConversation: true as const } : {}),
				...(folder ? { folder: line(folder, 1_024) } : {}),
				...(record.reason ? { reason: line(withoutCommands(record.reason), 500) } : {}),
				...(record.summary ? { summary: line(record.summary, 500) } : {}),
				...(record.usage?.totalTokens !== undefined
					? { totalTokens: record.usage.totalTokens }
					: {}),
				...(record.refusedCalls ? { refusedCalls: record.refusedCalls.count } : {}),
				...(record.failedCalls ? { failedCalls: record.failedCalls.count } : {}),
				...(record.skipKind ? { skipKind: record.skipKind } : {}),
				...(record.handedBack ? { handedBack: line(record.handedBack.blocker, 300) } : {}),
				...(record.retry ? { retry: record.retry } : {}),
				...(record.retryAt ? { retryAt: record.retryAt } : {}),
			}
		}
		case 'skip':
			return { kind: 'skip', at: record.at, count: record.count, reason: line(record.reason, 300) }
		case 'missed':
			return {
				kind: 'missed',
				at: record.at,
				count: record.count,
				reason: line(record.reason, 300),
			}
		case 'job':
			return {
				kind: 'job',
				at: record.at,
				action: record.action,
				by: line(record.by, 100),
				...(record.detail ? { detail: line(withoutCommands(record.detail), 300) } : {}),
			}
	}
}

/** How long a folder's settings digest is reused. */
const DIGEST_FRESH_MS = 20_000

/** The daemon's own heartbeat time, read as a bare file: nothing is called, nothing is started. */
export function scheduleHeartbeatAt(paths: SchedulePaths): string | undefined {
	try {
		const beat = JSON.parse(readFileSync(paths.heartbeat, 'utf8')) as {
			at?: unknown
			desktop?: boolean
		}
		return !beat.desktop && typeof beat.at === 'string' && !Number.isNaN(Date.parse(beat.at))
			? beat.at
			: undefined
	} catch {
		return undefined
	}
}

/** True while any scheduler's heartbeat is fresh, the app's own included. */
function scheduling(paths: SchedulePaths, now: number): boolean {
	try {
		const beat = JSON.parse(readFileSync(paths.heartbeat, 'utf8')) as { at?: unknown }
		return typeof beat.at === 'string' && now - Date.parse(beat.at) < SCHEDULE_HEARTBEAT_FRESH_MS
	} catch {
		return false
	}
}

/** The time a daemon waiting behind the app's own scheduler last said it was alive, from its own file. */
export function scheduleStandbyAt(paths: SchedulePaths): string | undefined {
	try {
		const beat = JSON.parse(readFileSync(paths.standbyHeartbeat, 'utf8')) as { at?: unknown }
		return typeof beat.at === 'string' && !Number.isNaN(Date.parse(beat.at)) ? beat.at : undefined
	} catch {
		return undefined
	}
}

export function createDesktopScheduleMethods(deps: ScheduleHostDeps) {
	const now = deps.now ?? Date.now
	// The list is read every few seconds and by three readers; a folder's settings are hashed
	// once for all of them within a short while.
	const digests = new Map<string, { at: number; digest: ReturnType<typeof computeProjectDigest> }>()
	const digest: DigestReader = (folder, since = 0) => {
		const kept = digests.get(folder)
		// An age below zero is a clock put back, which says nothing about how old the read is.
		const age = kept ? now() - kept.at : 0
		if (kept && age >= 0 && age < DIGEST_FRESH_MS && kept.at >= since) return kept.digest
		const fresh = computeProjectDigest(folder)
		digests.set(folder, { at: now(), digest: fresh })
		return fresh
	}
	const paths = () => {
		if (deps.pal()) throw new Error(SCHEDULE_PAL_MESSAGE)
		return schedulePaths(namzuHomePath(deps.home))
	}
	return {
		methods: {
			/** Every job with its state and last run; a file that cannot be read is listed as a problem. */
			'namzu/schedule/jobs': async (
				params?: Record<string, unknown>,
			): Promise<ScheduleJobsAnswer> => {
				exactKeys(params, [], [], 'schedule')
				const at = paths()
				const { jobs, errors } = listJobs(at)
				const clock = new Date(now())
				const problems: ScheduleProblemAnswer[] = errors.map((error) => ({
					...(error.id && SCHEDULE_JOB_ID.test(error.id) ? { id: error.id } : {}),
					...(error.name ? { name: line(error.name, 64) } : {}),
					message: PROBLEM_UNREADABLE,
				}))
				const shown: ScheduleJobSummaryAnswer[] = []
				for (const job of jobs.slice(0, SCHEDULE_JOBS_MAX)) {
					// The id comes from file content: it must be a UUID and the file's own name.
					if (!SCHEDULE_JOB_ID.test(job.id) || !existsSync(at.job(job.id))) {
						problems.push({ message: PROBLEM_UNREADABLE })
						continue
					}
					let state: ScheduleJobState
					try {
						state = readState(at, job.id)
					} catch {
						problems.push({ id: job.id, name: line(job.name, 64), message: STATE_UNREADABLE })
						state = emptyState(job.id)
					}
					shown.push(summaryOf(job, state, clock, at, digest))
				}
				return {
					v: 1,
					jobs: shown,
					problems: problems.slice(0, SCHEDULE_PROBLEMS_MAX),
					...(jobs.length > SCHEDULE_JOBS_MAX ? { truncated: true as const } : {}),
				}
			},
			/** One job by id, with the fields the detail screen shows. */
			'namzu/schedule/job': async (
				params?: Record<string, unknown>,
			): Promise<ScheduleJobAnswer> => {
				const id = jobIdOf(exactKeys(params, ['id'], ['id'], 'schedule job'))
				const at = paths()
				let job: ScheduleJob | undefined
				try {
					job = readJob(at, id)
				} catch {
					throw new Error('This job cannot be read.')
				}
				if (!job || job.id !== id) throw new Error('No such job.')
				let state: ScheduleJobState
				try {
					state = readState(at, id)
				} catch {
					throw new Error('This job cannot be read.')
				}
				return { v: 1, job: detailOf(job, state, new Date(now()), at, digest) }
			},
			/** A job's recent runs and changes, newest first. */
			'namzu/schedule/history': async (
				params?: Record<string, unknown>,
			): Promise<ScheduleHistoryAnswer> => {
				const record = exactKeys(params, ['id', 'limit'], ['id'], 'schedule history')
				const id = jobIdOf(record)
				const limit = record.limit
				if (
					limit !== undefined &&
					(typeof limit !== 'number' ||
						!Number.isInteger(limit) ||
						limit < 1 ||
						limit > SCHEDULE_HISTORY_MAX)
				)
					throw new Error('Invalid limit.')
				const at = paths()
				const folded = foldHistory(readHistoryTail(at, id, HISTORY_READ_BYTES))
				const take = limit ?? SCHEDULE_HISTORY_DEFAULT
				return {
					v: 1,
					jobId: id,
					entries: folded.slice(0, take).map((record) => entryOf(record, at, id)),
					more: Math.max(0, folded.length - take),
				}
			},
			/**
			 * The results posted to one conversation, oldest first: what the terminal shows as rows in
			 * the conversation a task was made in. Nothing here reaches the conversation's own record.
			 */
			'namzu/schedule/results': async (
				params?: Record<string, unknown>,
			): Promise<ScheduleResultsAnswer> => {
				const record = exactKeys(params, ['sessionId'], ['sessionId'], 'schedule results')
				const sessionId = record.sessionId
				if (typeof sessionId !== 'string' || sessionId.length > 100)
					throw new Error('Invalid schedule results request.')
				const at = paths()
				let entries: readonly SourceDelivery[]
				try {
					entries = await readSessionDeliveries(at, sessionId)
				} catch {
					return {
						v: 1,
						results: [],
						problem: 'Scheduled results could not be read. They are kept for next time.',
					}
				}
				const folders = new Map<string, { now?: string; runs: Map<string, string> }>()
				const folderOf = (jobId: string, runId: string): string | undefined => {
					let known = folders.get(jobId)
					if (!known) {
						known = { runs: new Map() }
						try {
							const job = SCHEDULE_JOB_ID.test(jobId) ? readJob(at, jobId) : undefined
							if (job && job.workspace !== 'none') {
								known.now = line(job.folder.canonical, 1_024)
								// The task may have moved since a run: its record says where it worked.
								for (const record of readHistory(at, jobId))
									if (record.kind === 'run' && record.folder)
										known.runs.set(record.runId, line(record.folder, 1_024))
							}
						} catch {}
						folders.set(jobId, known)
					}
					return known.runs.get(runId) ?? storedRunFolder(at, jobId, runId) ?? known.now
				}
				return {
					v: 1,
					results: entries.map((entry) => {
						const folder = folderOf(entry.jobId, entry.runId)
						return {
							jobId: entry.jobId,
							jobName: line(entry.jobName, 80),
							runId: entry.runId,
							status: entry.status,
							at: entry.at,
							...(entry.runSessionId ? { sessionId: entry.runSessionId } : {}),
							...(folder ? { folder } : {}),
							...(entry.summary ? { summary: line(entry.summary, 600) } : {}),
							...(entry.reason ? { reason: line(withoutCommands(entry.reason), 500) } : {}),
						}
					}),
				}
			},
			/** Whether a schedule service is installed and whether its daemon is alive, from files only. */
			'namzu/schedule/service': async (
				params?: Record<string, unknown>,
			): Promise<ScheduleServiceAnswer> => {
				exactKeys(params, [], [], 'schedule service')
				const at = paths()
				let manifest: ReturnType<typeof readManifest>
				try {
					manifest = readManifest(at)
				} catch {
					manifest = undefined
				}
				const ownBeat = scheduleHeartbeatAt(at)
				const ownFresh =
					ownBeat !== undefined && now() - Date.parse(ownBeat) < SCHEDULE_HEARTBEAT_FRESH_MS
				const standbyBeat = ownFresh ? undefined : scheduleStandbyAt(at)
				const waiting =
					standbyBeat !== undefined && now() - Date.parse(standbyBeat) < SCHEDULE_HEARTBEAT_FRESH_MS
				const beat = ownFresh ? ownBeat : waiting ? standbyBeat : ownBeat
				const fresh = ownFresh || waiting
				const status = fresh ? 'running' : manifest ? 'installed' : 'not-installed'
				let reason: string | undefined
				if (status === 'installed') {
					try {
						reason = await (deps.reason ?? serviceReason)(at)
					} catch {
						reason = undefined
					}
				}
				return {
					v: 1,
					status,
					installed: manifest !== undefined,
					...(manifest ? { platform: manifest.platform, name: line(manifest.name, 100) } : {}),
					...(beat ? { heartbeatAt: beat } : {}),
					...(waiting ? { waiting: true } : {}),
					...(status !== 'running' && scheduling(at, now()) ? { scheduling: true as const } : {}),
					...(reason ? { reason: line(reason, 200) } : {}),
				}
			},
		},
	}
}
