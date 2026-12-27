/**
 * The Scheduled screen's reads, as the engine answers them (`namzu/schedule/jobs`, `/job`, `/history`,
 * `/service`) and as this app reads them back.
 *
 * The types and constants in the first block mirror `packages/cli/src/commands/desktop-host-schedule.ts`;
 * the desktop contract test checks them by digest, so a change there is noticed here. The readers
 * after it are deliberately narrow: they copy only the fields they know, bound every string and
 * count, and drop what they cannot read, so an answer from another version never reaches a screen as
 * it came. Every request names a job by its id and nothing else; `isScheduleJobId` is the one rule
 * for that, and the main process applies it before anything is sent.
 */

import { readPermissionCalls } from './permission-protocol.js'
import type { PermissionView } from './protocol.js'

/** Job ids are UUIDs (version 7 today); the pattern is the whole of what a request may name. */
export const SCHEDULE_JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const SCHEDULE_JOBS_MAX = 500
export const SCHEDULE_HISTORY_MAX = 200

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

/** What keeps a task that is switched on from doing its work. */
export interface ScheduleBlockedAnswer {
	/** The folder's Namzu settings changed, its watch is on hold, or its check cannot start. */
	kind: 'settings' | 'watch' | 'gate'
	/** What changed, or why, in one line. */
	detail?: string
	/** A watch whose server changed: reviewing and confirming the task puts it right. */
	confirm?: true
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
	/** What the task itself asks to be told about; absent from an older engine. */
	notify?: { finished: boolean; failed: boolean; awaitingApproval: boolean }
	nextFireAt?: string
	lastRun?: ScheduleLastRunAnswer
	activeRun?: {
		status: 'running' | 'awaiting-approval'
		sessionId?: string
		/** `sessionId` is the person's own conversation: the run is a turn there. */
		inConversation?: true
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

/** A run of the task waits and the person has not answered it yet. */
export const waitsForAnswer = (job: ScheduleJobSummaryAnswer): boolean =>
	job.activeRun?.status === 'awaiting-approval' && !job.activeRun.answered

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
	/** Where its runs happen, for a task made in a conversation that can choose. */
	runsIn?: 'same' | 'new'
	createdAt: string
	updatedAt: string
	createdBy: 'cli' | 'tui' | 'tool'
	/** By the app's form, asked for in a conversation, or typed in a terminal; absent when unknown. */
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
	/** What approvals allowed for later runs; each `key` takes its rule back. Absent when none. */
	allowed?: { key: string; words: string }[]
	/** The schedule as the engine reads it back, for the edit form; absent for a watch. */
	when?: string
	expiresAt?: string
	/** Notes left for the next run, oldest first. Absent when there are none. */
	notes?: ScheduleNoteAnswer[]
	/** A change held until a run ended. `stale`: the task changed since, so it no longer applies. */
	pendingEdit?: { stagedAt: string; stale?: true }
	/** Changes the task's own runs suggested and nobody has answered; nothing has changed. */
	proposals?: ScheduleProposalAnswer[]
}

export interface ScheduleNoteAnswer {
	id: string
	text: string
	at: string
	surface: 'cli' | 'tui' | 'desktop' | 'tool' | 'run'
}

export interface ScheduleProposalAnswer {
	id: string
	at: string
	reason: string
	/** Which fields it would change, never their values. */
	fields: ('prompt' | 'when' | 'budget')[]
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
			/** `sessionId` is the person's own conversation: the run was a turn there. */
			inConversation?: true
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
			/** The folder the run worked in, when the record says: the task may have moved since. */
			folder?: string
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
	/** Why an installed service is not running, in plain words, when the system says. */
	reason?: string
	/** True when the service is installed and waiting for the app to close (the app runs the tasks until then). */
	waiting?: boolean
	/** True when something runs tasks although no service is running: the app's own scheduler. */
	scheduling?: true
	/** Set by the app, never by the engine: why turning background runs on did not work. */
	problem?: string
	/** Set by the app, never by the engine: the person has not yet been asked about background runs. */
	ask?: true
}

export const SCHEDULE_METHODS = {
	jobs: 'namzu/schedule/jobs',
	job: 'namzu/schedule/job',
	history: 'namzu/schedule/history',
	service: 'namzu/schedule/service',
} as const

/** The results posted to one conversation. Asked only of an engine that offers it. */
export const SCHEDULE_RESULTS_METHOD = 'namzu/schedule/results'
export const SCHEDULE_RESULTS_MAX = 100

/** One run's result as it was posted to the conversation its task was made in. */
export interface ScheduleResultAnswer {
	jobId: string
	jobName: string
	runId: string
	status: string
	at: string
	sessionId?: string
	folder?: string
	summary?: string
	reason?: string
}

export interface ScheduleResultsAnswer {
	v: 1
	results: ScheduleResultAnswer[]
	problem?: string
}

/** The posted results; undefined when the answer is not one. */
export function readScheduleResults(value: unknown): ScheduleResultsAnswer | undefined {
	const r = record(value)
	if (!r || r.v !== 1 || !Array.isArray(r.results)) return undefined
	const results = r.results.slice(-SCHEDULE_RESULTS_MAX).flatMap((item): ScheduleResultAnswer[] => {
		const entry = record(item)
		if (!entry) return []
		const jobName = text(entry.jobName, 80)
		const runId = text(entry.runId, 100)
		const status = text(entry.status, 40)
		const at = isoTime(entry.at)
		if (!isScheduleJobId(entry.jobId) || !jobName || !runId || !status || !at) return []
		const sessionId = sessionIdText(entry.sessionId)
		const folder = text(entry.folder, 1_024)
		const summary = text(entry.summary, 600)
		const reason = text(entry.reason, 500)
		return [
			{
				jobId: entry.jobId,
				jobName,
				runId,
				status,
				at,
				...(sessionId ? { sessionId } : {}),
				...(folder ? { folder } : {}),
				...(summary ? { summary } : {}),
				...(reason ? { reason } : {}),
			},
		]
	})
	const problem = text(r.problem, 200)
	return { v: 1, results, ...(problem ? { problem } : {}) }
}

export function isScheduleJobId(value: unknown): value is string {
	return typeof value === 'string' && SCHEDULE_JOB_ID.test(value)
}

/** A history limit the engine accepts: a whole number from 1 to the maximum. */
export function isScheduleHistoryLimit(value: unknown): value is number {
	return (
		typeof value === 'number' &&
		Number.isInteger(value) &&
		value >= 1 &&
		value <= SCHEDULE_HISTORY_MAX
	)
}

const record = (value: unknown): Record<string, unknown> | undefined =>
	value && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined

/** A session id as the terminal writes it; anything else is dropped, never shown or put in a command. */
const sessionIdText = (value: unknown): string | undefined => {
	const id = text(value, 200)
	return id && /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(id) ? id : undefined
}

/** One line of plain text: control characters out, whitespace flattened, bounded. */
const text = (value: unknown, max: number): string | undefined => {
	if (typeof value !== 'string') return undefined
	const flat = value
		.replace(/\p{Cc}+/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim()
	if (!flat) return undefined
	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/** Text that keeps its line breaks (a prompt, a script), bounded and without other control characters. */
const block = (value: unknown, max: number): string | undefined => {
	if (typeof value !== 'string') return undefined
	const clean = [...value].filter((ch) => {
		const code = ch.codePointAt(0) ?? 0
		if (code === 0x0a || code === 0x09) return true
		if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return false
		if (code >= 0xd800 && code <= 0xdfff) return false
		return !(
			(code >= 0x200b && code <= 0x200f) ||
			(code >= 0x2028 && code <= 0x202e) ||
			(code >= 0x2060 && code <= 0x206f) ||
			code === 0xfeff
		)
	})
	return clean.length > max ? clean.slice(0, max).join('') : clean.join('')
}

const count = (value: unknown, max = 1_000_000_000): number | undefined =>
	typeof value === 'number' && Number.isFinite(value) && value >= 0
		? Math.min(Math.floor(value), max)
		: undefined

const isoTime = (value: unknown): string | undefined => {
	const t = text(value, 40)
	return t && !Number.isNaN(Date.parse(t)) ? t : undefined
}

const STATE_CODES: readonly ScheduleStateCode[] = [
	'pending-confirmation',
	'active',
	'held',
	'paused',
	'completed',
	'expired',
]
const PAUSED_BY = [
	'operator',
	'auto-failure-streak',
	'auto-event-rate',
	'conversation-archived',
	'tool',
	'run',
] as const
const SHELLS = ['bash', 'sh'] as const
/** A script job may also record PowerShell, on native Windows. */
const SCRIPT_SHELLS = ['bash', 'sh', 'powershell'] as const

function readLastRun(value: unknown): ScheduleLastRunAnswer | undefined {
	const r = record(value)
	if (!r) return undefined
	const runId = text(r.runId, 80)
	const status = text(r.status, 40)
	const endedAt = isoTime(r.endedAt)
	if (!runId || !status || !endedAt) return undefined
	const sessionId = sessionIdText(r.sessionId)
	const refused = count(r.refusedCalls)
	const failed = count(r.failedCalls)
	const reason = text(r.reason, 500)
	const retry = count(r.retry, 10)
	return {
		runId,
		status,
		endedAt,
		...(sessionId ? { sessionId } : {}),
		...(r.inConversation === true ? { inConversation: true as const } : {}),
		...(refused ? { refusedCalls: refused } : {}),
		...(failed ? { failedCalls: failed } : {}),
		...(reason ? { reason } : {}),
		...(retry ? { retry } : {}),
		...(r.repeat === true ? { repeat: true as const } : {}),
	}
}

function readSummary(value: unknown): ScheduleJobSummaryAnswer | undefined {
	const r = record(value)
	if (!r || !isScheduleJobId(r.id)) return undefined
	const name = text(r.name, 64)
	const schedule = text(r.schedule, 200)
	const tz = text(r.tz, 100)
	if (!name || !schedule || !tz || !STATE_CODES.includes(r.state as ScheduleStateCode))
		return undefined
	const folder = text(r.folder, 1_024)
	const next = isoTime(r.nextFireAt)
	const retryAt = isoTime(r.retryAt)
	const last = readLastRun(r.lastRun)
	const active = record(r.activeRun)
	const activeStatus =
		active?.status === 'running' || active?.status === 'awaiting-approval'
			? active.status
			: undefined
	const activeSession = sessionIdText(active?.sessionId)
	const conversation = sessionIdText(r.conversation)
	const handoff = text(active?.handoff, 300)
	const since = isoTime(active?.since)
	const notify = record(r.notify)
	const blocked = record(r.blocked)
	const blockedKind = (['settings', 'watch', 'gate'] as const).find((v) => v === blocked?.kind)
	const blockedDetail = text(blocked?.detail, 300)
	return {
		id: r.id,
		name,
		state: r.state as ScheduleStateCode,
		...(PAUSED_BY.includes(r.pausedBy as (typeof PAUSED_BY)[number])
			? { pausedBy: r.pausedBy as (typeof PAUSED_BY)[number] }
			: {}),
		schedule,
		tz,
		...(folder ? { folder } : {}),
		...(r.workspace === 'none' ? { workspace: 'none' as const } : {}),
		...(r.kind === 'script' || r.kind === 'script+agent' ? { kind: r.kind } : {}),
		...(r.gated === true ? { gated: true as const } : {}),
		...(blockedKind
			? {
					blocked: {
						kind: blockedKind,
						...(blockedDetail ? { detail: blockedDetail } : {}),
						...(blocked?.confirm === true ? { confirm: true as const } : {}),
					},
				}
			: {}),
		...(r.form === true ? { form: true as const } : {}),
		...(r.runsByHand === true ? { runsByHand: true as const } : {}),
		...(r.manual === true ? { manual: true as const } : {}),
		...(conversation ? { conversation } : {}),
		...(notify
			? {
					notify: {
						finished: bool(notify.finished),
						failed: bool(notify.failed),
						awaitingApproval: bool(notify.awaitingApproval),
					},
				}
			: {}),
		...(next ? { nextFireAt: next } : {}),
		...(retryAt ? { retryAt } : {}),
		...(last ? { lastRun: last } : {}),
		...(activeStatus
			? {
					activeRun: {
						status: activeStatus,
						...(activeSession ? { sessionId: activeSession } : {}),
						...(active?.inConversation === true ? { inConversation: true as const } : {}),
						...(handoff ? { handoff } : {}),
						...(since ? { since } : {}),
						...(active?.answered === true ? { answered: true as const } : {}),
					},
				}
			: {}),
	}
}

/** The list as this app keeps it: rows it could not read are left out and counted in `unreadable`. */
export type ScheduleJobsView = ScheduleJobsAnswer & { unreadable?: number }

/** The list; undefined when the answer is not one. */
export function readScheduleJobs(value: unknown): ScheduleJobsView | undefined {
	const r = record(value)
	if (!r || r.v !== 1 || !Array.isArray(r.jobs)) return undefined
	const jobs = r.jobs.slice(0, SCHEDULE_JOBS_MAX).flatMap((item) => {
		const row = readSummary(item)
		return row ? [row] : []
	})
	const problems = (Array.isArray(r.problems) ? r.problems : []).slice(0, 20).flatMap((item) => {
		const p = record(item)
		const message = text(p?.message, 300)
		if (!p || !message) return []
		const name = text(p.name, 64)
		return [
			{
				...(isScheduleJobId(p.id) ? { id: p.id } : {}),
				...(name ? { name } : {}),
				message,
			},
		]
	})
	const unreadable = Math.min(r.jobs.length, SCHEDULE_JOBS_MAX) - jobs.length
	return {
		v: 1,
		jobs,
		problems,
		...(r.truncated === true ? { truncated: true as const } : {}),
		...(unreadable > 0 ? { unreadable } : {}),
	}
}

function bool(value: unknown): boolean {
	return value === true
}

/** An id the engine gave a note or a proposal; anything else is not listed. */
const recordId = (value: unknown): string | undefined => {
	const id = text(value, 100)
	return id && /^[A-Za-z0-9_-]+$/.test(id) ? id : undefined
}

function readWaiting(
	j: Record<string, unknown>,
): Pick<ScheduleJobDetailAnswer, 'when' | 'expiresAt' | 'notes' | 'pendingEdit' | 'proposals'> {
	const when = text(j.when, 200)
	const expiresAt = isoTime(j.expiresAt)
	const notes = (Array.isArray(j.notes) ? j.notes : []).slice(0, 20).flatMap((item) => {
		const r = record(item)
		const id = recordId(r?.id)
		const body = block(r?.text, 2_048)
		const at = isoTime(r?.at)
		const surface = (['cli', 'tui', 'desktop', 'tool', 'run'] as const).find(
			(v) => v === r?.surface,
		)
		return id && body && at && surface ? [{ id, text: body, at, surface }] : []
	})
	const staged = record(j.pendingEdit)
	const stagedAt = isoTime(staged?.stagedAt)
	const proposals = (Array.isArray(j.proposals) ? j.proposals : []).slice(0, 10).flatMap((item) => {
		const r = record(item)
		const id = recordId(r?.id)
		const at = isoTime(r?.at)
		const reason = text(r?.reason, 500)
		if (!r || !id || !at || !reason) return []
		const fields = (['prompt', 'when', 'budget'] as const).filter(
			(field) => Array.isArray(r.fields) && r.fields.includes(field),
		)
		return [{ id, at, reason, fields }]
	})
	return {
		...(when ? { when } : {}),
		...(expiresAt ? { expiresAt } : {}),
		...(notes.length > 0 ? { notes } : {}),
		...(stagedAt
			? {
					pendingEdit: {
						stagedAt,
						...(staged?.stale === true ? { stale: true as const } : {}),
					},
				}
			: {}),
		...(proposals.length > 0 ? { proposals } : {}),
	}
}

/** The rules a person can take back; one that cannot be named is not listed. */
function readAllowed(value: unknown): Pick<ScheduleJobDetailAnswer, 'allowed'> {
	if (!Array.isArray(value)) return {}
	const allowed = value.slice(0, 100).flatMap((item) => {
		const r = record(item)
		const key = typeof r?.key === 'string' && /^[0-9a-f]{16}$/.test(r.key) ? r.key : ''
		const words = text(r?.words, 400)
		return key && words ? [{ key, words }] : []
	})
	return allowed.length > 0 ? { allowed } : {}
}

/** One job; undefined when the answer is not one. */
export function readScheduleJob(value: unknown): ScheduleJobAnswer | undefined {
	const r = record(value)
	const j = record(r?.job)
	if (!r || r.v !== 1 || !j) return undefined
	const summary = readSummary(j)
	const createdAt = isoTime(j.createdAt)
	const updatedAt = isoTime(j.updatedAt)
	const prompt = block(j.prompt, 8_000)
	const perm = record(j.permissions)
	const budget = record(j.budget)
	const notify = record(j.notify)
	const counters = record(j.counters)
	if (!summary || !createdAt || !updatedAt || prompt === undefined || !perm || !budget || !notify)
		return undefined
	const unmatched = ['park', 'deny', 'allow'].find((v) => v === perm.unmatched) as
		| 'park'
		| 'deny'
		| 'allow'
		| undefined
	const execution = ['host', 'sandbox'].find((v) => v === perm.execution) as
		| 'host'
		| 'sandbox'
		| undefined
	if (!unmatched || !execution) return undefined
	const createdBy = ['cli', 'tui', 'tool'].find((v) => v === j.createdBy) as
		| 'cli'
		| 'tui'
		| 'tool'
		| undefined
	const script = record(j.script)
	const scriptBody = block(script?.body, 8_000)
	const scriptShell = SCRIPT_SHELLS.find((v) => v === script?.shell)
	const gate = record(j.gate)
	const gateCommand = block(gate?.command, 2_000)
	const gateShell = SHELLS.find((v) => v === gate?.shell)
	const preset = ['read-only', 'edit-in-folder', 'custom'].find((v) => v === perm.preset) as
		| 'read-only'
		| 'edit-in-folder'
		| 'custom'
		| undefined
	const sites = Array.isArray(perm.browserSites)
		? perm.browserSites.slice(0, 50).flatMap((site) => {
				const t = text(site, 200)
				return t ? [t] : []
			})
		: undefined
	const model = record(j.model)
	const provider = text(model?.provider, 100)
	const modelName = text(model?.model, 200)
	const made = (['form', 'conversation', 'terminal'] as const).find((v) => v === j.made)
	const confirmedAt = isoTime(j.confirmedAt)
	const pausedAt = isoTime(j.pausedAt)
	return {
		v: 1,
		job: {
			...summary,
			createdAt,
			updatedAt,
			createdBy: createdBy ?? 'cli',
			...(made ? { made } : {}),
			...(j.runsIn === 'same' || j.runsIn === 'new' ? { runsIn: j.runsIn } : {}),
			prompt,
			...(j.promptTruncated === true ? { promptTruncated: true as const } : {}),
			...(script && scriptBody !== undefined && scriptShell
				? {
						script: {
							shell: scriptShell,
							timeoutMs: count(script.timeoutMs) ?? 0,
							body: scriptBody,
							...(script.truncated === true ? { truncated: true as const } : {}),
						},
					}
				: {}),
			...(gate && gateCommand && gateShell
				? {
						gate: { command: gateCommand, shell: gateShell, timeoutMs: count(gate.timeoutMs) ?? 0 },
					}
				: {}),
			permissions: {
				...(preset ? { preset } : {}),
				unmatched,
				execution,
				rules: count(perm.rules, 100_000) ?? 0,
				directories: count(perm.directories, 10_000) ?? 0,
				...(sites ? { browserSites: sites } : {}),
			},
			budget: {
				maxIterations: count(budget.maxIterations) ?? 0,
				tokenBudget: count(budget.tokenBudget) ?? 0,
				timeoutMs: count(budget.timeoutMs) ?? 0,
			},
			...(provider ? { model: { provider, ...(modelName ? { model: modelName } : {}) } } : {}),
			notify: {
				finished: bool(notify.finished),
				failed: bool(notify.failed),
				awaitingApproval: bool(notify.awaitingApproval),
			},
			pauseAfterFailures: count(j.pauseAfterFailures, 10_000) ?? 0,
			...(confirmedAt ? { confirmedAt } : {}),
			counters: {
				runs: count(counters?.runs) ?? 0,
				failures: count(counters?.failures) ?? 0,
				failureStreak: count(counters?.failureStreak) ?? 0,
			},
			...(pausedAt ? { pausedAt } : {}),
			...readAllowed(j.allowed),
			...readWaiting(j),
		},
	}
}

function readEntry(value: unknown): ScheduleHistoryEntryAnswer | undefined {
	const e = record(value)
	const at = isoTime(e?.at)
	if (!e || !at) return undefined
	if (e.kind === 'run') {
		const runId = text(e.runId, 80)
		const status = text(e.status, 40)
		const trigger = text(e.trigger, 40)
		const startedAt = isoTime(e.startedAt)
		if (!runId || !status || !trigger || !startedAt) return undefined
		const endedAt = isoTime(e.endedAt)
		const sessionId = sessionIdText(e.sessionId)
		const reason = text(e.reason, 500)
		const summary = text(e.summary, 500)
		const tokens = count(e.totalTokens)
		const refused = count(e.refusedCalls)
		const failed = count(e.failedCalls)
		const skipKind = text(e.skipKind, 40)
		const handedBack = text(e.handedBack, 300)
		const retry = count(e.retry, 10)
		const retryAt = isoTime(e.retryAt)
		const folder = text(e.folder, 1_024)
		return {
			kind: 'run',
			at,
			runId,
			status,
			trigger,
			startedAt,
			...(endedAt ? { endedAt } : {}),
			...(sessionId ? { sessionId } : {}),
			...(e.inConversation === true ? { inConversation: true as const } : {}),
			...(reason ? { reason } : {}),
			...(summary ? { summary } : {}),
			...(tokens !== undefined ? { totalTokens: tokens } : {}),
			...(refused ? { refusedCalls: refused } : {}),
			...(failed ? { failedCalls: failed } : {}),
			...(skipKind ? { skipKind } : {}),
			...(handedBack ? { handedBack } : {}),
			...(retry ? { retry } : {}),
			...(retryAt ? { retryAt } : {}),
			...(folder ? { folder } : {}),
		}
	}
	if (e.kind === 'skip' || e.kind === 'missed') {
		const reason = text(e.reason, 300)
		return reason ? { kind: e.kind, at, count: count(e.count) ?? 0, reason } : undefined
	}
	if (e.kind === 'job') {
		const action = text(e.action, 40)
		const by = text(e.by, 100)
		const detail = text(e.detail, 300)
		return action && by ? { kind: 'job', at, action, by, ...(detail ? { detail } : {}) } : undefined
	}
	return undefined
}

/** A job's history; undefined when the answer is not one. */
export function readScheduleHistory(value: unknown): ScheduleHistoryAnswer | undefined {
	const r = record(value)
	if (!r || r.v !== 1 || !isScheduleJobId(r.jobId) || !Array.isArray(r.entries)) return undefined
	const entries = r.entries.slice(0, SCHEDULE_HISTORY_MAX).flatMap((item) => {
		const entry = readEntry(item)
		return entry ? [entry] : []
	})
	return { v: 1, jobId: r.jobId, entries, more: count(r.more) ?? 0 }
}

const SERVICE_STATUS: readonly ScheduleServiceStatus[] = ['running', 'installed', 'not-installed']

/** The service state; undefined when the answer is not one. */
export function readScheduleService(value: unknown): ScheduleServiceAnswer | undefined {
	const r = record(value)
	if (!r || r.v !== 1 || !SERVICE_STATUS.includes(r.status as ScheduleServiceStatus))
		return undefined
	const platform = text(r.platform, 40)
	const name = text(r.name, 100)
	const heartbeatAt = isoTime(r.heartbeatAt)
	const reason = text(r.reason, 200)
	return {
		v: 1,
		status: r.status as ScheduleServiceStatus,
		...(r.waiting === true ? { waiting: true } : {}),
		...(r.scheduling === true ? { scheduling: true as const } : {}),
		installed: r.installed === true,
		...(platform ? { platform } : {}),
		...(name ? { name } : {}),
		...(heartbeatAt ? { heartbeatAt } : {}),
		...(reason ? { reason } : {}),
	}
}

/**
 * The four actions the Scheduled screen can ask for. They go to the engine's own lifecycle functions
 * (the ones the terminal commands call), and the engine's answer is one fixed shape: whether the step
 * was done and one plain line to show. The request is `{ id }` and nothing else.
 */
export const SCHEDULE_ACTION_METHODS = {
	pause: 'namzu/schedule/pause',
	resume: 'namzu/schedule/resume',
	run: 'namzu/schedule/run',
	delete: 'namzu/schedule/delete',
} as const

/** The switch that installs or removes the optional schedule service. */
export const SCHEDULE_SERVICE_SET_METHOD = 'namzu/schedule/service/set'

/** The "Set up manually" form: one task, built by the engine's own rules and left waiting for confirmation. */
export const SCHEDULE_CREATE_METHOD = 'namzu/schedule/create'

export const SCHEDULE_CREATE_ACCESS = ['read-only', 'edit-in-folder'] as const
export type ScheduleCreateAccess = (typeof SCHEDULE_CREATE_ACCESS)[number]

export interface ScheduleCreateRequest {
	/** The task's name as the engine writes it: lowercase letters, digits and dashes. */
	name: string
	prompt: string
	/** A cron line or a phrase the engine's schedule parser reads. */
	when: string
	/** An absolute folder the task works in. */
	folder: string
	access: ScheduleCreateAccess
	/** `provider/model`; absent: the model new conversations open on. */
	model?: string
}

/** True for a request the engine will take; the app checks before it sends anything. */
export function isScheduleCreateRequest(value: unknown): value is ScheduleCreateRequest {
	const r = record(value)
	if (
		!r ||
		Object.keys(r).some(
			(key) => !['name', 'prompt', 'when', 'folder', 'access', 'model'].includes(key),
		)
	)
		return false
	return (
		typeof r.name === 'string' &&
		r.name.length > 0 &&
		r.name.length <= 64 &&
		typeof r.prompt === 'string' &&
		r.prompt.trim().length > 0 &&
		r.prompt.length <= 8_000 &&
		typeof r.when === 'string' &&
		r.when.trim().length > 0 &&
		r.when.length <= 200 &&
		typeof r.folder === 'string' &&
		r.folder.length > 0 &&
		r.folder.length <= 1_024 &&
		(SCHEDULE_CREATE_ACCESS as readonly unknown[]).includes(r.access) &&
		(r.model === undefined || (typeof r.model === 'string' && r.model.length <= 200))
	)
}

export interface ScheduleCreateAnswer {
	v: 1
	ok: boolean
	message: string
	/** The new task, waiting for confirmation; absent when nothing was created. */
	id?: string
	name?: string
}

export function readScheduleCreate(value: unknown): ScheduleCreateAnswer | undefined {
	const r = record(value)
	if (!r || r.v !== 1 || typeof r.ok !== 'boolean') return undefined
	const message = text(r.message, 500)
	if (!message) return undefined
	const name = text(r.name, 64)
	return {
		v: 1,
		ok: r.ok,
		message,
		...(r.ok && isScheduleJobId(r.id) ? { id: r.id } : {}),
		...(r.ok && name ? { name } : {}),
	}
}

/** Review what a held or unconfirmed task will run, then confirm it. */
export const SCHEDULE_CONFIRM_REVIEW_METHOD = 'namzu/schedule/confirm/review'
export const SCHEDULE_CONFIRM_METHOD = 'namzu/schedule/confirm'

export interface ScheduleConfirmReviewAnswer {
	v: 1
	ok: boolean
	/** The reason, when `ok` is false. */
	message: string
	name?: string
	/** What the person reads before confirming, as plain text. */
	review?: string
	/** Sent back with the confirmation; it covers what was shown. */
	token?: string
}

const CONFIRM_REVIEW_LIMIT = 200_000

export function readScheduleConfirmReview(value: unknown): ScheduleConfirmReviewAnswer | undefined {
	const r = record(value)
	if (!r || r.v !== 1 || typeof r.ok !== 'boolean') return undefined
	const name = text(r.name, 200)
	if (!r.ok) {
		const message = text(r.message, 500)
		return message ? { v: 1, ok: false, message, ...(name ? { name } : {}) } : undefined
	}
	// Never cut: the token covers the whole text, so a longer one is refused, not shown in part.
	if (typeof r.review === 'string' && r.review.length > CONFIRM_REVIEW_LIMIT)
		return {
			v: 1,
			ok: false,
			message: 'This task is too long to review here, so it cannot be confirmed from Desktop.',
			...(name ? { name } : {}),
		}
	const review = typeof r.review === 'string' ? r.review : ''
	const token = typeof r.token === 'string' && /^[0-9a-f]{64}$/.test(r.token) ? r.token : ''
	if (!review.trim() || !token) return undefined
	return { v: 1, ok: true, message: '', ...(name ? { name } : {}), review, token }
}

/**
 * `discard` is delete for a task the person just made and did not confirm: the request carries
 * `unconfirmed: true`, and the engine keeps a task that was confirmed or changed meanwhile.
 */
export type ScheduleActionName = keyof typeof SCHEDULE_ACTION_METHODS | 'discard'

export const SCHEDULE_ACTION_NAMES: readonly ScheduleActionName[] = [
	'pause',
	'resume',
	'run',
	'delete',
	'discard',
]

export function isScheduleActionName(value: unknown): value is ScheduleActionName {
	return typeof value === 'string' && (SCHEDULE_ACTION_NAMES as readonly string[]).includes(value)
}

export interface ScheduleActionAnswer {
	v: 1
	ok: boolean
	message: string
	state?: string
}

/** An action's answer; undefined when it is not one. */
export function readScheduleAction(value: unknown): ScheduleActionAnswer | undefined {
	const r = record(value)
	if (!r || r.v !== 1 || typeof r.ok !== 'boolean') return undefined
	const message = text(r.message, 500)
	if (!message) return undefined
	const state = text(r.state, 40)
	return { v: 1, ok: r.ok, message, ...(state ? { state } : {}) }
}

/**
 * A run that stopped for a person: what it asks, and the person's answer. The
 * types mirror `packages/cli/src/commands/desktop-host-schedule-ask.ts`.
 */
export const SCHEDULE_ASK_METHOD = 'namzu/schedule/ask'
export const SCHEDULE_ANSWER_METHOD = 'namzu/schedule/answer'
export const SCHEDULE_FORGET_METHOD = 'namzu/schedule/allowed/remove'
export const SCHEDULE_ANSWERS = ['approve', 'decline', 'continue', 'abandon'] as const
/** The longest note a person can send with a decline. */
export const SCHEDULE_FEEDBACK_MAX = 1500
export type ScheduleAnswerKind = (typeof SCHEDULE_ANSWERS)[number]

export function isScheduleAnswer(value: unknown): value is ScheduleAnswerKind {
	return (SCHEDULE_ANSWERS as readonly unknown[]).includes(value)
}

export interface ScheduleAsk {
	runId: string
	sessionId: string
	/** The task's name. */
	name: string
	/** `approval`: held calls to approve or decline. `handoff`: something to do, then continue or abandon. */
	kind: 'approval' | 'handoff'
	/** Sent back with the answer. */
	token: string
	/** The held calls, as a live permission request shows them. */
	calls: PermissionView['calls']
	handoff?: {
		reason: string
		tool?: string
		cause?: string
		origin?: string
		profile?: string
		loginCommand?: string
	}
	since: string
	/** When it stops waiting if nobody answers, and whether that is the task's next time. */
	endsAt?: string
	endsWith?: 'time' | 'next-run'
	/** Why no answer can be given from here right now. */
	blocked?: string
	/** Why the last answer did not go through. */
	note?: string
	/** What approving could also allow for later runs; `token` goes back with that answer. */
	later?: { rules: string[]; token: string; others: number }
	answered?: ScheduleAnswerKind | 'unanswered'
}

export interface ScheduleAskAnswer {
	v: 1
	ok: boolean
	message: string
	ask?: ScheduleAsk
}

function readScheduleHandoff(value: unknown): ScheduleAsk['handoff'] {
	const r = record(value)
	const reason = text(r?.reason, 400)
	if (!r || !reason) return undefined
	const tool = text(r.tool, 64)
	const cause = text(r.cause, 64)
	const origin = text(r.origin, 200)
	const profile = text(r.profile, 64)
	const loginCommand = text(r.loginCommand, 400)
	return {
		reason,
		...(tool ? { tool } : {}),
		...(cause ? { cause } : {}),
		...(origin ? { origin } : {}),
		...(profile ? { profile } : {}),
		...(loginCommand ? { loginCommand } : {}),
	}
}

/** What an approval could save, only when every rule of it can be shown. */
function readLater(value: unknown): Pick<ScheduleAsk, 'later'> {
	const r = record(value)
	const token = typeof r?.token === 'string' && /^[0-9a-f]{64}$/.test(r.token) ? r.token : ''
	if (!r || !token || !Array.isArray(r.rules) || r.rules.length === 0 || r.rules.length > 8)
		return {}
	const rules = r.rules.flatMap((rule) =>
		typeof rule === 'string' && rule.length > 0 && rule.length <= 700 ? [rule] : [],
	)
	if (rules.length !== r.rules.length) return {}
	const others = typeof r.others === 'number' && Number.isInteger(r.others) ? r.others : 0
	return { later: { rules, token, others: Math.max(0, others) } }
}

/**
 * What a waiting run asks; undefined when the answer is not one. A request that
 * cannot be shown whole is refused rather than shown in part.
 */
export function readScheduleAsk(value: unknown): ScheduleAskAnswer | undefined {
	const r = record(value)
	if (!r || r.v !== 1 || typeof r.ok !== 'boolean') return undefined
	const message = text(r.message, 500) ?? ''
	if (!r.ok) return message ? { v: 1, ok: false, message } : undefined
	if (r.ask === undefined) return { v: 1, ok: true, message }
	const ask = record(r.ask)
	if (!ask) return undefined
	const runId = text(ask.runId, 200)
	const sessionId = sessionIdText(ask.sessionId)
	const name = text(ask.name, 200)
	const token = typeof ask.token === 'string' && /^[0-9a-f]{64}$/.test(ask.token) ? ask.token : ''
	const since = text(ask.since, 40)
	const kind = ask.kind === 'approval' || ask.kind === 'handoff' ? ask.kind : undefined
	if (!runId || !sessionId || !name || !token || !since || !kind) return undefined
	const calls = readPermissionCalls(ask.calls)
	const handoff = readScheduleHandoff(ask.handoff)
	if (kind === 'handoff' && !handoff) return undefined
	// Every held call has to be on the card: an approval covers all of them.
	if (kind === 'approval' && (!Array.isArray(ask.calls) || calls.length !== ask.calls.length))
		return {
			v: 1,
			ok: false,
			message: 'This run asks for more than can be shown here. Answer it in the terminal.',
		}
	if (kind === 'approval' && calls.length === 0) return undefined
	const endsAt = text(ask.endsAt, 40)
	const blocked = text(ask.blocked, 500)
	const note = text(ask.note, 500)
	const answered = isScheduleAnswer(ask.answered)
		? ask.answered
		: ask.answered === 'unanswered'
			? 'unanswered'
			: undefined
	return {
		v: 1,
		ok: true,
		message,
		ask: {
			runId,
			sessionId,
			name,
			kind,
			token,
			calls,
			...(handoff ? { handoff } : {}),
			since,
			...(endsAt ? { endsAt } : {}),
			...(ask.endsWith === 'next-run' || ask.endsWith === 'time' ? { endsWith: ask.endsWith } : {}),
			...(blocked ? { blocked } : {}),
			...(note ? { note } : {}),
			...(kind === 'approval' ? readLater(ask.later) : {}),
			...(answered ? { answered } : {}),
		},
	}
}

/**
 * Changing a task. The request names only what the person changed; the engine keeps the rest as the
 * task has it, shows what saving would confirm, and saves with the token of what was shown. The same
 * two steps apply a change a run proposed or one held until a run ended. The types mirror
 * `packages/cli/src/commands/desktop-host-schedule-edit.ts`.
 */
export const SCHEDULE_EDIT_REVIEW_METHOD = 'namzu/schedule/edit/review'
export const SCHEDULE_EDIT_SAVE_METHOD = 'namzu/schedule/edit/save'
export const SCHEDULE_EDIT_DROP_METHOD = 'namzu/schedule/edit/drop'

export interface ScheduleEditChanges {
	prompt?: string
	/** A cron line, a phrase the schedule parser reads, or `manual`. */
	when?: string
	/** An absolute folder. */
	folder?: string
	/** `provider/model`. */
	model?: string
	/** Replaces the task's own rules with one of the two sets the form offers. */
	access?: 'read-only' | 'edit-in-folder'
	notifyFinished?: boolean
	/** Takes the end date off. */
	noEndDate?: true
	/** Each run a new conversation, or a turn in the one the task was made in. */
	newConversationEachRun?: boolean
}

export type ScheduleEditSource =
	| { changes: ScheduleEditChanges }
	| { proposal: string }
	| { pending: true }

const EDIT_TEXT: Readonly<Record<string, number>> = {
	prompt: 8_000,
	when: 200,
	folder: 1_024,
	model: 200,
}

/** True for one source of a change the engine will take; the app checks before it sends anything. */
export function isScheduleEditSource(value: unknown): value is ScheduleEditSource {
	const r = record(value)
	if (!r || Object.keys(r).length !== 1) return false
	if (r.pending !== undefined) return r.pending === true
	if (r.proposal !== undefined) return recordId(r.proposal) === r.proposal
	const changes = record(r.changes)
	if (!changes || Object.keys(changes).length === 0) return false
	return Object.entries(changes).every(([key, item]) => {
		if (key === 'access') return (SCHEDULE_CREATE_ACCESS as readonly unknown[]).includes(item)
		if (key === 'notifyFinished' || key === 'newConversationEachRun')
			return typeof item === 'boolean'
		if (key === 'noEndDate') return item === true
		const max = EDIT_TEXT[key]
		return max !== undefined && typeof item === 'string' && item.length <= max
	})
}

export interface ScheduleEditReviewAnswer {
	v: 1
	ok: boolean
	/** The reason, when `ok` is false. */
	message: string
	name?: string
	/** What the person reads before saving, as plain text. */
	review?: string
	/** Sent back to save; it covers what was shown and the task's revision. */
	token?: string
	/** When the review was made; sent back to save. */
	at?: string
}

export function readScheduleEditReview(value: unknown): ScheduleEditReviewAnswer | undefined {
	const answer = readScheduleConfirmReview(value)
	if (!answer?.ok) return answer
	const at = isoTime(record(value)?.at)
	return at ? { ...answer, at } : undefined
}
