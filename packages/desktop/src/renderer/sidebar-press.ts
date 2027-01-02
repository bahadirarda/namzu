import type { ConversationView } from '../shared/protocol.js'

/** What a press that begins in the sidebar says of itself. */
export type SidebarPress = Pick<
	PointerEvent,
	'button' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey' | 'target'
>

/**
 * The conversation, or the project for its chat, that a press which begins here will open. With a
 * key held, or another button, a press does something else; an archived row does not open.
 */
export function pressedRow(
	press: SidebarPress,
	conversations: readonly ConversationView[],
): { projectId: string; id?: string } | undefined {
	if (press.button !== 0 || press.shiftKey || press.ctrlKey || press.metaKey || press.altKey) return
	if (!(press.target instanceof Element)) return
	const project = press.target.closest('.project-row')?.closest<HTMLElement>('[data-project-group]')
		?.dataset.projectGroup
	if (project) return { projectId: project }
	const row = press.target
		.closest('.sidebar-conversation-button')
		?.closest<HTMLElement>('[data-thread-item]')
	const view =
		row &&
		!row.dataset.archivedRow &&
		conversations.find((item) => item.id === row.dataset.sessionId)
	return view ? { projectId: view.projectId, id: view.id } : undefined
}
