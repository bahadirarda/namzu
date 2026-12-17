import { randomUUID } from 'node:crypto'
import { panelActionWarning } from '@namzu/sdk'
import type { ControlBarState } from '../shared/control-bar.js'
import { screenReply } from './screen-replies.js'
import { ScreenVoiceEvents } from './screen-voice-events.js'
import type { VoiceIntent } from './voice-intent.js'

interface Output {
	available(): boolean
	refresh(): void
	failed(): void
	completed(answer: string): void
}

/** The peer may propose work. Only an explicit choice can turn it into a panel task. */
export class ScreenVoice {
	private events?: ScreenVoiceEvents
	private timer?: ReturnType<typeof setTimeout>
	private proposal?: { id: string; task: string; expires: number }
	private closed = false
	private last?: { at: number; text: string }
	view?: ControlBarState
	constructor(private readonly host: Output) {}
	get signaled() {
		return !!this.events && !this.closed
	}
	attach(id: string) {
		if (this.closed || this.events) throw new Error('Voice session changed.')
		this.timer = setTimeout(() => this.fail(), 12000)
		this.events = new ScreenVoiceEvents({
			id,
			connected: () => clearTimeout(this.timer),
			failed: () => this.fail(),
			invalidate: () => {
				if (this.proposal) this.clearPresentation()
			},
			result: (value) => this.present(value),
		})
	}
	receive(raw: unknown) {
		this.events?.receive(raw)
	}
	private present(value: VoiceIntent) {
		if (this.closed || !this.host.available()) return
		this.reset()
		if (value.kind === 'task') {
			this.last = undefined
			const id = `voice-proposal:${randomUUID()}`
			this.proposal = { id, task: value.task, expires: performance.now() + 30000 }
			this.timer = setTimeout(() => this.skip(), 30000)
			this.view = {
				running: true,
				approval: {
					id,
					title: 'Run this task?',
					detail: value.task,
					once: false,
					provider: { allow: 'Run', keep: 'Dismiss' },
				},
			}
		} else {
			const text = screenReply(value.kind === 'reply' ? value.text : value.question)
			const error = text && panelActionWarning(text)
			if (!text || error) {
				this.last = undefined
				this.view = { running: false, error: error || 'Please ask again.' }
			} else if (value.kind === 'clarify') {
				this.last = undefined
				this.view = { running: false, result: text }
			} else {
				const at = performance.now()
				// The service can return separate text commands for parts of one answer.
				const joined =
					this.last && at - this.last.at < 700
						? screenReply(`${this.last.text} ${text}`)
						: undefined
				const result = joined || text
				const warning = joined && panelActionWarning(joined)
				if (warning) {
					this.last = undefined
					this.view = { running: false, error: warning }
				} else {
					this.last = { at, text: result }
					this.view = { running: false, result }
					this.host.completed(result)
				}
			}
		}
		this.host.refresh()
	}
	takeProposal(id: string, allow: boolean) {
		const offer = this.proposal
		if (!offer || offer.id !== id) return
		this.skip()
		if (allow === true && performance.now() < offer.expires && this.host.available())
			return offer.task
	}
	private reset() {
		if (this.proposal) clearTimeout(this.timer)
		this.proposal = undefined
		this.view = undefined
	}
	skip() {
		this.events?.discardActive()
		this.clearPresentation()
	}
	private clearPresentation() {
		this.reset()
		this.last = undefined
		this.host.refresh()
	}
	private fail() {
		if (this.closed) return
		const wasShowing = this.view !== undefined
		this.close()
		if (wasShowing) this.host.refresh()
		this.host.failed()
	}
	close() {
		this.closed = true
		this.events?.close()
		clearTimeout(this.timer)
		this.last = undefined
		this.reset()
	}
}
