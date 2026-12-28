import type { ConversationContext } from './store.js'

type EvidenceIndex = Pick<ConversationContext['index'], 'searchEvidence'>

/**
 * The index's matches in one conversation, without those of the turns in `gone`. The index keeps
 * what a rewind or an edit took out of a conversation, so a search passes those over.
 */
export async function standingEvidence(
	index: EvidenceIndex,
	sought: Omit<Parameters<EvidenceIndex['searchEvidence']>[0], 'limit'>,
	gone: ReadonlySet<string> | undefined,
) {
	const upTo = async (limit: number) => {
		const hits = await index.searchEvidence({ ...sought, limit })
		const shown = hits.filter((hit) => !hit.turnId || !gone?.has(hit.turnId))
		return { shown, more: shown.length === 0 && hits.length === limit }
	}
	const first = await upTo(8)
	// Every one of them was in what a rewind or a removal took out: look past those.
	return first.more ? (await upTo(200)).shown : first.shown
}
