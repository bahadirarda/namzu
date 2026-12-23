import { isControlStop } from './voice-endpointing.js'

// V3 has no utterance ID. Only suppress a burst of identical finals with no fresh words.
const REPLAY_WINDOW_MS = 3000

/** What was said, without the case, spacing and punctuation a final adds to its parts. */
const spoken = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** The app server owns realtime. Only its completed user speech can become a task.
 * Partial words stay out of the UI. Any overlap with a running task blocks auto-send.
 */
export class PlanVoiceInput {
	private pending = false
	private lastFinal?: { text: string; at: number }
	private review = false
	private busy = false
	private crossedTask = false
	private muted = false
	/** A mute fell into the sentence under way: it is not offered, also when it ends after the mute. */
	private cut = false
	/** The partial words heard of it since the mute was lifted. */
	private since = ''
	/** A finished sentence was received and is held back, so it is not heard here yet. */
	private waiting = false
	constructor(
		private readonly progress: (final?: boolean) => void,
		private readonly finish: (text: string, review: boolean) => void,
		private readonly language = 'auto',
		private readonly stopTask?: () => void,
	) {}
	noteTask(busy: boolean) {
		if (busy !== this.busy && this.pending) this.crossedTask = true
		if (busy && this.pending) this.review = true
		this.busy = busy
	}
	/** The person muted, or no longer does. What they said up to here is not sent. A stop is. */
	mute(muted: boolean) {
		this.muted = muted
		if (!muted) {
			// What a mute cut is never offered: only what is said from here on can need a review.
			this.since = ''
			this.review = false
		} else if (this.pending || this.waiting) this.cut = true
	}
	/** A finished sentence is held back before it is handed on, with or without words before it:
	 * a mute meanwhile is a mute over it. */
	held() {
		this.waiting = true
		if (this.muted) this.cut = true
		if (this.busy) this.review = true
	}
	receive(
		method: string,
		params: Record<string, unknown>,
	): 'delta' | 'offer' | 'handled' | 'held' | undefined {
		if (params.role !== 'user') return
		if (method === 'thread/realtime/transcript/delta' && typeof params.delta === 'string') {
			if (!params.delta.trim()) return
			this.pending = true
			if (this.muted) this.cut = true
			else if (this.cut) this.since += params.delta
			if (this.busy) this.review = true
			this.progress()
			return 'delta'
		}
		if (method !== 'thread/realtime/transcript/done' || typeof params.text !== 'string') return
		const text = params.text.trim()
		const at = performance.now()
		const replay =
			!this.pending && this.lastFinal?.text === text && at - this.lastFinal.at < REPLAY_WINDOW_MS
		const wrongScript =
			this.language === 'tr' &&
			/[\p{Script=Arabic}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hebrew}]/u.test(text)
		const review = this.review || this.busy || wrongScript || replay
		const currentTask = this.busy && !this.crossedTask && !wrongScript && !replay
		// The sentence a mute cut may never end. A final that holds what was heard since, and nothing
		// else, is a new one. One that holds more, or nothing of it, is still the cut one.
		const since = this.cut ? spoken(this.since) : ''
		const muted = this.muted || (this.cut && !(since && spoken(text) === since))
		// A late end of the cut one leaves the newer sentence under way.
		this.pending = muted && !!since && !spoken(text).endsWith(since)
		this.waiting = false
		this.review = false
		this.crossedTask = false
		this.cut = false
		// A final that is not sent counts for a repeat of it all the same.
		const usable = !!text && text.length <= 4000
		if (usable) this.lastFinal = { text, at }
		if (muted) {
			if (this.stopTask && isControlStop(text) && currentTask) this.stopTask()
			return 'handled'
		}
		if (!usable) {
			// An empty final settles the watchdog without creating a task.
			this.progress(true)
			return 'held'
		}
		if (this.stopTask && isControlStop(text)) {
			if (currentTask) this.stopTask()
			return 'handled'
		}
		this.finish(text, review)
		return review ? 'held' : 'offer'
	}
}
