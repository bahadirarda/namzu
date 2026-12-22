/**
 * The `/schedule` task screen as plain data: what each job shows, which view is up, and what a key
 * does. Everything is read from the schedule's own files, so a run the desktop app or a service is
 * doing shows here as it is there. Nothing in this file changes a job: a key that asks for that
 * answers with an effect, which `screen-actions.ts` carries out.
 */

import { hostTimeZone } from '@namzu/sdk'
import { blockedOf } from '../../commands/desktop-host-schedule.js'
import { describeRecord, showText, waitEndWords } from '../../schedule/commands/list.js'
import { parkedRunWords } from '../../schedule/resume-command.js'
import { type ScheduleHome, scheduleHomes } from '../../schedule/service/homes.js'
import { computeProjectDigest } from '../../schedule/store/digest.js'
import { foldHistory, readHistory } from '../../schedule/store/history.js'
import { confirmationHolds, listJobs } from '../../schedule/store/jobs.js'
import { readPendingEdit } from '../../schedule/store/pending-edit.js'
import { nextFireOf, readState } from '../../schedule/store/state.js'
import { storedScheduleTimeZone } from '../../schedule/time-zone.js'
import type { ScheduleJob, ScheduleJobState, ScheduleRunStatus } from '../../schedule/types.js'
import { visibleScheduleMessage } from '../../schedule/visible-source.js'
import { openRunWords } from './open-run.js'

export type ScreenGroup = 'needs' | 'running' | 'on' | 'off' | 'done'

/** In the order the list shows them: what waits for a person first. */
export const SCREEN_GROUPS: readonly { readonly group: ScreenGroup; readonly title: string }[] = [
	{ group: 'needs', title: 'Needs you' },
	{ group: 'running', title: 'Running' },
	{ group: 'on', title: 'Scheduled' },
	{ group: 'off', title: 'Switched off' },
	{ group: 'done', title: 'Finished' },
]

export interface ScreenJob {
	readonly key: string
	readonly at: ScheduleHome
	readonly job: ScheduleJob
	readonly state: ScheduleJobState
	readonly group: ScreenGroup
	readonly status: string
	readonly when: string
	/** A person has to confirm it before it runs again. */
	readonly needsConfirm: boolean
	/** A change held while a run was in progress. */
	readonly held: boolean
}

export type EditField =
	| 'when'
	| 'prompt'
	| 'expires'
	| 'read-only'
	| 'edit-in-folder'
	| 'model'
	| 'notify'

export interface ScreenHistoryEntry {
	readonly runId?: string
	readonly lines: readonly string[]
}

export type ScreenView =
	| { readonly kind: 'list' }
	| { readonly kind: 'detail'; readonly key: string; readonly scroll: number }
	| {
			readonly kind: 'history'
			readonly key: string
			readonly cursor: number
			readonly back: 'list' | 'detail'
	  }
	| {
			readonly kind: 'edit'
			readonly key: string
			readonly cursor: number
			/** Hold the change until the run in progress ends. */
			readonly hold: boolean
			readonly back: 'list' | 'detail'
	  }

export interface ScheduleScreenState {
	readonly jobs: readonly ScreenJob[]
	readonly problems: readonly string[]
	readonly selected: string | undefined
	readonly view: ScreenView
	/** The lines of the detail view. */
	readonly detail: readonly string[]
	readonly history: readonly ScreenHistoryEntry[]
	/** A removal waiting for y. */
	readonly asking?: { readonly key: string; readonly question: string }
	/** What the last action said. */
	readonly notice?: string
	readonly scheduler?: string
}

export type ScreenEffect =
	| {
			readonly kind: 'toggle' | 'run' | 'confirm' | 'remove' | 'apply' | 'drop'
			readonly key: string
	  }
	| { readonly kind: 'open'; readonly key: string; readonly runId?: string }
	| {
			readonly kind: 'edit'
			readonly key: string
			readonly field: EditField
			readonly hold: boolean
	  }

