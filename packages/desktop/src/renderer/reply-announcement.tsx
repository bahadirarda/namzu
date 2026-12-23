import { useEffect, useRef, useState } from 'react'
import { type ThreadState, threadPhase } from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'
import { transcriptOutcome } from './transcript-layout.js'

/** A reply that finished, by its last words: one that ends on a question waits for the person. */
export function finishedSentence(words: string | undefined, name = 'Namzu'): string {
	// The marks that close a formatted question are not the last thing it says.
	return words && /[?？؟][\s*_~`]*$/.test(words)
		? `${name} finished with a question.`
		: `${name} finished replying.`
}

/** What the reply of `turn` said last; a note on the way is not it. */
function lastWords(thread: ThreadState, turn: number): string | undefined {
	// The turn's own result is the answer, whatever parts were recorded beside it.
	const result = thread.turns[turn]?.result
	if (result?.trim()) return result
	// Newest first.
	const said: ChatMessage[] = []
	for (let at = thread.timeline.length - 1; at >= 0; at -= 1) {
		const entry = thread.timeline[at]
		if (!entry || entry.turn < turn) break
		if (entry.turn !== turn || entry.kind !== 'message') continue
		const message = thread.messages[entry.index]
		if (message?.role === 'assistant' && message.phase !== 'commentary' && message.text.trim())
			said.push(message)
	}
	// A reply that has a final answer shows that, not the draft beside it.
	return said.find(
		(message) =>
			message.phase === 'final_answer' ||
			!message.messageId ||
			!said.some(
				(other) => other.phase === 'final_answer' && other.messageId === message.messageId,
			),
	)?.text
}

/** How the reply of one turn ended, in one sentence. Nothing is said that the record does not. */
export function replyEndSentence(thread: ThreadState, turn: number, name = 'Namzu'): string {
	const ended = thread.turns[turn]
	const latest = turn === thread.turn
	const stop = ended?.stopReason ?? (latest ? thread.stopReason : undefined)
	const reason = ended?.reason ?? stop
	if (reason === 'interrupted' || reason === 'abandoned') return 'The reply was interrupted.'
	if (reason === 'refused' || reason === 'refusal') return 'The reply was declined.'
	const outcome = transcriptOutcome(reason)
	// A timeout or a lost connection has a name of its own; the stop reason beside it says it failed.
	const failed =
		stop === 'error' ||
		reason === 'error' ||
		(!reason && Boolean(ended?.error || (latest && thread.error)))
	if (failed && outcome !== 'stopped' && outcome !== 'paused')
		return 'The reply stopped with an error.'
	switch (outcome) {
		case 'completed':
			return finishedSentence(lastWords(thread, turn), name)
		case 'stopped':
			return 'The reply was stopped.'
		case 'paused':
			// A pause with a failure on record is not a handoff; its own alert says the cause.
			if (ended?.error || ended?.failure) return 'The reply paused after an error.'
			return latest && thread.handoff
				? `${name} paused and is waiting for you.`
				: 'The reply paused.'
		case 'incomplete':
			return 'The reply ended before it was complete.'
		default:
			return 'The reply ended.'
	}
}

/**
 * Says once, to a screen reader, how the reply watched here ended. A wait in the middle of a reply
 * is the live status line's to say. Only a change seen while the conversation is open is said:
 * opening saved history says nothing.
 */
export function ReplyAnnouncement({ thread, name }: { thread: ThreadState; name?: string }) {
	const [said, setSaid] = useState('')
	const running = threadPhase(thread) !== 'idle'
	const before = useRef({ running, turn: thread.turn })
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a change of running or turn is news.
	useEffect(() => {
		const was = before.current
		before.current = { running, turn: thread.turn }
		if (was.running === running && was.turn === thread.turn) return
		// A reply that ended, whether or not the next one has already begun. Cleared while one runs,
		// so the same sentence is heard again next time.
		setSaid(was.running ? replyEndSentence(thread, was.turn, name) : '')
	}, [running, thread.turn])
	return (
		<output className="sr-only" aria-live="polite" data-reply-announcement="">
			{said}
		</output>
	)
}
