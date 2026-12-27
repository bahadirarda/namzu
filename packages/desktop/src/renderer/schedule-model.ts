import {
	type ScheduleHistoryEntryAnswer,
	type ScheduleJobDetailAnswer,
	type ScheduleJobSummaryAnswer,
	type ScheduleServiceAnswer,
	waitsForAnswer,
} from '../shared/schedule-protocol.js'
import { foldSearchText } from './text-fold.js'

/**
 * What the Scheduled screen shows, as plain functions of the engine's answers: chips, lines, order,
 * which controls a job gets and why one is off. No clock, no window and no engine call in here (the
 * caller passes `now`), so every rule is a test.
 */

export type Tone = 'good' | 'warn' | 'bad' | 'plain'
export interface Chip {
	label: string
	tone: Tone
	/** The sentence behind the chip, for its tooltip. */
	title?: string
}

/** The request a new conversation opens with when the person picks "Create with Namzu"; it waits in the box, unsent. */
export const NEW_SCHEDULE_PROMPT =
	'I want to set up a scheduled task. Ask me what it should do, which folder it works in and when it should run, then set it up so I can confirm it.'

/** Why a task is held: what is saved is not what was confirmed. */
export const HELD_REASON =
	'The saved task was changed outside Namzu. Confirm it again before it runs.'

/** The one status chip of a job. */
export function statusChip(job: ScheduleJobSummaryAnswer): Chip {
	switch (job.state) {
		case 'active':
			return { label: 'Active', tone: 'good' }
		case 'paused':
			if (job.pausedBy === 'conversation-archived')
				return {
					label: 'Paused: conversation gone',
					tone: 'warn',
					title: 'The conversation it goes on in was archived or deleted.',
				}
			if (job.pausedBy === 'auto-event-rate')
				return {
					label: 'Paused: too many updates',
					tone: 'warn',
					title: 'What it watches changed too often, so it stopped itself.',
				}
			if (job.pausedBy === 'tool')
				return {
					label: 'Paused by Namzu',
					tone: 'plain',
					title: 'Namzu switched it off from a conversation. Turn it on when you are ready.',
				}
			if (job.pausedBy === 'run')
				return {
					label: 'Paused by its own run',
					tone: 'warn',
					title: 'A run of this job stopped it from running again. Resume it when you are ready.',
				}
			return job.pausedBy === 'auto-failure-streak'
				? {
						label: 'Paused after failures',
						tone: 'warn',
						title: 'It failed several runs in a row and stopped itself.',
					}
				: { label: 'Paused by you', tone: 'plain' }
		case 'held':
			return {
				label: 'Held',
				tone: 'bad',
				title: HELD_REASON,
			}
		case 'pending-confirmation':
			return {
				label: 'Waiting for confirmation',
				tone: 'warn',
				title: 'Nobody has confirmed this task yet. Confirm it before it runs.',
			}
		case 'completed':
			return { label: 'Completed', tone: 'plain' }
		case 'expired':
			return { label: 'Expired', tone: 'plain' }
	}
}

/** What a blocked task says: its chip, the sentence behind it and the way on. */
export function blockedNotice(
	job: ScheduleJobSummaryAnswer,
): { chip: Chip; banner: string; line: string; review: boolean } | undefined {
	const blocked = job.blocked
	if (!blocked || (job.state !== 'active' && job.state !== 'paused')) return undefined
	// The engine's line, without the words the banner has already said.
	const why = blocked.detail?.replace(/^the gate could not start: /i, '').replace(/[.\s]+$/, '')
	const because = why ? ` ${sentence(why)}.` : ''
	switch (blocked.kind) {
		case 'settings': {
			const banner = `This folder’s Namzu settings changed since you confirmed the task${blocked.detail ? ` (${blocked.detail})` : ''}. It does not run until you confirm it again.`
			return {
				chip: { label: 'Settings changed', tone: 'bad', title: banner },
				banner,
				line: 'Folder settings changed. Review and confirm it.',
				review: true,
			}
		}
		case 'watch': {
			if (blocked.confirm) {
				const banner =
					'The connector this task watches changed since you confirmed it. It does not watch until you confirm it again.'
				return {
					chip: { label: 'Watch on hold', tone: 'bad', title: banner },
					banner,
					line: 'Its watched connector changed. Review and confirm it.',
					review: true,
				}
			}
			const banner = `It is not watching right now.${because} Namzu keeps trying.`
			return {
				chip: { label: 'Watch on hold', tone: 'warn', title: banner },
				banner,
				line: 'Its watch is on hold.',
				review: false,
			}
		}
		case 'gate': {
			const banner = `Its check could not start several times in a row, so it has not run.${because} Fix what the check needs, then press Run now.`
			return {
				chip: { label: 'Check cannot start', tone: 'bad', title: banner },
				banner,
				line: 'Its check cannot start.',
				review: false,
			}
		}
	}
}

/** The next time the task will run; none while a changed setting would stop that run. */
export function nextRunAt(job: ScheduleJobSummaryAnswer): string | undefined {
	return job.state === 'active' && job.blocked?.kind !== 'settings' ? job.nextFireAt : undefined
}

