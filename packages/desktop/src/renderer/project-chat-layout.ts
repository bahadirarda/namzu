import { CHAT_WITH_SESSION, SESSION_DOCK } from './pane-grid.js'

/** The narrowest workspace (the window less an open sidebar) that docks a project's Threads and Context panel beside its chat. */
export const OVERVIEW_PANEL_MIN_WIDTH = CHAT_WITH_SESSION + SESSION_DOCK

/** Whether a workspace this wide shows the panel beside the chat rather than as a card over it. */
export function overviewPanelFits(workspaceWidth: number): boolean {
	return workspaceWidth >= OVERVIEW_PANEL_MIN_WIDTH
}
