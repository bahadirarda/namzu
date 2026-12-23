/**
 * What happened to a reply that no session update says: the model declined and what was done about
 * it, and whether the conversation is being saved. Sent beside the updates, because an app that
 * does not know a notification ignores it, while an update of a kind it does not know would not be.
 * The desktop half is `packages/desktop/src/shared/turn-notices.ts`.
 */
import type { SessionEvent } from '@namzu/sdk'

export const TURN_NOTICE_NOTIFICATION = 'namzu/session/turn-notice'

export function turnNoticeOf(event: SessionEvent): Record<string, unknown> | undefined {
	if (event.type === 'model_refusal')
		return {
			kind: 'refusal',
			turnId: event.turnId,
			outcome: event.outcome,
			model: event.model,
			...(event.fallbackModel === undefined ? {} : { fallbackModel: event.fallbackModel }),
		}
	if (event.type === 'session_log_degraded')
		return {
			kind: 'saving',
			state: 'failing',
			cause: event.cause,
			...(event.dropping ? { dropping: true } : {}),
		}
	if (event.type === 'session_log_recovered')
		return { kind: 'saving', state: 'restored', dropped: event.droppedRecords }
	return undefined
}
