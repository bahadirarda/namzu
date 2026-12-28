import type { DictationHoldKey } from './dictate-anywhere-platform.js'

/**
 * The key held to speak into another app: hold it, talk, let go. Tapped twice it keeps listening until
 * it is pressed again. The helper watches that one key while the setting is on, and nothing else of
 * the keyboard is known here.
 */

/** How long the key is down before it is taken as held. */
export const HOLD_CONFIRM_MS = 100
/** A press shorter than this is a tap: what it began to hear is dropped. */
export const HOLD_TAP_MS = 250
/** A second press within this long after a tap keeps listening. */
export const HOLD_SECOND_TAP_MS = 400
/** How long until a watch that ended, or could not begin, is asked for again. */
export const HOLD_RETRY_MS = 5_000

/** The part of dictation the key drives. */
export interface HoldDictation {
	begin(): number | undefined
	end(): void
	cancel(): void
	readonly current: number | undefined
}

export interface HoldKeyOptions {
	/** Watches one key until the returned function is called; undefined where it cannot be watched. */
	watch(
		key: DictationHoldKey,
		said: { down(): void; up(): void; other(): void; ended(): void },
	): (() => void) | undefined
	readonly dictation: HoldDictation
	readonly now?: () => number
}

type Gesture = 'idle' | 'pressed' | 'second' | 'holding' | 'latched'

export class HoldKey {
	private key: DictationHoldKey | undefined
	private release: (() => void) | undefined
	private retry: ReturnType<typeof setTimeout> | undefined
	private gesture: Gesture = 'idle'
	private confirming: ReturnType<typeof setTimeout> | undefined
	private pressedAt = 0
	private tappedAt: number | undefined
	/** The take this key began. */
	private take: number | undefined

	constructor(private readonly options: HoldKeyOptions) {}

	/** Watches the chosen key, or nothing where none is chosen. */
	sync(key: DictationHoldKey | undefined): void {
		if (key === this.key && (this.release || !key)) return
		this.unwatch()
		this.key = key
		if (key) this.watch(key)
	}

	dispose(): void {
		this.sync(undefined)
	}

	private watch(key: DictationHoldKey): void {
		const release = this.options.watch(key, {
			down: () => this.down(),
			up: () => this.up(),
			other: () => this.other(),
			ended: () => {
				// A release could not be told any more, so what is listening ends here with its words.
				this.unwatch()
				this.again(key)
			},
		})
		this.release = release
		// A helper that is not built at this moment cannot be asked, and may be at the next.
		if (!release) this.again(key)
	}

	private again(key: DictationHoldKey): void {
		if (this.retry) clearTimeout(this.retry)
		this.retry = setTimeout(() => {
			this.retry = undefined
			if (this.key === key) this.watch(key)
		}, HOLD_RETRY_MS)
	}

	private unwatch(): void {
		if (this.retry) clearTimeout(this.retry)
		this.retry = undefined
		this.release?.()
		this.release = undefined
		const listening = (this.gesture === 'holding' || this.gesture === 'latched') && this.mine()
		this.settle()
		this.tappedAt = undefined
		if (listening) this.options.dictation.end()
	}

	private down(): void {
		if (this.gesture === 'latched') {
			const listening = this.mine()
			this.settle()
			if (listening) {
				this.options.dictation.end()
				return
			}
		}
		this.settle()
		this.pressedAt = this.now()
		const second =
			this.tappedAt !== undefined && this.pressedAt - this.tappedAt <= HOLD_SECOND_TAP_MS
		this.tappedAt = undefined
		this.gesture = second ? 'second' : 'pressed'
		this.confirming = setTimeout(() => this.confirm(), HOLD_CONFIRM_MS)
	}

	private up(): void {
		if (this.gesture === 'pressed') {
			this.settle()
			this.tappedAt = this.now()
			return
		}
		// A second tap quicker than the confirmation is still the second tap.
		if (this.gesture === 'second') {
			this.confirm()
			return
		}
		if (this.gesture !== 'holding') return
		const listening = this.mine()
		this.settle()
		if (!listening) return
		if (this.now() - this.pressedAt >= HOLD_TAP_MS) {
			this.options.dictation.end()
			return
		}
		this.options.dictation.cancel()
		this.tappedAt = this.now()
	}

	/** Another key came while this one was held: it was part of something else. */
	private other(): void {
		const listening = (this.gesture === 'holding' || this.gesture === 'latched') && this.mine()
		this.settle()
		this.tappedAt = undefined
		if (listening) this.options.dictation.cancel()
	}

	private confirm(): void {
		const second = this.gesture === 'second'
		this.settle()
		this.take = this.options.dictation.begin()
		if (this.take !== undefined) this.gesture = second ? 'latched' : 'holding'
	}

	/** Whether what this key began is still under way: Escape and the time limit end it elsewhere. */
	private mine(): boolean {
		return this.take !== undefined && this.options.dictation.current === this.take
	}

	private settle(): void {
		if (this.confirming) clearTimeout(this.confirming)
		this.confirming = undefined
		this.gesture = 'idle'
	}

	private now(): number {
		return (this.options.now ?? Date.now)()
	}
}