/** The small chips Namzu adds beside the status: what the task is made of, and what it needs. */
export function extraChips(job: ScheduleJobSummaryAnswer): Chip[] {
	const chips: Chip[] = []
	const blocked = blockedNotice(job)
	if (blocked) chips.push(blocked.chip)
	if (waitsForAnswer(job))
		chips.push({
			label: 'Waiting for you',
			tone: 'warn',
			title: job.activeRun?.handoff ?? 'A run needs an answer before it can go on.',
		})
	if (job.kind === 'script')
		chips.push({
			label: 'Script · 0 tokens',
			tone: 'plain',
			title: 'Runs a script; no model call.',
		})
	else if (job.kind === 'script+agent')
		chips.push({
			label: 'Script + agent',
			tone: 'plain',
			title: 'A script decides whether the model runs.',
		})
	if (job.gated)
		chips.push({
			label: 'Gate',
			tone: 'plain',
			title: 'A check runs first; the model is called only when it passes.',
		})
	return chips
}

/** Hidden by default: finished for good, with no run of it going or waiting. */
export const isHiddenByDefault = (job: ScheduleJobSummaryAnswer): boolean =>
	(job.state === 'completed' || job.state === 'expired') && !job.activeRun

/** A run waits for the person, or the task stopped, or its last run failed: the sidebar shows a mark. */
export function needsAttention(job: ScheduleJobSummaryAnswer): boolean {
	if (waitsForAnswer(job)) return true
	if (isHiddenByDefault(job)) return false
	if (job.state === 'held') return true
	if (job.state === 'paused')
		return job.pausedBy === 'auto-failure-streak' || job.pausedBy === 'auto-event-rate'
	if (job.blocked) return true
	// The last run is what there is to say until a later one succeeds.
	return !job.activeRun && !!job.lastRun && NEEDS_LOOK.has(job.lastRun.status)
}

export function railMark(jobs: readonly ScheduleJobSummaryAnswer[] | undefined): boolean {
	return !!jobs && jobs.some(needsAttention)
}

const FAILED = new Set(['failed', 'timed-out', 'blocked-config', 'check-failed', 'interrupted'])
/** How a run can end that leaves something for the person to see. */
const NEEDS_LOOK = new Set([...FAILED, 'needs-a-person', 'approval-expired'])

/** Words for a run's status, and the tone of its chip. */
export function runStatus(status: string): Chip {
	switch (status) {
		case 'completed':
			return { label: 'Completed', tone: 'good' }
		case 'running':
			return { label: 'Running', tone: 'good' }
		case 'awaiting-approval':
		case 'needs-a-person':
			return { label: 'Needs you', tone: 'warn' }
		case 'approval-expired':
			return { label: 'Not answered', tone: 'warn' }
		case 'skipped':
			return { label: 'Skipped', tone: 'plain' }
		case 'cancelled':
			return { label: 'Cancelled', tone: 'plain' }
		case 'timed-out':
			return { label: 'Timed out', tone: 'bad' }
		case 'blocked-config':
			return { label: 'Blocked', tone: 'bad' }
		case 'interrupted':
			return { label: 'Interrupted', tone: 'bad' }
		case 'check-failed':
			return { label: 'Check failed', tone: 'bad' }
		case 'failed':
			return { label: 'Failed', tone: 'bad' }
		default:
			return { label: status.replace(/-/g, ' '), tone: FAILED.has(status) ? 'bad' : 'plain' }
	}
}

// -- time

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const clock = (date: Date): string =>
	date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
const weekday = (date: Date): string => date.toLocaleDateString([], { weekday: 'short' })
const dayMonth = (date: Date): string =>
	date.toLocaleDateString([], { day: 'numeric', month: 'short' })
const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString()

/** "in 12 min", "Tue 08:30", "3 Dec 08:30": when something will happen. */
export function futureTime(iso: string, now: Date): string {
	const at = new Date(iso)
	const ms = at.getTime() - now.getTime()
	if (Number.isNaN(ms)) return ''
	if (ms < MINUTE) return 'now'
	if (ms < HOUR) return `in ${Math.round(ms / MINUTE)} min`
	if (sameDay(at, now)) return `today ${clock(at)}`
	if (ms < 6 * DAY) return `${weekday(at)} ${clock(at)}`
	return `${dayMonth(at)} ${clock(at)}`
}

/** "2h ago", "yesterday", "3 Dec": when something happened. */
export function pastTime(iso: string, now: Date): string {
	const at = new Date(iso)
	const ms = now.getTime() - at.getTime()
	if (Number.isNaN(ms)) return ''
	if (ms < MINUTE) return 'just now'
	if (ms < HOUR) return `${Math.round(ms / MINUTE)} min ago`
	if (ms < DAY) return `${Math.round(ms / HOUR)}h ago`
	if (ms < 2 * DAY) return 'yesterday'
	if (ms < 7 * DAY) return `${Math.round(ms / DAY)} days ago`
	return dayMonth(at)
}

