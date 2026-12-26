/**
 * Cards that arrive by themselves, and the message box.
 *
 * A permission request, a question of the model, a plan, a scheduled task or a
 * skill to save: each takes the keyboard when it is drawn, at a moment the
 * person did not choose. While the box holds something not sent, a card is kept
 * here instead: the box stays usable, the screen says that something waits, and
 * the card is drawn once the box is sent or cleared. With an empty box it is
 * drawn at once.
 *
 * Nothing is decided here. A held card is still open for whoever asked it, and
 * closing it (a stopped turn, a rule that now covers it) only takes it out.
 */
export class CardGate {
	/** By card, in the order they arrived. */
	readonly #held = new Map<unknown, () => void>()
	readonly #boxHolds: () => boolean
	readonly #onChange: () => void

	/** `boxHolds` reads the box as it is now; `onChange` is told after any change in what is held. */
	constructor(boxHolds: () => boolean, onChange: () => void = () => {}) {
		this.#boxHolds = boxHolds
		this.#onChange = onChange
	}

	/** Whether a card is waiting for the box. */
	get holding(): boolean {
		return this.#held.size > 0
	}

	/** Whether this card is one of them. */
	waits(card: unknown): boolean {
		return this.#held.has(card)
	}

	/** Draw the card now, or keep it until the box is empty. Offering it again replaces it. */
	offer(card: unknown, draw: () => void): void {
		const wasHeld = this.#held.delete(card)
		if (this.#boxHolds()) {
			this.#held.set(card, draw)
			this.#onChange()
			return
		}
		if (wasHeld) this.#onChange()
		draw()
	}

	/** A card that closed: if it was still waiting, it is never drawn. */
	withdraw(card: unknown): void {
		if (this.#held.delete(card)) this.#onChange()
	}

	/** Draw what waited, once the box is empty. */
	release(): void {
		if (this.#held.size === 0 || this.#boxHolds()) return
		const draws = [...this.#held.values()]
		this.#held.clear()
		this.#onChange()
		for (const draw of draws) draw()
	}
}
