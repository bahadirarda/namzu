/**
 * A project's threads that are at work, read from the engine's answer to
 * `namzu/project/threads/list`: one name each, which another thread taking its place does not have,
 * so their number is how many are at work. "At work" means that closing the engine would cut
 * something short: a thread that works or waits for an answer, one that waits to start, and one that
 * continues by itself when a usage limit lifts. A held thread (paused, cut off, stopped on a limit
 * with no known end) loses nothing when the engine closes, and neither does one queued behind a held
 * thread.
 */
export function threadsAtWorkNames(answer: unknown): string[] {
	const threads = (answer as { threads?: unknown } | null | undefined)?.threads
	if (!Array.isArray(threads)) return []
	const rows = threads.filter(
		(
			row,
		): row is {
			name?: unknown
			state?: unknown
			after?: unknown
			waitingOn?: unknown
			continuesAt?: unknown
			startedAt?: unknown
		} => !!row && typeof row === 'object',
	)
	const held = new Set<unknown>()
	for (const row of rows)
		if (
			row.state === 'paused' ||
			row.state === 'interrupted' ||
			(row.state === 'waiting-limit' && typeof row.continuesAt !== 'number')
		)
			held.add(row.name)
	// It waits for the threads it named, and for those that hold the files it will change.
	const behindHeld = (row: { after?: unknown; waitingOn?: unknown }) =>
		[row.after, row.waitingOn].some(
			(names) => Array.isArray(names) && names.some((name) => held.has(name)),
		)
	// A chain of waits ends at the same held thread.
	for (let grew = true; grew; ) {
		grew = false
		for (const row of rows)
			if (row.state === 'queued' && !held.has(row.name) && behindHeld(row)) {
				held.add(row.name)
				grew = true
			}
	}
	return rows
		.filter(
			(row) =>
				!held.has(row.name) &&
				(row.state === 'working' ||
					row.state === 'needs-you' ||
					row.state === 'queued' ||
					row.state === 'waiting-limit'),
		)
		.map((row) => `${String(row.name)}:${String(row.startedAt)}`)
}

/** The id the engine gives a thread that has no conversation in its process (`thread:<name>`). */
export const THREAD_ONLY_PREFIX = 'thread:'

/**
 * How many of a project's threads are working this moment. A thread that waits (to start, on a
 * limit, for an answer) is not: the chat does not hold the report of finished work for it.
 */
export function countThreadsWorking(answer: unknown): number {
	const threads = (answer as { threads?: unknown } | null | undefined)?.threads
	if (!Array.isArray(threads)) return 0
	return threads.filter((row) => (row as { state?: unknown } | null)?.state === 'working').length
}

/** "A thread is still working", "3 threads are still working". */
export function threadsStillWorking(count: number): string {
	return count === 1 ? 'A thread is still working' : `${count} threads are still working`
}
