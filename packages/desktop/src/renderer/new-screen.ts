import { EMPTY_CONVERSATION_TITLE } from './project-draft-reuse.js'

/** What decides whether the new conversation screen is the one in the main area. */
export interface NewScreenState {
	/** Scheduled or Plugins take the main area. */
	railSection: 'spaces' | 'customize' | 'scheduled' | 'projects' | 'library' | null
	palsPage: boolean
	newProjectOpen: boolean
	settingsOpen: boolean
	/** A Pal's computer page is showing. */
	computerPage: boolean
	/** The open project, when one is picked. */
	project?: { isChat?: boolean; palId?: string }
	sessionId: string
	/** The open conversation's row, when it is known. */
	conversation?: { title: string; replied?: boolean; palId?: string }
	thread?: { messages: readonly unknown[]; running: boolean }
	/** With no conversation picked, the box stands where the app put it, not where a row was opened. */
	atHome?: boolean
	/** The draft in front was reached by opening a project, not by pressing New. */
	openedFromProject: boolean
}

/**
 * Whether the new conversation screen is open: no conversation picked, an empty composer. A draft
 * nobody has written in is that screen; the sidebar does not list it as a conversation, so it
 * never competes with a selected conversation. Every other screen in the main area (Scheduled,
 * Plugins, Pals, a new project, a Pal's computer, Settings) and a project opened from its row
 * take the highlight away from New.
 */
export function newScreenOpen(state: NewScreenState): boolean {
	if (
		state.railSection !== null ||
		state.palsPage ||
		state.newProjectOpen ||
		state.settingsOpen ||
		state.computerPage ||
		state.openedFromProject ||
		state.project?.palId
	)
		return false
	// Nothing open yet: a project row the person opened owns the highlight; the app's own choice of
	// place, a chat or no project does not.
	if (!state.sessionId)
		return state.project ? state.project.isChat === true || state.atHome === true : true
	const view = state.conversation
	if (!view || view.palId || view.replied || view.title !== EMPTY_CONVERSATION_TITLE) return false
	return !state.thread || (state.thread.messages.length === 0 && !state.thread.running)
}