/** A run's own times in the history: today's with a clock only, older ones with the day. */
export function stamp(iso: string, now: Date): string {
	const at = new Date(iso)
	if (Number.isNaN(at.getTime())) return ''
	if (sameDay(at, now)) return `Today ${clock(at)}`
	const ms = now.getTime() - at.getTime()
	if (ms < 2 * DAY) return 'Yesterday'
	if (ms < 7 * DAY) return `${weekday(at)} ${clock(at)}`
	return `${dayMonth(at)} ${clock(at)}`
}

// -- lines

/** "Weekdays at 08:30 · ~/code/shop": the schedule and where it runs. */
export function scheduleLine(job: ScheduleJobSummaryAnswer): string {
	const { when, where } = scheduleParts(job)
	return where ? `${when} · ${where}` : when
}

/** The schedule's short wording and the folder, apart, so a card can cut the first and keep the second. */
export function scheduleParts(job: ScheduleJobSummaryAnswer): { when: string; where: string } {
	return {
		when: friendlySchedule(job.schedule),
		where: job.folder ? tidyPath(job.folder) : job.workspace === 'none' ? 'no folder' : '',
	}
}

const MONTHS: Record<string, string> = {
	January: 'Jan',
	February: 'Feb',
	March: 'Mar',
	April: 'Apr',
	May: 'May',
	June: 'Jun',
	July: 'Jul',
	August: 'Aug',
	September: 'Sep',
	October: 'Oct',
	November: 'Nov',
	December: 'Dec',
}

/**
 * The engine's sentence in the words a card has room for: "at 08:30 on Monday through Friday (Europe/Istanbul)"
 * becomes "Weekdays at 08:30 (Europe/Istanbul)", and month names are cut to three letters. Anything it
 * does not recognise stays as the engine wrote it, with a capital.
 */
export function friendlySchedule(text: string): string {
	let out = text
	const at = /^at (\d{1,2}:\d{2}) (?:on )?(.+?)( \([^)]*\))?$/.exec(out)
	if (at) {
		const [, time, rest, zone = ''] = at
		const days = /^Monday through Friday$/.test(rest ?? '') ? 'weekdays' : rest
		out = `${days} at ${time}${zone}`
	}
	out = out.replace(
		/\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/g,
		(m) => MONTHS[m] ?? m,
	)
	out = out.replace(/ of the month in /, ' of ')
	return sentence(out)
}

