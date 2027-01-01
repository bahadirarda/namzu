/** What a new conversation needs from the pane: a greeting, the cursor, and its place made ready. */
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ProjectView } from '../shared/protocol.js'
import { heldKeyboard } from './held-keyboard.js'
import { homeGreeting } from './project-home.js'
import { somethingOpenOver } from './type-to-write.js'

/**
 * The greeting of the new conversation on screen (`shown` names it). Picked when it is shown and
 * again only when the window comes back to the front, so it never changes under the eyes.
 */
export function useGreeting(shown: string | undefined): string {
	const [greeting, setGreeting] = useState(() => homeGreeting(new Date()))
	useLayoutEffect(() => {
		if (shown !== undefined) setGreeting(homeGreeting(new Date()))
	}, [shown])
	useEffect(() => {
		const pick = () => setGreeting(homeGreeting(new Date()))
		window.addEventListener('focus', pick)
		return () => window.removeEventListener('focus', pick)
	}, [])
	return greeting
}

const WRITING = 'input, textarea, select, [contenteditable="true"]'
const ABOVE = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

/**
 * Puts the cursor in the box when the app arrives somewhere by itself, as when a project that was
 * connecting is ready and its chat opens. A dialog or a menu opened meanwhile keeps it, and so does
 * what that gave it back to: what the person is typing there must not go into the box behind. False:
 * something is open over the page.
 */
export function focusArrivedBox(
	field: Pick<HTMLTextAreaElement, 'focus'> | null,
	doc: Pick<Document, 'querySelectorAll' | 'activeElement'> = document,
): boolean {
	if (somethingOpenOver(doc)) return false
	if (!heldKeyboard.holds(doc.activeElement)) field?.focus()
	return true
}

/**
 * Whether the keyboard is somewhere else than in the box and stays there: in another field, but for
 * one of a dialog that is closing, or where the person has taken it since.
 */
function keptElsewhere(
	field: Pick<HTMLTextAreaElement, 'focus'> | null,
	doc: Pick<Document, 'activeElement'>,
): boolean {
	const held = doc.activeElement
	if (held === field) return false
	return (
		heldKeyboard.holds(held) || Boolean(held?.matches(WRITING) && !held.closest('[data-closed]'))
	)
}

/**
 * The same for a cursor the box is still owed some time after arriving: by then the person may be
 * writing in another field, as in a terminal or an address, and it stays there. False: ask again.
 */
export function focusOwedBox(
	field: Pick<HTMLTextAreaElement, 'focus'> | null,
	doc: Pick<Document, 'querySelectorAll' | 'activeElement'> = document,
): boolean {
	if (somethingOpenOver(doc)) return false
	if (!keptElsewhere(field, doc)) field?.focus()
	return true
}

/**
 * Puts the cursor in the box each time a new conversation comes to the pane, as soon as the box
 * can take it. It is never taken from a dialog, a menu, another field, an unfocused pane or what the
 * person went to since.
 */
export function useArrivalFocus(
	arrival: string | undefined,
	input: RefObject<HTMLTextAreaElement | null>,
	allowed: () => boolean,
): void {
	const seen = useRef<string | undefined>(undefined)
	const pending = useRef(false)
	useEffect(() => {
		if (seen.current !== arrival) {
			seen.current = arrival
			pending.current = arrival !== undefined
		}
		const field = input.current
		if (!pending.current || !field || field.disabled || !allowed()) return
		if (document.querySelector(ABOVE)) return
		pending.current = false
		if (!keptElsewhere(field, document)) field.focus()
	})
}

/**
 * The folder and engine of a conversation with no project, made on the person's first act and only
 * once. Nothing is listed: the conversation itself is made by the first message.
 */
export function useReadyChat(
	open: (() => Promise<ProjectView>) | undefined,
	arrived: (chat: ProjectView) => void,
): { ready: () => void; failed: boolean; retry: () => void } {
	const flight = useRef(false)
	const [failed, setFailed] = useState(false)
	const latest = useRef({ open, arrived })
	latest.current = { open, arrived }
	const start = useCallback(() => {
		const make = latest.current.open
		if (flight.current || !make) return
		flight.current = true
		setFailed(false)
		void make()
			.then((chat) => {
				if (chat.status !== 'ready' || !chat.trusted) setFailed(true)
				else latest.current.arrived(chat)
			})
			.catch(() => setFailed(true))
			.finally(() => {
				flight.current = false
			})
	}, [])
	// A failure waits for "Try again": typing on does not ask over and over.
	const failedRef = useRef(failed)
	failedRef.current = failed
	const ready = useCallback(() => {
		if (!failedRef.current) start()
	}, [start])
	return { ready, failed, retry: start }
}

/** The controls of the box that need the place made ready before they can open with their lists. */
export function opensHomeMenu(target: EventTarget | null): boolean {
	return (
		target instanceof Element &&
		target.closest(
			'.composer-add, .composer-selected-model, .composer-row-start button:not(.composer-project-control)',
		) !== null
	)
}
