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

/** Characters kept over all conversations; past it, a log is read again when searched again. */
const CACHE_MAX_CHARS = 32_000_000
/** Characters of the matching line that are shown. */
const LINE_CHARS = 100
const LINE_LEAD = 30
/** A line longer than this is folded in pieces, so no single fold holds the keyboard. */
const PIECE_CHARS = 20_000
/** Characters folded between two chances for the keyboard. */
const FOLD_CHARS_AT_ONCE = 100_000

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
	/** The lines said, a very long one in several pieces. */
	readonly lines: readonly string[]
	/** Whether a piece goes on from the one before it, with nothing between them. */
	readonly continues: readonly boolean[]
	readonly folded: string
	/** Where each piece begins in {@link folded}. */
	readonly starts: readonly number[]
	readonly partial: boolean
}

const keyboardTurn = () => new Promise((resolve) => setImmediate(resolve))

/** One line in pieces that put together are the line again, cut at a space where there is one. */
function pieces(line: string): string[] {
	const out: string[] = []
	let from = 0
	while (line.length - from > PIECE_CHARS) {
		const space = line.lastIndexOf(' ', from + PIECE_CHARS)
		const to = space > from ? space : from + PIECE_CHARS
		out.push(line.slice(from, to))
		from = to
	}
	out.push(line.slice(from))
	return out
}

/** The line holding `word`, cut to the part around it. */
function matchingLine(held: Held, word: string): string {
	const at = held.folded.indexOf(word)
	if (at < 0) return ''
	let low = 0
	let high = held.starts.length - 1
	while (low < high) {
		const middle = (low + high + 1) >> 1
		if ((held.starts[middle] ?? 0) <= at) low = middle
		else high = middle - 1
	}
	// The part shown may run over the edge of a piece into the rest of its line.
	const before = held.continues[low] ? (held.lines[low - 1] ?? '') : ''
	const after = held.continues[low + 1] ? (held.lines[low + 1] ?? '') : ''
	const line = `${before}${held.lines[low] ?? ''}${after}`
	const column = before.length + at - (held.starts[low] ?? 0)
	const from = Math.max(0, Math.min(column - LINE_LEAD, line.length - LINE_CHARS))
	const part = line
		.slice(from, from + LINE_CHARS)
		.replace(/\s+/g, ' ')
		.trim()
	return `${from > 0 ? '…' : ''}${part}${from + LINE_CHARS < line.length ? '…' : ''}`
}

export function createConversationSearch() {
	const cache = new Map<SessionId, Held>()
	let chars = 0

	const forget = (id: SessionId): void => {
		chars -= cache.get(id)?.folded.length ?? 0
		cache.delete(id)
	}

	const read = async (
		s: CliSessions,
		id: SessionId,
		updatedAt: string,
		archived: boolean,
		signal: AbortSignal,
	): Promise<Held | null> => {
		const held = cache.get(id)
		if (held && held.updatedAt === updatedAt) return held
		forget(id)
		const found = await readSaidInConversation(s, id, archived, signal)
		if (!found) return null
		const lines: string[] = []
		const continues: boolean[] = []
		const folded: string[] = []
		const starts: number[] = []
		let at = 0
		let since = 0
		for (const line of found.said.split('\n')) {
			for (const [index, piece] of pieces(line).entries()) {
				const gap = index > 0 || lines.length === 0 ? '' : '\n'
				const part = foldForSearch(piece)
				lines.push(piece)
				continues.push(index > 0)
				starts.push(at + gap.length)
				folded.push(gap, part)
				at += gap.length + part.length
				since += piece.length
				if (since >= FOLD_CHARS_AT_ONCE) {
					since = 0
					await keyboardTurn()
					if (signal.aborted) return null
				}
			}
		}
		const next: Held = {
			updatedAt,
			row: found.row,
			lines,
			continues,
			folded: folded.join(''),
			starts,
			partial: found.partial,
		}
		if (chars + next.folded.length <= CACHE_MAX_CHARS) {
			cache.set(id, next)
			chars += next.folded.length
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
					const held = await read(s, stamp.id, stamp.updatedAt, options.archived, options.signal)
					if (held) {
						if (held.partial) partial += 1
						const title = foldForSearch(held.row.title ?? '')
						if (words.every((word) => held.folded.includes(word) || title.includes(word))) {
							const word = words.find((candidate) => held.folded.includes(candidate))
							matches.push({ row: held.row, line: word ? matchingLine(held, word) : '' })
						}
					}
				} catch {
					partial += 1
				}
				// A cached log answers without waiting; let the keyboard in between.
				if (index % 20 === 19) await keyboardTurn()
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
