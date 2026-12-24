import type { LiveAgentActivity } from './protocol.js'

/** Where a thread stands, in the words the Threads tab groups by. */
export type ThreadStatus =
	| 'needs-you'
	| 'working'
	| 'queued'
	| 'paused'
	| 'waiting-limit'
	| 'done'
	| 'failed'
	| 'stopped'

export type ThreadGroup = 'needs-you' | 'working' | 'done'

/** One thread as a card draws it. Everything beyond the title and state is optional. */
export interface ThreadRow {
	/** The thread's own conversation id: what opens, stops and messages it. */
	id: string
	/** What the thread tools call it; absent with an engine that does not say. */
	name?: string
	/** The person's message would reach it; absent with an engine that does not say. */
	takesMessages?: boolean
	title: string
	status: ThreadStatus
	group: ThreadGroup
	/** What it is doing now, or the question it asks, or how it ended. */
	step?: string
	startedAt?: number
	completedAt?: number
	tokens?: number
	model?: string
	effort?: string
	worktree?: string
	/** The branch of its own copy, while that copy is there. */
	branch?: string
	paths: string[]
	/** The provider's limit stopped it and it continues at this time (ms since the epoch). */
	resumesAt?: number
	/** It has not started and the engine said what it waits for (another thread, files, the chat). */
	waiting?: boolean
	/** True when the engine sent a pause state, so a pause or resume button makes sense. */
	pausable: boolean
	/** False for a thread that has no conversation to show yet: its card has nothing to open. */
	openable: boolean
	running: boolean
	/** Cut off by the app closing: stopped, not done, and it carries on with Resume. */
	interrupted?: boolean
}

export const STATUS_WORDS: Record<ThreadStatus, string> = {
	'needs-you': 'Waiting for your answer',
	working: 'Working',
	queued: 'Starting',
	paused: 'Paused',
	'waiting-limit': 'Waiting for the limit',
	done: 'Done',
	failed: 'Failed',
	stopped: 'Stopped',
}

export const GROUP_WORDS: Record<ThreadGroup, string> = {
	'needs-you': 'Needs you',
	working: 'Working',
	done: 'Done',
}

export const GROUP_ORDER: readonly ThreadGroup[] = ['needs-you', 'working', 'done']

function statusOf(row: LiveAgentActivity): ThreadStatus {
	if (row.needsYou) return 'needs-you'
	if (row.interrupted) return 'stopped'
	if (row.waitingForLimit) return 'waiting-limit'
	if (row.paused) return 'paused'
	if (row.status === 'completed') return 'done'
	if (row.status === 'failed') return 'failed'
	if (row.status === 'cancelled') return 'stopped'
	if (row.status === 'starting' || row.status === 'queued') return 'queued'
	return row.running ? 'working' : 'done'
}

/** The engine's bare status words say nothing the tag does not: only a real line about the work is a step. */
function plainActivity(text: string | undefined): string | undefined {
	const line = text?.trim()
	if (
		!line ||
		/^(starting|queued|working|thinking|completed|failed|cancelled|stopped|done)\.?$/i.test(line)
	)
		return undefined
	return line
}

function groupOf(status: ThreadStatus): ThreadGroup {
	if (status === 'needs-you' || status === 'failed') return 'needs-you'
	if (status === 'done' || status === 'stopped') return 'done'
	return 'working'
}

/**
 * The Overview's threads, from the live rows of its conversation. When the engine marks rows as
 * threads only those count; an engine that does not mark any shows every row it lists, which for an
 * Overview is its threads. A row that has not started cannot be opened and waits.
 */
