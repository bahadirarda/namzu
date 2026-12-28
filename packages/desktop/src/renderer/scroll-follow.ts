// Small pieces of the transcript's follow logic that are decided without a DOM, so they can be
// tested without a clock race. markAuto follows OpenCode's session scroll handling (MIT).

/**
 * The transcript's own room under its content, above the box (style.css has the same number). With
 * the room a turn keeps under its last row, 48px stay free between that row and the box.
 */
export const readingRoom = 32

/**
 * How far under the box's top edge the newest words are before the button to them shows. After a
 * reply finished while the reader was above it, `latestThreshold` is enough.
 */
export const farFromLatest = 200

/** How close to the newest words still counts as having seen the end of a finished reply. */
export const latestThreshold = 48

/** How far from the top the fade under the top edge reaches its full strength. */
export const topFadeDistance = 32

/**
 * Whether a scroll that went from `from` to `top` brought the reader back to the newest words: it
 * went down and arrived within a pixel of the end, or of where the end was when the view was last
 * laid out (words that landed meanwhile are not the reader's to chase), or the reader asked for the
 * end with a key. Being near the end is not enough: a small move up stays where the person put it.
 */
export function returnsToLatest(options: {
	from: number
	top: number
	end: number
	paintedEnd: number
	askedForEnd: boolean
}): boolean {
	const { from, top, end, paintedEnd, askedForEnd } = options
	if (top <= from) return false
	return askedForEnd || end - top <= 1 || Math.abs(paintedEnd - top) <= 1
}

/** Whether a wheel move says the reader is going up, in a view that has somewhere to go. */
export function wheelGoesUp(
	wheel: { deltaX: number; deltaY: number; ctrlKey: boolean },
	scrollTop: number,
): boolean {
	return (
		wheel.deltaY < 0 &&
		!wheel.ctrlKey &&
		Math.abs(wheel.deltaY) > Math.abs(wheel.deltaX) &&
		scrollTop > 0
	)
}

export interface AutoScrollMark {
	/** Record that the code is about to set the scroll position to `top`. */
	mark(top: number): void
	/** Whether a scroll event at `top` is the echo of a recorded programmatic scroll. Consumes the mark. */
	consume(top: number): boolean
}

/**
 * A scroll event does not say who caused it. The code marks the position it sets; the event that
 * arrives at that position within `ttl` is its own echo, not the reader leaving the end. Without
 * this, a reply that grows between the set and the event reads as the reader scrolling up.
 */
export function createAutoScrollMark(ttl = 250, now: () => number = Date.now): AutoScrollMark {
	let pending: { top: number; at: number } | undefined
	return {
		mark(top) {
			pending = { top, at: now() }
		},
		consume(top) {
			const mark = pending
			if (!mark) return false
			if (now() - mark.at > ttl) {
				pending = undefined
				return false
			}
			if (Math.abs(top - mark.top) > 2) return false
			pending = undefined
			return true
		},
	}
}

export interface ReaderInput {
	/** A wheel, touch or key was used on the transcript just now. */
	touch(coastMs?: number): void
	/** A pointer went down on the transcript's scrollbar and has not come up yet. */
	hold(): void
	release(): void
	/** Whether the reader is, or was a moment ago, the one moving the scroller. */
	recent(): boolean
}

/**
 * The browser moves the scroller itself when the page re-lays-out above the view (scroll anchoring),
 * and that scroll event looks the same as the reader's. What tells them apart is input: a scroll the
 * reader made comes with a wheel, touch or key on the transcript, or a pointer on its scrollbar (a dragged
 * scrollbar keeps the pointer down) within `ttl`.
 */
export function createReaderInput(ttl = 300, now: () => number = Date.now): ReaderInput {
	let last = Number.NEGATIVE_INFINITY
	let held = false
	return {
		// `coastMs` extends the window past the call: a finger lifted from a fling keeps scrolling.
		touch(coastMs = 0) {
			last = now() + coastMs
		},
		hold() {
			held = true
			last = now()
		},
		// Only the end of a scrollbar press is the reader's: a pointer that comes up elsewhere (a click
		// on a card's button) must not mark the scroll of the card closing under it as theirs.
		release() {
			if (held) last = now()
			held = false
		},
		recent() {
			return held || now() - last <= ttl
		},
	}
}

/**
 * What a scroll event that the code did not make means for following. Only the reader scrolling up
 * leaves the end; a browser-made shift keeps following (and the view is pinned again), and a return
 * to the end (`atLatest`, see `returnsToLatest`) follows. `following` is whether the transcript was
 * following before the event.
 */
export function readScroll(options: {
	following: boolean
	atLatest: boolean
	movedUp: boolean
	fromReader: boolean
}): { follow: boolean; repin: boolean } {
	const { following, atLatest, movedUp, fromReader } = options
	if (atLatest) return { follow: true, repin: false }
	if (fromReader) return { follow: movedUp ? false : following, repin: false }
	return { follow: following, repin: following }
}

/**
 * How near the top of what is loaded the reader comes before the page before it is read: two fifths
 * of what can be scrolled, never less than 1200px nor more than 6000px.
 */
export function earlierThreshold(scrollHeight: number, clientHeight: number): number {
	return Math.max(1200, Math.min(6000, (scrollHeight - clientHeight) * 0.4))
}

/**
 * Whether going up should read the page before now: there is one, none is on its way, the last read
 * did not fail (the retry is the reader's) and the view is near enough the top.
 */
export function wantsEarlier(
	history: { remaining: number; loading: boolean; failed?: string },
	view: { scrollTop: number; scrollHeight: number; clientHeight: number },
): boolean {
	return (
		history.remaining > 0 &&
		!history.loading &&
		!history.failed &&
		view.scrollTop < earlierThreshold(view.scrollHeight, view.clientHeight)
	)
}

/** Sent up from a row the keyboard moved to: the reader is there, so the view holds still. */
export const readingEvent = 'namzu:reading'

/**
 * Whether something between `target` and the conversation's scroller has its own way up to go: a
 * wheel or an Up key there moves that box, not the conversation.
 */
export function risesInside(target: Element | null, scroller: Element): boolean {
	for (let at = target; at && at !== scroller; at = at.parentElement)
		if (at.scrollTop > 0) return true
	return false
}

/** A row of the conversation: a message, a step, or anything else a turn draws. */
export const transcriptRows =
	'.message, .pal-chat-message, [data-transcript-entry-key], .transcript-turn'

/** A press on one of these does what it says; it is not the reader stopping to read. */
const controls =
	'a, button, summary, input, textarea, select, label, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="switch"], [aria-expanded]'

/** As much of an element as `readsHere` asks. */
export interface PressTarget {
	closest(selectors: string): unknown
	matches(selectors: string): boolean
}

/**
 * Whether a press or a key on `target` says the reader is reading what is there, so the view must
 * stop moving under them: a press on the words of a row, or Enter or Space with a row itself
 * focused. The working line and every control keep the following as it was.
 */
export function readsHere(target: PressTarget, key?: string): boolean {
	if (key !== undefined) return (key === 'Enter' || key === ' ') && target.matches(transcriptRows)
	return (
		!target.closest(controls) && !target.closest('.working') && !!target.closest(transcriptRows)
	)
}