export interface ScreenKey {
	readonly input: string
	readonly up?: boolean
	readonly down?: boolean
	readonly pageUp?: boolean
	readonly pageDown?: boolean
	readonly home?: boolean
	readonly end?: boolean
	readonly escape?: boolean
	readonly return?: boolean
	readonly ctrl?: boolean
	readonly meta?: boolean
}

const HISTORY_ROWS = 100
/** A folder's settings are read again after this long; the screen refreshes far more often. */
const DIGEST_MS = 10_000

type Digest = ReturnType<typeof computeProjectDigest>
const digests = new Map<string, { readonly at: number; readonly value: Digest }>()

function digestOf(folder: string, since = 0): Digest {
	const hit = digests.get(folder)
	if (hit && hit.at > since && Date.now() - hit.at < DIGEST_MS) return hit.value
	const value = computeProjectDigest(folder)
	digests.set(folder, { at: Date.now(), value })
	return value
}

function short(iso: string, tz: string): string {
	return new Intl.DateTimeFormat('en-GB', {
		day: 'numeric',
		month: 'short',
		hour: '2-digit',
		minute: '2-digit',
		timeZone: tz,
	}).format(new Date(iso))
}

const RUN_WORDS: Readonly<Record<ScheduleRunStatus, string>> = {
	running: 'running',
	completed: 'ran',
	failed: 'failed',
	'awaiting-approval': 'waited for approval',
	'approval-expired': 'stopped unanswered',
	interrupted: 'interrupted',
	'timed-out': 'ran out of time',
	'blocked-config': 'blocked',
	cancelled: 'cancelled',
	'check-failed': 'check failed',
	skipped: 'skipped',
	'needs-a-person': 'handed back to you',
}

const FAILED: ReadonlySet<ScheduleRunStatus> = new Set([
	'failed',
	'timed-out',
	'interrupted',
	'blocked-config',
	'check-failed',
	'needs-a-person',
])

function standing(
	job: ScheduleJob,
	state: ScheduleJobState,
	held: boolean,
): { group: ScreenGroup; status: string; needsConfirm?: true } {
	const active = state.activeRun
	if (active?.status === 'awaiting-approval')
		return { group: 'needs', status: parkedRunWords(active) }
	const unconfirmed =
		job.state === 'pending-confirmation' || (job.state === 'active' && !confirmationHolds(job))
	if (unconfirmed)
		return {
			group: 'needs',
			status: job.confirmation ? 'changed, confirm it again' : 'needs your confirmation',
			needsConfirm: true,
		}
	// Switched off before anybody confirmed it, or changed since: switching it on starts there.
	if (job.state === 'paused' && !confirmationHolds(job))
		return { group: 'off', status: 'off, needs confirming', needsConfirm: true }
	const blocked = blockedOf(job, state, digestOf)
	if (blocked?.kind === 'settings')
		return { group: 'needs', status: 'folder settings changed', needsConfirm: true }
	if (blocked?.kind === 'watch')
		return {
			group: 'needs',
			status: 'watch on hold',
			...(blocked.confirm ? { needsConfirm: true as const } : {}),
		}
	if (blocked?.kind === 'gate') return { group: 'needs', status: 'its check cannot start' }
	if (active) return { group: 'running', status: 'running' }
	if (state.queued || (!state.activeRun && state.queuedNext))
		return { group: 'running', status: 'waiting to start' }
	if (held) return { group: 'needs', status: 'a held change waits' }
	const failed = state.lastRun !== undefined && FAILED.has(state.lastRun.status)
	if (job.state === 'paused') {
		if (job.pausedBy === 'auto-failure-streak')
			return { group: 'needs', status: 'switched off after failures' }
		if (job.pausedBy === 'auto-event-rate')
			return { group: 'needs', status: 'switched off: too many updates' }
		return { group: 'off', status: 'off' }
	}
	if (job.state === 'completed') return { group: 'done', status: 'finished' }
	if (job.state === 'expired') return { group: 'done', status: 'expired' }
	if (failed) return { group: 'needs', status: 'last run failed' }
	return { group: 'on', status: 'on' }
}

