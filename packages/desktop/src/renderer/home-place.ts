import type { ProjectView } from '../shared/protocol.js'
import { DRAFT_LIMIT } from './composer-input.js'
import { formatReferenceDraft, readReferenceDraft, referenceKey } from './line-reference.js'

/** The view-state key of the place the person used last. */
export const HOME_PLACE_KEY = 'namzu.home-place'
/** What that key holds when the last place was no project at all. */
export const NO_PLACE_SAVED = 'none'

type Place = Pick<ProjectView, 'id' | 'palId' | 'isChat' | 'missing' | 'status' | 'trusted'>

/** A folder project a new conversation can stand in, as far as is known. Trust is only known once the engine answered. */
function usable(project: Place): boolean {
	return (
		!project.palId &&
		!project.isChat &&
		!project.missing &&
		project.status !== 'error' &&
		!(project.status === 'ready' && !project.trusted)
	)
}

/**
 * Where the new conversation stands when none is in front: a folder project's id, or `''` for no
 * project.
 *
 * In order: the folder project of the conversation that was just in front (`front`; a chat means
 * no project), the place the person used last (`remembered`; one that can no longer be used gives
 * way to no project), and, with nothing remembered, the first usable folder project in saved
 * order. A Pal is never a place.
 */
export function homePlace(
	projects: readonly Place[],
	{
		front,
		remembered,
	}: { front?: string | undefined; remembered?: string | null | undefined } = {},
): string {
	const shown = front ? projects.find((item) => item.id === front) : undefined
	if (shown && !shown.palId) return shown.isChat ? '' : shown.id
	if (remembered) {
		const last = projects.find((item) => item.id === remembered)
		return last && usable(last) ? last.id : ''
	}
	return projects.find(usable)?.id ?? ''
}

/** What the pane stands on while there is no project: nothing is made and main never sees it. */
export const NO_PLACE: ProjectView = {
	id: '',
	name: 'No project',
	path: '',
	trusted: true,
	status: 'ready',
	isChat: true,
}

export const PLACE_HELD_LINE = 'Getting ready. Your message will go when it is.'
export const PLACE_DROPPED_LINE =
	'Not sent: this changed while Namzu was getting ready. It is still in the box; press Enter to send it.'
/** Said as a toast when the box of a held message is left: its own line cannot be seen from there. */
export const PLACE_LEFT_LINE =
	'Not sent: you left before Namzu was ready. Your message is still in the box you wrote it in.'
export const NO_CHAT_LINE = 'Namzu couldn’t get a conversation ready.'

/** Two boxes' words as one: what the place already held stays first. Nothing is dropped. */
export function joinBoxWords(held: string, moved: string): string {
	if (!held || held === moved) return moved
	if (!moved) return held
	const first = readReferenceDraft(held)
	const second = readReferenceDraft(moved)
	const named = new Set(first.references.map(referenceKey))
	return formatReferenceDraft([first.text, second.text].filter(Boolean).join('\n'), [
		...first.references,
		...second.references.filter((item) => !named.has(referenceKey(item))),
	])
}

/**
 * Whether a box can take another's words after its own: a draft over the limit is refused where drafts
 * are stored. An empty box takes any, as the one they were written in did.
 */
export function boxWordsFit(held: string, moved: string): boolean {
	return !held || joinBoxWords(held, moved).length <= DRAFT_LIMIT
}
