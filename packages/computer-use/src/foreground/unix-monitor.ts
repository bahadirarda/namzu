import type { ForegroundMonitor, MonitorBurstEnd, MonitorState } from './types.js'

/**
 * What a Linux or macOS desktop says about the person right now. Every field
 * is a plain reading; `UnixInputMonitor` turns a series of them into the
 * {@link MonitorState} the foreground ladder reads, so the same ladder (and
 * its pause notice) serves every platform.
 */
export interface UnixDesktopReading {
	/** Milliseconds since the person last touched the keyboard or mouse. */
	readonly idleMs: number
	/** The native count of physical keyboard and mouse events, when available. */
	readonly inputRevision?: number
	/** The same count without plain pointer movement, when available. */
	readonly actionRevision?: number
	/** Count of real Escape presses since the probe started; absent when it cannot see them. */
	readonly escapes?: number
	/**
	 * The window the person is working in. `hwnd` is whatever the adapter that
	 * acts calls that window in its quiet checks (`pid:4242` on Linux, where
	 * the check is per application; a window number on macOS).
	 */
	readonly front: {
		readonly hwnd: string
		readonly pid: number
		readonly exe: string
	} | null
	readonly cursor?: { readonly x: number; readonly y: number }
}

export interface UnixDesktopProbe {
	/** False when this desktop gives no way to see Escape: a burst's result then says so. Default true. */
	readonly escape?: boolean
	/** Throws with the reason when the person's keyboard and mouse cannot be seen on this desktop. */
	start(): Promise<void>
	read(): Promise<UnixDesktopReading>
	dispose?(): Promise<void>
}

/**
 * A {@link ForegroundMonitor} for desktops where Namzu watches the person
 * and acts in the background: it reports idle time, the window in front and
 * Escape, and never raises a window or sends input, so a burst (`begin` and
 * `end`) is only ever refused or passed through.
 *
 * Input Namzu sends in the background (an accessibility action, a message to
 * one window) does not reset the system's idle time, so `userIdleMs` is the
 * person's own. `userInputs` counts the times idle time dropped between two
 * readings, which is a person's input arriving.
 */
export class UnixInputMonitor implements ForegroundMonitor {
	private started = false
	private lastIdle: number | undefined
	private inputs = 0
	private escapes = 0
	private burstInputs = 0
	private burstEscapes = 0

	constructor(private readonly probe: UnixDesktopProbe) {}

	get running(): boolean {
		return this.started
	}

	/** Whether a press of Escape can be seen at all on this desktop. */
	get escapeAvailable(): boolean {
		return this.probe.escape !== false
	}

	async start(): Promise<void> {
		if (this.started) return
		await this.probe.start()
		this.started = true
	}

	private async sample(): Promise<UnixDesktopReading> {
		const reading = await this.probe.read()
		if (this.lastIdle !== undefined && reading.idleMs < this.lastIdle) this.inputs += 1
		this.lastIdle = reading.idleMs
		if (reading.escapes !== undefined && reading.escapes > this.escapes)
			this.escapes = reading.escapes
		return reading
	}

	async state(): Promise<MonitorState> {
		const reading = await this.sample()
		return {
			userIdleMs: reading.idleMs,
			...(reading.inputRevision !== undefined ? { inputRevision: reading.inputRevision } : {}),
			...(reading.actionRevision !== undefined ? { actionRevision: reading.actionRevision } : {}),
			userInputs: this.inputs,
			escapes: this.escapes,
			foreground: reading.front
				? {
						hwnd: reading.front.hwnd,
						pid: reading.front.pid,
						exe: reading.front.exe,
						elevated: false,
					}
				: null,
			cursor: reading.cursor ?? { x: 0, y: 0 },
			desktop: 'Default',
			selfElevated: false,
		}
	}

	async begin(args: {
		readonly idleMs?: number
	}): ReturnType<ForegroundMonitor['begin']> {
		const state = await this.state()
		this.burstInputs = state.userInputs
		this.burstEscapes = state.escapes
		if (args.idleMs !== undefined && state.userIdleMs < args.idleMs)
			return { ...state, refused: true }
		return state
	}

	async end(): Promise<MonitorBurstEnd> {
		const state = await this.state()
		return {
			inputsDuring: state.userInputs - this.burstInputs,
			escapesDuring: state.escapes - this.burstEscapes,
			restoredForeground: false,
			restoredCursor: false,
			restoreNote: 'the burst had no window to put back',
		}
	}

	async release(): Promise<void> {
		// No lease file is held for this monitor's sake: nothing was raised and nothing is left to put back.
	}

	async dispose(): Promise<void> {
		this.started = false
		await this.probe.dispose?.()
	}
}
