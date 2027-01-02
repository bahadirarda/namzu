/** Words of a pressed conversation that come sooner are drawn without a wait being shown first. */
export const QUICK_WORDS_MS = 60

/**
 * What a pane does once to leave what it shows for a conversation that was pressed: with the words,
 * where they come at once, or after a moment, when it has to show that it waits for them.
 */
export class Departure {
	private timer: ReturnType<typeof setTimeout> | undefined
	private gone = false

	constructor(private readonly leave: () => void) {}

	/** Leaves now, unless it has. */
	now(): void {
		this.cancel()
		if (this.gone) return
		this.gone = true
		this.leave()
	}
	/** Leaves in a moment, where `wanted` still holds then. */
	soon(wanted: () => boolean): void {
		this.timer = setTimeout(() => {
			if (wanted()) this.now()
		}, QUICK_WORDS_MS)
	}
	/** Nothing leaves by itself any more. */
	cancel(): void {
		clearTimeout(this.timer)
	}
}
