import type { DesktopEvent } from '../shared/protocol.js'
import { COMPUTER_TOOL } from './computer-grants.js'

/** Never clip a long answer into a possibly misleading fragment. Rich text belongs in chat. */
export function screenReply(result: string | undefined): string | undefined {
	const text = result?.trim()
	if (
		!text ||
		text.length > 140 ||
		/[\r\n`<>]|\]\(|https?:\/\/|[\u202a-\u202e\u2066-\u2069]/iu.test(text)
	)
		return undefined
	return text.replace(/\*\*([^*]+)\*\*/gu, '$1').replace(/\s+/gu, ' ')
}

interface ReplyHost {
	enabled(): boolean
	canShow(sessionId: string): boolean
	show(text: string): () => void
}

/**
 * Follow only the latest live prompt. Track no message content while the task runs.
 * Only the settled result is eligible, never a tool result, a chunk or a child reply.
 */
export class ScreenReplies {
	private turn?: { sessionId: string; screen: boolean }
	private dismiss?: () => void

	constructor(private readonly host: ReplyHost) {}

	observe(event: DesktopEvent): void {
		if (event.kind === 'prompt') {
			this.close()
			if (!event.wake && this.host.enabled())
				this.turn = { sessionId: event.sessionId, screen: false }
			return
		}
		if (event.kind === 'permission' || event.kind === 'conversation-removed') {
			this.hide()
			if (event.kind === 'conversation-removed' && this.turn?.sessionId === event.sessionId)
				this.turn = undefined
			return
		}
		if (event.kind === 'update' && event.update.kind === 'tool_call') {
			if (event.update.title === COMPUTER_TOOL || event.update.title === 'computer_task') {
				this.hide()
				if (this.turn?.sessionId === event.sessionId) this.turn.screen = true
			}
			return
		}
		if (!this.turn || !('sessionId' in event) || this.turn.sessionId !== event.sessionId) return
		if (event.kind === 'update' && event.update.kind === 'turn_ended') {
			const { screen } = this.turn
			this.turn = undefined
			if (!screen || event.update.stopReason !== 'end_turn' || event.update.error) return
			const text = screenReply(event.update.result)
			if (text && this.host.enabled() && this.host.canShow(event.sessionId))
				this.dismiss = this.host.show(text)
		} else if (
			event.kind === 'prompt-unsent' ||
			event.kind === 'turn-closed' ||
			(event.kind === 'state' && !event.running)
		)
			this.close()
	}

	private hide(): void {
		this.dismiss?.()
		this.dismiss = undefined
	}

	close(): void {
		this.turn = undefined
		this.hide()
	}
}