/** The engine words a schedule in lower case ("at 08:30 on …", "every 30 minutes"); a line starts with a capital. */
export const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** The home folder shortened to ~, for a line that is read and not clicked. */
export function tidyPath(path: string): string {
	const match = /^(?:\/home\/[^/]+|\/Users\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(.*)$/.exec(path)
	return match ? `~${match[1]?.replace(/\\/g, '/') ?? ''}` : path
}

export interface MetaLine {
	icon: 'clock' | 'check' | 'alert'
	text: string
	tone?: Tone
}

const runWord = (status: string): string => runStatus(status).label.toLowerCase()

/** The next-run and last-run lines under a card. */
export function metaLines(job: ScheduleJobSummaryAnswer, now: Date): MetaLine[] {
	const lines: MetaLine[] = []
	if (job.state === 'held')
		return [
			{
				icon: 'alert',
				text: 'Changed outside Namzu. Confirm it again.',
				tone: 'bad',
			},
		]
	const blocked = blockedNotice(job)
	if (blocked) lines.push({ icon: 'alert', text: blocked.line, tone: 'bad' })
	if (waitsForAnswer(job))
		lines.push({
			icon: 'alert',
			text: job.activeRun?.handoff
				? `Run needs an answer: ${job.activeRun.handoff}`
				: 'Run needs an answer',
			tone: 'warn',
		})
	else if (job.activeRun?.status === 'awaiting-approval')
		lines.push({ icon: 'clock', text: 'Answered. The run carries on once its folder is free.' })
	else if (job.activeRun?.status === 'running') lines.push({ icon: 'clock', text: 'Running now' })
	const next = nextRunAt(job)
	if (next) lines.unshift({ icon: 'clock', text: `Next run ${futureTime(next, now)}` })
	if (job.retryAt && !job.activeRun)
		lines.unshift({
			icon: 'clock',
			text: `Trying again ${futureTime(job.retryAt, now)}: the last run stopped before doing anything`,
		})
	if (job.lastRun) {
		let why =
			(job.lastRun.status === 'skipped' || isLostRun(job.lastRun)) && job.lastRun.reason
				? `, ${job.lastRun.reason}`
				: ''
		// A finished run has a reason only when a step was left out for want of an answer.
		if (job.lastRun.status === 'completed' && job.lastRun.reason)
			why = '. Nobody answered, so a step was left out.'
		lines.push({
			icon: FAILED.has(job.lastRun.status) ? 'alert' : 'check',
			text: `Last run ${runWord(job.lastRun.status)} ${pastTime(job.lastRun.endedAt, now)}${why}`,
			...(FAILED.has(job.lastRun.status) ? { tone: 'bad' as const } : {}),
		})
	}
	return lines
}

/**
 * The background-runs switch in Settings. The Scheduled page says nothing about it: the switch is on
 * when the optional service is installed, and a service that could not start gets a plain note and one
 * way to repair it. With no answer from the engine the saved wish is shown.
 */
export interface BackgroundSwitch {
	on: boolean
	/** Only while it is true: why background runs could not start, so tasks run while Namzu is open only. */
	problem?: string
	canRepair: boolean
}

export function backgroundSwitch(
	service: ScheduleServiceAnswer | null | undefined,
	saved: boolean | undefined,
): BackgroundSwitch {
	if (!service) return { on: saved ?? true, canRepair: false }
	// Turning it on failed and left nothing installed: say why, not just an off switch.
	if (service.problem) return { on: false, problem: service.problem, canRepair: true }
	if (service.status === 'installed' && !service.waiting)
		return {
			on: true,
			problem: `${plainReason(service.reason)} Tasks still run while Namzu is open.`,
			canRepair: true,
		}
	return { on: service.status !== 'not-installed', canRepair: false }
}

/** Why the background service cannot start, as a sentence; the system's own words only when it gave some. */
function plainReason(reason: string | undefined): string {
	const why = reason
		?.replace(/\s+/g, ' ')
		.trim()
		.replace(/[.\s]+$/, '')
	return why
		? `Running in the background could not start: ${why}.`
		: 'Running in the background could not start.'
}

// -- controls

export interface Controls {
	runNow: { shown: boolean; disabled: boolean; why?: string }
	/** The switch: on when the task will run on its own. */
	toggle: { on: boolean; disabled: boolean; why?: string; action?: 'pause' | 'resume' }
	edit: boolean
	remove: boolean
}

/**
 * Which controls a job gets. A task nobody confirmed (or that changed since) cannot be switched on or
 * run from here: the screen asks for the confirmation first, which the engine records.
 */
/**
 * A run the scheduler lost (its process went away or never got going) ends 'failed' with one of the
 * plain RUN_* reasons from the CLI scheduler (`schedule/daemon/daemon.ts`); each of them ends by
 * telling the person to run it again, and a test there keeps that true. An ordinary failure never does.
 */
export function isLostRun(last: ScheduleJobSummaryAnswer['lastRun']): boolean {
	return (
		last?.status === 'failed' &&
		typeof last.reason === 'string' &&
		/\bRun it again\b/.test(last.reason)
	)
}

/** The run button's words: after a run that was cut off or lost it offers the run again. */
export function runButtonLabel(job: ScheduleJobSummaryAnswer): string {
	if (job.activeRun) return 'Run now'
	return job.lastRun?.status === 'interrupted' || isLostRun(job.lastRun) ? 'Run again' : 'Run now'
}

export function controlsFor(job: ScheduleJobSummaryAnswer): Controls {
	const finished = isHiddenByDefault(job)
	const confirmWhy = 'Confirm this task first.'
	const busy = !!job.activeRun
	// A run would only be stopped at the changed settings, so it is not offered.
	const unconfirmed = job.blocked?.kind === 'settings'
	// An off or finished task runs by hand where the engine says it can (still confirmed, not past its end).
	const canRun = (job.state === 'active' || job.runsByHand === true) && !unconfirmed
	return {
		// Always drawn, so the action column lines up; the title says why it is off.
		runNow: {
			shown: true,
			disabled: !canRun || busy,
			...(busy
				? { why: 'A run is already going or waiting for you.' }
				: job.state === 'held' || job.state === 'pending-confirmation' || unconfirmed
					? { why: confirmWhy }
					: canRun
						? {}
						: finished
							? { why: 'This task has finished.' }
							: { why: 'Turn the task on to run it.' }),
		},
		toggle:
			job.state === 'active'
				? job.manual
					? // Nothing to switch off: it never starts by itself.
						{ on: true, disabled: true, why: 'This task runs only when you run it.' }
					: { on: true, disabled: false, action: 'pause' }
				: job.state === 'paused'
					? { on: false, disabled: false, action: 'resume' }
					: job.state === 'pending-confirmation'
						? { on: false, disabled: true, why: confirmWhy }
						: job.state === 'held'
							? { on: false, disabled: true, why: confirmWhy }
							: { on: false, disabled: true, why: 'This task has finished.' },
		edit: true,
		remove: true,
	}
}

// -- list: search, filter, sort

export type ScheduleSort = 'next-run' | 'name'
export const SCHEDULE_SORTS: readonly { id: ScheduleSort; label: string }[] = [
	{ id: 'next-run', label: 'Next run' },
	{ id: 'name', label: 'Name' },
]

export type ScheduleFilter = 'all' | 'active' | 'paused' | 'attention'
export const SCHEDULE_FILTERS: readonly { id: ScheduleFilter; label: string }[] = [
	{ id: 'all', label: 'All tasks' },
	{ id: 'active', label: 'Active' },
	{ id: 'paused', label: 'Paused' },
	{ id: 'attention', label: 'Needs attention' },
]

function matchesFilter(job: ScheduleJobSummaryAnswer, filter: ScheduleFilter): boolean {
	switch (filter) {
		case 'all':
			return true
		case 'active':
			return job.state === 'active'
		// The same tasks the "Paused" heading leads.
		case 'paused':
			return groupOf(job) === 'paused'
		case 'attention':
			return needsAttention(job)
	}
}

export interface ListView {
	rows: ScheduleJobSummaryAnswer[]
	/** Completed and expired tasks left out, until the person asks. */
	hidden: number
}

export function listView(
	jobs: readonly ScheduleJobSummaryAnswer[],
	options: { query: string; filter: ScheduleFilter; sort: ScheduleSort; showCompleted: boolean },
): ListView {
	const query = foldSearchText(options.query.trim())
	const found = jobs.filter(
		(job) =>
			matchesFilter(job, options.filter) &&
			(!query ||
				foldSearchText(job.name).includes(query) ||
				foldSearchText(job.folder ?? '').includes(query)),
	)
	const hidden = options.showCompleted ? 0 : found.filter(isHiddenByDefault).length
	const shown = options.showCompleted ? found : found.filter((job) => !isHiddenByDefault(job))
	const byName = (a: ScheduleJobSummaryAnswer, b: ScheduleJobSummaryAnswer) =>
		a.name.localeCompare(b.name)
	const rows = [...shown].sort((a, b) => {
		if (options.sort === 'name') return byName(a, b)
		// A task with a next run comes before one without; the soonest first.
		const x = a.nextFireAt ? Date.parse(a.nextFireAt) : Number.POSITIVE_INFINITY
		const y = b.nextFireAt ? Date.parse(b.nextFireAt) : Number.POSITIVE_INFINITY
		return x === y ? byName(a, b) : x - y
	})
	return { rows, hidden }
}

export interface ScheduleGroup {
	id: 'active' | 'paused' | 'completed'
	label: string
	rows: ScheduleJobSummaryAnswer[]
}

/** The group a task stands in: what neither runs on its own nor is over is paused. */
function groupOf(job: ScheduleJobSummaryAnswer): ScheduleGroup['id'] {
	if (job.state === 'active') return 'active'
	return job.state === 'completed' || job.state === 'expired' ? 'completed' : 'paused'
}

/** The listed tasks under the state they are in, each group in the order given; an empty one is left out. */
export function scheduleGroups(rows: readonly ScheduleJobSummaryAnswer[]): ScheduleGroup[] {
	const labels: Record<ScheduleGroup['id'], string> = {
		active: 'Active',
		paused: 'Paused',
		completed: 'Completed',
	}
	return (['active', 'paused', 'completed'] as const)
		.map((id) => ({ id, label: labels[id], rows: rows.filter((job) => groupOf(job) === id) }))
		.filter((group) => group.rows.length > 0)
}

// -- templates

export interface ScheduleTemplate {
	id: string
	title: string
	description: string
	when: string
	/** The same schedule as the terminal reads it. */
	cron: string
	/** What the task tells Namzu to do, as the terminal command carries it. */
	prompt: string
	icon: 'sunrise' | 'mail' | 'calendar' | 'checks' | 'lightbulb' | 'radar'
}

/** Namzu's own six: plain text and a schedule each, nothing tied to an account or a connector. */
export const SCHEDULE_TEMPLATES: readonly ScheduleTemplate[] = [
	{
		id: 'daily-briefing',
		title: 'Daily briefing',
		description: 'What needs your attention today across your notes, open work and this folder.',
		when: 'Weekdays at 8:00 AM',
		cron: '0 8 * * 1-5',
		prompt:
			'Write a short briefing of what needs my attention today: open work in this folder, recent changes and anything due. Save it as notes/briefing.md.',
		icon: 'sunrise',
	},
	{
		id: 'inbox-triage',
		title: 'Inbox triage',
		description: 'Sort the new files in a folder you name by urgency and draft a reply for each.',
		when: 'Weekdays at 8:00 AM',
		cron: '0 8 * * 1-5',
		prompt:
			'Read the new files in inbox/, sort them by urgency and write a draft reply for each into drafts/.',
		icon: 'mail',
	},
	{
		id: 'meeting-prep',
		title: 'Meeting prep',
		description: 'A short brief before each meeting you list, covering context and an agenda.',
		when: 'Weekdays at 8:00 AM',
		cron: '0 8 * * 1-5',
		prompt:
			'For each meeting listed in meetings.md today, write a short brief with context and a suggested agenda into notes/meeting-prep.md.',
		icon: 'calendar',
	},
	{
		id: 'weekly-review',
		title: 'Weekly review',
		description: 'A Friday summary of what changed in this folder this week.',
		when: 'Every Friday at 4:00 PM',
		cron: '0 16 * * 5',
		prompt:
			'Summarise what changed in this folder this week: files touched, decisions in the notes and what is still open. Save it as notes/week.md.',
		icon: 'checks',
	},
	{
		id: 'content-ideas',
		title: 'Content ideas',
		description: 'Draft a few post ideas each week from the notes you keep in a folder.',
		when: 'Every Monday at 9:00 AM',
		cron: '0 9 * * 1',
		prompt:
			'Read the notes in this folder and draft five post ideas for this week. Save them as notes/ideas.md.',
		icon: 'lightbulb',
	},
	{
		id: 'monitor-a-topic',
		title: 'Monitor a topic',
		description: 'Check a page or a command you name and tell you only when something changed.',
		when: 'Every day at 9:00 AM',
		cron: '0 9 * * *',
		prompt:
			'Check the page or command named in notes/watch.md. Write to notes/watch-log.md only when something changed since the last run.',
		icon: 'radar',
	},
]

// -- detail

export interface DetailRow {
	label: string
	/** Lines of plain text; `mono` ones are drawn in the code face. */
	lines: { text: string; mono?: boolean; muted?: boolean }[]
}

const minutes = (ms: number): string => {
	const m = Math.round(ms / MINUTE)
	return m >= 60 && m % 60 === 0 ? `${m / 60} h` : `${m} min`
}
const secondsOrMinutes = (ms: number): string =>
	ms < MINUTE ? `${Math.round(ms / 1000)} s` : minutes(ms)
const tokens = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)

