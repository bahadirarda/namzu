/** The app server owns realtime. Only its completed user speech can become a task.
 * Partial words are presentation only. Any overlap with a running task requires review.
 */
export class PlanVoiceInput {
	private pending = ''
	private lastFinal = ''
	private review = false
	private busy = false
	constructor(
		private readonly preview: (text: string) => void,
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
			this.pending = (this.pending + params.delta).slice(-4000)
			if (this.busy) this.review = true
			this.preview(this.pending)
		}
		if (method !== 'thread/realtime/transcript/done' || typeof params.text !== 'string') return
		const text = params.text.trim()
		// V3 sends no stable utterance ID. Never auto-repeat a replayed final.
		const wrongScript =
			this.language === 'tr' &&
			/[\p{Script=Arabic}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hebrew}]/u.test(text)
		const review =
			this.review || this.busy || wrongScript || (!this.pending && text === this.lastFinal)
		if (text) this.lastFinal = text
		this.pending = ''
		this.review = false
		this.preview('')
		if (text && text.length <= 4000) this.finish(text, review)
	}
}
