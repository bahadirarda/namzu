import type { ConversationView } from './protocol.js'

/** One conversation that did not move, and why, in words the person can act on. */
export interface MoveConversationFailure {
	id: string
	title: string
	/** `running` is the one the person can fix by waiting; anything else carries its own sentence. */
	reason: 'running' | 'other'
	message: string
}

/** What a move did, per conversation. A failed one stays where it was. */
export interface MoveConversationsResult {
	projectId: string
	moved: { from: string; view: ConversationView }[]
	failed: MoveConversationFailure[]
}

export const MOVE_RUNNING_REASON = 'Wait for the reply to finish, then try again.'

/** The conversation as the sidebar shows it in its new project: new id and place, never pinned. */
export function movedView(
	view: ConversationView,
	copy: { id: string; title: string },
	projectId: string,
): ConversationView {
	const {
		pinned: _pinned,
		promptSuggestion: _suggestion,
		closedWhileRunning: _closed,
		overview: _overview,
		greeted: _greeted,
		...rest
	} = view
	return { ...rest, id: copy.id, title: copy.title, projectId }
}

/** The sentence for a conversation that could not move. */
export function moveFailureText(failure: MoveConversationFailure): string {
	const name = failure.title.trim() || 'this conversation'
	return failure.reason === 'running'
		? `Couldn’t move ${name}. ${MOVE_RUNNING_REASON}`
		: `Couldn’t move ${name}. ${failure.message}`
}

/** The notice after a move; `place` is the project's name, or "No project" for the chat workspace. */
export function moveResultText(result: MoveConversationsResult, place: string): string {
	const moved = result.moved.length
	const failed = result.failed.length
	if (moved === 0 && failed === 1)
		return moveFailureText(result.failed[0] as MoveConversationFailure)
	if (moved === 0) return `Couldn’t move ${failed} conversations. You can try again.`
	const base = moved === 1 ? `Moved to ${place}` : `${moved} conversations moved to ${place}`
	if (failed === 0) return `${base}.`
	return `${base}. ${failed === 1 ? '1 conversation' : `${failed} conversations`} could not be moved. You can try again.`
}

/** What stays in the old folder; the confirmation lists exactly these. */
export const MOVE_STAYS_BEHIND: readonly string[] = [
	'Scheduled tasks stay with the old project and keep running there.',
	'Project memory and instructions stay in the old project.',
	'Files and worktree changes stay in the old folder.',
	'Goals, background work and saved checkpoints do not come along. The messages and skills do.',
	'The conversation is unpinned. The original is kept under Archived.',
]

/** The wording of the picker's top line. */
export function movePickerIntro(count: number, currentName: string | null): string {
	if (count > 1) return 'Choose one project for all of them.'
	return currentName
		? `This conversation is in ${currentName}. Choose a different project.`
		: 'Choose a project for this conversation.'
}
