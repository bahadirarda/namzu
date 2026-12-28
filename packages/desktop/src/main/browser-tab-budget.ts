/**
 * How many pages off the screen stay alive. Past that, the ones looked at longest ago are put to
 * sleep: the page is closed and its place, list and scroll are kept, and showing the tab reads it
 * again.
 */

export const MAX_HIDDEN_LIVE_PAGES = 32
/** A conversation's chosen tab is left alone this long after it was last on screen. */
export const CHOSEN_TAB_KEPT_MS = 30 * 60 * 1000

export interface HiddenPage {
	/** When it was last on screen, or made. */
	seenAt: number
	/** Whether it may be put to sleep at all. */
	free: boolean
}

/**
 * Which pages to try, longest unseen first, and how many of them have to sleep for the rest to
 * be within the budget.
 */
export function pagesToSleep<T extends HiddenPage>(
	hidden: readonly T[],
	budget: number = MAX_HIDDEN_LIVE_PAGES,
): { over: number; candidates: T[] } {
	const over = Math.max(0, hidden.length - budget)
	const candidates = over
		? hidden.filter((page) => page.free).sort((a, b) => a.seenAt - b.seenAt)
		: []
	return { over, candidates }
}
