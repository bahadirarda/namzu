/**
 * An edit not sent is kept like a draft: closing the app does not throw the changed words away. On
 * opening the conversation again they go back into the editor, or into the message box.
 */
import type { EditingMessage } from './editing-message.js'
import { formatReferenceDraft } from './line-reference.js'
import { type ViewStateStorage, viewState } from './view-state.js'

export type KeptEdit = Pick<
	EditingMessage,
	'original' | 'value' | 'references' | 'pasted' | 'refused'
>

type Store = Pick<ViewStateStorage, 'getItem' | 'setItem' | 'removeItem'>

const editKey = (conversationId: string) => `namzu.conversation.edit:${conversationId}`

/** Keeps the edit while its words differ from the message's own. */
export function keepEdit(owner: string, edit: EditingMessage, storage: Store = viewState): void {
	const { original, value, references, pasted, refused } = edit
	if (value === original) {
		storage.removeItem(editKey(owner))
		return
	}
	storage.setItem(
		editKey(owner),
		JSON.stringify({ original, value, references, pasted, ...(refused ? { refused } : {}) }),
	)
}

export function dropKeptEdit(owner: string, storage: Store = viewState): void {
	storage.removeItem(editKey(owner))
}

export function keptEdit(owner: string, storage: Store = viewState): KeptEdit | undefined {
	const raw = storage.getItem(editKey(owner))
	if (!raw) return undefined
	try {
		const value = JSON.parse(raw) as Partial<KeptEdit>
		if (typeof value.original !== 'string' || typeof value.value !== 'string') return undefined
		return {
			original: value.original,
			value: value.value,
			references: Array.isArray(value.references) ? value.references : [],
			pasted: Array.isArray(value.pasted) ? value.pasted : [],
			...(value.refused ? { refused: true } : {}),
		}
	} catch {
		return undefined
	}
}

/**
 * Whether a kept edit is already in the waiting list, sent but not yet taken by the engine when the
 * app closed. That list has its words, so they are not given back a second time.
 */
export function keptEditWaits(kept: KeptEdit, waiting: readonly string[]): boolean {
	return waiting.includes(formatReferenceDraft(kept.value, kept.references))
}

/**
 * Where a kept edit goes, by the words the last message says now (absent when it cannot be edited
 * where it stands): back into its editor, into the box because another message is last, or nowhere
 * because it was sent.
 */
export function keptEditPlace(
	kept: KeptEdit,
	lastWords: string | undefined,
): 'editor' | 'box' | 'sent' {
	if (lastWords === kept.value) return 'sent'
	return lastWords === kept.original ? 'editor' : 'box'
}
