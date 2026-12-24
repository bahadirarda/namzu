import { isControlStop } from './voice-endpointing.js'

// V3 has no utterance ID. Only suppress a burst of identical finals with no fresh words.
const REPLAY_WINDOW_MS = 3000

/** The app server owns realtime. Only its completed user speech can become a task.
 * Partial words stay out of the UI. Any overlap with a running task blocks auto-send.
 */
export class PlanVoiceInput {
	private pending = false
	private lastFinal?: { text: string; at: number }
	private review = false
	private busy = false
	private crossedTask = false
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
	/** Words were heard whose sentence has not been handed on yet. A muted voice waits for it. */
	get unfinished(): boolean {
		return this.pending || this.waiting
	}
	/** A finished sentence is held back before it is handed on, with or without words before it. */
	held() {
		this.waiting = true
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
		this.pending = false
		this.waiting = false
		this.review = false
		this.crossedTask = false
		// A final that is not sent counts for a repeat of it all the same.
		const usable = !!text && text.length <= 4000
		if (usable) this.lastFinal = { text, at }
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
