/**
 * The glow along the screen edge while Namzu works on this computer, for the systems where the
 * Desktop app draws it (macOS and Linux; on Windows the native helper draws it for the CLI and the
 * Desktop engine alike). It follows the run the working pill follows: the first computer step starts
 * it, the model's pause between steps dims it, the end of the turn takes it away. Deciding whether
 * it shows is here; the windows themselves are in `computer-glow-window.ts`.
 */

export type GlowRun = 'active' | 'waiting' | 'idle'

/** The glow on every display, as one thing. */
export interface GlowSurface {
	/** Shows it, or changes whether it waits. */
	on(waiting: boolean): void
	/** Fades it out and removes the windows. */
	off(): void
}

export interface ComputerGlowHost {
	create(): GlowSurface
	/** The person's setting (`computerUse.screenSignal`), read when a run begins. */
	enabled(): Promise<boolean> | boolean
	/** Whether this system draws it from the app (the native helper draws it on Windows). */
	available: boolean
}

export class ComputerGlow {
	private surface: GlowSurface | undefined
	/** Counts runs, so a setting read that finishes after the run ended shows nothing. */
	private epoch = 0
	private waiting = false

	constructor(private readonly host: ComputerGlowHost) {}

	/** The run changed: begin, wait for the model, or end. */
	run(state: GlowRun): void {
		if (!this.host.available) return
		if (state === 'idle') {
			this.epoch += 1
			this.surface?.off()
			this.surface = undefined
			this.waiting = false
			return
		}
		const waiting = state === 'waiting'
		if (this.surface) {
			if (waiting !== this.waiting) {
				this.waiting = waiting
				this.surface.on(waiting)
			}
			return
		}
		this.waiting = waiting
		const epoch = ++this.epoch
		void Promise.resolve(this.host.enabled())
			.catch(() => true)
			.then((on) => {
				if (!on || epoch !== this.epoch || this.surface) return
				this.surface = this.host.create()
				this.surface.on(this.waiting)
			})
	}

	/** True while the glow is up, for a test. */
	get shown(): boolean {
		return this.surface !== undefined
	}

	close(): void {
		this.run('idle')
	}
}