const PRESETS = {
	'read-only': 'Read only',
	'edit-in-folder': 'Edit in folder',
	custom: 'Custom rules',
} as const
const UNMATCHED = {
	park: 'a call no rule covers waits for you',
	deny: 'a call no rule covers is refused',
	allow: 'a call no rule covers is allowed',
} as const

/** The Details column: when, folder, permissions, gate, budget, failures, notices, model, made. */
export function detailRows(job: ScheduleJobDetailAnswer, now: Date): DetailRow[] {
	const upcoming = nextRunAt(job)
	const rows: DetailRow[] = []
	rows.push({
		label: 'When',
		lines: [
			{ text: sentence(job.schedule) },
			// No time of its own, so no time zone or next run to give.
			...(job.manual
				? []
				: [
						{
							text: `${job.tz}${upcoming ? ` · next ${futureTime(upcoming, now)}` : ''}`,
							muted: true,
						},
					]),
		],
	})
	rows.push({
		label: 'Folder',
		lines: [
			job.folder
				? { text: tidyPath(job.folder), mono: true }
				: { text: 'No project folder (a scratch folder)', muted: true },
			{
				text: `This computer · ${job.permissions.execution === 'sandbox' ? 'in the sandbox' : 'on the host'}`,
				muted: true,
			},
		],
	})
	const p = job.permissions
	const perm = [
		`${p.rules} ${p.rules === 1 ? 'rule' : 'rules'}`,
		UNMATCHED[p.unmatched],
		...(p.directories
			? [`${p.directories} more ${p.directories === 1 ? 'folder' : 'folders'}`]
			: []),
		...(p.browserSites?.length
			? [`browser: ${p.browserSites.length} ${p.browserSites.length === 1 ? 'site' : 'sites'}`]
			: []),
	].join(' · ')
	rows.push({
		label: 'Permissions',
		lines: [{ text: p.preset ? PRESETS[p.preset] : 'Custom rules' }, { text: perm, muted: true }],
	})
	if (job.gate)
		rows.push({
			label: 'Gate',
			lines: [
				{ text: job.gate.command, mono: true },
				{
					text: `Runs first; the model is called only when it passes. ${secondsOrMinutes(job.gate.timeoutMs)} limit.`,
					muted: true,
				},
			],
		})
	if (job.script)
		rows.push({
			label: 'Script',
			lines: [
				{ text: job.script.body.split('\n', 1)[0] ?? '', mono: true },
				{
					text: `${job.script.shell} · ${secondsOrMinutes(job.script.timeoutMs)} limit`,
					muted: true,
				},
			],
		})
	const b = job.budget
	rows.push({
		label: 'Budget',
		lines: [
			{
				text: [
					`${b.maxIterations} steps`,
					b.tokenBudget > 0 ? `${tokens(b.tokenBudget)} tokens` : 'no token limit',
					secondsOrMinutes(b.timeoutMs),
				].join(' · '),
			},
		],
	})
	rows.push({
		label: 'If it keeps failing',
		lines: [
			{
				text:
					job.pauseAfterFailures > 0
						? `Paused after ${job.pauseAfterFailures} failures in a row`
						: 'Keeps trying',
			},
		],
	})
	const n = job.notify
	rows.push({
		label: 'Tell me when',
		lines: [
			{
				text:
					[n.finished && 'it finishes', n.failed && 'it fails', n.awaitingApproval && 'it needs me']
						.filter(Boolean)
						.join(', ')
						.replace(/^./, (c) => c.toUpperCase()) || 'Never',
			},
		],
	})
	if (job.model)
		rows.push({
			label: 'Model',
			lines: [
				{
					text: job.model.model ? `${job.model.provider} · ${job.model.model}` : job.model.provider,
				},
			],
		})
	// An older engine does not say how; `tool` alone does not tell the form from a conversation.
	const made = job.made ?? (job.createdBy === 'tool' ? undefined : 'terminal')
	const by =
		made === 'form'
			? ' with the form'
			: made === 'conversation'
				? ' in a conversation'
				: made === 'terminal'
					? ' in the terminal'
					: ''
	rows.push({
		label: 'Made',
		lines: [
			{
				text: `Created${by}, ${dayMonth(new Date(job.createdAt))}${job.confirmedAt ? `, confirmed ${sameDay(new Date(job.confirmedAt), new Date(job.createdAt)) ? 'that day' : dayMonth(new Date(job.confirmedAt))}` : ', not confirmed yet'}`,
			},
		],
	})
	return rows
}

