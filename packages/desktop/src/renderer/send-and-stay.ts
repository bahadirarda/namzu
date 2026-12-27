/**
 * What a message sent by a person who stays on the new conversation screen leaves behind for the
 * next one: the pane, its settings, and a chat folder of its own.
 */
import type { ConversationView, DraftSettings } from '../shared/protocol.js'
import { currentReviewMode } from '../shared/review-modes.js'
import { EMPTY_CONVERSATION_TITLE } from './project-draft-reuse.js'

/**
 * The tab the home of a pane is held over: the one that was in front, or in a pane that had none the
 * conversation just made, which joined it and must not be opened by that.
 */
export function tabHomeHolds(front: string, made: string): string {
	return front || made
}

/**
 * The new conversation screen's settings for the next message, when they are not the ones it has:
 * Full access is chosen and confirmed for one conversation, so it does not wait for another.
 */
export function settingsForNextTask(saved: DraftSettings): DraftSettings | undefined {
	const mode = saved.options?.permissionMode
	if (!mode || currentReviewMode(mode) !== 'bypass') return undefined
	const { permissionMode: _, ...options } = saved.options ?? {}
	return { ...saved, options }
}

/**
 * Whether a chat's folder is already another message's: a conversation in it has a name or words, or
 * one is on its way to it from this window, which neither of the two shows yet.
 */
export function chatTaken(
	projectId: string,
	rows: readonly Pick<ConversationView, 'id' | 'projectId' | 'title'>[],
	here: {
		words: (id: string) => boolean
		sending: ReadonlySet<string>
		outgoing: readonly { owner: string }[]
	},
): boolean {
	return rows.some(
		(row) =>
			row.projectId === projectId &&
			(row.title !== EMPTY_CONVERSATION_TITLE ||
				here.words(row.id) ||
				here.sending.has(row.id) ||
				here.outgoing.some((message) => message.owner === row.id)),
	)
}