export function threadRows(live: readonly LiveAgentActivity[]): ThreadRow[] {
	const seen = new Set<string>()
	const marked = live.some((row) => row.thread !== undefined)
	const rows: ThreadRow[] = []
	for (const row of live) {
		if (!row.sessionId || seen.has(row.sessionId)) continue
		if (marked && row.thread !== true) continue
		seen.add(row.sessionId)
		const status = statusOf(row)
		// What a thread waits for, in the engine's words: a question, another thread, a limit, Resume.
		const waits =
			status === 'queued' ||
			status === 'waiting-limit' ||
			status === 'paused' ||
			row.interrupted === true
		const step =
			(status === 'needs-you' || waits) && row.ask
				? row.ask
				: row.interrupted
					? (plainActivity(row.activity) ?? 'Stopped when Namzu closed.')
					: status === 'stopped'
						? 'Stopped before it finished.'
						: plainActivity(row.activity)
		rows.push({
			id: row.sessionId,
			...(row.threadName ? { name: row.threadName } : {}),
			...(row.takesMessages !== undefined ? { takesMessages: row.takesMessages } : {}),
			title: row.title?.trim() || 'Thread',
			status,
			group: groupOf(status),
			...(step ? { step } : {}),
			...(row.startedAt !== undefined ? { startedAt: row.startedAt } : {}),
			...(row.completedAt !== undefined ? { completedAt: row.completedAt } : {}),
			...(row.tokens !== undefined ? { tokens: row.tokens } : {}),
			...(row.model ? { model: row.model } : {}),
			...(row.effort ? { effort: row.effort } : {}),
			...(row.worktree ? { worktree: row.worktree } : {}),
			...(row.branch ? { branch: row.branch } : {}),
			paths: row.paths ?? [],
			...(row.resumesAt !== undefined ? { resumesAt: row.resumesAt } : {}),
			...(status === 'queued' && row.ask ? { waiting: true } : {}),
			pausable: row.paused !== undefined,
			// A saved thread with no conversation opens once it has ended: its brief and its result are read from its record.
			openable: row.unopened !== true || row.completedAt !== undefined,
			running: row.running,
			...(row.interrupted ? { interrupted: true } : {}),
		})
	}
	return rows
}

/** What this application remembers about one thread: when it was last looked at, and put away. */
export interface ThreadMark {
	seenAt?: number
	resolvedAt?: number
}

/**
 * A project's thread marks. They are the application's own data: a mark written into the threads
 * file would be dropped by the terminal and by an older Namzu, which share it.
 */
export interface ThreadMarks {
	/** Nothing that ended before this counts as unread: marks did not exist yet. */
	since: number
	threads: Readonly<Record<string, ThreadMark>>
}

export interface ThreadMarkChange {
	/** The person looked at the thread now. */
	seen?: boolean
	/** The person resolved it (true) or reopened it (false). */
	resolved?: boolean
}

const markOf = (row: ThreadRow, marks: ThreadMarks | undefined): ThreadMark | undefined =>
	row.name === undefined ? undefined : marks?.threads[row.name]

/** A thread that has ended can be put away; one that works, waits or was cut off cannot. */
export function canResolve(row: ThreadRow): boolean {
	return (
		row.name !== undefined &&
		!row.interrupted &&
		(row.status === 'done' || row.status === 'failed' || row.status === 'stopped')
	)
}

/** Put away by the person, with nothing new since. */
export function threadResolved(row: ThreadRow, marks: ThreadMarks | undefined): boolean {
	const at = markOf(row, marks)?.resolvedAt
	return at !== undefined && canResolve(row) && (row.completedAt ?? 0) <= at
}

/** It finished, or failed, after the person last looked at it. */
export function threadUnread(row: ThreadRow, marks: ThreadMarks | undefined): boolean {
	if (!marks || row.name === undefined || row.interrupted || row.completedAt === undefined)
		return false
	if (row.status !== 'done' && row.status !== 'failed') return false
	return row.completedAt > Math.max(markOf(row, marks)?.seenAt ?? 0, marks.since)
}

/** The rows of one group, newest start first inside it. */
export function threadsIn(rows: readonly ThreadRow[], group: ThreadGroup): ThreadRow[] {
	return rows
		.filter((row) => row.group === group)
		.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))
}

/** How many threads are going right now: the number the project's row in the sidebar carries. */
export function runningThreads(rows: readonly ThreadRow[]): number {
	return rows.filter(
		(row) => row.running && (row.status === 'working' || row.status === 'needs-you'),
	).length
}

/** How many threads wait for the person (an approval or a question): the mark a project's sidebar row carries. */
export function needsYouThreads(rows: readonly ThreadRow[]): number {
	return rows.filter((row) => row.status === 'needs-you').length
}

