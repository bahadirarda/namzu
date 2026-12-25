import type { ContextDetail, ContextReport } from '../shared/context-protocol.js'

export const CONTEXT_REFRESH_MS = 400

export interface ContextRead {
	report?: ContextReport
	/** The engine has not counted yet, or cannot say. */
	empty?: true
	error?: true
	loading: boolean
}

export interface ContextReaderOptions {
	ask: (detail: ContextDetail) => Promise<ContextReport | null>
	publish: (read: ContextRead) => void
	/** Runs `run` after `ms`; returns a function that cancels it. Injected so tests never wait. */
	schedule: (run: () => void, ms: number) => () => void
}

/**
 * Asks the engine where the window goes while the panel is open: once when it opens (with the
 * lists), then again after each usage notice, at most once every 400 ms. Only the newest answer
 * counts, and an answer that fails keeps what is already on screen.
 */
export class ContextReader {
	private latest = 0
	private isOpen = false
	private cancel: (() => void) | undefined
	private current: ContextRead = { loading: false }
	private lists: ContextReport['lists']
	constructor(private readonly options: ContextReaderOptions) {}
	open(): void {
		this.isOpen = true
		this.request('full')
	}
	/** A usage notice arrived. */
	usageChanged(): void {
		if (!this.isOpen || this.cancel) return
		this.cancel = this.options.schedule(() => {
			this.cancel = undefined
			if (this.isOpen) this.request('summary')
		}, CONTEXT_REFRESH_MS)
	}
	close(): void {
		this.isOpen = false
		this.latest++
		this.cancel?.()
		this.cancel = undefined
	}
	/** The answer to a change: newer than anything asked for before it, so nothing older replaces it. */
	take(report: ContextReport): void {
		if (!this.isOpen) return
		this.latest++
		this.set({ loading: false, report: this.withLists(report) })
	}
	/**
	 * An answer a newer request has passed: its figures are old, and its lists are still the only
	 * ones asked for.
	 */
	private listsOf(late: ContextReport): void {
		if (!late.lists || this.lists) return
		this.lists = late.lists
		const { report } = this.current
		if (report) this.set({ ...this.current, report: this.withLists(report) })
	}
	/** A short answer keeps the lists of the last full one. */
	private withLists(report: ContextReport): ContextReport {
		if (report.lists) this.lists = report.lists
		return report.lists || !this.lists ? report : { ...report, lists: this.lists }
	}
	private request(detail: ContextDetail): void {
		const mine = ++this.latest
		this.set({ ...this.current, loading: true })
		this.options.ask(detail).then(
			(report) => {
				if (!this.isOpen) return
				if (this.latest !== mine) {
					if (report) this.listsOf(report)
					return
				}
				if (!report) {
					this.set({ loading: false, empty: true })
					return
				}
				this.set({ loading: false, report: this.withLists(report) })
			},
			() => {
				if (this.latest !== mine || !this.isOpen) return
				const { report } = this.current
				this.set({ loading: false, ...(report ? { report } : { error: true }) })
			},
		)
	}
	private set(next: ContextRead): void {
		this.current = next
		this.options.publish(next)
	}
}
