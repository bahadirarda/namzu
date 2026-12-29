import { useSyncExternalStore } from 'react'
import { type ThreadState, awaitingRewind, replaceExchange } from '../shared/projection.js'
import type { ForkPrompt } from '../shared/protocol.js'

/**
 * A rewind the person asked for and has not sent: the box holds the message, the conversation is
 * drawn as it will stand, and nothing of it has changed. It lives in the window only, so a restart
 * leaves the words in the box and the conversation whole.
 */
export interface PendingRewind {
	before: ForkPrompt
	/** How many messages the conversation held that reached the engine. */
	standing: number
	/** How often the conversation had been shortened by then. */
	shortenings?: number
	/** Files were restored along with it, so what is said of files changes. */
	filesRestored?: true
	/** The box before and after the rewind put the message in it, and the files it brought. */
	draftBefore: string
	/** The box held a command before, which it holds again if the rewind is taken back. */
	commandBefore?: true
	draftWritten: string
	added: string[]
	/** The message on its way that makes the rewind, and its words. */
	sentId?: string
	sentWords?: string
}

const held = new Map<string, PendingRewind>()
const listeners = new Set<() => void>()

export function pendingRewind(sessionId: string): PendingRewind | undefined {
	return held.get(sessionId)
}

export function setPendingRewind(sessionId: string, value: PendingRewind | undefined): void {
	if (value) held.set(sessionId, value)
	else if (!held.delete(sessionId)) return
	for (const listener of listeners) listener()
}

/** The engine made the rewind `byMessageId` was sent with: nothing waits for it any more. */
export function rewindMade(sessionId: string, byMessageId: string): void {
	const sentId = held.get(sessionId)?.sentId
	if (sentId && byMessageId === `live:${sentId}`) setPendingRewind(sessionId, undefined)
}

/** The rewind the next message from this box makes: none while one already sent is on its way. */
export function rewindToSend(sessionId: string): PendingRewind | undefined {
	const waiting = held.get(sessionId)
	return waiting?.sentId ? undefined : waiting
}

export function usePendingRewind(sessionId: string): PendingRewind | undefined {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		() => held.get(sessionId),
	)
}

export function standingMessages(thread: ThreadState, before = thread.messages.length): number {
	return thread.messages.slice(0, before).filter((message) => !message.unsent).length
}

export function shortenings(thread: ThreadState): number {
	return thread.timeline.filter((entry) => entry.kind === 'shortened' && !entry.failed).length
}

/**
 * What became of a rewind not yet made: it `holds`, it was `made` by its send, its send was
 * `refused` and it waits again, or the conversation `changed` under it.
 */
export function rewindOutcome(
	pending: PendingRewind,
	thread: ThreadState,
): 'holds' | 'made' | 'refused' | 'changed' {
	// Its message waits its turn as one of its own, which rewinds nothing: nor does what is typed.
	if (pending.sentWords !== undefined && thread.queued.includes(pending.sentWords)) return 'changed'
	const sent = pending.sentId && `live:${pending.sentId}`
	const drawn = sent && `rewound:${sent}`
	if (drawn && thread.timeline.some((entry) => entry.kind === 'rewind' && entry.id === drawn))
		return 'made'
	const at = sent ? thread.messages.findIndex((message) => message.messageId === sent) : -1
	if (thread.messages[at]?.unsent) return 'refused'
	// A conversation shortened since can no longer be rewound to that message.
	if (!sent && shortenings(thread) > (pending.shortenings ?? 0)) return 'changed'
	if (
		pending.before.earlier === undefined &&
		!thread.messages.some((message) => message.messageId === pending.before.messageId)
	)
		return sent ? 'made' : 'changed'
	if (standingMessages(thread, at < 0 ? thread.messages.length : at) !== pending.standing)
		return 'changed'
	return thread.running && !sent ? 'changed' : 'holds'
}

/** The conversation as drawn while a rewind waits, or its message is on the way. */
export function rewindView(thread: ThreadState, pending: PendingRewind | undefined): ThreadState {
	if (!pending) return thread
	const { messageId, earlier } = pending.before
	const sent = pending.sentId && `live:${pending.sentId}`
	return sent && thread.messages.some((message) => message.messageId === sent)
		? replaceExchange(thread, messageId, sent, { rewound: true })
		: awaitingRewind(thread, messageId, earlier !== undefined)
}
