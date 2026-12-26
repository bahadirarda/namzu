/**
 * Restarting into a downloaded update while nobody uses the computer. Only for a person who turned
 * it on: a restart is otherwise theirs to ask for. It waits for an hour without input, for the same
 * blockers the manual restart waits for, and for every message box to be empty. A restart that
 * failed is not tried again until the person has used the computer since.
 */
export const IDLE_UPDATE_SECONDS = 60 * 60
export const IDLE_UPDATE_CHECK_MS = 60 * 1000

export interface IdleUpdateHost {
	/** The setting. */
	enabled(): boolean
	/** `ready` with a downloaded version; `failed` when the last restart did not finish. */
	state(): { ready: boolean; failed: boolean }
	/** Seconds without input. */
	idleSeconds(): number
	/** Whether anything is in the way, read now. */
	blocked(): Promise<boolean>
	/**
	 * Restart into the update, looking once more just before the app stops. False when it failed:
	 * something in the way, or the person coming back, is no failure and is tried at the next look.
	 */
	install(): Promise<boolean>
	now(): number
}

export class IdleUpdate {
	private suspended = false
	private looking = false
	private failedAt: number | undefined
	private timer: ReturnType<typeof setInterval> | undefined

	constructor(private readonly host: IdleUpdateHost) {}

	start(): void {
		if (this.timer) return
		this.timer = setInterval(() => void this.look(), IDLE_UPDATE_CHECK_MS)
		this.timer.unref?.()
	}

	dispose(): void {
		if (this.timer) clearInterval(this.timer)
		this.timer = undefined
	}

	/** A sleeping computer restarts nothing. */
	suspend(): void {
		this.suspended = true
	}

	resume(): void {
		this.suspended = false
	}

	/** One look: restart if every condition holds now. */
	async look(): Promise<void> {
		if (this.looking || this.suspended || !this.host.enabled()) return
		const state = this.host.state()
		if (!state.ready) return
		if (state.failed) this.failedAt ??= this.host.now()
		if (!this.mayTry()) return
		this.looking = true
		try {
			if (await this.host.blocked()) return
			// Reading the blockers takes a moment, and the person may have come back.
			if (this.suspended || !this.host.enabled() || !this.mayTry()) return
			this.failedAt = undefined
			if (!(await this.host.install())) this.failedAt = this.host.now()
		} finally {
			this.looking = false
		}
	}

	private mayTry(): boolean {
		const idle = this.host.idleSeconds()
		if (idle < IDLE_UPDATE_SECONDS) return false
		return this.failedAt === undefined || idle * 1000 < this.host.now() - this.failedAt
	}
}
