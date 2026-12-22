/**
 * A message between Enter and the engine's answer. It is drawn at once, under an id of its own that
 * the engine then uses for the message, so the drawn one gives way to the real one.
 */

import type { ThreadState } from '../shared/projection.js'
import type { AttachmentView } from '../shared/protocol.js'
import type { PasteRange } from './paste-ranges.js'
import type { PendingMessages, PendingRow } from './pending-messages.js'
import { NOT_SENT_NOTE, SENDING_MESSAGE_NOTE } from './pending-messages.js'

export interface OutgoingMessage {
	/** Given to the engine with the send; the message comes back as `live:<id>`. */
	id: string
	/** The conversation it is for, or the project's blank draft until one is made. */
	owner: string
	text: string
	/** The files it takes with it. They are not in the box while this is shown. */
	attachments: AttachmentView[]
	/** What of the text was pasted, to restore with it. */
	pasted?: readonly PasteRange[]
	/**
	 * Set when the person wrote the "/name" it starts with: it may run that command, and a staged
	 * skill only while that name still runs it.
	 */
	typed?: { draft: string; skill?: string }
	/** It was found to run that command. */
	command?: true
	/** The person's last message, which this one takes the place of. */
	replaces?: string
	/** `not-sent`: refused while the box already held something else, so it is kept here. */
	state: 'sending' | 'not-sent'
	/** The window's own part is done: from here the app's main process decides what happened. */
	handedOver?: true
}

/** Whether the conversation itself shows this message now, sent or waiting. */
export function arrived(
	message: Pick<OutgoingMessage, 'id'>,
	thread: Pick<ThreadState, 'messages' | 'queuedItems'> | undefined,
): boolean {
	if (!thread) return false
	const named = `live:${message.id}`
	return (
		thread.messages.some((item) => item.messageId === named) ||
		thread.queuedItems.some((item) => item.id === message.id)
	)
}

/** The files of a box that no drawn message is holding. */
export function filesInBox<T extends { id: string }>(
	files: readonly T[],
	outgoing: readonly OutgoingMessage[],
	owner: string,
): T[] {
	const held = new Set(
		outgoing
			.filter((item) => item.owner === owner)
			.flatMap((item) => item.attachments.map((file) => file.id)),
	)
	return held.size ? files.filter((file) => !held.has(file.id)) : [...files]
}

/** The rows of a conversation's end with the messages still on their way after them. */
export function withOutgoing(
	pending: PendingMessages,
	outgoing: readonly OutgoingMessage[],
	owner: string,
	thread: Pick<ThreadState, 'messages' | 'queuedItems'>,
): PendingMessages {
	const rows: PendingRow[] = outgoing
		.filter((item) => item.owner === owner && !arrived(item, thread))
		.map((item) => ({
			id: item.id,
			kind: item.state === 'sending' ? 'sending' : 'not-sent',
			text: item.text,
			...(item.attachments.length ? { attachments: item.attachments } : {}),
			note: item.state === 'sending' ? SENDING_MESSAGE_NOTE : NOT_SENT_NOTE,
			editable: false,
		}))
	return rows.length ? { ...pending, rows: [...pending.rows, ...rows] } : pending
}
