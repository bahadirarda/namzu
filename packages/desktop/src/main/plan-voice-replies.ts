import { panelActionWarning, panelTools } from '@namzu/sdk'
import type { ControlBarState } from '../shared/control-bar.js'
import { screenReply } from './screen-replies.js'

// The same guard limits the computer tools in the private task session. A
// normal question (including one about software) needs no second model.
export function quickQuestion(text: string): boolean {
	const trimmed = text.trim()
	if (!trimmed || text.length > 4000 || panelTools(text).length !== 0) return false
	return !ambiguousSpokenLaunch(trimmed)
}

// A question mark can be added by dictation. Do not silently change an
// ambiguous question into permission to operate the device.
export function ambiguousSpokenLaunch(text: string): string | undefined {
	const trimmed = text.trim()
	const withoutQuestion = trimmed.replace(/\?+$/u, '')
	if (
		withoutQuestion !== trimmed &&
		/(?:\bopen\s+.+|aç(?:\s+lütfen)?)$/iu.test(withoutQuestion) &&
		panelTools(trimmed).length === 0 &&
		panelTools(withoutQuestion).length > 0
	)
		return /aç(?:\s+lütfen)?$/iu.test(withoutQuestion)
			? 'Bunu soru olarak duydum. Açmamı istiyorsan uygulamanın adını söyleyip “açar mısın” de.'
			: 'I heard a question. To open an app, say “Can you open” followed by the app name.'
	return undefined
}

/** No reply is this late: after this long with nothing heard, the next question pairs again. */
const QUIET_MS = 9000

/** One stream, no utterance IDs. Never associate a late response with a
 * newer question. If turns overlap or an answer is lost, retire this shortcut
 * for the stream. Only the regular user-dictation path can invoke a tool. */
export class PlanVoiceReplies {
	private phase: 'idle' | 'offered' | 'waiting' | 'draining' | 'retired' | 'closed' = 'idle'
	private deadline?: ReturnType<typeof setTimeout>
	private display?: ControlBarState
	private early?: string

	constructor(
		private readonly refresh: () => void,
		private readonly completed: (text: string) => void = () => {},
	) {}

	get view() {
		return this.display
	}

	observeUser(final: boolean) {
		if (this.phase === 'closed') return
		if (this.phase === 'retired') return this.rest()
		if (this.phase !== 'idle') {
			this.retire()
			return
		}
		if (final) {
			this.phase = 'offered'
			this.deadline = setTimeout(() => this.retire(), 2000)
		}
	}

	// Called only after the renderer claimed the exact authenticated user text.
	claim(text: string) {
		this.display = undefined
		if (!quickQuestion(text)) {
			this.skip()
			return false
		}
		if (this.phase !== 'offered') {
			this.retire()
			return false
		}
		this.phase = 'waiting'
		clearTimeout(this.deadline)
		if (this.early) {
			this.reply(this.early)
			return true
		}
		this.display = { running: true, step: 'Replying…' }
		this.deadline = setTimeout(() => this.retire(), 9000)
		this.refresh()
		return true
	}

	reply(text: string) {
		if (this.phase === 'closed') return
		// The host already handled the utterance. Drop its one final while
		// it is still the only possible owner. Any overlap retires pairing
		// in observeUser before another question can be claimed.
		if (this.phase === 'draining') {
			// The wait for it ends here: left running, it would end the next question's instead.
			clearTimeout(this.deadline)
			this.phase = 'idle'
			return
		}
		// The host may have answered an access question or handled an action.
		// An unsolicited assistant message cannot open another turn.
		if (this.phase === 'idle') return
		// IPC can take longer than an answer. Wait for the matching dictation
		// claim before displaying it. A second final makes the pairing ambiguous.
		if (this.phase === 'offered' && !this.early) {
			this.early = screenReply(text)
			if (!this.early) this.retire()
			return
		}
		if (this.phase !== 'waiting') {
			this.retire()
			return
		}
		const result = screenReply(text)
		if (!result) {
			this.retire()
			return
		}
		clearTimeout(this.deadline)
		this.early = undefined
		this.phase = 'idle'
		// This stream has no tools. An unverified claim must never enter recall.
		const error = panelActionWarning(result)
		this.display = error ? { running: false, error } : { running: false, result }
		if (!error) this.completed(result)
		this.refresh()
	}

	private retire() {
		clearTimeout(this.deadline)
		this.early = undefined
		const waiting = this.phase === 'waiting'
		this.phase = 'retired'
		this.rest()
		if (waiting) {
			this.display = { running: false, error: 'No clear reply. Please ask again.' }
			this.refresh()
		}
	}

	/** Pairs again once the stream has been quiet. */
	private rest() {
		if (this.phase === 'closed') return
		clearTimeout(this.deadline)
		this.deadline = setTimeout(() => {
			this.phase = 'idle'
		}, QUIET_MS)
	}

	/** A question offered and not yet claimed is not going to be: the person muted over it. */
	drop(): boolean {
		if (this.phase !== 'offered') return false
		this.skip()
		return true
	}

	/** A locally handled offer can have an early or a pending assistant final. */
	skip() {
		// A quiet wait already under way goes on: nothing else would end it.
		if (this.phase === 'offered' || this.phase === 'waiting') clearTimeout(this.deadline)
		if (this.phase === 'offered') {
			this.phase = this.early ? 'idle' : 'draining'
			// Its reply may never come.
			if (!this.early) this.rest()
		} else if (this.phase === 'waiting') {
			this.phase = 'retired'
			this.rest()
		}
		this.early = undefined
		this.display = undefined
	}

	close() {
		clearTimeout(this.deadline)
		this.early = undefined
		this.phase = 'closed'
		this.display = undefined
	}
}
