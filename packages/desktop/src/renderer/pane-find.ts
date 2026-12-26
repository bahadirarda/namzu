import { useEffect, useRef } from 'react'

/** A pane that has its own Find: the changes of a conversation, or one open file. */
export interface FindSurface {
	root(): HTMLElement | null
	/** False when what the pane shows now has no words to look through. */
	find(command: 'open' | 'next' | 'previous'): boolean
	goToLine?(): boolean
	/** Closes what Find opened; false when nothing was open. */
	dismiss?(): boolean
}

const surfaces = new Set<FindSurface>()

/** The surface in the pane the keyboard is in; the innermost when panes hold one another. */
function focused(): FindSurface | undefined {
	const at = document.activeElement
	if (!at || at === document.body) return undefined
	// Where panes lie over the conversation, their tabs stand outside them: there the keyboard is
	// in the pane that is shown.
	const tabs = at.closest('.pane-overlay-bar')?.parentElement
	let found: { surface: FindSurface; area: Element } | undefined
	for (const surface of surfaces) {
		const root = surface.root()
		if (!root?.isConnected) continue
		// The whole tile counts: its header and its list of files are the same pane to a person.
		const area = root.closest('.pane-tile') ?? root
		if (tabs ? !(tabs.contains(area) && root.checkVisibility()) : !area.contains(at)) continue
		if (!found || found.area.contains(area)) found = { surface, area }
	}
	return found?.surface
}

export function runPaneFind(command: 'open' | 'next' | 'previous'): boolean {
	return focused()?.find(command) ?? false
}

export function runPaneDismiss(): boolean {
	return focused()?.dismiss?.() ?? false
}

export function runPaneGoToLine(): boolean {
	return focused()?.goToLine?.() ?? false
}

/** Registers a pane's Find for as long as it is shown; the newest functions are always used. */
export function useFindSurface(surface: FindSurface): void {
	const latest = useRef(surface)
	latest.current = surface
	useEffect(() => {
		const entry: FindSurface = {
			root: () => latest.current.root(),
			find: (command) => latest.current.find(command),
			goToLine: () => latest.current.goToLine?.() ?? false,
			dismiss: () => latest.current.dismiss?.() ?? false,
		}
		surfaces.add(entry)
		return () => {
			surfaces.delete(entry)
		}
	}, [])
}
