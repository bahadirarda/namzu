import type { ThreadState } from '../shared/projection.js'
import type { TranscriptTurn } from './transcript-layout.js'

/** What every turn takes at least: its message, a line of reply and the room around them. */
const turnHeight = 80
/** A line of words, and how many characters one holds at its widest. */
const lineHeight = 18
const lineLength = 120
/** A long message of the person's is drawn cut, so it counts for no more than this. */
const promptLines = 5
/** Holding back fewer turns than this saves nothing worth a second drawing. */
const worthHolding = 4

/**
 * About how tall a turn is drawn, and no taller than it is: only the person's messages and the
 * reply at the end of each part are counted, since what was written on the way may be folded away.
 */
function leastHeight(thread: ThreadState, turn: TranscriptTurn): number {
	let lines = 0
	const count = (index: number, most = Number.POSITIVE_INFINITY) => {
		const length = thread.messages[index]?.text.length ?? 0
		lines += Math.min(most, Math.ceil(length / lineLength))
	}
	for (const segment of turn.segments) {
		for (const entry of segment.user) if (entry.kind === 'message') count(entry.index, promptLines)
		const reply = [...segment.answer].reverse().find((entry) => entry.kind === 'message')
		if (reply?.kind === 'message') count(reply.index)
	}
	return turnHeight + lines * lineHeight
}

/** The turn that holds a message, or -1. */
function turnOfMessage(thread: ThreadState, turns: TranscriptTurn[], id: string): number {
	return turns.findIndex((turn) =>
		turn.segments.some((segment) =>
			[...segment.user, ...segment.answer].some(
				(entry) => entry.kind === 'message' && thread.messages[entry.index]?.messageId === id,
			),
		),
	)
}

/**
 * How many turns at the start of a conversation can wait until its end is on screen: everything
 * above about two views from the end, and above the turn before the one that holds `from`, where
 * the reader is to be put. Zero when the whole of it is to be drawn at once, which it is when
 * `from` is not among these turns: it has to be looked for among all of them.
 */
export function turnsHeldBack(
	thread: ThreadState,
	turns: TranscriptTurn[],
	viewHeight: number,
	from?: string,
): number {
	let start = turns.length
	let filled = 0
	// Never fewer than two: the last turn's own height is what is least known.
	while (start > 0 && (filled < viewHeight * 2 || turns.length - start < 2)) {
		const turn = turns[--start]
		if (turn) filled += leastHeight(thread, turn)
	}
	if (from !== undefined) {
		const at = turnOfMessage(thread, turns, from)
		if (at < 0) return 0
		start = Math.min(start, Math.max(0, at - 1))
	}
	return start < worthHolding ? 0 : start
}

/** How long the window may be held for one piece of the earlier turns, in milliseconds. */
const pieceMs = 40
/** How many turns the first piece holds: what one costs here is not known yet. */
export const firstPiece = 2

/**
 * How many of the earlier turns join next, after a piece of `count` held the window for `took`: as
 * many as fit, at least one, and never more than twice as many at once, since turns differ.
 */
export function nextPiece(count: number, took: number): number {
	if (took <= 0) return count * 2
	return Math.max(1, Math.min(count * 2, Math.floor((count * pieceMs) / took)))
}

/** The conversations whose earlier turns are still to come, and what draws all of them at once. */
const waiting = new Map<Element, () => void>()

/** Says that `transcript` still holds turns back; the returned function says it no longer does. */
export function holdsTurnsBack(transcript: Element, drawAll: () => void): () => void {
	waiting.set(transcript, drawAll)
	return () => {
		if (waiting.get(transcript) === drawAll) waiting.delete(transcript)
	}
}

/** Whether a conversation inside `view` still holds turns back. */
export function turnsAreHeldBack(view: Element): boolean {
	for (const transcript of waiting.keys()) if (view.contains(transcript)) return true
	return false
}

/** Draws every turn of the conversation inside `view` now: something is about to look for one. */
export function drawEveryTurn(view: Element | null): void {
	for (const [transcript, drawAll] of [...waiting]) if (view?.contains(transcript)) drawAll()
}
