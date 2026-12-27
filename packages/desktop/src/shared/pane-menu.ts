/** The panels the View menu lists, in its order. */
export const MENU_PANES = ['session', 'terminal', 'changes', 'browser', 'files', 'tasks'] as const

export type MenuPane = (typeof MENU_PANES)[number]

/** The panels the window in front can show now, and whether each is open. Others are left out. */
export type PaneMenuState = Partial<Record<MenuPane, boolean>>

export function readPaneMenuState(value: unknown): PaneMenuState | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
	const state: PaneMenuState = {}
	for (const pane of MENU_PANES) {
		const open = (value as Record<string, unknown>)[pane]
		if (typeof open === 'boolean') state[pane] = open
	}
	return state
}
