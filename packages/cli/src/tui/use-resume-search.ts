/**
 * The search of the conversation picker through what was said, run beside the
 * typing: it starts shortly after the last key and is dropped by the next one.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import {
	type ConversationMatch,
	createConversationSearch,
} from '../integrations/sessions/search.js'
import type { CliSessions } from '../integrations/sessions/store.js'

/** How long the typing has to rest before the logs are searched. */
const SEARCH_DELAY_MS = 150

const NONE: readonly ConversationMatch[] = []

export function useResumeSearch(input: {
	/** Which list is open, or null while the picker is closed. */
	readonly list: 'active' | 'archived' | null
	readonly query: string
	/**
	 * Where to search, and the open conversation, which the picker never lists.
	 * Null where conversations are not searched, as inside a Pal. Asked only
	 * when a search starts, never while drawing.
	 */
	readonly where: () => { readonly sessions: CliSessions; readonly current?: string } | null
}): {
	readonly matches: readonly ConversationMatch[]
	/** What is still going on, or what the search could not cover. */
	readonly status: string | undefined
	/** Matches may still arrive. */
	readonly pending: boolean
	/** A conversation was renamed or deleted: read it again. */
	readonly changed: (id: ConversationMatch['row']['id']) => void
} {
	const { list, query, where } = input
	const search = useRef<ReturnType<typeof createConversationSearch> | null>(null)
	search.current ??= createConversationSearch()
	const [version, setVersion] = useState(0)
	const [found, setFound] = useState<{
		readonly key: string
		readonly matches: readonly ConversationMatch[]
		readonly status: string | undefined
		readonly pending?: boolean
	} | null>(null)
	const key = list !== null && query.trim() !== '' ? `${list}\n${query}` : null
	const whereRef = useRef(where)
	whereRef.current = where

	// `version` runs the same query again after a conversation changed.
	// biome-ignore lint/correctness/useExhaustiveDependencies: see above.
	useEffect(() => {
		if (key === null) return
		const at = whereRef.current()
		const searcher = search.current
		if (!at || !searcher) {
			setFound({ key, matches: NONE, status: undefined })
			return
		}
		const abort = new AbortController()
		const archived = key.startsWith('archived\n')
		const timer = setTimeout(() => {
			searcher
				.search(at.sessions, key.slice(key.indexOf('\n') + 1), {
					archived,
					signal: abort.signal,
					onProgress: (matches, progress) => {
						const done = progress.searched >= progress.total
						setFound({
							key,
							matches: matches.filter((match) => match.row.id !== at.current),
							pending: !done,
							status: !done
								? `Searching older conversations… ${progress.searched}/${progress.total}`
								: progress.partial > 0
									? `${progress.partial} could not be searched in full.`
									: undefined,
						})
					},
				})
				.catch(() => {
					if (!abort.signal.aborted) {
						setFound({
							key,
							matches: NONE,
							status: 'Only titles and the first and last message could be searched.',
						})
					}
				})
		}, SEARCH_DELAY_MS)
		return () => {
			clearTimeout(timer)
			abort.abort()
		}
	}, [key, version])

	const changed = useCallback((id: ConversationMatch['row']['id']) => {
		search.current?.forget(id)
		setFound(null)
		setVersion((value) => value + 1)
	}, [])

	const current = found !== null && found.key === key
	return {
		matches: current ? found.matches : NONE,
		status: current ? found.status : key !== null ? 'Searching…' : undefined,
		pending: current ? found.pending === true : key !== null,
		changed,
	}
}
