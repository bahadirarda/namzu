import { type PulseTarget, pulseRow } from './settings-row.js'

/** The part of a row the landing touches. */
export interface LandingRow extends PulseTarget {
	tabIndex: number
	getBoundingClientRect(): { top: number; height: number }
	/** The first control inside the row that can take the focus, if any. */
	firstControl(): { focus(options?: { preventScroll?: boolean }): void } | null
	focus(options?: { preventScroll?: boolean }): void
}

/** The part of the content column the landing scrolls. */
export interface LandingColumn {
	scrollTop: number
	getBoundingClientRect(): { top: number; height: number }
}

/** Everything the landing reads from the page, so it runs without one in a test. */
export interface LandingHost {
	rowFor(id: string): LandingRow | null
	/** True when the focus fell to the page or the dialog itself, not to a control the person chose. */
	focusLost(): boolean
	setTimer(run: () => void, ms: number): unknown
	clearTimer(handle: unknown): void
	/** Calls back on every change under the column; returns how to stop watching. `null` where it cannot. */
	watch(column: LandingColumn, run: () => void): (() => void) | null
}

const SETTLE_DELAYS = [60, 200, 600]

/**
 * A search result or a link lands on one setting: the content column scrolls to its row, the row
 * pulses and takes the focus. The row pulses once however many times the landing is repeated (the
 * settle timers and the watch for a late row each land again). Returns how to stop everything.
 */
export function landOnSetting(
	focusId: string,
	column: LandingColumn | null,
	host: LandingHost,
): () => void {
	let pulsed = false
	let stopPulse: () => void = () => {}
	const land = (): boolean => {
		const row = host.rowFor(focusId)
		if (!row) return false
		if (!pulsed) {
			pulsed = true
			stopPulse = pulseRow(
				row,
				(done, ms) => host.setTimer(done, ms),
				(handle) => host.clearTimer(handle),
			)
		}
		// Only the content column scrolls. scrollIntoView would also move the dialog's own frame
		// when the row sits near the end and the column cannot centre it, cutting off the title.
		if (column) {
			const box = column.getBoundingClientRect()
			const at = row.getBoundingClientRect()
			column.scrollTop += at.top - box.top - Math.max(0, (box.height - at.height) / 2)
		}
		const control = row.firstControl()
		if (control) control.focus({ preventScroll: true })
		else {
			// A row with nothing to press (a list) takes the focus itself.
			row.tabIndex = -1
			row.focus({ preventScroll: true })
		}
		return true
	}
	// A row can lose the focus to the dialog a moment after it took it (About does, as the dialog
	// settles): look again shortly, and take it back only when it fell to the dialog itself.
	const timers: unknown[] = []
	const settle = () => {
		for (const delay of SETTLE_DELAYS)
			timers.push(
				host.setTimer(() => {
					if (host.focusLost()) land()
				}, delay),
			)
	}
	const clear = () => {
		for (const timer of timers) host.clearTimer(timer)
		stopPulse()
	}
	if (land()) {
		settle()
		return clear
	}
	// Some rows are drawn once their facts arrive (About, the engine's list): land when it is there.
	if (!column) return () => {}
	let stopWatch: (() => void) | null = null
	stopWatch = host.watch(column, () => {
		if (!land()) return
		stopWatch?.()
		settle()
	})
	if (!stopWatch) return () => {}
	return () => {
		stopWatch?.()
		clear()
	}
}

/** The landing host for the real page. */
export function domLanding(): LandingHost {
	return {
		rowFor(id) {
			const row = document.getElementById(`setting-${id}`)
			if (!row) return null
			// A row under a folded "Advanced" heading is opened before it is landed on.
			const fold = row.closest('details.settings-advanced')
			if (fold && !(fold as HTMLDetailsElement).open) (fold as HTMLDetailsElement).open = true
			return Object.assign(row, {
				firstControl: () =>
					row.querySelector<HTMLElement>(
						'input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled, .settings-row-help), summary, [tabindex]',
					),
			}) as unknown as LandingRow
		},
		focusLost() {
			const at = document.activeElement
			return !at || at === document.body || at.classList.contains('settings-dialog')
		},
		setTimer: (run, ms) => window.setTimeout(run, ms),
		clearTimer: (handle) => window.clearTimeout(handle as number),
		watch(column, run) {
			if (typeof MutationObserver === 'undefined') return null
			const observer = new MutationObserver(run)
			observer.observe(column as unknown as Node, { childList: true, subtree: true })
			return () => observer.disconnect()
		},
	}
}
