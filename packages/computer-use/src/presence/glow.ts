/**
 * The screen-edge glow's strength over time, as pure state: the same numbers
 * and formulas as `crates/namzu-native-core/src/presence.rs` (`GlowAnimator`),
 * both held to `conformance/namzu-native/presence.json`. The native helper
 * draws the glow on Windows; the Desktop app draws it with this on the other
 * systems, so the two look alike.
 */

/** The glow breathes once every this many ms. */
export const GLOW_PERIOD_MS = 2_000
/** The faintest and the strongest the breathing gets. */
export const GLOW_MIN = 0.3
export const GLOW_MAX = 1
export const GLOW_FADE_IN_MS = 300
export const GLOW_FADE_OUT_MS = 320
/** While the run waits for the model the glow stays on at this share. */
export const GLOW_DIM = 0.35
/** How long going to or from the waiting state takes. */
export const GLOW_DIM_MS = 300
/** A glow nobody has refreshed for this long turns itself off. */
export const GLOW_WATCHDOG_MS = 5_000

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const easeOut = (u: number): number => 1 - (1 - clamp(u, 0, 1)) ** 3
const easeInOut = (u: number): number => {
	const t = clamp(u, 0, 1)
	return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
}

/** The breathing, 0..1: faintest at 0 ms, strongest half a period later. */
export function glowAlpha(ms: number): number {
	const mid = (GLOW_MAX + GLOW_MIN) / 2
	const half = (GLOW_MAX - GLOW_MIN) / 2
	return mid - half * Math.cos((2 * Math.PI * ms) / GLOW_PERIOD_MS)
}

export class GlowTimeline {
	private onAt: number | undefined
	private offAt: number | undefined
	private dim = false
	private dimFrom = 1
	private dimAt = 0
	private beat = 0

	/** Switches the glow on, or, when it is already on, only changes whether it waits. Counts as a heartbeat. */
	on(now: number, dim: boolean): void {
		const live = this.onAt !== undefined && this.offAt === undefined && !this.expired(now)
		this.beat = now
		if (!live) {
			this.onAt = now
			this.offAt = undefined
			this.dim = dim
			this.dimFrom = dim ? GLOW_DIM : 1
			this.dimAt = now
			return
		}
		if (dim !== this.dim) {
			this.dimFrom = this.dimMix(now)
			this.dim = dim
			this.dimAt = now
		}
	}

	off(now: number): void {
		if (this.onAt !== undefined && this.offAt === undefined) this.offAt = this.offTime(now) ?? now
	}

	heartbeat(now: number): void {
		if (this.onAt !== undefined && this.offAt === undefined && !this.expired(now)) this.beat = now
	}

	private expired(now: number): boolean {
		return now - this.beat > GLOW_WATCHDOG_MS
	}

	/** When the fade-out starts: the explicit off, or the watchdog's. */
	private offTime(now: number): number | undefined {
		if (this.onAt === undefined) return undefined
		if (this.offAt !== undefined) return this.offAt
		return this.expired(now) ? this.beat + GLOW_WATCHDOG_MS : undefined
	}

	private dimMix(now: number): number {
		const target = this.dim ? GLOW_DIM : 1
		return this.dimFrom + (target - this.dimFrom) * easeInOut((now - this.dimAt) / GLOW_DIM_MS)
	}

	/** The strength to draw at `now`, 0..1; undefined when nothing is shown. */
	level(now: number): number | undefined {
		if (this.onAt === undefined) return undefined
		let envelope = easeOut((now - this.onAt) / GLOW_FADE_IN_MS)
		const off = this.offTime(now)
		if (off !== undefined) envelope = Math.min(envelope, 1 - (now - off) / GLOW_FADE_OUT_MS)
		if (envelope <= 0) return undefined
		return clamp(envelope * glowAlpha(now - this.onAt) * this.dimMix(now), 0, 1)
	}
}