/** One line for a run in the Runs card. */
export function runFacts(
	entry: Extract<ScheduleHistoryEntryAnswer, { kind: 'run' }>,
	now: Date,
): string {
	const parts: string[] = [stamp(entry.startedAt, now)]
	if (entry.endedAt)
		parts[0] = `${stamp(entry.startedAt, now)} to ${clock(new Date(entry.endedAt))}`
	if (entry.totalTokens) parts.push(`${tokens(entry.totalTokens)} tokens`)
	if (entry.refusedCalls)
		parts.push(`${entry.refusedCalls} ${entry.refusedCalls === 1 ? 'call' : 'calls'} refused`)
	if (entry.failedCalls)
		parts.push(`${entry.failedCalls} ${entry.failedCalls === 1 ? 'call' : 'calls'} failed`)
	return parts.join(' · ')
}

export interface HistoryRow {
	key: string
	chip: Chip
	text: string
	at: string
}

const SKIP_WORDS: Readonly<Record<string, string>> = {
	'previous-run-active': 'The run before it was still going.',
	'previous-run-awaiting-approval': 'The run before it was still waiting for you.',
	paused: 'The task was switched off.',
	'awaiting-confirmation': 'The task was waiting to be confirmed.',
	'beyond-catch-up-window': 'Too long ago to make up.',
	'one-shot-expired': 'Its one time was too long ago.',
	'quota-hold': 'The model service had asked to wait.',
	'job-expired': 'The task had reached its end date.',
	'changed-after-asked': 'The task was changed before the run you asked for started.',
}
const MISSED_WORDS: Readonly<Record<string, string>> = {
	'daemon-not-running': 'Namzu was not running.',
	'machine-asleep': 'The computer was asleep.',
	'clock-jumped-forward': 'The clock jumped forward.',
}
/** Who a history record names, as the person reading it knows them. */
const CHANGED_BY: Readonly<Record<string, string>> = {
	operator: 'you',
	desktop: 'you',
	'tool-confirmed': 'you',
	tui: 'you in the terminal',
	cli: 'you in the terminal',
	'cli-tty': 'you in the terminal',
	'cli-noninteractive': 'a terminal command',
	tool: 'Namzu in a conversation',
	run: 'its own run',
	job: 'its own run',
	daemon: 'Namzu',
	scheduler: 'Namzu',
	'auto-failure-streak': 'Namzu after repeated failures',
	'auto-event-rate': 'Namzu after too many updates',
}
/** A code with dashes as words, starting with a capital. */
const words = (code: string): string => sentence(code.replace(/-/g, ' '))
const counted = (text: string, count: number): string =>
	count > 1 ? `${text} (${count} times)` : text

