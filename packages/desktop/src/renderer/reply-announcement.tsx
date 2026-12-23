import { useEffect, useRef, useState } from 'react'
import { type ThreadState, threadPhase } from '../shared/projection.js'
import { transcriptOutcome } from './transcript-layout.js'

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
			return `${name} finished replying.`
		case 'stopped':
			return 'The reply was stopped.'
		case 'paused':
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
		<output className="transcript-visually-hidden" aria-live="polite" data-reply-announcement="">
			{said}
		</output>
	)
}
