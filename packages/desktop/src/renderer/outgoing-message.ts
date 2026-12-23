/**
 * A message between Enter and the engine's answer. It is drawn at once, as the row the transcript
 * will keep, under an id of its own that the engine then uses for the message.
 */

import {
	type ThreadState,
	type TurnState,
	replaceExchange,
	withoutUnsent,
} from '../shared/projection.js'
import type { AttachmentView, ChatMessage } from '../shared/protocol.js'
import { type PasteRange, confirmedRanges } from './paste-ranges.js'
import type { PendingMessages, PendingRow } from './pending-messages.js'
import { NOT_SENT_NOTE, SENDING_MESSAGE_NOTE } from './pending-messages.js'

export interface OutgoingMessage {
	/** Given to the engine with the send; the message comes back as `live:<id>`. */
	id: string
	/** The conversation it is for, or the project's blank draft until one is made. */
	owner: string
	text: string
	/** When Enter was pressed. */
	at: number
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

/** What a send from this window left behind, so that its row settles once, wherever it is drawn. */
export interface SentRecord {
	/** When it was sent. */
	at: number
	/** When a transcript first drew its row and began the movement. */
	started?: number
	/** The message it takes the place of. */
	replaces?: string
	/** Stopped, refused or kept waiting: the reply's time no longer counts from this press. */
	retired?: true
}

/** The sends of this window, by the id their message has: `live:<id>`. */
export type SendRecord = Map<string, SentRecord>

export const sentMessages: SendRecord = new Map()

/**
 * Only a send just made is recorded: a retry, a saved history and a redraw move nothing. A record
 * stays as long as the window, so a time once shown does not change when more messages are sent.
 */
export function recordSent(
	id: string,
	at: number,
	replaces?: string,
	record: SendRecord = sentMessages,
): void {
	record.set(`live:${id}`, { at, ...(replaces ? { replaces } : {}) })
}

/** The wait since this press was not work: a later try counts from its own start. */
export function retireSent(id: string, record: SendRecord = sentMessages): void {
	const sent = record.get(`live:${id}`)
	if (sent) sent.retired = true
}

/** The edit was cancelled: what was written as its replacement now only follows the message. */
export function keepEarlier(messageId: string, record: SendRecord = sentMessages): void {
	for (const sent of record.values()) if (sent.replaces === messageId) sent.replaces = undefined
}

/** One object per turn and time, so a redraw of an unchanged turn stays unchanged. */
const counted = new WeakMap<TurnState, TurnState>()

/**
 * The turns of the recorded sends counted from the press that asked for them, not from when the app
 * took the message.
 */
function fromPress(thread: ThreadState, record: SendRecord): ThreadState {
	let turns: ThreadState['turns'] | undefined
	let left = record.size
	for (let index = thread.timeline.length - 1; index >= 0 && left > 0; index--) {
		const entry = thread.timeline[index]
		if (entry?.kind !== 'message') continue
		const message = thread.messages[entry.index]
		if (message?.role !== 'user' || !message.messageId) continue
		const sent = record.get(message.messageId)
		if (!sent) continue
		left--
		if (sent.retired) continue
		const { at } = sent
		const turn = thread.turns[entry.turn]
		// A turn tried again counts from the retry.
		if (turn?.startedAt === undefined || turn.retried || at >= turn.startedAt) continue
		let shown = counted.get(turn)
		if (shown?.startedAt !== at) {
			shown = { ...turn, startedAt: at }
			counted.set(turn, shown)
		}
		turns ??= { ...thread.turns }
		turns[entry.turn] = shown
	}
	return turns ? { ...thread, turns } : thread
}

/**
 * An edited message stands where it will: the exchange it replaces is left out from Enter until the
 * app says it is gone, and is back should the message not be taken.
 */
function inPlaceOfReplaced(
	view: ThreadState,
	thread: ThreadState,
	record: SendRecord,
): ThreadState {
	let shown = view
	for (const [named, { replaces }] of record) {
		if (!replaces) continue
		const index = shown.messages.findIndex((message) => message.messageId === named)
		const own = shown.messages[index]
		if (!own || own.unsent) continue
		// Still on its way, or the reply to it is being written.
		const turn = shown.timeline.find(
			(entry) => entry.kind === 'message' && entry.index === index,
		)?.turn
		if (
			own.sending ||
			(thread.running && turn === thread.turn && !thread.turns[thread.turn]?.retried)
		)
			shown = replaceExchange(shown, replaces, named)
	}
	return shown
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

/**
 * Whether the conversation has taken the message over: it waits there, or it is in the transcript of
 * a turn that runs, has ended or never began. Between the app accepting a message and its turn
 * starting it is neither, and the window still counts it as on its way.
 */
export function delivered(
	message: Pick<OutgoingMessage, 'id'>,
	thread: Pick<ThreadState, 'messages' | 'queuedItems' | 'running' | 'stopReason'> | undefined,
): boolean {
	if (!thread) return false
	if (thread.queuedItems.some((item) => item.id === message.id)) return true
	const named = `live:${message.id}`
	const own = thread.messages.find((item) => item.messageId === named)
	return Boolean(own && (thread.running || thread.stopReason !== undefined || own.unsent))
}

/**
 * The conversation as the transcript draws it while a message is on its way: the message stands
 * where it will stay, marked as sending. A view only: it is never applied to the thread or stored.
 */
export function withSent(
	thread: ThreadState,
	outgoing: readonly OutgoingMessage[],
	owner: string,
	record: SendRecord = sentMessages,
): ThreadState {
	let view = fromPress(thread, record)
	for (const item of outgoing) {
		if (item.owner !== owner || item.state !== 'sending' || delivered(item, thread)) continue
		const named = `live:${item.id}`
		const index = view.messages.findIndex((message) => message.messageId === named)
		if (index >= 0) {
			// The app has it and the reply has not begun: the same row, still waiting.
			const messages = [...view.messages]
			messages[index] = { ...(messages[index] as ChatMessage), sending: true }
			view = { ...view, messages }
			continue
		}
		// A reply that started meanwhile has its own end; the message waits after it.
		if (thread.running) continue
		// The prompt that brings the message removes the unsent copies of its words.
		const shown = withoutUnsent(view, item.text)
		const pasted = confirmedRanges(item.pasted, item.text)
		const message: ChatMessage = {
			role: 'user',
			text: item.text,
			messageId: named,
			time: { at: item.at, source: 'host' },
			...(item.command ? { command: true as const } : {}),
			...(pasted.length ? { pasted } : {}),
			...(item.attachments.length ? { attachments: item.attachments } : {}),
			sending: true,
		}
		view = {
			...shown,
			messages: [...shown.messages, message],
			timeline: [
				...shown.timeline,
				{ kind: 'message', index: shown.messages.length, turn: thread.turn + 1 },
			],
		}
	}
	return inPlaceOfReplaced(view, thread, record)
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

/**
 * The rows of a conversation's end with the messages after them that are not in the transcript: one
 * that was not sent, and one still on its way while another reply already runs.
 */
export function withOutgoing(
	pending: PendingMessages,
	outgoing: readonly OutgoingMessage[],
	owner: string,
	thread: Pick<ThreadState, 'messages' | 'queuedItems' | 'running'>,
): PendingMessages {
	const rows: PendingRow[] = outgoing
		.filter(
			(item) =>
				item.owner === owner &&
				!arrived(item, thread) &&
				(item.state !== 'sending' || thread.running),
		)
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
