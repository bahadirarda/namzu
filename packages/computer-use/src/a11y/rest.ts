/**
 * Waiting for a window to come to rest after an input, from what its accessibility host reports.
 *
 * The first `budgetMs` are one wait, as it always was: a window that changed
 * and stayed quiet, or did not change at all, is answered then. One that is
 * still changing at the end of it, or whose app is busy or loading, is looked
 * at again in short waits until it is at rest, for at most `maxMs` in all.
 */
import type { A11yWaitResult, AccessibilityBackend } from './interface.js'

/** How long a window has to stay unchanged to count as at rest, ms. */
export const SETTLE_QUIET_MS = 120

export interface RestRequest {
	readonly windowId: string
	/** The marker taken before the input. */
	readonly since?: number
	readonly budgetMs: number
	/** Absent, `budgetMs` is the limit. */
	readonly maxMs?: number
}

export interface Rest {
	readonly waitedMs: number
	readonly changed: boolean
	/** The window was still changing, loading or not answering when the wait ended. */
	readonly unfinished?: true
}

const moving = (wait: A11yWaitResult): boolean =>
	(wait.changed && wait.settled === false) || wait.busy === true

export async function waitForRest(
	host: Pick<AccessibilityBackend, 'seq' | 'waitForChange'>,
	request: RestRequest,
	signal?: AbortSignal,
): Promise<Rest> {
	const { windowId, since, budgetMs, maxMs = budgetMs } = request
	const quietMs = Math.min(SETTLE_QUIET_MS, budgetMs)
	const started = performance.now()
	let last = await host.waitForChange(
		{ windowId, ...(since !== undefined ? { since } : {}), quietMs, timeoutMs: budgetMs },
		signal,
	)
	let changed = last.changed
	let waitedMs = last.settledMs
	// Long enough for one change and the quiet after it.
	const look = quietMs * 2
	while (moving(last) && performance.now() - started + look <= maxMs) {
		try {
			const mark = await host.seq(undefined, signal)
			// Past the budget only the window's shape counts (controls coming, going, moving): a
			// value that ticks by itself, as a clock or a terminal's output does, holds nothing up.
			last = await host.waitForChange(
				{ windowId, since: mark, quietMs, timeoutMs: look, kinds: ['structure', 'location'] },
				signal,
			)
		} catch (error) {
			if (signal?.aborted) throw error
			// The budget is spent and the window was not at rest: the fixed wait is not owed again.
			waitedMs = Math.round(performance.now() - started)
			break
		}
		changed ||= last.changed
		waitedMs = Math.round(performance.now() - started)
	}
	return { waitedMs, changed, ...(moving(last) ? { unfinished: true as const } : {}) }
}
