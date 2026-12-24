import type { SessionLog } from '../../store/session-log/index.js'
import type { TurnId } from '../../types/ids/index.js'
import type { Message } from '../../types/message/index.js'
import { isRuntimeReminder, isTurnContextEntry } from '../../types/message/index.js'
import type { TurnHookContextRecordedRecord } from '../../types/session/records.js'

/** The hooks that run once for a message and add to what the model is told. */
export type HookContextEvent = TurnHookContextRecordedRecord['event']

/** The user-role messages a turn brings that the log does not hold, context entries aside. */
function arrivals(
	messages: readonly Message[],
	alreadyRecorded: ReadonlyMap<Message, unknown>,
): Message[] {
	return messages.filter(
		(message) =>
			message.role === 'user' &&
			!alreadyRecorded.has(message) &&
			!isTurnContextEntry(message) &&
			message.source?.type !== 'project-instructions',
	)
}

/**
 * Whether what a new turn brings is the runtime's own reminder and nothing from
 * anybody: a reply that was cut off, going on. Its hooks ran for the message
 * already.
 */
export function bringsOnlyReminders(
	messages: readonly Message[],
	alreadyRecorded: ReadonlyMap<Message, unknown>,
): boolean {
	const arrived = arrivals(messages, alreadyRecorded)
	return arrived.length > 0 && arrived.every(isRuntimeReminder)
}

/** Whether a message from somebody is among what arrives, one no hook has seen. */
export function bringsAMessage(
	messages: readonly Message[],
	alreadyRecorded: ReadonlyMap<Message, unknown>,
): boolean {
	return arrivals(messages, alreadyRecorded).some((message) => !isRuntimeReminder(message))
}

/**
 * What the hooks of `turnId` added to it, by hook; without `turnId`, of the
 * last turn the log began.
 */
export async function readRecordedHookContext(
	log: SessionLog,
	turnId?: TurnId,
): Promise<ReadonlyMap<HookContextEvent, readonly string[]>> {
	const found = new Map<HookContextEvent, readonly string[]>()
	let latest = turnId
	for await (const { record } of log.read({ mode: 'tolerant' })) {
		if (turnId === undefined && record.type === 'turn_started') {
			latest = record.turnId
			found.clear()
		} else if (record.type === 'turn_hook_context_recorded') {
			const recorded = record as TurnHookContextRecordedRecord
			if (recorded.turnId === latest) found.set(recorded.event, recorded.texts)
		}
	}
	return found
}
