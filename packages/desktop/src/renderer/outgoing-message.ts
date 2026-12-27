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
import type { AttachmentView, ChatMessage, DesktopEvent } from '../shared/protocol.js'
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
	/**
	 * An unsent message sent once more: its copy stays in the conversation until this one is taken.
	 * `box` when the message box held its words.
	 */
	again?: { box: boolean }
	/** It asked for a worktree, so only a send that asks again may carry it. */
	worktree?: true
	/** Sent from the start screen by a person who stays there. */
	away?: true
}

/** Not drawn on the start screen it left: its conversation shows it once there is one. */
export function leftBehind(message: Pick<OutgoingMessage, 'away' | 'owner' | 'state'>): boolean {
	return (
		message.away === true && message.state === 'sending' && message.owner.startsWith('project:')
	)
}

/**
 * Whether a message not sent goes back into a box that holds something newer, ahead of it. Only one
 * that asked for a worktree does, as it cannot wait anywhere else; and not where the person stayed on
 * the start screen, whose box is by then the next task's.
 */
export function rejoinsNewerWords(message: Pick<OutgoingMessage, 'away' | 'worktree'>): boolean {
	return message.worktree === true && message.away !== true
}

/**
 * What a send from this window left behind, so that its row settles once, wherever it is drawn. It
 * speaks of one try: of a reply that the message opens straight from that press.
 */
export interface SentRecord {
	/** When it was sent. */
	at: number
	/** When a transcript first drew its row and began the movement. */
	started?: number
	/** The message it takes the place of. */
	replaces?: string
	/** It went another way than straight into a reply of its own: no reply counts from this press. */
	retired?: true
}

/** The sends of this window, by the id their message has: `live:<id>`. */
export type SendRecord = Map<string, SentRecord>

export const sentMessages: SendRecord = new Map()

/**
 * Only a press is recorded: a saved history and a redraw move nothing. A record stays as long as the
 * window, so a time once shown does not change when more messages are sent. A row that has had its
 * movement, or is `drawn` already, does not move again.
 */
export function recordSent(
	id: string,
	at: number,
	{ replaces, drawn }: { replaces?: string; drawn?: boolean } = {},
	record: SendRecord = sentMessages,
): void {
	const started = record.get(`live:${id}`)?.started ?? (drawn ? 0 : undefined)
	record.set(`live:${id}`, {
		at,
		...(started === undefined ? {} : { started }),
		...(replaces ? { replaces } : {}),
	})
}

/**
 * What the app says became of a message, the one place that ends a press: refused or stopped before
 * it began, waiting in the list, or read into a running reply, its wait was not work. Should it open
 * a reply later, that reply counts from its own start.
 */
export function settleSent(event: DesktopEvent, record: SendRecord = sentMessages): void {
	const ids =
		event.kind === 'prompt-unsent'
			? [event.messageId]
			: event.kind === 'live-input'
				? [`live:${event.inputId}`]
				: event.kind === 'state'
					? (event.queuedItems ?? []).map((item) => `live:${item.id}`)
					: []
	for (const id of ids) {
		const sent = record.get(id)
		if (sent) sent.retired = true
	}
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
 * app says it is gone, and is back should the message not be taken. One rule, whatever way the
 * message went: only the one that opens the newest reply stands in for anything, and only for the
 * message right before it. One read into a running reply, or sent after others, only follows; a
 * reply Namzu began by itself has no opening message, so nothing read into it stands in either.
 */
function inPlaceOfReplaced(
	view: ThreadState,
	thread: ThreadState,
	record: SendRecord,
): ThreadState {
	const newest = view.timeline.at(-1)?.turn
	let own: ChatMessage | undefined
	let before: ChatMessage | undefined
	for (let index = view.timeline.length - 1; index >= 0 && !before; index--) {
		const entry = view.timeline[index]
		if (entry?.kind !== 'message') continue
		const message = view.messages[entry.index]
		if (message?.role !== 'user') continue
		// The newest turn's first message of the person's is the one that opened it.
		if (entry.turn === newest) own = message
		else if (!message.unsent && !message.hidden) before = message
	}
	if (!own?.messageId || own.unsent || !before) return view
	if (view.liveInputs.some((input) => `live:${input.id}` === own.messageId)) return view
	const replaces = record.get(own.messageId)?.replaces
	if (!replaces || before.messageId !== replaces) return view
	// Still on its way, or the reply to it is being written.
	const written = thread.running && newest === thread.turn && !thread.turns[thread.turn]?.retried
	if (!own.sending && !written) return view
	const replaced = replaceExchange(view, replaces, own.messageId)
	// What failed or stopped left with the exchange; the reply before it says nothing of it.
	return own.sending
		? { ...replaced, error: undefined, reason: undefined, stopReason: undefined }
		: replaced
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
	// A message that waits is drawn in the waiting list alone, where its actions are.
	for (const item of thread.queuedItems) view = withoutUnsent(view, undefined, `live:${item.id}`)
	for (const item of outgoing) {
		if (item.owner !== owner || item.state !== 'sending' || delivered(item, thread)) continue
		if (leftBehind(item)) continue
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
 * The waiting rows with the messages after them that are not in the transcript: one that was not
 * sent, and one still on its way while another reply already runs.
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
				!leftBehind(item) &&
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