function timing(job: ScheduleJob, state: ScheduleJobState): string {
	const tz = storedScheduleTimeZone(job.schedule) ?? hostTimeZone()
	// Every run would stop on changed settings, so no next time is promised.
	const next =
		blockedOf(job, state, digestOf)?.kind === 'settings' ? undefined : nextFireOf(job, state)
	const ends = waitEndWords(job, state, tz)
	const upcoming =
		job.state === 'active' && state.retry
			? `again ${short(state.retry.notBefore, tz)}`
			: state.activeRun
				? `since ${short(state.activeRun.startedAt, tz)}${ends ? ` · ${ends}` : ''}`
				: next
					? `next ${short(next, tz)}`
					: job.state === 'active' && job.schedule.kind === 'watch'
						? 'on update'
						: job.state === 'active' && job.schedule.kind === 'manual'
							? 'run by hand'
							: ''
	const last = state.lastRun
		? `last ${RUN_WORDS[state.lastRun.status]} ${short(state.lastRun.endedAt, tz)}`
		: ''
	return [upcoming, last].filter(Boolean).join(' · ')
}

/** Every job of this home and of each installed service, grouped and ordered as the list shows them. */
export function loadScreenJobs(home: string): { jobs: ScreenJob[]; problems: string[] } {
	const jobs: ScreenJob[] = []
	const problems: string[] = []
	const all = scheduleHomes(home)
	if (all.indexProblem) problems.push(all.indexProblem)
	for (const at of all.homes) {
		const where = at.service ? `Service ${at.service}: ` : ''
		if (at.unreadable) {
			problems.push(`${where}cannot read: ${at.unreadable}`)
			continue
		}
		let unreadable = 0
		try {
			const listed = listJobs(at.paths)
			unreadable = listed.errors.length
			for (const job of listed.jobs) {
				try {
					const state = readState(at.paths, job.id)
					const held = readPendingEdit(at.paths, job.id) !== undefined
					const { group, status, needsConfirm } = standing(job, state, held)
					jobs.push({
						key: `${at.home}\n${job.id}`,
						at,
						job,
						state,
						group,
						status,
						when: timing(job, state),
						needsConfirm: needsConfirm === true,
						held,
					})
				} catch {
					unreadable++
				}
			}
		} catch {
			problems.push(`${where}its jobs cannot be read.`)
		}
		if (unreadable > 0)
			problems.push(
				`${where}${unreadable} job file${unreadable === 1 ? '' : 's'} could not be read; inspect them under NAMZU_HOME.`,
			)
	}
	const rank = (job: ScreenJob) => SCREEN_GROUPS.findIndex((g) => g.group === job.group)
	jobs.sort((a, b) => rank(a) - rank(b) || a.job.name.localeCompare(b.job.name))
	return { jobs, problems }
}

function detailOf(entry: ScreenJob): string[] {
	try {
		return showText(entry.at.paths, entry.job, openRunWords(entry.job, entry.state)).split('\n')
	} catch (error) {
		return [`This job cannot be shown: ${error instanceof Error ? error.message : String(error)}`]
	}
}

function historyOf(entry: ScreenJob): ScreenHistoryEntry[] {
	try {
		const tz = storedScheduleTimeZone(entry.job.schedule) ?? hostTimeZone()
		const open = openRunWords(entry.job, entry.state)
		return foldHistory(readHistory(entry.at.paths, entry.job.id))
			.slice(0, HISTORY_ROWS)
			.map((record) => ({
				...(record.kind === 'run' && record.sessionId ? { runId: record.runId } : {}),
				lines: visibleScheduleMessage(describeRecord(record, tz, open))
					.split('\n')
					.map((line) => line.trim()),
			}))
	} catch {
		return [{ lines: ['Its history cannot be read.'] }]
	}
}

/** The job the current view or the list cursor names. */
export function screenJob(state: ScheduleScreenState, key?: string): ScreenJob | undefined {
	const wanted = key ?? (state.view.kind === 'list' ? state.selected : state.view.key)
	return state.jobs.find((job) => job.key === wanted)
}

