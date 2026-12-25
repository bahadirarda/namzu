/**
 * Moves the running engine hosts onto a newer engine that was installed while the app was open.
 * The decision lives here, free of processes and clocks: when it is safe, what happens when the new
 * engine will not start, and that each engine is switched to once. The hosts are restarted the way
 * the app already restarts a stuck engine; the engine delivery's launcher then picks the build, and
 * goes back to the previous one when the new one fails.
 */

export interface EngineSwitchDeps {
	/** The installed engine a host started now would run; undefined when engines do not change. */
	target(): string | undefined
	/** True when some host that is up runs another build than `version`. */
	behind(version: string): boolean
	/** True while a reply, a question, a Pal's turn, a scheduled run, background work, a download or a setup is under way. */
	busy(): boolean | Promise<boolean>
	/**
	 * Restarts every idle host that is not on `version`; resolves when they are up again, with how
	 * many were left alone because they had a reply or a question open.
	 */
	restart(version: string, options: { force: boolean }): Promise<{ skipped: number }>
	/** True when `version` was tried and given up for a real failure. */
	gaveUp(version: string): boolean
	/** Said once, when the new engine would not start and the previous one is back. */
	wentBack(version: string): void
	log?(event: string, data: Record<string, unknown>): void
}

export type EngineSwitchOutcome = 'nothing' | 'waiting' | 'switched' | 'went-back'

/** An engine that could not be put on every host is tried this many times in all. */
const MAX_TRIES = 3

export class EngineSwitcher {
	private running: Promise<EngineSwitchOutcome> | undefined
	private readonly tries = new Map<string, number>()
	private readonly finished = new Set<string>()

	constructor(private readonly deps: EngineSwitchDeps) {}

	/** Looks once: switches now when it is safe, otherwise leaves it for the next look. */
	consider(): Promise<EngineSwitchOutcome> {
		if (this.running) return this.running
		const run = this.look().finally(() => {
			this.running = undefined
		})
		this.running = run
		return run
	}

	/** "Use it now": switches without waiting for the engine to be idle (the caller has asked the person). */
	async now(): Promise<EngineSwitchOutcome> {
		await this.running?.catch(() => undefined)
		const version = this.deps.target()
		if (!version || !this.deps.behind(version)) return 'nothing'
		return this.switchTo(version, true)
	}

	/**
	 * The person asked: looks again at an engine this run had stopped trying, without interrupting
	 * anything. An engine given up for a real failure stays given up.
	 */
	async retry(): Promise<EngineSwitchOutcome> {
		await this.running?.catch(() => undefined)
		const version = this.deps.target()
		if (!version || this.deps.gaveUp(version)) return 'nothing'
		this.finished.delete(version)
		this.tries.delete(version)
		return this.consider()
	}

	private async look(): Promise<EngineSwitchOutcome> {
		const version = this.deps.target()
		if (!version || this.finished.has(version) || !this.deps.behind(version)) return 'nothing'
		if (await this.deps.busy()) return 'waiting'
		return this.switchTo(version, false)
	}

	private async switchTo(version: string, force: boolean): Promise<EngineSwitchOutcome> {
		const tries = (this.tries.get(version) ?? 0) + 1
		this.tries.set(version, tries)
		this.deps.log?.('engine-switch', { version, tries })
		let skipped = 0
		try {
			skipped = (await this.deps.restart(version, { force })).skipped
		} catch {
			// A restart that failed leaves the hosts as they were; the next look tries again.
		}
		if (!this.deps.behind(version)) {
			this.finished.add(version)
			return 'switched'
		}
		if (skipped > 0) {
			// A host that was busy is not a failed try: it is switched when it is idle.
			this.tries.set(version, tries - 1)
			return 'waiting'
		}
		const target = this.deps.target()
		if (this.deps.gaveUp(version) || target !== version) {
			this.finished.add(version)
			this.deps.wentBack(version)
			return 'went-back'
		}
		if (tries >= MAX_TRIES) this.finished.add(version)
		return 'waiting'
	}
}
