/**
 * Escape pressed anywhere in a conversation answers a card above its message box, the same way it
 * does with the focus inside that card, instead of stopping the whole reply.
 */
const forwarded = new WeakSet<Event>()

/** A key this module passed to a card: the window's own handler leaves it alone. */
export function forwardedEscape(event: Event): boolean {
	return forwarded.has(event)
}

/** False when there is no card that can be answered now. */
export function escapeAnswersCard(root: ParentNode | null): boolean {
	const cards = root?.querySelectorAll<HTMLElement>('[data-chat-composer-stack] .approval-surface')
	// Cards stand one above another; the first that answers the key has it.
	for (const card of cards ?? []) {
		if (card.closest(':disabled')) continue
		const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
		forwarded.add(event)
		// A card that answers the key claims it; one with nothing to answer leaves it to what follows.
		if (!card.dispatchEvent(event)) return true
	}
	return false
}
