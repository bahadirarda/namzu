/**
 * A reply that did not finish: the program closed, was killed or crashed before the reply ended, or
 * the service failed and the reply paused.
 *
 * Opening such a conversation says so in one line and offers to go on. Nothing runs by itself: the
 * reply may be old, and going on may run tools.
 *
 * A reply whose process is gone goes on as a new one that reads the whole conversation. Its last
 * saved step lacks what came after it (calls that were made, what the person added), and resuming
 * from there would take that out of the conversation for good.
 */

import {
	type SessionId,
	type SessionRecord,
	isLeaseLive,
	parseTurnHolder,
	readSessionLease,
} from '@namzu/sdk'
import { conversationFactsOf } from '../integrations/sessions/conversation-facts.js'
import { type CliSessions, readConversationRecords } from '../integrations/sessions/store.js'
import { activeRunOf } from '../schedule/park.js'
import { conversationInUseSentence, minutesUntilFree } from './conversation-in-use.js'
import { primaryKeyLabel } from './keymap.js'

const UNFINISHED_REPLY_LINE =
	'The last reply did not finish. Press Enter, or type /resume, to go on from where it stopped.'
const UNSAVED_REPLY_LINE =
	'The last reply did not finish, and nothing of it was saved. Send a message to go on.'
/** With something in the box, Enter is the box's: say what each way does. */
const lineBesideDraft = (): string =>
	`The last reply did not finish. Sending what is in the box starts a new reply. To go on with the last one first, set the box aside with ${primaryKeyLabel('chat:stash')}, then press Enter.`

/**
 * What the model is told, after the conversation as it was saved, when a reply whose process is
 * gone is continued. A call with no recorded result already reads as "outcome unknown" there.
 */
export const CUT_REPLY_CONTINUATION =
	'Your last reply was cut off before it finished: the program was closed or stopped. Continue it from where it stopped. A tool call with no known outcome may have run: check what it did before making it again, unless it only reads.'

export interface UnfinishedReply {
	readonly line: string
	/** The turn Enter continues; absent when there is nothing of it to go on with. */
	readonly turnId?: string
}

/**
 * What to say about an opened conversation whose last reply did not finish, or `undefined` when
 * there is nothing to say: the reply ended, something still runs it, or it waits for an answer or
 * for a scheduled run, which keep their own way on.
 */
export async function unfinishedReply(
	sessions: CliSessions,
	sessionId: SessionId,
	journal?: readonly SessionRecord[],
	holdsDraft?: boolean,
): Promise<UnfinishedReply | undefined> {
	const records =
		journal ?? (await readConversationRecords(sessions, sessionId, 'tolerant'))?.records
	const facts = records && conversationFactsOf(sessionId, records)
	const active = facts?.activeTurn
	if (!records || !facts || !active) return undefined
	if (facts.pendingDecisions(active.turnId).size > 0) return undefined
	if (active.paused) {
		// Only a pause the service caused: a tool waiting for the person is not a cut reply.
		const pause = facts.latestPause(active.turnId)
		if (!pause?.providerError || pause.handoff) return undefined
	}
	const lease = await leaseOf(sessions, sessionId)
	if (lease && isLeaseLive(lease, Date.now())) {
		// A holder for another tail is a short whole-conversation operation, not this reply.
		const holder = parseTurnHolder(lease.holder)
		if (!holder || holder.turnId === active.turnId) return undefined
	}
	if (activeRunOf(sessions.root, sessionId)) return undefined
	if (!records.some((record) => record.type === 'message' && record.turnId === active.turnId))
		return { line: UNSAVED_REPLY_LINE }
	return {
		line: holdsDraft ? lineBesideDraft() : UNFINISHED_REPLY_LINE,
		turnId: active.turnId,
	}
}

/** The sentence that says another window has this conversation now, or `undefined` when none has. */
export async function heldElsewhere(
	sessions: CliSessions,
	sessionId: SessionId,
): Promise<string | undefined> {
	const minutes = minutesUntilFree(await leaseOf(sessions, sessionId), Date.now())
	return minutes === undefined ? undefined : conversationInUseSentence(minutes)
}

function leaseOf(sessions: CliSessions, sessionId: SessionId) {
	return readSessionLease(sessions.paths.sessionDir({ sessionId })).catch(() => null)
}
