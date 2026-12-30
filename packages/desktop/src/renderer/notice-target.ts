import type { ConversationView, ProjectView } from '../shared/protocol.js'

export type NoticeClickAction =
	| { kind: 'wait' }
	| { kind: 'open'; view: ConversationView }
	| { kind: 'home' }

/** A scheduled run a notification was shown for: its task, and its folder where that was said. */
export interface NoticedRun {
	name: string
	folder?: string
}

/** Keeps which task a clicked notification's conversation is a run of, unless more is known already. */
export function keepRunName(
	runs: Map<string, NoticedRun>,
	id: string,
	task?: string,
	folder?: string,
): void {
	if (task && !runs.has(id)) runs.set(id, { name: task, ...(folder ? { folder } : {}) })
}

/**
 * Whether the project a clicked notification is about is still on its way, so that a list without
 * the conversation says nothing yet. It is known by the project the conversation was in, or by the
 * folder its run worked in; with neither, any project still on its way may be the one.
 */
export function noticeOwnerComing(
	projects: readonly Pick<ProjectView, 'id' | 'path' | 'status'>[],
	from: { projectId?: string; folder?: string },
): boolean {
	return projects.some(
		(project) =>
			project.status === 'connecting' &&
			(from.projectId !== undefined
				? project.id === from.projectId
				: from.folder === undefined || project.path === from.folder),
	)
}

/**
 * What a clicked notification does once the window can tell. A click can land just after a reload
 * or while a move is finishing, so it waits for the list of conversations and for the window to
 * be usable; a conversation that is not in the loaded list leads to the Home page, never nowhere.
 */
export function noticeClickAction(
	sessionId: string,
	state: {
		conversations: readonly ConversationView[]
		loaded: boolean
		frozen: boolean
		/** Something else is being opened, which leading Home or asking main would run into. */
		busy?: boolean
	},
): NoticeClickAction {
	if (state.frozen) return { kind: 'wait' }
	const view = state.conversations.find((item) => item.id === sessionId)
	if (view?.projectId) return { kind: 'open', view }
	return state.loaded && !state.busy ? { kind: 'home' } : { kind: 'wait' }
}
