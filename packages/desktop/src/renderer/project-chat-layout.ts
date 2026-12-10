/** The narrowest window that has room for a project's Threads and Context panel beside its chat. */
export const OVERVIEW_PANEL_MIN_WIDTH = 900

/** Whether a window this wide shows the panel beside the chat rather than over it. */
export function overviewPanelFits(windowWidth: number): boolean {
	return windowWidth >= OVERVIEW_PANEL_MIN_WIDTH
}
