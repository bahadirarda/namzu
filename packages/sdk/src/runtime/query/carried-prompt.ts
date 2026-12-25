/**
 * The provider's last count of a conversation, carried into its next turn.
 *
 * A turn knows the size of what it sends only once a provider has answered it. Until then the
 * size is estimated from the text, and an estimate that reads low lets a request past the size the
 * host asked for go out whole. The session log holds what the earlier turn's request measured, so
 * the next turn starts from that number while the history it counted still stands.
 */

import type { SessionLog } from '../../store/session-log/core.js'
import { foldSessionLog } from '../../store/session-log/incremental.js'
import type { MessageId } from '../../types/ids/index.js'
import type { SessionRecord } from '../../types/session/records.js'

export interface CarriedPrompt {
	/** What the request and what had joined it came to. */
	readonly tokens: number
	/** The last message of the history that count covers. */
	readonly throughMessageId: MessageId
	/** The model the count was made for; absent when the log does not say. */
	readonly model?: string
	/** The provider that made it; absent when no reply names one. */
	readonly providerId?: string
}

interface Reading {
	turnModel?: string
	lastMessageId?: MessageId
	carried?: {
		tokens: number
		throughMessageId: MessageId
		model?: string
		providerId?: string
		/** No reply has named who was asked yet. */
		open: boolean
	}
}

function apply(state: Reading, record: SessionRecord): void {
	switch (record.type) {
		case 'turn_started':
			state.turnModel = record.config.model
			return
		case 'message': {
			const message = record.content
			if (message.role === 'system') return
			state.lastMessageId = record.messageId
			// The reply to the request counted is recorded after its usage.
			if (state.carried?.open && message.role === 'assistant' && message.source?.type === 'model') {
				state.carried.model = message.source.model
				state.carried.providerId = message.source.providerId
				state.carried.open = false
			}
			return
		}
		case 'token_usage_updated': {
			const usage = record as unknown as { contextTokens?: number; contextMeasuredBy?: string }
			// An estimate is said after an edit of the history: the count before it is over.
			if (usage.contextMeasuredBy === 'estimate') state.carried = undefined
			else if (
				usage.contextMeasuredBy === 'provider' &&
				usage.contextTokens !== undefined &&
				usage.contextTokens > 0 &&
				state.lastMessageId
			)
				state.carried = {
					tokens: usage.contextTokens,
					throughMessageId: state.lastMessageId,
					...(state.turnModel ? { model: state.turnModel } : {}),
					open: true,
				}
			return
		}
		// Each of these rewrites what was counted.
		case 'compaction':
		case 'compaction_completed':
		case 'compaction_tool_results_cleared':
		case 'message_edited':
			state.carried = undefined
			return
		default:
			return
	}
}

/** The last count in `log` that still describes its history, or undefined. */
export function readCarriedPrompt(log: SessionLog): Promise<CarriedPrompt | undefined> {
	return foldSessionLog(log, {
		name: 'carried-prompt',
		mode: 'tolerant',
		create: (): Reading => ({}),
		apply: (state, entry) => apply(state, entry.record as SessionRecord),
		result: (state) => {
			if (!state.carried) return undefined
			const { open: _open, ...carried } = state.carried
			return carried
		},
	})
}
