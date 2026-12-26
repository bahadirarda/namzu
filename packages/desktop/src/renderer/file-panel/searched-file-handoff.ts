/**
 * A file picked in the search window, handed to whichever pane ends up showing the project's chat:
 * in a split view it may not be the pane the search was made from.
 */
import type { LineReference } from '../line-reference.js'

export type SearchedFile = { path: string; line?: number; reference?: LineReference }

let wanted: { sessionId: string; file: SearchedFile } | undefined
const listeners = new Set<() => void>()

export function askToOpenFile(sessionId: string, file: SearchedFile): void {
	wanted = { sessionId, file }
	for (const listener of listeners) listener()
}

/** The file asked for in this conversation, once. */
export function takeSearchedFile(sessionId: string): SearchedFile | undefined {
	if (wanted?.sessionId !== sessionId) return undefined
	const { file } = wanted
	wanted = undefined
	return file
}

export function onSearchedFile(listener: () => void): () => void {
	listeners.add(listener)
	return () => listeners.delete(listener)
}
