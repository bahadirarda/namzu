/**
 * Where a reader was, as a message and how far its top stood from the top of the view. A pixel
 * offset alone is wrong in a long conversation, whose earlier messages are not loaded on opening.
 */
export interface ReadingAnchor {
	message: string
	/** Which part of a message drawn in several; its parts share the message's id. */
	part?: string
	offset: number
}

/** Messages still being written have ids that do not survive a reopen. */
const saved = (id: string) => id.length <= 200 && !id.startsWith('live:')

export function validReadingAnchor(value: unknown): value is ReadingAnchor {
	const anchor = value as Partial<ReadingAnchor> | null | undefined
	return (
		typeof anchor?.message === 'string' &&
		saved(anchor.message) &&
		(anchor.part === undefined || (typeof anchor.part === 'string' && anchor.part.length <= 200)) &&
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
		if (message && saved(message) && box.height > 0 && box.bottom > top) {
			const part = element.dataset.textPart
			return { message, ...(part ? { part } : {}), offset: Math.round(box.top - top) }
		}
	}
	return undefined
}

/** Puts the anchored message back where it was; false while it is not in the page. */
export function showReadingAnchor(view: HTMLElement, anchor: ReadingAnchor): boolean {
	const own = `[data-message-id="${CSS.escape(anchor.message)}"]`
	const element =
		(anchor.part
			? view.querySelector<HTMLElement>(`${own}[data-text-part="${CSS.escape(anchor.part)}"]`)
			: null) ?? view.querySelector<HTMLElement>(own)
	if (!element) return false
	const box = element.getBoundingClientRect()
	// A long message read back shorter than it was left: its end stays in view, not what follows it.
	const past = box.height > 0 && anchor.offset < -box.height
	const offset = past ? Math.min(0, 40 - box.height) : anchor.offset
	view.scrollTop += box.top - view.getBoundingClientRect().top - offset
	return true
}
