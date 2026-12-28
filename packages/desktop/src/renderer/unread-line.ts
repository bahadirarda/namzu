import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ThreadState } from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'
import { viewState } from './view-state.js'

/** Where the unseen replies begin: the first of them, and the last message the reader had seen. */
export interface UnreadLine {
	/** Empty while its place is on an earlier page that is not read yet. */
	id: string
	part?: string
	after: string
	/** The reader has reached the end since: the line stays, and no button counts it any more. */
	spent: boolean
}

const seenKey = (conversationId: string) => `namzu.conversation.seen:${conversationId}`

/** Seen, but nothing in it had a name yet: whatever is answered after it is new. */
const beginning = 'beginning'

type Seen = Pick<ThreadState, 'messages' | 'timeline'> &
	Partial<Pick<ThreadState, 'running' | 'turn' | 'historyStart'>>

/** A message a saved place can name: a live id is replaced when the conversation is read again. */
function named(message: ChatMessage): message is ChatMessage & { messageId: string } {
	return message.messageId !== undefined && !message.messageId.startsWith('live:')
}

/** A reply in words: notes written on the way belong to the work. */
function isReply(message: ChatMessage): message is ChatMessage & { messageId: string } {
	return (
		message.role === 'assistant' &&
		message.phase !== 'commentary' &&
		message.text.trim().length > 0 &&
		named(message)
	)
}

/** A place seen: the message, and its part where one message holds several replies. */
function markOf(message: ChatMessage & { messageId: string }): string {
	return message.textPartId ? `${message.messageId}\n${message.textPartId}` : message.messageId
}

/** Where the message a mark names stands, or -1. Read back, a sole part has no name of its own. */
export function markedIndex(messages: readonly ChatMessage[], mark: string): number {
	const [id, part] = mark.split('\n')
	const exact = lastIndexWhere(
		messages,
		(message) => message.messageId === id && message.textPartId === part,
	)
	return exact >= 0 ? exact : lastIndexWhere(messages, (message) => message.messageId === id)
}

/** Where the last message that passes stands, or -1. */
function lastIndexWhere(
	messages: readonly ChatMessage[],
	passes: (message: ChatMessage) => boolean,
): number {
	let index = messages.length - 1
	while (index >= 0 && !passes(messages[index] as ChatMessage)) index--
	return index
}

export function lastReplyId(messages: readonly ChatMessage[] | undefined): string | undefined {
	return messages?.[lastIndexWhere(messages, isReply)]?.messageId
}

/**
 * The earlier pages and the conversation as one, so that a place in any of them can be found and
 * counted from. A page may end inside a turn: what goes on without a message of the person's first
 * still belongs to that turn.
 */
export function withPages(pages: readonly Seen[], thread: Seen): Seen {
	if (!pages.length) return thread
	const messages: ChatMessage[] = []
	const timeline: ThreadState['timeline'] = []
	let last = 0
	let shift = 0
	for (const part of [...pages, thread]) {
		const before = messages.length
		const first = part.timeline.find((entry) => entry.kind === 'message')?.turn
		const goesOn = before > 0 && part.messages[0]?.role !== 'user'
		shift = first === undefined ? 0 : last + (goesOn ? 0 : 1) - first
		messages.push(...part.messages)
		for (const entry of part.timeline) {
			if (entry.kind !== 'message') continue
			timeline.push({ ...entry, index: entry.index + before, turn: entry.turn + shift })
			last = Math.max(last, entry.turn + shift)
		}
	}
	return {
		messages,
		timeline,
		historyStart: pages[0]?.historyStart ?? 0,
		...(thread.running ? { running: true } : {}),
		...(thread.turn === undefined ? {} : { turn: thread.turn + shift }),
	}
}

/** Where the message `seen` names stands: -1 for before all of them, nothing where it is not here. */
function placeOf(thread: Seen, seen: string): number | undefined {
	if (seen === beginning) return thread.historyStart ? undefined : -1
	const at = markedIndex(thread.messages, seen)
	return at < 0 ? undefined : at
}

/** Which turn each message belongs to. */
function turnsOf(thread: Seen): Map<number, number> {
	const turns = new Map<number, number>()
	for (const entry of thread.timeline)
		if (entry.kind === 'message') turns.set(entry.index, entry.turn)
	return turns
}

/**
 * The replies that came after the message `seen` names: the first of them and how many messages of
 * the person's they answer. Nothing when that message is not here to count from.
 */
export function unreadSince(
	thread: Seen,
	seen: string | undefined,
): { first?: { id: string; part?: string }; replies: number } {
	if (!seen) return { replies: 0 }
	const from = placeOf(thread, seen)
	if (from === undefined) return { replies: 0 }
	const turns = turnsOf(thread)
	let first: { id: string; part?: string } | undefined
	const answered = new Set<number>()
	for (let index = from + 1; index < thread.messages.length; index++) {
		const message = thread.messages[index]
		if (!message || !isReply(message)) continue
		first ??= {
			id: message.messageId,
			...(message.textPartId ? { part: message.textPartId } : {}),
		}
		answered.add(turns.get(index) ?? index)
	}
	return { ...(first ? { first } : {}), replies: answered.size }
}