/** Fill what the current view shows, and go back to the list when its job is gone. */
function withContent(state: ScheduleScreenState): ScheduleScreenState {
	const selected = state.jobs.some((job) => job.key === state.selected)
		? state.selected
		: state.jobs[0]?.key
	const view =
		state.view.kind !== 'list' && !screenJob(state) ? ({ kind: 'list' } as const) : state.view
	const next = { ...state, selected, view }
	const entry = view.kind === 'list' ? undefined : screenJob(next)
	const history = entry && view.kind === 'history' ? historyOf(entry) : []
	return {
		...next,
		detail: entry && view.kind === 'detail' ? detailOf(entry) : [],
		history,
		view:
			view.kind === 'history'
				? { ...view, cursor: Math.min(view.cursor, Math.max(0, history.length - 1)) }
				: view,
	}
}

/** Read the files again, keeping the view and the cursor. */
export function refreshScreen(state: ScheduleScreenState, home: string): ScheduleScreenState {
	// A job keeps its place under the cursor even when it moves to another group.
	return withContent({ ...state, ...loadScreenJobs(home) })
}

/**
 * The screen as it opens: on the list, or, for `edit`, on what can be changed of the one job that
 * name or id means. Undefined when it means none or several, which the typed command explains.
 */
export function openScreen(home: string, edit?: string): ScheduleScreenState | undefined {
	const loaded = loadScreenJobs(home)
	const found = edit ? loaded.jobs.filter((e) => e.job.name === edit || e.job.id === edit) : []
	if (edit && found.length !== 1) return undefined
	const entry = found[0]
	return withContent({
		...loaded,
		selected: entry?.key ?? loaded.jobs[0]?.key,
		view: entry
			? { kind: 'edit', key: entry.key, cursor: 0, hold: false, back: 'list' }
			: { kind: 'list' },
		detail: [],
		history: [],
	})
}

/** What the edit view offers for this job. */
export function editFields(
	entry: ScreenJob,
	model: string | undefined,
): { readonly field: EditField; readonly label: string }[] {
	const script = entry.job.runKind === 'script'
	return [
		{ field: 'when', label: 'When it runs' },
		...(script ? [] : [{ field: 'prompt' as const, label: 'Instructions' }]),
		{ field: 'expires', label: 'End date' },
		{ field: 'read-only', label: 'Permissions: read only' },
		{ field: 'edit-in-folder', label: 'Permissions: may edit files in its folder' },
		...(script || !model
			? []
			: [{ field: 'model' as const, label: `Model: use this conversation’s (${model})` }]),
		{
			field: 'notify',
			label: `Notice when a run finishes: turn ${entry.job.notify.finished ? 'off' : 'on'}`,
		},
	]
}

function removeQuestion(entry: ScreenJob): string {
	const name = entry.job.name
	const run = entry.state.activeRun
	const also = entry.state.deliveryPending?.length
		? ' Its waiting result will not be delivered.'
		: run?.status === 'awaiting-approval'
			? ' The run waiting for you is cancelled.'
			: run
				? ' The run in progress is left to finish.'
				: ''
	return `Remove "${name}"? Its history is kept.${also}  y removes it, any other key keeps it.`
}

export interface ScreenOutcome {
	readonly state: ScheduleScreenState
	readonly close?: true
	readonly effect?: ScreenEffect
}

function moved(current: number, count: number, key: ScreenKey, page: number): number | undefined {
	const last = Math.max(0, count - 1)
	if (key.up || key.input === 'k') return Math.max(0, current - 1)
	if (key.down || key.input === 'j') return Math.min(last, current + 1)
	if (key.pageUp) return Math.max(0, current - page)
	if (key.pageDown) return Math.min(last, current + page)
	if (key.home) return 0
	if (key.end) return last
	return undefined
}

