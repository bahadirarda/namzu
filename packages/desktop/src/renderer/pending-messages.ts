import type { ThreadState } from '../shared/projection.js'
import type { AttachmentView } from '../shared/protocol.js'
import { replyModelName, sameRoute } from '../shared/reply-model.js'
import { shortCommand } from './tool-transcript-presentation.js'

/**
 * Messages typed while a reply runs, as the rows drawn at the end of the conversation. The ones sent
 * into the running reply come first, then the ones that wait for it to finish, in the order they will
 * be used, as the terminal draws them.
 */
export interface PendingRow {
	id: string
	/** `sending` and `not-sent`: a message this window drew itself, at Enter. */
	kind: 'steer' | 'queued' | 'sending' | 'not-sent'
	text: string
	attachments?: AttachmentView[]
	/** What the row says about itself in plain words, under the message. */
	note: string
	/** A message already handed to the reply cannot be taken back or changed. */
	editable: boolean
	/** The waiting message runs a command of the person's. */
	command?: true
	/** The note is drawn, not only read out. */
	shows?: true
	/** It waits behind a command that can be moved to the background. */
	movable?: true
	/** Sending it now ends the running command: this engine cannot keep one. */
	endsCommand?: true
	/** Held back until the person runs it. */
	paused?: true
	/** It cannot be sent as it is: its words can go back into the box. */
	recover?: true
}

export interface PendingMessages {
	rows: PendingRow[]
	/** Why parked messages are not starting. */
	hold?: string
	/** Some of them can be released together. */
	resumable?: true
}

export const SENDING_NOTE = 'Sending to this reply'
export const SENDING_MESSAGE_NOTE = 'Sending'
export const NOT_SENT_NOTE = 'Not sent'
export const UNCONFIRMED_NOTE = 'Delivery not confirmed'
export const AFTER_REPLY_NOTE = 'After this reply'
export const WAITING_NOTE = 'Paused'
/**
 * A message that cannot reach the running reply (an engine that takes no new message, an attachment)
 * waits behind it, and a request open on the person stays open until they answer it.
 */
export const BEHIND_OPEN_REQUEST_NOTE =
	'After this reply. The request above stays open until you answer it'

function holdText(thread: Pick<ThreadState, 'running' | 'stopReason'>): string {
	if (thread.running) return 'Paused messages run only when you resume them'
	if (thread.stopReason === 'error') return 'Paused after the failed reply'
	if (thread.stopReason === 'cancelled') return 'Paused because the reply was stopped'
	return 'Paused. Nothing is sent until you resume'
}

/** The command the reply is running and waiting for, if it is one. */
function waitingCommand(
	thread: Pick<ThreadState, 'running'> &
		Partial<Pick<ThreadState, 'tools' | 'activeToolIds' | 'permissions'>>,
): string | undefined {
	// A request open on the person is what holds the reply then, not a command.
	if (!thread.running || thread.permissions?.length) return undefined
	for (const id of thread.activeToolIds ?? []) {
		const tool = thread.tools?.[id]
		if (tool?.status !== 'pending') continue
		for (const view of [tool.callView, tool.view]) {
			if (view?.kind === 'terminal' && view.command) return shortCommand(view.command, 48)
			if (view?.kind !== 'generic' || view.facts?.kind !== 'command') continue
			if (!view.facts.background && view.facts.command) return shortCommand(view.facts.command, 48)
		}
	}
	return undefined
}

export function pendingMessages(
	thread: Pick<ThreadState, 'running' | 'stopReason' | 'liveInputs' | 'queuedItems'> &
		Partial<
			Pick<
				ThreadState,
				| 'messages'
				| 'permissions'
				| 'replyModel'
				| 'tools'
				| 'activeToolIds'
				| 'commandsMovable'
				| 'liveInputSupported'
			>
		>,
): PendingMessages {
	const steers: PendingRow[] = thread.running
		? thread.liveInputs
				.filter((item) => item.status !== 'delivered')
				.map((item) => ({
					id: item.id,
					kind: 'steer' as const,
					text: item.prompt,
					note: item.status === 'unknown' ? UNCONFIRMED_NOTE : SENDING_NOTE,
					editable: false,
				}))
		: []
	const behindOpenRequest = thread.running && (thread.permissions?.length ?? 0) > 0
	// The app lists a message it takes in from the queue a moment before it drops it from the queue:
	// once the transcript has it, an ordinary waiting row would draw it twice. A held, unconfirmed or
	// file-less one keeps its row, which is where its actions are.
	const taken = new Set(
		thread.messages?.flatMap((message) =>
			message.messageId && !message.unsent ? [message.messageId] : [],
		),
	)
	const waiting = thread.queuedItems.filter(
		(item) => item.paused || item.uncertain || item.lost?.length || !taken.has(`live:${item.id}`),
	)
	const queued: PendingRow[] = waiting.map((item) => ({
		id: item.id,
		kind: 'queued' as const,
		text: item.prompt,
		...(item.command ? { command: true as const } : {}),
		...(item.attachments?.length ? { attachments: item.attachments } : {}),
		...(item.uncertain
			? { note: UNCONFIRMED_NOTE, editable: false, recover: true as const }
			: item.lost?.length
				? {
						note: `Not sent: ${item.lost.join(', ')} not kept`,
						editable: false,
						recover: true as const,
					}
				: item.paused
					? { note: WAITING_NOTE, editable: true, paused: true as const }
					: {
							note: behindOpenRequest ? BEHIND_OPEN_REQUEST_NOTE : AFTER_REPLY_NOTE,
							editable: true,
							// A message written for another model says which one it starts on.
							...(item.model && thread.replyModel && !sameRoute(item.model, thread.replyModel)
								? {
										note: `After this reply, with ${replyModelName(item.model)}`,
										shows: true as const,
									}
								: {}),
						}),
	}))
	const paused = queued.some((row) => row.paused)
	const command = waitingCommand(thread)
	const behindCommand = (row: PendingRow): PendingRow =>
		command && !row.paused && !row.recover && row.note !== UNCONFIRMED_NOTE
			? {
					...row,
					note: `Waiting for ${command}`,
					shows: true,
					...(thread.commandsMovable ? { movable: true as const } : {}),
				}
			: row
	// Plain words go into the reply, which leaves the command alone. Anything else stops the reply,
	// and only an engine that can move a command to the background keeps it running through that.
	const sendNow = (row: PendingRow): PendingRow =>
		command &&
		!thread.commandsMovable &&
		row.kind === 'queued' &&
		!(thread.liveInputSupported && !row.command && !row.attachments?.length)
			? { ...row, endsCommand: true as const }
			: row
	return {
		rows: [...steers, ...queued].map(behindCommand).map(sendNow),
		...(paused ? { hold: holdText(thread), resumable: true as const } : {}),
	}
}
