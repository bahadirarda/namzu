/** A place Back and Forward of the title bar can return to. */
export type HistoryPlace =
	| { view: 'conversation'; projectId: string; sessionId: string }
	| { view: 'scheduled' }

/**
 * The place the window shows now, or nothing while it shows none to return to.
 *
 * The new conversation that needs no project is a place too: the app opens on it, so Back returns to
 * it. The chat folder made behind its box on the first act is the same screen, and so the same place.
 */
export function historyPlace(input: {
	scheduled: boolean
	projectId: string
	sessionId: string
	/** The project is the one that stands behind conversations of no project. */
	chatProject: boolean
	/** The projects are read and no tab is still being brought back. */
	settled: boolean
}): HistoryPlace | undefined {
	if (input.scheduled) return { view: 'scheduled' }
	if (!input.sessionId && (!input.projectId || input.chatProject))
		return input.settled ? { view: 'conversation', projectId: '', sessionId: '' } : undefined
	if (!input.projectId) return undefined
	return { view: 'conversation', projectId: input.projectId, sessionId: input.sessionId }
}

/**
 * Whether the pane shows its home while the tab in front of its strip stays unopened, as at a
 * "Start on the home screen" launch (`launch`). A pane that shows a conversation is not at home.
 */
export function paneAtHome(input: {
	launch: boolean
	/** The tab that was in front when Back returned to a home; nothing when it has not. */
	held: string | undefined
	activeTabId: string
	sessionId: string
}): boolean {
	if (input.sessionId) return false
	return input.launch || (!!input.held && input.held === input.activeTabId)
}

/** The box waits while the tab in front and the conversation shown are still not the same one. */
export function boxWaitsForTab(input: {
	activeTabId: string
	sessionId: string
	atHome: boolean
}): boolean {
	return Boolean(
		input.activeTabId &&
			input.activeTabId !== input.sessionId &&
			!(input.atHome && !input.sessionId),
	)
}
