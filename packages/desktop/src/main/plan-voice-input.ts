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
	constructor(
		private readonly progress: (final?: boolean) => void,
		private readonly finish: (text: string, review: boolean) => void,
		private readonly language = 'auto',
	) {}
	noteTask(busy: boolean) {
		if (busy && this.pending) this.review = true
		this.busy = busy
	}
	receive(method: string, params: Record<string, unknown>) {
		if (params.role !== 'user') return
		if (method === 'thread/realtime/transcript/delta' && typeof params.delta === 'string') {
			if (!params.delta.trim()) return
			this.pending = true
			if (this.busy) this.review = true
			this.progress()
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
		this.pending = false
		this.review = false
		if (!text || text.length > 4000) {
			// An empty final settles the watchdog without creating a task.
			this.progress(true)
			return
		}
		this.lastFinal = { text, at }
		this.finish(text, review)
	}
}
