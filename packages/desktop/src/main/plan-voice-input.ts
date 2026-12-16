/** The app server owns realtime. Only its completed user speech can become a task.
 * Partial words stay out of the UI. Any overlap with a running task blocks auto-send.
 */
export class PlanVoiceInput {
	private pending = false
	private lastFinal = ''
	private review = false
	private busy = false
	constructor(
		private readonly progress: () => void,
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
			if (!params.delta) return
			this.pending = true
			if (this.busy) this.review = true
			this.progress()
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
		this.pending = false
		this.review = false
		if (text && text.length <= 4000) this.finish(text, review)
	}
}
