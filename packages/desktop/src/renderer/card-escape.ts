/**
 * Escape pressed anywhere in a conversation answers the card above its message box, the same way it
 * does with the focus inside that card, instead of stopping the whole reply.
 */
const forwarded = new WeakSet<Event>()

/** A key this module passed to a card: the window's own handler leaves it alone. */
export function forwardedEscape(event: Event): boolean {
	return forwarded.has(event)
}

/** False when there is no card that can be answered now. */
export function escapeAnswersCard(root: ParentNode | null): boolean {
	const card = root?.querySelector<HTMLElement>('[data-chat-composer-stack] .approval-surface')
	if (!card || card.closest(':disabled')) return false
	const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
	forwarded.add(event)
	// A card that answers the key claims it; one with nothing to answer leaves it to stop the reply.
	return !card.dispatchEvent(event)
}
