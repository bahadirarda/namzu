import { existsSync } from 'node:fs'
import { IN_ANOTHER_RUN, ownedElsewhere } from './owner.js'
import type { ThreadEntry, ThreadStatus } from './scheduler.js'

/**
 * What a screen (the terminal's `/overview`, the app's Threads tab) can ask of a project's threads:
 * read them, and pause, resume, restart or stop one. The engine registers one controller for each
 * project Overview it runs; a host looks it up by the project's id.
 */

export interface ThreadView {
	readonly name: string
	readonly title: string
	readonly projectId: string
	/** What the row shows: the run state, with a conversation's working/needs-you read live. */
	readonly state:
		| 'queued'
		| 'working'
		| 'needs-you'
		| 'done'
		| 'paused'
		| 'waiting-limit'
		| 'interrupted'
		| 'failed'
		| 'stopped'
	/** The wait, in words: "Waiting for fix-footer to finish", "Waiting for the limit, continues at 14:05". */
	readonly note?: string
	readonly startedAt: number
	readonly paths: readonly string[]
	readonly after: readonly string[]
	/** The threads it waits for because they hold the files it will change. */
	readonly waitingOn?: readonly string[]
	/** The thread works in a Git worktree of its own. */
	readonly worktree: boolean
	/** When a thread waiting for a limit continues by itself. */
	readonly continuesAt?: number
	readonly result?: string
	readonly usage: { readonly tokens: number; readonly costUsd: number; readonly turns: number }
	/** The model it was asked for; absent when it follows the project's helper setting. */
	readonly model?: string
	readonly effort?: string
	readonly followsHelper: boolean
}

export type ControlDone =
	| { readonly ok: true; readonly note?: string }
	| { readonly ok: false; readonly error: string }

export interface ThreadsController {
	readonly projectId: string
	list(): readonly ThreadView[]
	pause(name: string): Promise<ControlDone>
	resume(name: string): Promise<ControlDone>
	restart(name: string): Promise<ControlDone>
	stop(name: string): Promise<ControlDone>
	/** Stop every thread that has not ended, with the reason a row will carry. */
	stopAll(reason: string): Promise<readonly string[]>
	/** The project is paused: nothing new starts, and every thread that works or waits is held. */
	setPaused(paused: boolean): Promise<readonly string[]>
	paused(): boolean
	/** Threads that follow the project's helper setting and so differ from it now. */
	staleModelThreads(): readonly string[]
	/** The helper setting changed and the person said yes: those threads use it from their next start. */
	applyHelperModel(): readonly string[]
	/** Tokens and cost for the Usage page. */
	usage(): {
		readonly tokens: number
		readonly costUsd: number
		readonly turns: number
		readonly threads: number
	}
}

const controllers = new Map<string, ThreadsController>()

/** Register the controller of a project Overview; returns the call that removes it. */
export function registerThreadsController(controller: ThreadsController): () => void {
	controllers.set(controller.projectId, controller)
	return () => {
		if (controllers.get(controller.projectId) === controller)
			controllers.delete(controller.projectId)
	}
}

export function threadsControllerFor(projectId: string): ThreadsController | undefined {
	return controllers.get(projectId)
}

/** The states a person may still change. */
export const ENDED_STATES: ReadonlySet<ThreadStatus | ThreadView['state']> = new Set([
	'done',
	'failed',
	'stopped',
])

export function viewOf(
	entry: ThreadEntry,
	state: ThreadView['state'],
	note: string | undefined,
): ThreadView {
	return {
		name: entry.name,
		title: entry.title,
		projectId: entry.projectId,
		state,
		...(note !== undefined ? { note } : {}),
		startedAt: entry.startedAt,
		paths: entry.paths,
		after: entry.after,
		...(state === 'queued' && entry.waitReason === 'files' && entry.waitingOn.length > 0
			? { waitingOn: entry.waitingOn }
			: {}),
		worktree: entry.worktree,
		...(entry.resumeAt !== undefined ? { continuesAt: entry.resumeAt } : {}),
		...(entry.result !== undefined ? { result: entry.result } : {}),
		usage: entry.usage,
		...(entry.model !== undefined ? { model: entry.model } : {}),
		...(entry.effort !== undefined ? { effort: entry.effort } : {}),
		followsHelper: entry.followsHelper,
	}
}

/**
 * The saved threads of a project as a screen shows them before this process has started anything: one
 * that was working or waiting for a limit has no conversation now, so it reads as interrupted.
 */
