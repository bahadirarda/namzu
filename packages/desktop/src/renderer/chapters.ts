import { useCallback, useMemo } from 'react'
import type { ChatMessage } from '../shared/protocol.js'
import { type ViewStateStorage, useStateKey, viewState } from './view-state.js'

/** A reply the person pinned, which the rail at the side of the conversation leads back to. */
export interface Chapter {
	id: string
	part?: string
	title: string
}

/** The most one conversation keeps, which also keeps the record under its size in storage. */
const maxChapters = 60
const titleLength = 40
const maxTitleInput = 120

const chaptersKey = (conversationId: string) => `namzu.conversation.chapters:${conversationId}`

export const chapterKey = (chapter: Pick<Chapter, 'id' | 'part'>) =>
	chapter.part ? `${chapter.id}:${chapter.part}` : chapter.id

/**
 * Whether two names are of one reply. A reply of one part is named with it while it is written and
 * without it when the conversation is read again, so a part only tells two apart where both have one.
 */
export const samePlace = (a: Pick<Chapter, 'id' | 'part'>, b: Pick<Chapter, 'id' | 'part'>) =>
	a.id === b.id && (!a.part || !b.part || a.part === b.part)

/** A reply that can be pinned has an identity that survives reading the conversation again. */
export function pinnable(message: ChatMessage): message is ChatMessage & { messageId: string } {
	return message.messageId !== undefined && !message.messageId.startsWith('live:')
}

/** The replies of these pages that can be pinned, in order. */
export function repliesOf(
	pages: readonly { messages: readonly ChatMessage[] }[],
): Pick<Chapter, 'id' | 'part'>[] {
	return pages.flatMap((page) =>
		page.messages.flatMap((message) =>
			message.role === 'assistant' && pinnable(message)
				? [
						{
							id: message.messageId,
							...(message.textPartId ? { part: message.textPartId } : {}),
						},
					]
				: [],
		),
	)
}

/** The chapters without those whose reply is held and not drawn. */
export function withoutLeftOut(
	chapters: readonly Chapter[],
	held: readonly Pick<Chapter, 'id' | 'part'>[],
	drawn: readonly Pick<Chapter, 'id' | 'part'>[],
): Chapter[] {
	const among = (replies: typeof held, chapter: Chapter) =>
		replies.some((reply) => samePlace(reply, chapter))
	return chapters.filter((chapter) => among(drawn, chapter) || !among(held, chapter))
}

/** The first line of the words, without the marks that make it a heading or a list item. */
export function chapterTitle(text: string): string {
	const line =
		text
			.split('\n')
			.map((each) =>
				each
					.replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d{1,9}[.)]\s+)+/, '')
					.replace(/[*_`]+/g, '')
					.trim(),
			)
			.find(Boolean) ?? ''
	const letters = [...line]
	return letters.length > titleLength
		? `${letters.slice(0, titleLength).join('').trimEnd()}…`
		: line || 'Untitled'
}

export function readChapters(raw: string | null): Chapter[] {
	if (!raw) return []
	try {
		const value = JSON.parse(raw) as unknown
		if (!Array.isArray(value)) return []
		return value
			.filter(
				(item): item is Chapter =>
					!!item &&
					typeof item.id === 'string' &&
					item.id.length > 0 &&
					item.id.length <= 200 &&
					(item.part === undefined || typeof item.part === 'string') &&
					typeof item.title === 'string',
			)
			.slice(0, maxChapters)
	} catch {
		return []
	}
}

/** Pins the reply, or takes its pin off. The newest pin past the most kept is refused. */
export function toggleChapter(
	chapters: readonly Chapter[],
	message: { id: string; part?: string; text: string },
): Chapter[] {
	const without = chapters.filter((chapter) => !samePlace(chapter, message))
	if (without.length < chapters.length || chapters.length >= maxChapters) return without
	return [
		...chapters,
		{
			id: message.id,
			...(message.part ? { part: message.part } : {}),
			title: chapterTitle(message.text),
		},
	]
}

/** An empty name keeps the old one. */
export function renameChapter(chapters: readonly Chapter[], key: string, title: string): Chapter[] {
	const name = title.trim().slice(0, maxTitleInput)
	return chapters.map((chapter) =>
		name && chapterKey(chapter) === key ? { ...chapter, title: name } : chapter,
	)
}

/**
 * The chapters as the conversation orders them. `loaded` names the replies on screen in order;
 * a chapter not among them is in pages not read yet, or, with the whole history read, gone.
 */
export function orderedChapters(
	chapters: readonly Chapter[],
	loaded: readonly Pick<Chapter, 'id' | 'part'>[],
	earlierLeft: boolean,
): Chapter[] {
	const placed = chapters.map((chapter) => ({
		chapter,
		at: loaded.findIndex((reply) => samePlace(reply, chapter)),
	}))
	const above = earlierLeft ? placed.filter((item) => item.at < 0) : []
	const here = placed.filter((item) => item.at >= 0).sort((a, b) => a.at - b.at)
	return [...above, ...here].map((item) => item.chapter)
}

/**
 * Changes what is kept, from what is kept now. A settled turn does not redraw because another reply
 * was pinned, so a press must not start from what the row was drawn with.
 */
export function changeChapters(
	storage: Pick<ViewStateStorage, 'getItem' | 'setItem' | 'removeItem'>,
	owner: string,
	change: (chapters: Chapter[]) => Chapter[],
): void {
	if (!owner) return
	const next = change(readChapters(storage.getItem(chaptersKey(owner))))
	if (next.length) storage.setItem(chaptersKey(owner), JSON.stringify(next))
	else storage.removeItem(chaptersKey(owner))
}

export function useChapters(owner: string) {
	const [raw] = useStateKey(chaptersKey(owner || 'none'))
	const chapters = useMemo(() => (owner ? readChapters(raw) : []), [owner, raw])
	const change = useCallback(
		(next: (chapters: Chapter[]) => Chapter[]) => changeChapters(viewState, owner, next),
		[owner],
	)
	return {
		chapters,
		pinned: useCallback(
			(message: ChatMessage) =>
				pinnable(message) &&
				chapters.some((chapter) =>
					samePlace(chapter, {
						id: message.messageId,
						...(message.textPartId ? { part: message.textPartId } : {}),
					}),
				),
			[chapters],
		),
		toggle: useCallback(
			(message: ChatMessage, text: string) => {
				if (!pinnable(message)) return
				change((kept) =>
					toggleChapter(kept, {
						id: message.messageId,
						...(message.textPartId ? { part: message.textPartId } : {}),
						text,
					}),
				)
			},
			[change],
		),
		rename: useCallback(
			(key: string, title: string) => change((kept) => renameChapter(kept, key, title)),
			[change],
		),
		remove: useCallback(
			(key: string) => change((kept) => kept.filter((chapter) => chapterKey(chapter) !== key)),
			[change],
		),
	}
}
