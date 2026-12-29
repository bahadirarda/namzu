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

/**
 * The turns that end above the view, but for the last of them. Measuring a message in a turn the
 * browser set aside makes it lay the turn out, and at the end of a long conversation that was nearly
 * every turn. A turn's own box costs nothing to read, and turns stand one under another, so the
 * first one that reaches into the view is found by halving. The one before it is left in: what it
 * holds may reach further than the height it was given while set aside.
 */
function turnsAbove(view: HTMLElement, top: number): Set<Element> {
	const turns = view.querySelectorAll<HTMLElement>('.transcript-turn')
	let low = 0
	let high = turns.length
	while (low < high) {
		const middle = (low + high) >> 1
		const box = turns[middle]?.getBoundingClientRect()
		// A turn that is not drawn at all says nothing of where the others are: measure everything.
		if (!box || (!box.height && !box.width)) return new Set()
		if (box.bottom > top) high = middle
		else low = middle + 1
	}
	return new Set(Array.from(turns).slice(0, Math.max(0, low - 1)))
}

/** The first saved message still in view. */
export function readingAnchor(view: HTMLElement): ReadingAnchor | undefined {
	const top = view.getBoundingClientRect().top
	const above = turnsAbove(view, top)
	for (const element of view.querySelectorAll<HTMLElement>('[data-message-id]')) {
		const turn = above.size ? element.closest('.transcript-turn') : null
		if (turn && above.has(turn)) continue
		const box = element.getBoundingClientRect()
		const message = element.dataset.messageId
		if (message && saved(message) && box.height > 0 && box.bottom > top) {
			const part = element.dataset.textPart
			return { message, ...(part ? { part } : {}), offset: Math.round(box.top - top) }
		}
	}
	return undefined
}

/**
 * Lays out the turns that will stand under the reading place before the view is put there. A turn the
 * browser has set aside stands at a guessed height, and when it takes its real one with the view
 * already there, the browser moves the view to keep something further down still.
 */
function drawTurnsUnder(view: HTMLElement, element: HTMLElement, offset: number): void {
	const own = element.closest<HTMLElement>('.transcript-turn')
	if (!own) return
	const turns = Array.from(view.querySelectorAll<HTMLElement>('.transcript-turn'))
	const drawn: HTMLElement[] = []
	for (const turn of turns.slice(turns.indexOf(own))) {
		turn.style.contentVisibility = 'visible'
		drawn.push(turn)
		const under = turn.getBoundingClientRect().bottom - element.getBoundingClientRect().top
		if (offset + under >= view.clientHeight) break
	}
	// They are set aside again once a painted frame has kept their sizes.
	requestAnimationFrame(() =>
		requestAnimationFrame(() => {
			for (const turn of drawn) turn.style.contentVisibility = ''
		}),
	)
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
	drawTurnsUnder(view, element, offset)
	// Measured again: the turns just laid out may have changed what stands above the message.
	view.scrollTop += element.getBoundingClientRect().top - view.getBoundingClientRect().top - offset
	return true
}