/**
 * The line after one look at the conversation. `seeing`: the newest words are under the reader's
 * eyes, so whatever just arrived is seen as it arrives and draws no line of its own.
 *
 * `seen` is as far as this reader has watched; `kept` is as far as may be remembered once they have
 * left, which a reply still being written is not yet part of.
 */
export function nextUnreadLine(
	line: UnreadLine | undefined,
	thread: Seen,
	seen: string | undefined,
	{ opening, seeing }: { opening: boolean; seeing: boolean },
): { line: UnreadLine | undefined; seen: string | undefined; kept: string | undefined } {
	let next = opening ? undefined : line
	// The page its place is on may have been read since.
	if (next && !next.id) next = { ...next, ...unreadSince(thread, next.after).first }
	const { first } = unreadSince(thread, seen)
	if (first && seen && (opening || !seeing) && (!next || next.spent))
		next = { ...first, after: seen, spent: false }
	else if (opening && seen && thread.historyStart && placeOf(thread, seen) === undefined)
		next = { id: '', after: seen, spent: false }
	const turns = thread.running ? turnsOf(thread) : undefined
	const idAt = (index: number) => {
		const message = thread.messages[index]
		return message && named(message) ? markOf(message) : undefined
	}
	const newest = idAt(lastIndexWhere(thread.messages, named))
	let settled = thread.messages.length - 1
	while (settled >= 0) {
		const message = thread.messages[settled] as ChatMessage
		const writing =
			message.role === 'assistant' && turns !== undefined && turns.get(settled) === thread.turn
		if (!writing && named(message)) break
		settled--
	}
	const start = thread.messages.length && !thread.historyStart ? beginning : undefined
	const kept = idAt(settled) ?? start
	if (!seeing) return { line: next, seen: seen ?? newest ?? start, kept }
	if (next && !next.spent) next = { ...next, spent: true }
	return { line: next, seen: newest ?? seen ?? start, kept }
}

const subscribeVisibility = (listener: () => void) => {
	document.addEventListener('visibilitychange', listener)
	return () => document.removeEventListener('visibilitychange', listener)
}
const documentVisible = () => document.visibilityState !== 'hidden'

/**
 * Keeps what the reader has seen of the conversation `owner` shows, and where the unseen replies
 * begin when they come back to it.
 */
export function useUnreadLine({
	owner,
	thread: own,
	pages,
	ready,
	follow,
	following,
	shown,
	endInView,
}: {
	owner: string
	thread: ThreadState
	/** The earlier pages read so far, oldest first: the place may be on one of them. */
	pages: readonly ThreadState[]
	/** Its history is in: nothing can be counted before. */
	ready: boolean
	follow: { current: boolean }
	/** The same, as state: a change of it is a moment to look again. */
	following: boolean
	/** The conversation is what the window shows: not a settings or another page. */
	shown: boolean
	/** Whether the newest words are on screen, whatever the view is holding to. */
	endInView: () => boolean
}): { line: UnreadLine | undefined; replies: number } {
	const visible = useSyncExternalStore(subscribeVisibility, documentVisible, () => true)
	const thread = useMemo(() => withPages(pages, own), [pages, own])
	const [held, setHeld] = useState<{ owner: string; line: UnreadLine | undefined }>()
	const current = useRef<{ owner: string; line: UnreadLine | undefined }>(undefined)
	const watched = useRef<string | undefined>(undefined)
	const looked = useRef<ThreadState['messages'] | undefined>(undefined)
	// biome-ignore lint/correctness/useExhaustiveDependencies: `following` says the ref `follow` moved.
	useEffect(() => {
		if (!owner || !ready) {
			current.current = undefined
			return
		}
		const before = current.current?.owner === owner ? current.current : undefined
		const stored = viewState.getItem(seenKey(owner)) ?? undefined
		const covered = !visible || !shown
		const seeing = !covered && (follow.current || endInView())
		// What arrived under a cover was not watched, however far the reply had been read before it.
		const missed = covered && looked.current !== own.messages
		looked.current = own.messages
		const next = nextUnreadLine(
			before?.line,
			thread,
			before && !missed ? watched.current : stored,
			{ opening: !before, seeing },
		)
		watched.current = next.seen
		// A first visit is remembered even from higher up, so that what comes later counts as new.
		if (next.kept && next.kept !== stored && (seeing || stored === undefined))
			viewState.setItem(seenKey(owner), next.kept)
		current.current = { owner, line: next.line }
		// A conversation with nothing read yet is a new, empty one on every render: the same line is
		// kept as it is, or drawing it would come round to here again, without end.
		setHeld((was) => (was?.owner === owner && was.line === next.line ? was : current.current))
	}, [owner, ready, pages, own.messages, own.running, following, visible, shown, follow])
	const line = held?.owner === owner && ready && held.line?.id ? held.line : undefined
	return { line, replies: line && !line.spent ? unreadSince(thread, line.after).replies : 0 }
}
