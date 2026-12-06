import type { Presence, PresenceMark, ScreenSignal } from '../presence/presence.js'
import { NativeWinProcess, type NativeWinProcessOptions } from './process.js'

/** How often a running glow tells the helper it is still wanted; the helper's own watchdog is 5 s. */
export const GLOW_HEARTBEAT_MS = 1_000

export interface NativePresenceOptions extends NativeWinProcessOptions {
	/** For tests: how the heartbeat is scheduled and stopped. */
	readonly setInterval?: (fn: () => void, ms: number) => unknown
	readonly clearInterval?: (handle: unknown) => void
}

/**
 * The presence overlay drawn by the native helper: the agent's cursor and a
 * frame round the operated window, in two layered, click-through windows the
 * helper owns, and, for the whole run, a glow along the edge of every
 * monitor. None of it takes input or changes the foreground window.
 *
 * The cursor and the frame are not excluded from screen capture. A screenshot
 * may show them, and that is honest: the picture shows where the agent
 * pointed. The glow is the opposite: the helper asks the system to leave its
 * windows out of every capture (a system that cannot keeps only a thin ring and
 * hides it for the length of a screen capture), so the model never sees it.
 *
 * A failure to show any of it never fails an action.
 */
export class NativePresence implements Presence {
	private readonly process: NativeWinProcess
	private readonly every: (fn: () => void, ms: number) => unknown
	private readonly stopEvery: (handle: unknown) => void
	private beat: unknown
	private glowWaiting = false
	private glowEpoch = -1

	/** The run-wide glow. */
	readonly screenSignal: ScreenSignal = {
		on: (waiting) => this.glowOn(waiting),
		off: () => this.glowOff(),
	}

	constructor(options: NativePresenceOptions) {
		this.process = new NativeWinProcess(options)
		this.every =
			options.setInterval ??
			((fn, ms) => {
				const handle = setInterval(fn, ms)
				handle.unref?.()
				return handle
			})
		this.stopEvery =
			options.clearInterval ?? ((handle) => clearInterval(handle as ReturnType<typeof setInterval>))
	}

	mark(mark: PresenceMark): void {
		void this.process
			.request(
				{
					op: 'presence.act',
					windowId: windowIdOf(mark.hwnd),
					kind: mark.kind,
					...(mark.at ? { at: { x: Math.round(mark.at.x), y: Math.round(mark.at.y) } } : {}),
				},
				4_000,
			)
			.catch(() => undefined)
	}

	warm(): void {
		this.process.warm()
	}

	hide(): void {
		// Only a helper that is running has anything to hide.
		if (this.process.isUp)
			void this.process.request({ op: 'presence.hide' }, 4_000).catch(() => undefined)
	}

	release(): void {
		this.stopBeat()
		this.process.release()
	}

	async dispose(): Promise<void> {
		this.stopBeat()
		await this.process.close()
	}

	private glowOn(waiting: boolean): void {
		this.glowWaiting = waiting
		this.sendGlowOn()
		this.beat ??= this.every(() => this.heartbeat(), GLOW_HEARTBEAT_MS)
	}

	private sendGlowOn(): void {
		void this.process
			.request({ op: 'presence.glow_on', ...(this.glowWaiting ? { dim: true } : {}) }, 4_000)
			.then(() => {
				this.glowEpoch = this.process.epoch
			})
			.catch(() => undefined)
	}

	private heartbeat(): void {
		if (!this.process.isUp) return
		// A helper that was started again after it ended has no glow: ask for it once more.
		if (this.glowEpoch !== this.process.epoch) {
			this.glowEpoch = this.process.epoch
			this.sendGlowOn()
			return
		}
		void this.process.request({ op: 'presence.heartbeat' }, 2_000).catch(() => undefined)
	}

	private glowOff(): void {
		this.stopBeat()
		this.glowEpoch = -1
		// Only a helper that is running has a glow to take away.
		if (this.process.isUp)
			void this.process.request({ op: 'presence.glow_off' }, 4_000).catch(() => undefined)
	}

	private stopBeat(): void {
		if (this.beat === undefined) return
		this.stopEvery(this.beat)
		this.beat = undefined
	}
}

function windowIdOf(hwnd: number): string {
	return `w:${hwnd.toString(16).padStart(16, '0')}`
}
