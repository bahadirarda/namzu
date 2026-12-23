/**
 * Finding a conversation by anything said in it.
 *
 * The logs of this folder are read newest first, one at a time, and matches are
 * handed over as they are found, so typing never waits for the reading. What was
 * read is kept, folded, until the conversation changes, so a second search costs
 * a string comparison per conversation.
 */

import type { SessionId } from '@namzu/sdk'

import { foldForSearch } from '../../tui/triggers/fold.js'
import {
	type CliSessions,
	type RecentConversation,
	listConversationStamps,
	readSaidInConversation,
} from './store.js'

/** Characters of one conversation that are searched. */
const SAID_MAX_CHARS = 2_000_000
/** Characters kept over all conversations; past it, a log is read again when searched again. */
const CACHE_MAX_CHARS = 32_000_000
/** Characters of the matching line that are shown. */
const LINE_CHARS = 100
const LINE_LEAD = 30

export interface ConversationMatch {
	readonly row: RecentConversation
	/** The line that holds what was typed. */
	readonly line: string
}

export interface SearchProgress {
	readonly searched: number
	readonly total: number
	/** Conversations not searched in full: unreadable, or longer than is searched. */
	readonly partial: number
}

interface Held {
	readonly updatedAt: string
	readonly row: RecentConversation
	readonly said: string
	readonly folded: string
	readonly partial: boolean
}

/** The line holding `word`, cut to the part around it. */
export function matchingLine(said: string, word: string): string {
	for (const line of said.split('\n')) {
		const folded = foldForSearch(line)
		const at = folded.indexOf(word)
		if (at < 0) continue
		const from = Math.max(0, Math.min(at - LINE_LEAD, line.length - LINE_CHARS))
		const part = line
			.slice(from, from + LINE_CHARS)
			.replace(/\s+/g, ' ')
			.trim()
		return `${from > 0 ? '…' : ''}${part}${from + LINE_CHARS < line.length ? '…' : ''}`
	}
	return ''
}

export function createConversationSearch() {
	const cache = new Map<SessionId, Held | null>()
	let chars = 0

	const forget = (id: SessionId): void => {
		chars -= cache.get(id)?.said.length ?? 0
		cache.delete(id)
	}

	const read = async (
		s: CliSessions,
		id: SessionId,
		updatedAt: string,
		archived: boolean,
	): Promise<Held | null> => {
		const held = cache.get(id)
		if (held && held.updatedAt === updatedAt) return held
		forget(id)
		const found = await readSaidInConversation(s, id, archived)
		if (!found) return null
		const said = found.said.slice(0, SAID_MAX_CHARS)
		const next: Held = {
			updatedAt,
			row: found.row,
			said,
			folded: foldForSearch(said),
			partial: found.said.length > said.length,
		}
		if (chars + said.length <= CACHE_MAX_CHARS) {
			cache.set(id, next)
			chars += said.length
		}
		return next
	}

	return {
		forget,
		/** Every word typed must appear somewhere in the conversation or its title. */
		async search(
			s: CliSessions,
			query: string,
			options: {
				readonly archived: boolean
				readonly signal: AbortSignal
				readonly onProgress: (
					matches: readonly ConversationMatch[],
					progress: SearchProgress,
				) => void
			},
		): Promise<void> {
			const words = foldForSearch(query).split(/\s+/).filter(Boolean)
			if (words.length === 0) return
			const stamps = await listConversationStamps(s, options.archived)
			const matches: ConversationMatch[] = []
			let partial = 0
			let told = Date.now()
			for (const [index, stamp] of stamps.entries()) {
				if (options.signal.aborted) return
				try {
					const held = await read(s, stamp.id, stamp.updatedAt, options.archived)
					if (held) {
						if (held.partial) partial += 1
						const title = foldForSearch(held.row.title ?? '')
						if (words.every((word) => held.folded.includes(word) || title.includes(word))) {
							const word = words.find((candidate) => held.folded.includes(candidate))
							matches.push({ row: held.row, line: word ? matchingLine(held.said, word) : '' })
						}
					}
				} catch {
					partial += 1
				}
				// A cached log answers without waiting; let the keyboard in between.
				if (index % 20 === 19) await new Promise((resolve) => setImmediate(resolve))
				if (Date.now() - told > 200 && !options.signal.aborted) {
					told = Date.now()
					options.onProgress([...matches], { searched: index + 1, total: stamps.length, partial })
				}
			}
			if (!options.signal.aborted) {
				options.onProgress(matches, { searched: stamps.length, total: stamps.length, partial })
			}
		},
	}
}