/** A history line: a status chip, what happened in a sentence, and when. */
export function historyRow(entry: ScheduleHistoryEntryAnswer, now: Date): HistoryRow {
	switch (entry.kind) {
		case 'run': {
			const chip = runStatus(entry.status)
			const said =
				// A finished run has a reason only when something was left undone: say both.
				entry.status === 'completed' && entry.reason
					? [entry.reason, entry.summary].filter(Boolean).join(' ')
					: (entry.summary ??
						entry.reason ??
						entry.handedBack ??
						(entry.trigger === 'manual' ? 'Run now' : ''))
			return {
				key: `run:${entry.runId}`,
				chip,
				text: [
					entry.retry ? `Retry ${entry.retry}.` : '',
					said,
					entry.retryAt
						? `Another try was set for ${stamp(entry.retryAt, now).replace(/^(Today|Yesterday)/, (day) => day.toLowerCase())}.`
						: '',
				]
					.filter(Boolean)
					.join(' '),
				at: stamp(entry.startedAt, now),
			}
		}
		case 'skip':
			return {
				key: `skip:${entry.at}`,
				chip: { label: 'Skipped', tone: 'plain' },
				text: counted(SKIP_WORDS[entry.reason] ?? words(entry.reason), entry.count),
				at: stamp(entry.at, now),
			}
		case 'missed':
			return {
				key: `missed:${entry.at}`,
				chip: { label: 'Missed', tone: 'warn' },
				text: counted(MISSED_WORDS[entry.reason] ?? words(entry.reason), entry.count),
				at: stamp(entry.at, now),
			}
		case 'job':
			return {
				key: `job:${entry.at}:${entry.action}`,
				chip: { label: 'Changed', tone: 'plain' },
				text: `${words(entry.action)} by ${CHANGED_BY[entry.by] ?? entry.by}${entry.detail ? `: ${entry.detail}` : ''}`,
				at: stamp(entry.at, now),
			}
	}
}

