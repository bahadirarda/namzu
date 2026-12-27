import type { ToolTranscriptState } from './tool-transcript-presentation.js'

/** What a project chat's thread tool did, as the step line counts it. */
export type ThreadStep = 'start' | 'message' | 'list' | 'read' | 'stop' | 'suggest' | 'other'

const STEPS: Record<string, ThreadStep> = {
	start_thread: 'start',
	message_thread: 'message',
	list_threads: 'list',
	read_thread: 'read',
	stop_thread: 'stop',
	suggest_threads: 'suggest',
}

/**
 * The thread step a tool call is, or undefined for any other tool. The thread tools are named;
 * any other tool whose name ends in `_thread` or `_threads` is a thread step of the generic kind.
 */
export function threadStepOf(title: string | undefined): ThreadStep | undefined {
	const name = title?.trim().toLowerCase()
	if (!name) return undefined
	return STEPS[name] ?? (/^[a-z]+_threads?$/.test(name) ? 'other' : undefined)
}

const ROWS: Record<ThreadStep, [wait: string, run: string, done: string, fail: string]> = {
	start: [
		'Waiting to start a thread',
		'Starting a thread',
		'Started a thread',
		'Couldn’t start a thread',
	],
	message: [
		'Waiting to ask a thread',
		'Asking a thread',
		'Asked a thread',
		'Couldn’t ask a thread',
	],
	list: ['Waiting to list threads', 'Listing threads', 'Listed threads', 'Couldn’t list threads'],
	read: ['Waiting to read a thread', 'Reading a thread', 'Read a thread', 'Couldn’t read a thread'],
	stop: [
		'Waiting to stop a thread',
		'Stopping a thread',
		'Stopped a thread',
		'Couldn’t stop a thread',
	],
	suggest: [
		'Waiting to suggest threads',
		'Suggesting threads',
		'Suggested threads',
		'Couldn’t suggest threads',
	],
	other: [
		'Waiting to use a thread tool',
		'Using a thread tool',
		'Used a thread tool',
		'Couldn’t use a thread tool',
	],
}

/** One row's words: "Started a thread", "Stopping a thread", "Couldn’t read a thread". */
export function threadRowLabel(step: ThreadStep, state: ToolTranscriptState): string {
	const [wait, run, done, fail] = ROWS[step]
	if (state === 'waiting') return wait
	if (state === 'running') return run
	if (state === 'completed') return done
	// Stopped or skipped keeps the words of the attempt; the status beside them says which.
	return state === 'failed' ? fail : run
}

/** A run's sentence part for a count of one step: "started 2 threads", "asked a thread". */
export function threadPhrase(step: ThreadStep, count: number, live: boolean): string {
	const one: Record<ThreadStep, [string, string]> = {
		start: ['started a thread', 'starting a thread'],
		message: ['asked a thread', 'asking a thread'],
		list: ['listed threads', 'listing threads'],
		read: ['read a thread', 'reading a thread'],
		stop: ['stopped a thread', 'stopping a thread'],
		suggest: ['suggested threads', 'suggesting threads'],
		other: ['used a thread tool', 'using a thread tool'],
	}
	const many: Record<ThreadStep, [string, string]> = {
		start: ['started', 'starting'],
		message: ['asked', 'asking'],
		list: ['listed threads', 'listing threads'],
		read: ['read', 'reading'],
		stop: ['stopped', 'stopping'],
		suggest: ['suggested threads', 'suggesting threads'],
		other: ['used', 'using'],
	}
	const at = live ? 1 : 0
	if (count === 1 || step === 'list' || step === 'suggest') return one[step][at]
	return step === 'other'
		? `${many[step][at]} ${count} thread tools`
		: `${many[step][at]} ${count} threads`
}