export function savedThreadViews(
	entries: readonly ThreadEntry[],
	projectId: string,
): readonly ThreadView[] {
	return entries
		.filter((entry) => entry.projectId === projectId)
		.map((entry) => {
			const inHand =
				entry.status === 'running' || entry.status === 'waiting-limit' || entry.status === 'queued'
			// Another run that is still alive has it: it reads as it stands, not as cut off.
			if (inHand && entry.owner !== undefined && ownedElsewhere(entry.owner))
				return viewOf(
					entry,
					entry.status === 'running' ? 'working' : (entry.status as ThreadView['state']),
					IN_ANOTHER_RUN,
				)
			return viewOf(
				entry,
				entry.status === 'running' ||
					entry.status === 'waiting-limit' ||
					(entry.status === 'queued' && entry.waitReason === 'overview')
					? 'interrupted'
					: entry.status,
				undefined,
			)
		})
}

/**
 * What a thread adds to the conversation row the app lists (`namzu/agents/list`). The names are the
 * app's own and every one is optional on its side: a row that is not a thread carries none of them.
 */
export interface ThreadRowFields {
	/** False on an earlier conversation of a thread that went on in another. */
	readonly thread: boolean
	/** What the thread tools call it: how a host finds the row of a thread a call started. */
	readonly threadName: string
	/** The person's message would reach it: it works, or it finished or was held and can carry on. */
	readonly takesMessages: boolean
	readonly needsYou?: boolean
	/** The question or wait, in words. */
	readonly ask?: string
	/** The person paused it (or the project is paused); present on every thread so the app offers Pause and Resume. */
	readonly paused: boolean
	readonly waitingForLimit?: boolean
	/** Cut off before it finished (the app closed, the engine restarted): it waits for Resume and is not done. */
	readonly interrupted?: boolean
	/** When a thread waiting for the limit continues by itself (ms since the epoch). */
	readonly resumesAt?: number
	/** Present when the thread works in a Git worktree of its own. */
	readonly worktree?: string
	/** The branch of its newest worktree. */
	readonly branch?: string
	readonly paths: readonly string[]
	readonly effort?: string
	readonly costUsd: number
}

/** The prefix of the id a thread without a conversation of its own carries in the app's list. */
export const THREAD_ONLY_PREFIX = 'thread:'

/**
 * A thread that has no conversation in this process (it is waiting to start, or the engine restarted
 * since it ran) still has a record, and the app's list must show it: it reads as a row of its own.
 */
export interface ThreadOnlyRow {
	readonly sessionId: string
	readonly status: string
	readonly description: string
	readonly startedAt: number
	readonly completedAt?: number
	readonly latestActivity?: string
	readonly tokens: number
	readonly threadFields: ThreadRowFields
}

export function threadOnlyRow(entry: ThreadEntry, view: ThreadView): ThreadOnlyRow {
	const ended = view.state === 'done' || view.state === 'failed' || view.state === 'stopped'
	// Held states (paused, interrupted) end the row's run too: nothing works until Resume.
	const held = view.state === 'paused' || view.state === 'interrupted'
	return {
		sessionId: `${THREAD_ONLY_PREFIX}${entry.name}`,
		status:
			view.state === 'done'
				? 'completed'
				: view.state === 'failed'
					? 'failed'
					: view.state === 'stopped'
						? 'cancelled'
						: view.state === 'queued'
							? 'queued'
							: 'running',
		description: entry.title,
		startedAt: entry.startedAt,
		...(ended || held ? { completedAt: entry.updatedAt } : {}),
		...(view.note !== undefined
			? { latestActivity: view.note }
			: entry.result !== undefined && ended
				? { latestActivity: entry.result.slice(0, 240) }
				: {}),
		tokens: entry.usage.tokens,
		threadFields: threadRowFields(entry, view),
	}
}

export function threadRowFields(entry: ThreadEntry, view: ThreadView): ThreadRowFields {
	const newest = entry.copies?.at(-1)
	const limited =
		view.state === 'waiting-limit' || (view.state === 'queued' && entry.waitReason === 'limit')
	// A thread whose checkout of its own is closed takes a message too: it starts afresh in a new one.
	const takesMessages =
		view.state === 'working' ||
		view.state === 'needs-you' ||
		view.state === 'done' ||
		view.state === 'interrupted' ||
		(view.state === 'paused' && entry.launched === true)
	return {
		thread: true,
		threadName: entry.name,
		takesMessages,
		...(view.state === 'needs-you' ? { needsYou: true } : {}),
		...(view.note !== undefined ? { ask: view.note } : {}),
		// An interrupted thread waits for the same Resume a held one does.
		paused: view.state === 'paused' || view.state === 'interrupted',
		...(limited ? { waitingForLimit: true } : {}),
		...(view.state === 'interrupted' ? { interrupted: true } : {}),
		...(limited && entry.resumeAt !== undefined ? { resumesAt: entry.resumeAt } : {}),
		...(entry.worktree ? { worktree: 'its own worktree' } : {}),
		// A copy that changed nothing is removed with its branch: only one still there is named.
		...(newest && existsSync(newest.path) ? { branch: newest.branch } : {}),
		paths: entry.paths.filter((path) => path !== ''),
		...(entry.effort !== undefined ? { effort: entry.effort } : {}),
		costUsd: entry.usage.costUsd,
	}
}
