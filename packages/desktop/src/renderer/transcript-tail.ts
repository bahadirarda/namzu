import type { ThreadState } from '../shared/projection.js'
import type { TranscriptTurn } from './transcript-layout.js'

/** What every turn takes at least: its message, a line of reply and the room around them. */
const turnHeight = 80
/** A line of words, and how many characters one holds at its widest. */
const lineHeight = 18
const lineLength = 120
/** A long message of the person's is drawn cut, so it counts for no more than this. */
const promptLines = 5
/** A block of code may be drawn cut, so it counts for no more than this. */
const codeLines = 10
/** A line that is drawn as one of its own, and not run together with the line before it. */
const ownLine = /^\s*(?:[-*+]\s|\d{1,9}[.)]\s|#{1,6}\s|\|(?!\s*:?-))/u
/** Holding back fewer turns than this saves nothing worth a second drawing. */
const worthHolding = 4

/** About how many lines a reply takes, and no more than it takes: what is not sure is not counted. */
function linesOf(text: string): number {
	let lines = 0
	/** Characters of the paragraph, or the lines of code, that are being counted. */
	let run = 0
	let code: string | undefined
	const end = () => {
		lines += Math.ceil(run / lineLength)
		run = 0
	}
	for (const line of text.split('\n')) {
		const fence = /^\s*(`{3,}|~{3,})/u.exec(line)?.[1]
		if (code !== undefined) {
			if (fence?.startsWith(code)) {
				lines += Math.min(run, codeLines)
				run = 0
				code = undefined
			} else run++
			continue
		}
		if (fence || !line.trim() || ownLine.test(line)) end()
		if (fence) code = fence
		else run += line.trim().length
	}
	if (code !== undefined) run = Math.min(run, codeLines) * lineLength
	end()
	return lines
}

/**
 * About how tall a turn is drawn, and no taller than it is: only the person's messages and the
 * reply at the end of each part are counted, since what was written on the way may be folded away.
 */
function leastHeight(thread: ThreadState, turn: TranscriptTurn): number {
	let lines = 0
	for (const segment of turn.segments) {
		for (const entry of segment.user)
			if (entry.kind === 'message') {
				const length = thread.messages[entry.index]?.text.length ?? 0
				lines += Math.min(promptLines, Math.ceil(length / lineLength))
			}
		const reply = [...segment.answer].reverse().find((entry) => entry.kind === 'message')
		if (reply?.kind === 'message') lines += linesOf(thread.messages[reply.index]?.text ?? '')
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

/** What a conversation whose earlier turns are still to come can be told. */
interface Joining {
	/** Draws all of them at once. */
	drawAll: () => void
	/** Lets them wait; the returned function goes on with them. */
	pause?: () => () => void
}
const waiting = new Map<Element, Joining>()

/** Says that `transcript` still holds turns back; the returned function says it no longer does. */
export function holdsTurnsBack(
	transcript: Element,
	drawAll: () => void,
	pause?: Joining['pause'],
): () => void {
	const joining = { drawAll, pause }
	waiting.set(transcript, joining)
	return () => {
		if (waiting.get(transcript) === joining) waiting.delete(transcript)
	}
}

/**
 * Another conversation was pressed: the earlier turns of the one inside `view` would only hold the
 * window while that opens. The returned function goes on with them where it is still on screen.
 */
export function pauseTurns(view: Element | null): () => void {
	const resumes = [...waiting].flatMap(([transcript, { pause }]) =>
		pause && view?.contains(transcript) ? [pause()] : [],
	)
	return () => {
		for (const resume of resumes) resume()
	}
}

/** Whether a conversation inside `view` still holds turns back. */
export function turnsAreHeldBack(view: Element): boolean {
	for (const transcript of waiting.keys()) if (view.contains(transcript)) return true
	return false
}

/** Draws every turn of the conversation inside `view` now: something is about to look for one. */
export function drawEveryTurn(view: Element | null): void {
	for (const [transcript, { drawAll }] of [...waiting]) if (view?.contains(transcript)) drawAll()
}
