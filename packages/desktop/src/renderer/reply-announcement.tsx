import { useEffect, useRef, useState } from 'react'
import { type ThreadState, threadPhase } from '../shared/projection.js'
import { transcriptOutcome } from './transcript-layout.js'

type ReplyState = 'idle' | 'working' | 'waiting'

function replyState(thread: ThreadState): ReplyState {
	const phase = threadPhase(thread)
	return phase === 'idle' || phase === 'waiting' ? phase : 'working'
}

/** How the reply of one turn ended, in one sentence. Nothing is said that the record does not. */
export function replyEndSentence(thread: ThreadState, turn: number): string {
	const ended = thread.turns[turn]
	const latest = turn === thread.turn
	const reason = ended?.reason ?? ended?.stopReason ?? (latest ? thread.stopReason : undefined)
	if (reason === 'error' || (!reason && (ended?.error || (latest && thread.error))))
		return 'The reply stopped with an error.'
	if (reason === 'interrupted' || reason === 'abandoned') return 'The reply was interrupted.'
	if (reason === 'refused' || reason === 'refusal') return 'The reply was declined.'
	switch (transcriptOutcome(reason)) {
		case 'completed':
			return 'Namzu finished replying.'
		case 'stopped':
			return 'The reply was stopped.'
		case 'paused':
			return latest && thread.handoff ? 'Namzu paused and is waiting for you.' : 'The reply paused.'
		case 'incomplete':
			return 'The reply ended before it was complete.'
		default:
			return 'The reply ended.'
	}
}

/**
 * Says once, to a screen reader, that the reply watched here ended or now waits for the person.
 * Only a change seen while the conversation is open is said: opening saved history says nothing.
 */
export function ReplyAnnouncement({ thread }: { thread: ThreadState }) {
	const [said, setSaid] = useState('')
	const state = replyState(thread)
	const before = useRef({ state, turn: thread.turn })
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a change of state or turn is news.
	useEffect(() => {
		const was = before.current
		before.current = { state, turn: thread.turn }
		if (was.state === state && was.turn === thread.turn) return
		// A reply that ended, whether or not the next one has already begun.
		if (was.state !== 'idle' && (state === 'idle' || was.turn !== thread.turn))
			setSaid(replyEndSentence(thread, was.turn))
		else if (state === 'waiting') setSaid('Namzu is waiting for your answer.')
		// Cleared while the reply runs, so the same sentence is heard again next time.
		else setSaid('')
	}, [state, thread.turn])
	return (
		<output className="transcript-visually-hidden" aria-live="polite" data-reply-announcement="">
			{said}
		</output>
	)
}
