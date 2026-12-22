/**
 * Where a reader was, as a message and how far its top stood from the top of the view. A pixel
 * offset alone is wrong in a long conversation, whose earlier messages are not loaded on opening.
 */
export interface ReadingAnchor {
	message: string
	offset: number
}

/** Messages still being written have ids that do not survive a reopen. */
const saved = (id: string) => id.length <= 200 && !id.startsWith('live:')

export function validReadingAnchor(value: unknown): value is ReadingAnchor {
	const anchor = value as Partial<ReadingAnchor> | null | undefined
	return (
		typeof anchor?.message === 'string' &&
		saved(anchor.message) &&
		typeof anchor.offset === 'number' &&
		Number.isFinite(anchor.offset)
	)
}

/** The first saved message still in view. */
export function readingAnchor(view: HTMLElement): ReadingAnchor | undefined {
	const top = view.getBoundingClientRect().top
	for (const element of view.querySelectorAll<HTMLElement>('[data-message-id]')) {
		const box = element.getBoundingClientRect()
		const message = element.dataset.messageId
		if (message && saved(message) && box.height > 0 && box.bottom > top)
			return { message, offset: Math.round(box.top - top) }
	}
	return undefined
}

/** Puts the anchored message back where it was; false while it is not in the page. */
export function showReadingAnchor(view: HTMLElement, anchor: ReadingAnchor): boolean {
	const element = view.querySelector<HTMLElement>(
		`[data-message-id="${CSS.escape(anchor.message)}"]`,
	)
	if (!element) return false
	view.scrollTop +=
		element.getBoundingClientRect().top - view.getBoundingClientRect().top - anchor.offset
	return true
}
