/**
 * The words a search result should open at, handed to whichever pane ends up showing the
 * conversation: in a split view it may not be the pane the search was made from.
 */
let wanted: { sessionId: string; query: string } | undefined
const listeners = new Set<() => void>()

export function askToFind(sessionId: string, query: string): void {
	wanted = { sessionId, query }
	for (const listener of listeners) listener()
}

/** The words asked for in this conversation, once. */
export function takeFind(sessionId: string): string | undefined {
	if (wanted?.sessionId !== sessionId) return undefined
	const { query } = wanted
	wanted = undefined
	return query
}

export function onFindAsked(listener: () => void): () => void {
	listeners.add(listener)
	return () => listeners.delete(listener)
}