/** Time a thread has been at it, as the card shows it: "42s", "6 min", "1 h 5 min". */
export function elapsedWords(row: ThreadRow, now: number): string | undefined {
	if (row.startedAt === undefined) return undefined
	const ms = Math.max(0, (row.completedAt ?? now) - row.startedAt)
	const seconds = Math.floor(ms / 1000)
	if (seconds < 60) return `${Math.max(1, seconds)}s`
	const minutes = Math.floor(seconds / 60)
	if (minutes < 60) return `${minutes} min`
	return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

/** 41200 reads "41.2K tokens". */
export function tokenWords(count: number | undefined): string | undefined {
	if (count === undefined) return undefined
	const text =
		count < 1000
			? String(Math.round(count))
			: count < 1_000_000
				? `${(count / 1000).toFixed(1).replace(/\.0$/, '')}K`
				: `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
	return `${text} tokens`
}

/** "Continues Wed 2:00 PM" for a thread waiting on the limit; plain "Waiting for the limit" when no time is known. */
export function limitWords(row: ThreadRow, locale?: string): string {
	if (row.resumesAt === undefined) return STATUS_WORDS['waiting-limit']
	const when = new Date(row.resumesAt).toLocaleString(locale, {
		weekday: 'short',
		hour: 'numeric',
		minute: '2-digit',
	})
	return `Continues ${when}`
}

/** What the sidebar adds after the project's name while threads run. */
export function runningLabel(count: number): string | undefined {
	return count > 0 ? `${count} running` : undefined
}

/** What the tab says when nothing was started. */
export const NO_THREADS_TEXT = 'No threads yet. Ask for some work and it will show up here.'

/** The welcome card's words, at the top of a project's chat. */
export interface ProjectWelcome {
	/** Said first, with the project's name in it. */
	heading: string
	/** The goal the project was made with, on one line; absent when it was left empty. */
	goal?: string
	/** What follows, one short paragraph each. */
	lines: readonly string[]
}

/**
 * The card at the top of a project's chat. It is written here, shown by the app and never sent to the model
 * or saved as a message, so it reads the same every time and costs nothing to open.
 */
export function projectWelcome(
	kind: 'folder' | 'project' | undefined,
	name: string,
	goal?: string,
): ProjectWelcome {
	// The first line that says something: the goal reads as one line, however long it is.
	const oneLine = goal
		?.split(/\r?\n/)
		.map((line) => line.replace(/\s+/g, ' ').trim())
		.find((line) => line.length > 0)
	// Only a project without a folder takes files in the Context tab.
	const added = kind === 'project' ? 'Files and instructions' : 'Instructions'
	return {
		heading: `Welcome to ${name}. Describe what you need, one task or a whole list.`,
		...(oneLine ? { goal: oneLine } : {}),
		lines: [
			'Tasks that do not depend on each other run in parallel as threads in the right panel. Results come back to this conversation.',
			`${added} you add in the Context tab are used by every thread. More options are in Project settings.`,
		],
	}
}

/** Whether a chat of this kind of project once opened on a model's greeting. Nothing asks for one now. */
export function overviewOpensWithTurn(kind: 'folder' | 'project' | undefined): boolean {
	return kind !== 'project'
}

/** Starters of an empty project chat: a folderless project has no code to explore yet. */
export function overviewStarters(folderless: boolean): readonly [string, string, string] {
	return folderless
		? ['Plan a task', 'Research a topic', 'What can you do?']
		: ['Explore this project', 'Review a change', 'Plan a task']
}

/**
 * The text a starter puts in the composer. A starter that is already a question goes in as it is, so
 * the engine receives the plain question and nothing else; a task starter ends its sentence and leaves
 * room for the person to say what it is about.
 */
export function starterDraft(label: string): string {
	return label.endsWith('?') ? label : `${label}. `
}

/** What opening a project's chat says when the project's engine will not connect. */
export function overviewNotReadyText(): string {
	return 'Namzu is not connected to this project. Reconnect it, then open it again.'
}

/**
 * What opening a project's chat does for the project's connection: open it now, wait for the
 * connection and open it then (the project's engine is still starting), or say it cannot be opened.
 */
export function overviewClick(status: string | undefined): 'open' | 'wait' | 'refuse' {
	if (status === undefined || status === 'ready') return 'open'
	return status === 'connecting' ? 'wait' : 'refuse'
}
