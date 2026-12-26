/**
 * What somebody said to a reply: words and news that reached it from outside, as
 * against what the running turn writes for itself (reminders, context entries,
 * its own nudges) and the project's instructions, which a resumed turn writes
 * again. A resume keeps the former when they came after the step it goes on from.
 */

import { isCompactionMessage } from '../../compaction/summary.js'
import {
	type Message,
	type RuntimeContextMessageKind,
	createRuntimeContextMessage,
} from '../../types/message/index.js'
import { readSteeringNote } from './steering.js'

/** The runtime messages that carry somebody else's words or news. */
const CARRIED: ReadonlySet<RuntimeContextMessageKind> = new Set([
	'steering',
	'person-message',
	'channel-message',
	'peer-message',
	'peer-notice',
	'host-observation',
	'task-completion',
	'job-exit',
])

export function saidToTheReply(message: Message): boolean {
	if (message.role !== 'user' || isCompactionMessage(message.content)) return false
	const { source } = message
	if (source?.type === 'project-instructions') return false
	return source?.type !== 'runtime-context' || CARRIED.has(source.kind)
}

/** The message as the turn's intent reads it: guidance sent while a tool ran is its note. */
export function asSaid(message: Message): Message {
	const note =
		message.role === 'user' && typeof message.content === 'string'
			? readSteeringNote(message.content)
			: undefined
	return note !== undefined ? createRuntimeContextMessage(note, 'steering') : message
}
