/**
 * What the person has waved away among the things a conversation left with them (a question, a
 * suggested task), kept in the window's own state so it stays gone after a reload.
 */

import { useCallback, useMemo, useState } from 'react'
import { viewState } from './view-state.js'

const KEPT = 200

function read(key: string): string[] {
	try {
		const kept: unknown = JSON.parse(viewState.getItem(key) ?? '[]')
		return Array.isArray(kept) ? kept.filter((item) => typeof item === 'string') : []
	} catch {
		return []
	}
}

/** `prefix` names the family; each conversation has a key of its own under it. */
export function useDecidedKeys(
	prefix: string,
	sessionId: string | undefined,
): [ReadonlySet<string>, (key: string) => void] {
	const [revision, setRevision] = useState(0)
	// biome-ignore lint/correctness/useExhaustiveDependencies: a key is read back after it is written.
	const decided = useMemo(
		() => new Set(sessionId ? read(`${prefix}${sessionId}`) : []),
		[prefix, sessionId, revision],
	)
	const decide = useCallback(
		(key: string) => {
			if (!sessionId) return
			const store = `${prefix}${sessionId}`
			viewState.setItem(store, JSON.stringify([...read(store), key].slice(-KEPT)))
			setRevision((value) => value + 1)
		},
		[prefix, sessionId],
	)
	return [decided, decide]
}
