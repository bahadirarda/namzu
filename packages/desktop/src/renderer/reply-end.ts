import type { ThreadState, TimelineEntry } from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'
import { isToolLoadEntry } from './plan-row.js'
import { transcriptOutcome } from './transcript-layout.js'

/**
 * Whether nothing of a reply came in this turn after the entry at `after`: no words, no file and no
 * step. A thought alone is not an answer, nor is the engine's own loading of its tools.
 */
export function nothingAnswered(thread: ThreadState, turn: number, after = -1): boolean {
	return !thread.timeline.some((entry, at) => {
		if (at <= after || entry.turn !== turn) return false
		if (entry.kind === 'tool') return !isToolLoadEntry(thread, entry)
		if (entry.kind !== 'message') return false
		const message = thread.messages[entry.index]
		return (
			message?.role === 'assistant' && Boolean(message.text.trim() || message.attachments?.length)
		)
	})
}

/**
 * Whether a message of the person's keeps its actions in view: its reply failed before anything
 * answered it, or it is files alone and was stopped so. A message that was never sent has a row of
 * its own.
 */
export function promptRowRests(
	thread: ThreadState,
	entry: Extract<TimelineEntry, { kind: 'message' }>,
	message: ChatMessage,
): boolean {
	const { turn } = entry
	if (message.unsent || message.sending) return false
	if (thread.running && thread.stopReason === undefined && turn === thread.turn) return false
	// A correction sent while the reply ran is answered only by what came after it.
	const at = thread.timeline.findIndex(
		(other) => other.kind === 'message' && other.index === entry.index,
	)
	if (!nothingAnswered(thread, turn, at)) return false
	const state = thread.turns[turn]
	const outcome = transcriptOutcome(state?.reason ?? state?.stopReason)
	// A stop is not a failure, also where an error is on record beside it.
	if (outcome === 'stopped') return !message.text.trim() && Boolean(message.attachments?.length)
	// A pause the person was asked for is none either; one a failure made is.
	if (outcome === 'paused') return Boolean(state?.error || state?.failure)
	return Boolean(state?.error || state?.stopReason === 'error')
}

/**
 * The message whose reply the person stopped before anything answered it: the one an Edit beside
 * "Stopped." puts back in the box. None once a reply had started, and none for a stop the closing
 * of the window made.
 */
export function stoppedPrompt(
	thread: ThreadState,
	closedWhileRunning = false,
): ChatMessage | undefined {
	if (closedWhileRunning || (thread.running && thread.stopReason === undefined)) return undefined
	if (thread.messages.at(-1)?.sending) return undefined
	const { turn } = thread
	if (transcriptOutcome(thread.turns[turn]?.reason ?? thread.stopReason) !== 'stopped')
		return undefined
	// Also for a correction: a message sent into a reply that had started cannot be edited.
	if (!nothingAnswered(thread, turn)) return undefined
	for (let at = thread.timeline.length - 1; at >= 0; at--) {
		const entry = thread.timeline[at]
		if (entry?.turn !== turn || entry.kind !== 'message') continue
		const message = thread.messages[entry.index]
		if (message?.role !== 'user') continue
		return message.unsent || !message.text.trim() ? undefined : message
	}
	return undefined
}
