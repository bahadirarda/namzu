import type { SessionEvent } from '@namzu/sdk'

/**
 * Which model and effort a turn was asked with, told to the desktop as the turn
 * makes its first request. The shared protocol bridge carries neither, so the
 * desktop host says it itself, as one `namzu/` notification per turn. A saved
 * conversation's history reads the same two facts from the same record.
 */
export const TURN_CHOICE_NOTIFICATION = 'namzu/session/turn_choice'

export interface TurnChoice {
	readonly model: string
	/** The reasoning effort the provider was handed; absent when none was sent. */
	readonly effort?: string
}

/**
 * The choice a record or a live event of a turn's first request holds. A later
 * request of the same turn can differ on the engine's own account, so it does
 * not speak for what the person chose.
 */
export function firstRequestChoice(request: {
	readonly type: string
	readonly iteration?: unknown
	readonly model?: unknown
	readonly effort?: unknown
}): TurnChoice | undefined {
	if (request.type !== 'request_envelope' || request.iteration !== 1) return undefined
	if (typeof request.model !== 'string' || !request.model) return undefined
	return {
		model: request.model,
		...(typeof request.effort === 'string' && request.effort ? { effort: request.effort } : {}),
	}
}

/**
 * What the newest of the person's messages among `earlier` was asked with. A page of history starts
 * without the turns before it, and this is what its first turn is compared with. A hidden row is a
 * turn the app started itself.
 */
export function choiceBefore(
	records: readonly {
		readonly type: string
		readonly turnId?: unknown
		readonly userMessageId?: unknown
		readonly origin?: { readonly protocol?: unknown; readonly externalTurnId?: string }
		readonly iteration?: unknown
		readonly model?: unknown
		readonly effort?: unknown
	}[],
	earlier: readonly {
		readonly messageId?: string
		readonly role?: string
		readonly hidden?: true
	}[],
): TurnChoice | undefined {
	const messages = new Map<unknown, unknown>()
	const choices = new Map<unknown, TurnChoice>()
	for (const record of records) {
		if (record.type === 'turn_started') {
			const origin =
				record.origin?.protocol === 'desktop' ? record.origin.externalTurnId : undefined
			messages.set(
				record.turnId,
				origin?.startsWith('retry:') ? origin.slice('retry:'.length) : record.userMessageId,
			)
		} else {
			const choice = firstRequestChoice(record)
			if (choice) choices.set(messages.get(record.turnId), choice)
		}
	}
	for (let index = earlier.length - 1; index >= 0; index--) {
		const row = earlier[index]
		if (row?.role !== 'user' || row.hidden || !row.messageId) continue
		const choice = choices.get(row.messageId)
		if (choice) return choice
	}
	return undefined
}

/** Sends the notification for a turn through `notify`; a closed stream never fails the turn. */
export function announceTurnChoice(
	sessionId: string,
	event: SessionEvent,
	notify: (method: string, params: Record<string, unknown>) => void,
): void {
	if (event.type !== 'request_envelope') return
	const choice = firstRequestChoice(event)
	if (!choice) return
	try {
		notify(TURN_CHOICE_NOTIFICATION, { sessionId, turnId: event.turnId, ...choice })
	} catch {
		/* A convenience for the view; the turn goes on. */
	}
}
