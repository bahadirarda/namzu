import { type Dispatch, type SetStateAction, useEffect, useState } from 'react'

/**
 * What a person had written on a request's card. Cards take each other's place while their
 * requests stay open, so it is kept here by request id until the request is gone.
 */
const drafts = new Map<string, Map<string, unknown>>()

/** `useState` that a later card of the same request starts from. */
export function useCardDraft<T>(
	requestId: string,
	name: string,
	initial: T,
): [T, Dispatch<SetStateAction<T>>] {
	const [value, setValue] = useState<T>(() => {
		const kept = drafts.get(requestId)
		return kept?.has(name) ? (kept.get(name) as T) : initial
	})
	useEffect(() => {
		let kept = drafts.get(requestId)
		if (!kept) {
			kept = new Map()
			drafts.set(requestId, kept)
		}
		kept.set(name, value)
	}, [requestId, name, value])
	return [value, setValue]
}

/** The request was answered or taken back. */
export function forgetCardDrafts(requestId: string): void {
	drafts.delete(requestId)
}
