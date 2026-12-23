/**
 * A conversation whose reply belongs to another window.
 *
 * A turn holds its conversation under a lease that names the process running
 * it. A message sent from here meanwhile is refused as "a reply is still
 * running", and the advice that fits a reply of this window (stop it with Esc)
 * does nothing, because the reply is not this window's. A holder of this machine
 * whose process is gone holds nothing; one that cannot be checked from here (a
 * container, another machine) lapses on its own after a few minutes.
 */

import { type SessionLease, currentPlace, isLeaseLive, parseTurnHolder } from '@namzu/sdk'

/**
 * Whether a turn's lease holder (`namzu:<pid>:<turn>@<place>`) names this very process: the same
 * process id, and, when the holder says where it was issued, the same place. A holder with no
 * place (an older version) is read by its process id alone, as it always was.
 */
function isOwnHolder(holder: string, ownProcess: number, place: string): boolean {
	const parsed = parseTurnHolder(holder)
	if (!parsed || parsed.pid !== ownProcess) return false
	return parsed.place === undefined || parsed.place === place
}

/**
 * Whole minutes (at least one, rounded up) until the lease of another process
 * lapses, or `undefined` when nothing holds it or this process does.
 */
export function minutesUntilFree(
	lease: Pick<SessionLease, 'holder' | 'expiresAt'> | null | undefined,
	now: number,
	ownProcess: number = process.pid,
	place: string = currentPlace(),
): number | undefined {
	if (!lease || !isLeaseLive(lease, now)) return undefined
	if (isOwnHolder(lease.holder, ownProcess, place)) return undefined
	return Math.max(1, Math.ceil((lease.expiresAt - now) / 60_000))
}

/** What the person is told: where the reply is, and when the conversation is theirs again. */
export function conversationInUseSentence(minutes: number): string {
	return `This conversation is in use by another window. It is available again in about ${
		minutes === 1 ? '1 minute' : `${minutes} minutes`
	}.`
}
