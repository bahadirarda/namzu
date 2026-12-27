import { useEffect, useRef } from 'react'
import type { PaneMenuState } from '../shared/pane-menu.js'
import type { PaneKind } from './pane-grid.js'

/**
 * Tells the View menu which panels the pane in front can show and which are open. `behind` is asked
 * after the panes are drawn: a panel that is open but not on screen reads as one to show.
 */
export function usePaneMenuState(
	api: { setPaneMenuState?(state: PaneMenuState): Promise<void> } | undefined,
	focused: boolean,
	state: PaneMenuState,
	behind: (kind: PaneKind) => boolean,
): void {
	const sent = useRef('')
	useEffect(() => {
		// Another pane speaks meanwhile, so this one says its own again when it is focused.
		if (!focused) {
			sent.current = ''
			return
		}
		const said: PaneMenuState = {}
		for (const [kind, open] of Object.entries(state) as [PaneKind, boolean][])
			said[kind as keyof PaneMenuState] = open && !behind(kind)
		const text = JSON.stringify(said)
		if (text === sent.current) return
		sent.current = text
		void api?.setPaneMenuState?.(said).catch(() => undefined)
	})
}
