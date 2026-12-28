import { readingEvent } from './scroll-follow.js'

/** How far under the top edge a message jumped to comes to rest, clear of the fade there. */
export const jumpRest = 32
/** A message this close to where it would rest counts as being there. */
const slack = 24
/** When a long smooth scroll is over, and a late change of height can be put right. */
const settleMs = 350

/**
 * Which of the person's messages a step goes to. `tops` are how far each stands under the line a
 * message rests on, in order. None when there is no further one that way.
 */
export function ownMessageStep(
	tops: readonly number[],
	direction: 'previous' | 'next',
): number | undefined {
	let under = direction === 'next' ? 0 : tops.length - 1
	for (let at = tops.length - 1; at >= 0; at--) {
		const top = tops[at] as number
		if (top > slack) {
			under = at
			continue
		}
		const to = direction === 'next' ? at + 1 : top < -slack ? at : at - 1
		return to >= 0 && to < tops.length ? to : undefined
	}
	return tops.length ? under : undefined
}

/**
 * The step from the message the last one went to, for as long as the view stands where that left it:
 * near either end several messages cannot reach the resting line, and their places say nothing.
 */
export function stepFrom(
	from: number,
	count: number,
	direction: 'previous' | 'next',
): number | undefined {
	const to = direction === 'next' ? from + 1 : from - 1
	return to >= 0 && to < count ? to : undefined
}

/**
 * The reply a name leads to. Its part tells two replies of one message apart; a reply read again
 * with no part to its name is the only one of that message.
 */
export function replyRow(
	scroller: Element,
	{ id, part }: { id: string; part?: string | undefined },
): HTMLElement | undefined {
	const rows = [...scroller.querySelectorAll<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`)]
	// A reply of several parts starts at its first words outside the work, not at the part whose
	// buttons pinned it.
	const answer = rows.find((row) => !row.closest('.activity-block'))
	if (!part || (answer && rows.some((row) => row.dataset.textPart === part)))
		return answer ?? rows[0]
	return (
		rows.find((row) => row.dataset.textPart === part) ?? rows.find((row) => !row.dataset.textPart)
	)
}

/** How far `row` stands under the resting line of the box that scrolls. */
export function underRest(scroller: Element, row: Element): number {
	return row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - jumpRest
}

/** The reader's own input, after which a jump no longer says where the view should be. */
const takeOver = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

/** Where the box would have to stand for `row` to rest under its top edge, as far as it can go. */
export function restTop(scroller: HTMLElement, row: Element): number {
	return Math.max(
		0,
		Math.min(
			scroller.scrollHeight - scroller.clientHeight,
			scroller.scrollTop + underRest(scroller, row),
		),
	)
}

/** The person's own messages, in a conversation and in a Pal's chat. */
export const ownMessages = '.message.user, .pal-chat-message.user:not(.pal-chat-incoming)'

/**
 * Brings `row` to rest under the top edge: smoothly when it is within a screen (always, where asked),
 * at once when farther or with motion reduced. Returns the way to drop the correction still owed.
 */
export function jumpToRow(
	scroller: HTMLElement,
	row: HTMLElement,
	{
		calm,
		smoothAlways = false,
		over,
	}: {
		calm: boolean
		smoothAlways?: boolean
		/** Whether the reader has since taken the view elsewhere. */
		over?: () => boolean
	},
): () => void {
	// Said first, so neither the following nor a saved place moves the view away again.
	row.dispatchEvent(new CustomEvent(readingEvent, { bubbles: true }))
	const target = () => restTop(scroller, row)
	const top = target()
	const smooth =
		!calm && (smoothAlways || Math.abs(top - scroller.scrollTop) <= scroller.clientHeight)
	let timer: ReturnType<typeof setTimeout> | undefined
	const drop = () => {
		clearTimeout(timer)
		scroller.removeEventListener('scrollend', correct)
		for (const type of takeOver) scroller.removeEventListener(type, drop)
	}
	// Turns skipped while off screen take their real height as they come near.
	const correct = () => {
		drop()
		if (row.isConnected && !over?.() && Math.abs(target() - scroller.scrollTop) > slack)
			scroller.scrollTo({ top: target() })
	}
	for (const type of takeOver) scroller.addEventListener(type, drop, { passive: true })
	scroller.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' })
	if (smooth) scroller.addEventListener('scrollend', correct)
	else timer = setTimeout(correct, settleMs)
	return drop
}
