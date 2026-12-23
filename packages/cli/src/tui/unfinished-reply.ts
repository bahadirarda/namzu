/**
 * A reply that was cut: the program closed, was killed or crashed before the reply ended.
 *
 * Opening such a conversation says so in one line and offers to go on from the last saved step.
 * Nothing runs by itself: the reply may be old, and going on may run tools.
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
import { terminalDisplayText } from './terminal-display.js'

const UNFINISHED_REPLY_LINE =
	'The last reply did not finish. Press Enter, or type /resume, to go on from its last saved step.'
const UNSAVED_REPLY_LINE =
	'The last reply did not finish, and none of its steps was saved. Your message is kept: anything you send goes on from it.'
/** For a cut turn that holds no message of the person's to speak of. */
const UNSAVED_TURN_LINE =
	'The last reply did not finish, and none of its steps was saved. Send a message to go on.'

export interface UnfinishedReply {
	readonly line: string
	/** The turn Enter continues; absent when there is no saved step to go on from. */
	readonly turnId?: string
}

/**
 * What to say about an opened conversation whose last reply was cut, or `undefined` when there is
 * nothing to say: the reply ended, something still runs it, or it waits for an answer or for a
 * scheduled run, which keep their own way on.
 */
export async function unfinishedReply(
	sessions: CliSessions,
	sessionId: SessionId,
	journal?: readonly SessionRecord[],
): Promise<UnfinishedReply | undefined> {
	const records = journal ?? (await recordsOf(sessions, sessionId))
	const facts = records && conversationFactsOf(sessionId, records)
	const active = facts?.activeTurn
	if (!records || !facts || !active) return undefined
	if (facts.pendingDecisions(active.turnId).size > 0) return undefined
	if (active.paused) {
		// Only a pause the service caused: a tool waiting for the person is not a cut reply.
		const pause = facts.latestPause(active.turnId)
		if (!pause?.providerError || pause.handoff) return undefined
	}
	const lease = await readSessionLease(sessions.paths.sessionDir({ sessionId })).catch(() => null)
	if (lease && isLeaseLive(lease, Date.now())) {
		// A holder for another tail is a short whole-conversation operation, not this reply.
		const holder = parseTurnHolder(lease.holder)
		if (!holder || holder.turnId === active.turnId) return undefined
	}
	if (activeRunOf(sessions.root, sessionId)) return undefined
	if (savedStep(records, active.turnId) !== undefined)
		return { line: UNFINISHED_REPLY_LINE, turnId: active.turnId }
	return { line: hasOwnMessage(records, active.turnId) ? UNSAVED_REPLY_LINE : UNSAVED_TURN_LINE }
}

/** Whether the turn holds a message the person sent, not only what the runtime added. */
function hasOwnMessage(records: readonly SessionRecord[], turnId: string): boolean {
	return records.some(
		(record) =>
			record.type === 'message' &&
			record.turnId === turnId &&
			record.role === 'user' &&
			(record.content as { source?: unknown }).source === undefined,
	)
}

export interface CutStep {
	/** Whether a step was saved for the reply to go on from. */
	readonly saved: boolean
	/** Told to the model with the continued reply: the calls made after the saved step. */
	readonly note?: string
}

/**
 * What continuing `turnId` leaves out. The continued reply reads the conversation as it was at the
 * last saved step, so a tool that ran after it is not there, and the model would ask for it again
 * without knowing. `undefined` when the conversation cannot be read.
 */
export async function cutStep(
	sessions: CliSessions,
	sessionId: SessionId,
	turnId: string,
): Promise<CutStep | undefined> {
	const records = await recordsOf(sessions, sessionId)
	if (!records) return undefined
	const through = savedStep(records, turnId)
	if (through === undefined) return { saved: false }
	const note = callsAfter(records, turnId, through)
	return note ? { saved: true, note } : { saved: true }
}

async function recordsOf(
	sessions: CliSessions,
	sessionId: SessionId,
): Promise<readonly SessionRecord[] | undefined> {
	return (await readConversationRecords(sessions, sessionId, 'tolerant'))?.records
}

/** How far into the log the turn's newest checkpoint reaches; `undefined` when it has none. */
function savedStep(records: readonly SessionRecord[], turnId: string): number | undefined {
	const checkpoints = new Map<string, number>()
	for (const record of records) {
		if (record.type === 'checkpoint_written' && record.turnId === turnId)
			checkpoints.set(record.checkpointId, record.throughSeq)
		else if (record.type === 'checkpoint_pruned')
			for (const id of record.checkpointIds) checkpoints.delete(id)
	}
	return checkpoints.size === 0 ? undefined : Math.max(...checkpoints.values())
}

const CALL_INPUT_MAX = 300

/** The model's own tool calls started after `through`, and whether each was seen to finish. */
function callsAfter(
	records: readonly SessionRecord[],
	turnId: string,
	through: number,
): string | undefined {
	const started = new Map<string, { name: string; input: string }>()
	const finished = new Set<string>()
	for (const record of records) {
		if (record.seq <= through || !('turnId' in record) || record.turnId !== turnId) continue
		if (record.type === 'tool_executing' && !record.via) {
			const input = terminalDisplayText(JSON.stringify(record.input) ?? '')
			started.set(record.toolUseId, {
				name: record.toolName,
				input: input.length > CALL_INPUT_MAX ? `${input.slice(0, CALL_INPUT_MAX)}…` : input,
			})
		} else if (record.type === 'tool_completed') finished.add(record.toolUseId)
	}
	if (started.size === 0) return undefined
	return [
		'This reply was cut off and is being continued from its last saved step. The tool calls below were made after that step, so they are not in the history above:',
		...[...started].map(
			([id, call]) =>
				`- ${call.name} ${call.input}: ${finished.has(id) ? 'finished' : 'started, and whether it finished is unknown'}`,
		),
		'Do not make one of these calls again before checking what it already did, unless it only reads.',
	].join('\n')
}
