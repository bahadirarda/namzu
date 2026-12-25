import type { SessionLog } from '../../store/session-log/index.js'
import type { TurnId } from '../../types/ids/index.js'
import type { Message } from '../../types/message/index.js'
import { isRuntimeReminder, isTurnContextEntry } from '../../types/message/index.js'
import type { MessageRecord, TurnHookContextRecordedRecord } from '../../types/session/records.js'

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
 * last turn the log began. `readPrompt` reads the text that turn began with.
 */
export async function readRecordedHookContext(
	log: SessionLog,
	turnId?: TurnId,
): Promise<{
	readonly texts: ReadonlyMap<HookContextEvent, readonly string[]>
	readonly readPrompt: () => Promise<string | undefined>
}> {
	const texts = new Map<HookContextEvent, readonly string[]>()
	let latest = turnId
	let promptId: string | undefined
	let prompt: MessageRecord | undefined
	for await (const { record } of log.read({ mode: 'tolerant' })) {
		if (record.type === 'turn_started') {
			const started = record as unknown as {
				turnId: TurnId
				userMessageId: string
			}
			if (turnId === undefined) {
				latest = started.turnId
				texts.clear()
			}
			if (started.turnId === latest) promptId = started.userMessageId
		} else if (record.type === 'message') {
			const message = record as MessageRecord
			if (message.messageId === promptId) prompt = message
		} else if (record.type === 'turn_hook_context_recorded') {
			const recorded = record as TurnHookContextRecordedRecord
			if (recorded.turnId === latest) texts.set(recorded.event, recorded.texts)
		}
	}
	const readPrompt = async (): Promise<string | undefined> => {
		if (!prompt) return undefined
		// A long prompt's record holds a preview; the words are in the spill.
		const content = (
			prompt.spill ? JSON.parse(await log.readSpill(prompt.spill)) : prompt.content
		) as Message
		return typeof content.content === 'string' ? content.content : undefined
	}
	return { texts, readPrompt }
}