// -- the "Set up manually" form

export type Frequency =
	| 'once'
	| 'hourly'
	| 'daily'
	| 'weekdays'
	| 'weekly'
	| 'monthly'
	| 'manual'
	| 'custom'

export const FREQUENCIES: readonly { id: Frequency; label: string }[] = [
	{ id: 'once', label: 'Once' },
	{ id: 'hourly', label: 'Hourly' },
	{ id: 'daily', label: 'Daily' },
	{ id: 'weekdays', label: 'Weekdays' },
	{ id: 'weekly', label: 'Weekly' },
	{ id: 'monthly', label: 'Monthly' },
	{ id: 'manual', label: 'Only when I run it' },
	{ id: 'custom', label: 'Custom' },
]

export const WEEKDAYS = [
	'Sunday',
	'Monday',
	'Tuesday',
	'Wednesday',
	'Thursday',
	'Friday',
	'Saturday',
] as const

/** Letters that decompose into no ASCII letter, and would otherwise turn into a dash. */
const ASCII_LETTERS: Readonly<Record<string, string>> = {
	ı: 'i',
	ø: 'o',
	ł: 'l',
	đ: 'd',
	ß: 'ss',
	ẞ: 'ss',
	æ: 'ae',
	œ: 'oe',
}

/**
 * A task name as the engine writes it: lowercase letters, digits and dashes, starting with a letter or
 * a digit, at most 64 long. The person types a name in words; this is what is saved.
 */
export function slugName(words: string): string {
	return words
		.replace(/[ıøłđßæœ]/gi, (letter) => ASCII_LETTERS[letter.toLowerCase()] ?? letter)
		.normalize('NFKD')
		.replace(/\p{M}+/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 64)
		.replace(/-+$/g, '')
}

/** The schedule line the engine reads for a form's frequency, time and day; undefined when the time is not one. */
export function cronFor(options: {
	frequency: Frequency
	time: string
	weekday: number
	custom: string
	/** The day of a one-time task, `YYYY-MM-DD`. */
	date?: string
}): string | undefined {
	if (options.frequency === 'custom') return options.custom.trim() || undefined
	if (options.frequency === 'manual') return 'manual'
	if (options.frequency === 'hourly') return '0 * * * *'
	const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(options.time.trim())
	if (!match) return undefined
	const hour = Number(match[1])
	const minute = Number(match[2])
	switch (options.frequency) {
		case 'once': {
			const day = (options.date ?? '').trim()
			if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined
			return `at ${day} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
		}
		case 'daily':
			return `${minute} ${hour} * * *`
		case 'weekdays':
			return `${minute} ${hour} * * 1-5`
		case 'weekly':
			return `${minute} ${hour} * * ${options.weekday}`
		case 'monthly':
			return `${minute} ${hour} 1 * *`
	}
}

export interface WhenForm {
	frequency: Frequency
	time: string
	weekday: number
	date: string
	custom: string
}

/**
 * The form's controls for a schedule line the engine reads back: the control that would write the
 * same line, or the line itself under Custom, so a schedule the form cannot express is never lost.
 */
export function formOfWhen(when: string, today: string): WhenForm {
	const form: WhenForm = {
		frequency: 'custom',
		time: '09:00',
		weekday: 1,
		date: today,
		custom: when,
	}
	if (when === 'manual') return { ...form, frequency: 'manual' }
	if (when === '0 * * * *') return { ...form, frequency: 'hourly' }
	const two = (n: string) => n.padStart(2, '0')
	const once = /^at (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(when)
	if (once?.[1] && once[2]) return { ...form, frequency: 'once', date: once[1], time: once[2] }
	const cron = /^([0-5]?\d) ([01]?\d|2[0-3]) (\*|1) \* (\*|1-5|[0-6])$/.exec(when)
	if (!cron) return form
	const [, minute = '0', hour = '0', day = '*', week = '*'] = cron
	const time = `${two(hour)}:${two(minute)}`
	if (day === '1') return week === '*' ? { ...form, frequency: 'monthly', time } : form
	if (week === '*') return { ...form, frequency: 'daily', time }
	if (week === '1-5') return { ...form, frequency: 'weekdays', time }
	return { ...form, frequency: 'weekly', time, weekday: Number(week) }
}

/** What the form still needs, in one plain line; undefined when it can be sent. */
export function createProblem(form: {
	name: string
	prompt: string
	folder: string
	when: string | undefined
}): string | undefined {
	if (!slugName(form.name)) return 'Give the task a name.'
	if (!form.prompt.trim()) return 'Write what the task should do.'
	if (!form.when) return 'Choose when it runs.'
	if (!form.folder) return 'Choose a folder for the task to work in.'
	return undefined
}
