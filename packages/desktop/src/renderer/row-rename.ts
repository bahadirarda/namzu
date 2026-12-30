import { useSyncExternalStore } from 'react'

/** The one sidebar row whose name is being typed, by the row's own key. */
let renaming: string | undefined
const listeners = new Set<() => void>()

function set(next: string | undefined): void {
	if (renaming === next) return
	renaming = next
	for (const listener of [...listeners]) listener()
}

const subscribe = (listener: () => void) => {
	listeners.add(listener)
	return () => {
		listeners.delete(listener)
	}
}

export function useRowRename(key: string): boolean {
	return useSyncExternalStore(
		subscribe,
		() => renaming === key,
		() => false,
	)
}

/** Whether any row's name is being typed. */
export function useRowRenaming(): boolean {
	return useSyncExternalStore(
		subscribe,
		() => renaming !== undefined,
		() => false,
	)
}

export function endRowRename(key: string): void {
	if (renaming === key) set(undefined)
}

const onScreen = (row: HTMLElement): boolean =>
	!row.closest('[inert]') && row.checkVisibility?.({ visibilityProperty: true }) !== false

/**
 * Types a conversation's name into its row: the row the action came from, else the first one the
 * sidebar is showing. False when none is on screen, so the caller can ask in a dialog.
 */
export function startRowRename(conversationId: string, from?: Element | null): boolean {
	const own = from?.closest<HTMLElement>('[data-rename-key]')
	const row =
		own?.dataset.sessionId === conversationId && onScreen(own)
			? own
			: [...document.querySelectorAll<HTMLElement>('[data-rename-key]')].find(
					(item) => item.dataset.sessionId === conversationId && onScreen(item),
				)
	if (!row?.dataset.renameKey) return false
	row.scrollIntoView?.({ block: 'nearest' })
	set(row.dataset.renameKey)
	return true
}
