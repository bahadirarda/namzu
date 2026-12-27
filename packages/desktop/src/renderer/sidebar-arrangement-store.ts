import { useSyncExternalStore } from 'react'
import {
	EMPTY_SIDEBAR_ARRANGEMENT,
	type SidebarArrangement,
	sidebarArrangementFrom,
	withConversationReplaced,
} from '../shared/sidebar-arrangement.js'
import { rememberSidebar, sidebarSeed } from './startup-restore.js'

/**
 * The arrangement as this window knows it: the one the page started with, then each change made
 * here or in another window. Main keeps it.
 */
let value: SidebarArrangement | undefined
let connected = false
const listeners = new Set<() => void>()

function current(): SidebarArrangement {
	value ??= sidebarArrangementFrom(sidebarSeed()?.sidebarArrangement ?? EMPTY_SIDEBAR_ARRANGEMENT)
	return value
}

function take(next: SidebarArrangement) {
	value = next
	rememberSidebar({ sidebarArrangement: next })
	for (const listener of listeners) listener()
}

function connect() {
	const api = typeof window === 'undefined' ? undefined : window.namzu
	if (connected || !api?.sidebarArrangement) return
	connected = true
	api.onEvent?.((event) => {
		if (event.kind === 'sidebar-arrangement') take(sidebarArrangementFrom(event.arrangement))
	})
	void api
		.sidebarArrangement()
		.then((saved) => take(sidebarArrangementFrom(saved)))
		.catch(() => {})
}

function subscribe(listener: () => void) {
	listeners.add(listener)
	connect()
	return () => {
		listeners.delete(listener)
	}
}

/** Takes the person's change at once; a failed save keeps it for this window. */
export function arrangeSidebar(change: (now: SidebarArrangement) => SidebarArrangement): void {
	const next = sidebarArrangementFrom(change(current()))
	take(next)
	void window.namzu?.setSidebarArrangement?.(next).catch(() => {})
}

/** A conversation that got a new id keeps its places. */
export function replaceArrangedConversation(from: string, to: string): void {
	const now = current()
	if (withConversationReplaced(now, from, to) === now) return
	arrangeSidebar((old) => withConversationReplaced(old, from, to))
}

export function useSidebarArrangement(): SidebarArrangement {
	return useSyncExternalStore(subscribe, current, current)
}