/** A key on the list or the detail view that acts on the job in front of the person. */
function act(state: ScheduleScreenState, key: ScreenKey, from: 'list' | 'detail'): ScreenOutcome {
	const entry = screenJob(state)
	if (!entry || key.ctrl || key.meta) return { state }
	const target = entry.key
	switch (key.input) {
		case ' ':
			return { state, effect: { kind: 'toggle', key: target } }
		case 'r':
			return { state, effect: { kind: 'run', key: target } }
		case 'c':
			return entry.needsConfirm ? { state, effect: { kind: 'confirm', key: target } } : { state }
		case 'o':
			return { state, effect: { kind: 'open', key: target } }
		case 'a':
			return entry.held ? { state, effect: { kind: 'apply', key: target } } : { state }
		case 'x':
			return entry.held ? { state, effect: { kind: 'drop', key: target } } : { state }
		case 'h':
			return {
				state: withContent({
					...state,
					view: { kind: 'history', key: target, cursor: 0, back: from },
				}),
			}
		case 'e':
			return {
				state: withContent({
					...state,
					view: { kind: 'edit', key: target, cursor: 0, hold: false, back: from },
				}),
			}
		case 'd':
			return { state: { ...state, asking: { key: target, question: removeQuestion(entry) } } }
		default:
			return { state }
	}
}

function back(state: ScheduleScreenState, to: 'list' | 'detail', key: string): ScheduleScreenState {
	return withContent({
		...state,
		selected: key,
		view: to === 'detail' ? { kind: 'detail', key, scroll: 0 } : { kind: 'list' },
	})
}

/**
 * One key. `page` is how many rows the screen shows at once and `maxScroll` how far the details
 * go; `model` is the conversation's, which the edit view can give a job.
 */
export function stepScreen(
	state: ScheduleScreenState,
	key: ScreenKey,
	{ page, maxScroll }: { readonly page: number; readonly maxScroll: number },
	model?: string,
): ScreenOutcome {
	if (state.asking) {
		const { asking, ...rest } = state
		return key.input === 'y' || key.input === 'Y'
			? { state: rest, effect: { kind: 'remove', key: asking.key } }
			: { state: rest }
	}
	// The last answer stays until the person does something else.
	const { notice: _, ...quiet } = state
	const view = quiet.view
	if (view.kind === 'list') {
		if (key.escape || key.input === 'q') return { state: quiet, close: true }
		const at = Math.max(
			0,
			quiet.jobs.findIndex((job) => job.key === quiet.selected),
		)
		const next = moved(at, quiet.jobs.length, key, page)
		if (next !== undefined) return { state: { ...quiet, selected: quiet.jobs[next]?.key } }
		if (key.return)
			return quiet.selected
				? {
						state: withContent({
							...quiet,
							view: { kind: 'detail', key: quiet.selected, scroll: 0 },
						}),
					}
				: { state: quiet }
		return act(quiet, key, 'list')
	}
	if (view.kind === 'detail') {
		if (key.escape || key.input === 'q') return { state: back(quiet, 'list', view.key) }
		const next = moved(Math.min(view.scroll, maxScroll), maxScroll + 1, key, page)
		if (next !== undefined) return { state: { ...quiet, view: { ...view, scroll: next } } }
		return act(quiet, key, 'detail')
	}
	if (key.escape || key.input === 'q') return { state: back(quiet, view.back, view.key) }
	if (view.kind === 'history') {
		const next = moved(view.cursor, quiet.history.length, key, page)
		if (next !== undefined) return { state: { ...quiet, view: { ...view, cursor: next } } }
		if (key.return || key.input === 'o') {
			const runId = quiet.history[view.cursor]?.runId
			return runId
				? { state: quiet, effect: { kind: 'open', key: view.key, runId } }
				: { state: { ...quiet, notice: 'This entry has no conversation to open.' } }
		}
		return { state: quiet }
	}
	const entry = screenJob(quiet)
	if (!entry) return { state: back(quiet, 'list', view.key) }
	const fields = editFields(entry, model)
	const next = moved(view.cursor, fields.length, key, page)
	if (next !== undefined) return { state: { ...quiet, view: { ...view, cursor: next } } }
	if (key.input === 't' && entry.state.activeRun)
		return { state: { ...quiet, view: { ...view, hold: !view.hold } } }
	const chosen = fields[view.cursor]
	if (key.return && chosen)
		return {
			state: quiet,
			effect: {
				kind: 'edit',
				key: view.key,
				field: chosen.field,
				hold: view.hold && entry.state.activeRun !== undefined,
			},
		}
	return { state: quiet }
}
