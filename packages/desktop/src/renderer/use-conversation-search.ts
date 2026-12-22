import { useEffect, useMemo, useState } from 'react'
import type { ConversationSearchHit, DesktopApi } from '../shared/protocol.js'

type Bridge = Pick<DesktopApi, 'searchConversations'>

/** How long typing must pause before the text is searched. */
export const CONVERSATION_SEARCH_DELAY_MS = 220
export const CONVERSATION_SEARCH_MIN_CHARS = 2

export interface ConversationTextMatches {
	/** The text these matches answer; they apply only while the box still holds it. */
	query: string
	/** Palette item id to the short excerpt that matched. */
	excerpts: ReadonlyMap<string, string>
	hits?: readonly ConversationSearchHit[]
	/** How many projects could not be searched; their conversations may be missing from the matches. */
	failed?: number
}

/**
 * Searches what conversations said while someone types. Typing restarts a short wait; only the newest
 * request may answer; a failed search leaves the title matches as they are and says it failed. Timers
 * are the platform's, so a test drives them with fake ones.
 */
export class ConversationSearch {
	private timer: ReturnType<typeof setTimeout> | undefined
	private latest = 0
	constructor(
		private readonly search: (query: string) => Promise<ConversationSearchHit[]>,
		private readonly publish: (matches: ConversationTextMatches | undefined) => void,
		private readonly failed?: (query: string) => void,
	) {}
	change(raw: string): void {
		this.stop()
		this.publish(undefined)
		const query = raw.trim()
		if (query.length < CONVERSATION_SEARCH_MIN_CHARS) return
		const mine = this.latest
		this.timer = setTimeout(() => {
			this.search(query).then(
				(found) => {
					if (this.latest !== mine) return
					const hits = found.filter((hit) => !hit.failed)
					const failed = found.length - hits.length
					this.publish({
						query,
						excerpts: new Map(
							hits.map((hit) => [
								`${hit.archived ? 'archived' : 'conversation'}:${hit.conversationId}`,
								hit.excerpt,
							]),
						),
						...(hits.some((hit) => hit.projectId) ? { hits } : {}),
						...(failed ? { failed } : {}),
					})
				},
				() => {
					if (this.latest !== mine) return
					this.publish(undefined)
					this.failed?.(query)
				},
			)
		}, CONVERSATION_SEARCH_DELAY_MS)
	}
	/** Drops the wait and any answer still on its way. */
	stop(): void {
		clearTimeout(this.timer)
		this.latest++
	}
}

/**
 * Matches inside what conversations said, for the search box; `onQueryChange` is absent without the
 * bridge. `searching` holds from the keystroke until that text has an answer, so the box never says
 * there is no match before it has looked. `incomplete` is an answer that could not read everything.
 */
export function useConversationSearch(api: Bridge | undefined, open: boolean) {
	const [matches, setMatches] = useState<ConversationTextMatches>()
	const [asked, setAsked] = useState('')
	const [unanswered, setUnanswered] = useState<string>()
	const search = api?.searchConversations
	const controller = useMemo(
		() => (search ? new ConversationSearch(search, setMatches, setUnanswered) : undefined),
		[search],
	)
	useEffect(() => {
		if (open) return
		controller?.stop()
		setMatches(undefined)
		setAsked('')
		setUnanswered(undefined)
	}, [open, controller])
	useEffect(() => () => controller?.stop(), [controller])
	const change = (value: string) => {
		setAsked(value.trim())
		setUnanswered(undefined)
		controller?.change(value)
	}
	const searching =
		controller !== undefined &&
		asked.length >= CONVERSATION_SEARCH_MIN_CHARS &&
		matches?.query !== asked &&
		unanswered !== asked
	return {
		matches,
		searching,
		incomplete:
			asked !== '' && (unanswered === asked || (matches?.query === asked && !!matches.failed)),
		retry: () => change(asked),
		onQueryChange: controller ? change : undefined,
	}
}
