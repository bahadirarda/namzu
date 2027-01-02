import { useCallback, useEffect, useRef, useState } from 'react'
import { rebase } from '../shared/event-order.js'
import { type ThreadState, applyEvent, emptyThread, restoreMessages } from '../shared/projection.js'
import type { DesktopApi, DesktopEvent } from '../shared/protocol.js'
import type { EarlierMessagesState } from './earlier-messages.js'
import { onceDrawn } from './once-drawn.js'
import { sameData } from './use-kept-data.js'

type History = Awaited<ReturnType<DesktopApi['openConversation']>>

/** A conversation as main answered with it, and as what was told of it since has left it. */
export function threadOf(history: History, since: readonly DesktopEvent[] = []): ThreadState {
	const answered: ThreadState = {
		...emptyThread(),
		...history.thread,
		messages: history.messages,
		partial: history.partial,
	}
	return history.thread
		? rebase(answered, undefined, [...since])
		: since.reduce(applyEvent, restoreMessages(answered, history.messages))
}

/**
 * The answer an opening ended with takes the place of what was drawn before it, whatever it holds.
 * Where the two say the same, the one on screen stays, so that nothing of it is drawn again.
 */
export function inPlaceOf(drawn: ThreadState | undefined, answer: ThreadState): ThreadState {
	if (!drawn) return answer
	if (sameData(drawn, answer)) return drawn
	return Object.fromEntries(
		Object.entries(answer).map(([part, value]) => [part, kept(drawn[part as Part], value)]),
	) as unknown as ThreadState
}

type Part = keyof ThreadState

/** What is on screen of this part where the answer says the same, entry by entry. */
function kept(drawn: unknown, answer: unknown): unknown {
	if (sameData(drawn, answer)) return drawn
	if (Array.isArray(drawn) && Array.isArray(answer))
		return answer.map((entry, index) => (sameData(drawn[index], entry) ? drawn[index] : entry))
	if (!plain(drawn) || !plain(answer)) return answer
	return Object.fromEntries(
		Object.entries(answer).map(([key, entry]) => [
			key,
			sameData(drawn[key], entry) ? drawn[key] : entry,
		]),
	)
}

const plain = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)

/** Its pages before are read once it is opened. */
export const NOTHING_EARLIER: EarlierMessagesState = {
	pages: [],
	remaining: 0,
	loading: false,
	load: async () => false,
	clipped: () => [],
	showWhole: async () => {},
	readWhole: async () => '',
	forget: () => {},
	cut: () => {},
}

/** What main already told of the conversation a start brings back, drawn until it is opened. */
export interface EarlyConversation {
	sessionId: string
	thread: ThreadState
}

/**
 * Keeps that conversation apart from the ones the pane holds: it is a picture, and nothing asks it
 * what a conversation has in it. It takes the place of the stored words once the box a start draws
 * (`box`) has been on screen, so neither waits for it.
 */
export function useEarlyConversation(
	box: string,
	/** Called right before it is drawn. */
	about: (early: EarlyConversation) => void,
): [EarlyConversation | undefined, (early: EarlyConversation | undefined) => void] {
	const [shown, setShown] = useState<EarlyConversation>()
	const told = useRef<EarlyConversation>(undefined)
	const boxDrawn = useRef(false)
	const before = useRef(about)
	before.current = about
	const drawn = useRef<string>(undefined)
	const show = useCallback(() => {
		// Only once: whoever scrolls in it meanwhile keeps that place.
		if (told.current && drawn.current !== told.current.sessionId) before.current(told.current)
		drawn.current = told.current?.sessionId
		setShown(told.current)
	}, [])
	const tell = useCallback(
		(early: EarlyConversation | undefined) => {
			const was = told.current
			// Told again by the engine's answer: where that says the same, what is drawn stays.
			const same =
				was?.sessionId === early?.sessionId &&
				early &&
				inPlaceOf(was?.thread, early.thread) === was?.thread
			told.current = same ? was : early
			if (boxDrawn.current || !early) show()
		},
		[show],
	)
	useEffect(() => {
		if (!box) return
		const off = onceDrawn(() => {
			boxDrawn.current = true
			if (told.current) show()
		})
		return () => {
			boxDrawn.current = false
			off()
		}
	}, [box, show])
	return [box && shown?.sessionId === box ? shown : undefined, tell]
}
