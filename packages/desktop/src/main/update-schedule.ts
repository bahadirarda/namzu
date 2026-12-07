/**
 * When Desktop looks for a new release. One small schedule serves the app's own feed and the
 * engine feed; each passes what a check does and gets back when to look next.
 *
 * - The first check is 30 seconds after the schedule starts.
 * - After that, one check every 15 minutes while the app runs. A check of a feed that has not
 *   changed costs one conditional request (see `update-layout-updater.ts`), so this is cheap.
 * - A nudge (the window gained focus, the machine woke, the network came back) checks at once, but
 *   only when the last check is older than five minutes.
 * - A failed check backs off: 2, 4, 8, 16, 32 minutes, then every hour, until one succeeds.
 *   Nudges wait out a back-off too.
 * - Two checks never start less than a minute apart, whatever asked for them.
 */

export const firstCheckDelayMs = 30_000
export const pollIntervalMs = 15 * 60_000
/** A focus, wake or network-back nudge checks only when the last check is at least this old. */
export const nudgeMinAgeMs = 5 * 60_000
export const minCheckGapMs = 60_000
export const backoffBaseMs = 2 * 60_000
export const backoffMaxMs = 60 * 60_000

/** The wait after the `failures`-th failure in a row (1 or more). */
export function backoffMs(failures: number): number {
	return Math.min(backoffMaxMs, backoffBaseMs * 2 ** Math.max(0, failures - 1))
}

export type CheckTrigger = 'first' | 'poll' | 'focus' | 'resume' | 'online'

export interface CheckReport {
	outcome: 'ok' | 'error' | 'skipped'
	/** A few fixed words for the log line: never a URL, a path or a token. */
	detail?: string
}

export interface ScheduleClock {
	now(): number
	/** Runs once, unless the returned function is called first. */
	after(ms: number, run: () => void): () => void
}

export interface UpdateScheduleDeps {
	clock: ScheduleClock
	run: (trigger: CheckTrigger) => Promise<CheckReport>
	/** One line per check: what asked, how it ended, when the next one is due. */
	record?: (detail: string) => void
	firstDelayMs?: number
	pollMs?: number
}

export class UpdateSchedule {
	private cancel?: () => void
	private lastStartedAt?: number
	private failures = 0
	private notBefore = 0
	private running = false
	private started = false
	private stopped = false

	constructor(private readonly deps: UpdateScheduleDeps) {}

	start(): void {
		if (this.started || this.stopped) return
		this.started = true
		this.arm(this.deps.firstDelayMs ?? firstCheckDelayMs, 'first')
	}

	stop(): void {
		this.stopped = true
		this.cancel?.()
		this.cancel = undefined
	}

	/**
	 * The app has a reason to look again. Ignored before the first check (the 30 seconds stand), while
	 * a check runs, inside a back-off, and when the last check is younger than five minutes.
	 */
	nudge(trigger: Exclude<CheckTrigger, 'first' | 'poll'>): void {
		if (!this.started || this.stopped || this.running) return
		if (this.lastStartedAt === undefined) return
		const now = this.deps.clock.now()
		if (now - this.lastStartedAt < nudgeMinAgeMs) return
		if (now < this.notBefore) return
		void this.fire(trigger)
	}

	/** A check the person asked for ran outside the schedule: count it, and look again a poll later. */
	noteManual(report: CheckReport): void {
		if (!this.started || this.stopped) return
		this.lastStartedAt = this.deps.clock.now()
		this.settle(report)
	}

	private arm(ms: number, trigger: CheckTrigger): void {
		this.cancel?.()
		this.cancel = this.deps.clock.after(ms, () => {
			this.cancel = undefined
			if (this.stopped) return
			const now = this.deps.clock.now()
			if (this.running) return this.arm(minCheckGapMs, trigger)
			if (this.lastStartedAt !== undefined && now - this.lastStartedAt < minCheckGapMs)
				return this.arm(minCheckGapMs - (now - this.lastStartedAt), trigger)
			void this.fire(trigger === 'first' ? 'first' : 'poll')
		})
	}

	private async fire(trigger: CheckTrigger): Promise<void> {
		this.cancel?.()
		this.cancel = undefined
		this.running = true
		this.lastStartedAt = this.deps.clock.now()
		let report: CheckReport
		try {
			report = await this.deps.run(trigger)
		} catch {
			report = { outcome: 'error', detail: 'check threw' }
		} finally {
			this.running = false
		}
		this.settle(report, trigger)
	}

	private settle(report: CheckReport, trigger?: CheckTrigger): void {
		let next: number
		if (report.outcome === 'error') {
			this.failures += 1
			next = backoffMs(this.failures)
			this.notBefore = this.deps.clock.now() + next
		} else {
			if (report.outcome === 'ok') this.failures = 0
			this.notBefore = 0
			next = this.deps.pollMs ?? pollIntervalMs
		}
		this.deps.record?.(
			`${trigger ?? 'manual'}: ${report.detail ?? report.outcome}; ${report.outcome}` +
				`${this.failures > 0 ? `, ${this.failures} in a row` : ''}; next in ${Math.round(next / 1000)} s`,
		)
		if (!this.stopped) this.arm(next, 'poll')
	}
}

/**
 * Says when the network came back. `isOnline` is read every `everyMs`; the moment it turns from
 * false to true, `onReturn` runs once. Returns a function that stops it.
 */
export function watchNetwork(deps: {
	isOnline: () => boolean
	every: (ms: number, run: () => void) => () => void
	everyMs?: number
	onReturn: () => void
}): () => void {
	let was = deps.isOnline()
	return deps.every(deps.everyMs ?? 20_000, () => {
		let now: boolean
		try {
			now = deps.isOnline()
		} catch {
			return
		}
		if (now && !was) deps.onReturn()
		was = now
	})
}
