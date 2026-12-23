/**
 * Which run of Namzu has a thread in hand. Two terminals, or a terminal and the app, can have the
 * same folder open and read the same saved threads; a thread one of them is working, or will start
 * when a wait is over, is left alone by the others.
 *
 * The run writes its process id and keeps the time beside it fresh. A dead process id ends the hold
 * at once; a time nobody refreshes ends it after a few minutes, which covers a process id that the
 * system has since given to something else.
 */

import { pidAlive } from '../extensions/proc-start.js'

export interface ThreadOwner {
	readonly pid: number
	/** When the run last said it still has the thread. */
	readonly seenAt: number
}

/** How often a run says it again. */
export const OWNER_REFRESH_MS = 30_000
/** Unsaid for this long, the hold has lapsed. */
export const OWNER_LAPSES_MS = 5 * 60_000

export function thisRun(now: number = Date.now()): ThreadOwner {
	return { pid: process.pid, seenAt: now }
}

/** Whether another run that is still alive has it. */
export function ownedElsewhere(owner: ThreadOwner, now: number = Date.now()): boolean {
	return owner.pid !== process.pid && now - owner.seenAt < OWNER_LAPSES_MS && pidAlive(owner.pid)
}

export const IN_ANOTHER_RUN = 'In another Namzu open in this folder'
