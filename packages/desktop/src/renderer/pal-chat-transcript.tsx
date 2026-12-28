import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { type ThreadState, threadPhase } from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'
import { AttachmentList } from './attachment-list.js'
import { WholeMessage } from './earlier-messages.js'
import { providerWaitText } from './friendly-errors.js'
import { PromptCopy } from './message-actions.js'
import { Message, MessageContent, MessageFooter, MessageTime, timeRoleOf } from './message.js'
import { messageStatus } from './pal-communication-dialog.js'
import { type PalOperatorMessage, interleavePalChat } from './pal-operator-messages.js'
import { PersonText } from './person-text.js'
import { RenderBoundary } from './render-boundary.js'
import { ReplyAnnouncement } from './reply-announcement.js'
import { cutOffNote, elapsedLabel, transcriptTurns, turnNotice } from './transcript-layout.js'
import {
	SHOWN_ELAPSED_MS,
	liveIndicator,
	sendingSince,
	transcriptEntryKey,
	turnActiveMs,
	useSlowReply,
	useTranscriptEntryMotion,
} from './transcript-motion.js'
import { TurnHeading, TurnHeadingContext, sentWho } from './turn-heading.js'
import { refusalNote, savingNote } from './turn-note-text.js'
import './pal-chat-transcript.css'

export interface PalChatRow {
	index: number
	message: ChatMessage
}

/** Delivery uses admitted event boundaries; private work stays in the unchanged projection. */
export function palChatRows(thread: ThreadState): PalChatRow[] {
	return transcriptTurns(thread).flatMap((turn) => {
		const finalMessageIds = new Set(
			[...turn.activity, ...turn.answer].flatMap((entry) => {
				const message = entry.kind === 'message' ? thread.messages[entry.index] : undefined
				return message?.role === 'assistant' &&
					message.phase === 'final_answer' &&
					message.messageId
					? [message.messageId]
					: []
			}),
		)
		const answer = turn.answer.flatMap((entry) => {
			if (entry.kind !== 'message') return []
			const message = thread.messages[entry.index]
			return message?.role === 'assistant' &&
				message.phase !== 'commentary' &&
				(message.phase === 'final_answer' ||
					!message.messageId ||
					!finalMessageIds.has(message.messageId)) &&
				message.stopReason !== 'tool_use' &&
				message.stopReason !== 'cancelled'
				? [{ index: entry.index, message }]
				: []
		})
		const result = thread.turns[turn.turn]?.result
		const settled =
			result !== undefined && answer.map((row) => row.message.text).join('\n\n') === result
		return [
			...turn.user.flatMap((entry) => {
				if (entry.kind !== 'message') return []
				const message = thread.messages[entry.index]
				return message ? [{ index: entry.index, message }] : []
			}),
			...answer.filter(
				({ message }) =>
					message.status === 'completed' ||
					settled ||
					(message.status === undefined && (turn.turn < thread.turn || !thread.running)),
			),
		].filter(
			({ message }) => message.text.trim().length > 0 || Boolean(message.attachments?.length),
		)
	})
}

export function palChatStatus(
	thread: ThreadState,
	wait?: { now: number; provider: string },
): string | undefined {
	const phase = threadPhase(thread)
	if (phase === 'idle') return undefined
	// A provider that makes Namzu wait reads the same here as in a project conversation.
	if (wait && thread.running && thread.stopReason === undefined && thread.providerWait)
		return providerWaitText(thread.providerWait, wait.now, wait.provider)
	if (phase === 'waiting') return 'Waiting for your decision'
	return phase === 'thinking' || phase === 'responding' ? 'Typing…' : 'Working…'
}

/** Pal conversation messages are delivered chat bubbles, with concise live activity. */
export function PalChatTranscript({
	thread,
	name,
	intro,
	renderMessageAction,
	renderUnsentAction,
	received = [],
	providerName = 'the provider',
	past = false,
	stopping = false,
}: {
	thread: ThreadState
	/** Earlier messages loaded above the conversation: nothing of what is happening now is drawn. */
	past?: boolean
	/** The person asked the running reply to stop; no thought is said while it ends. */
	stopping?: boolean
	name: string
	/** The product name of the provider answering, for the wait line. */
	providerName?: string
	intro?: { id: string; text: string }
	/** What the person sent this Pal from their own conversations, with where each one stands. */
	received?: readonly PalOperatorMessage[]
	renderMessageAction?: (message: ChatMessage, key: string) => ReactNode
	/** Sends a message the engine never received once more, where that can be done. */
	renderUnsentAction?: (message: ChatMessage) => ReactNode
}) {
	const sentAt = past ? undefined : sendingSince(thread)
	const sending = sentAt !== undefined
	const ticking = !past && ((thread.running && thread.stopReason === undefined) || sending)
	const [now, setNow] = useState(Date.now)
	useEffect(() => {
		if (!ticking) return
		setNow(Date.now())
		const timer = window.setInterval(() => setNow(Date.now()), 1000)
		return () => window.clearInterval(timer)
	}, [ticking])
	const slow = useSlowReply(thread, !past)
	const indicator = liveIndicator(thread, { slow, now, provider: providerName, stopping })
	const status = palChatStatus(thread, { now, provider: providerName })
	// The dots say that the Pal is at work, and one word beside them says at what, before the time.
	const busy = sending || status === 'Typing…' || status === 'Working…'
	// A retry's countdown changes every second: it is seen, and a screen reader hears the wait once.
	const counting = !busy && thread.providerWait !== undefined
	const words = busy ? indicator.words : status
	const total = sending ? Math.max(0, now - sentAt) : turnActiveMs(thread, thread.turn, now)
	const elapsed =
		busy && indicator.clock && total !== undefined && total >= SHOWN_ELAPSED_MS
			? elapsedLabel(total)
			: undefined
	const notice = !past && !thread.running && !sending ? turnNotice(thread) : undefined
	const refusal = past ? undefined : refusalNote(thread.turns[thread.turn] ?? {}, thread.running)
	const rows = palChatRows(thread)
	const turnOf = (index: number) =>
		thread.timeline.find((entry) => entry.kind === 'message' && entry.index === index)?.turn ?? 0
	const ref = useRef<HTMLDivElement>(null)
	const headings = useId()
	// The conversation as far as the chat draws it: a reply appears once it is whole.
	const drawn = new Set(rows.map((row) => row.index))
	const visible: ThreadState = {
		...thread,
		timeline: thread.timeline.filter((entry) => entry.kind === 'message' && drawn.has(entry.index)),
	}
	useTranscriptEntryMotion(ref, visible, !past)
	return (
		// As in every conversation, a reply is not read out as it arrives: its heading says how it
		// begins, and one sentence says it ended.
		<div
			ref={ref}
			className="pal-chat-transcript"
			role="log"
			aria-label={`${name} messages`}
			aria-live="off"
		>
			{intro && (
				<Message
					key={intro.id}
					from="assistant"
					className="pal-chat-message assistant"
					data-pal-chat-intro={intro.id}
				>
					<TurnHeading id={`${headings}intro`} who={`${name} said`} text={intro.text} />
					<MessageContent className="pal-chat-bubble" text={intro.text} />
				</Message>
			)}
			{interleavePalChat(rows, received).map((item) => {
				if (item.kind === 'operator')
					return (
						<Message
							key={`incoming:${item.message.id}`}
							from="user"
							className="pal-chat-message user pal-chat-incoming"
							data-pal-incoming={item.message.id}
							data-delivery-status={item.message.status}
						>
							<TurnHeading
								id={`${headings}${item.message.id}`}
								who="You said"
								text={item.message.text}
							/>
							<blockquote className="pal-chat-bubble pal-chat-quote">
								<PersonText text={item.message.text} messageId={item.message.id} />
							</blockquote>
							<p className="pal-chat-delivery">
								<MessageTime
									time={
										item.message.at === undefined
											? undefined
											: { at: item.message.at, source: 'host' }
									}
									direction="sent"
									relative
								/>
								<span>{messageStatus(item.message.status, name)}</span>
							</p>
							{item.message.text.trim() && (
								<MessageFooter direction="sent">
									<PromptCopy text={item.message.text} />
								</MessageFooter>
							)}
						</Message>
					)
				const { message, index } = item.row
				const headingId = `${headings}${index}`
				return (
					<Message
						key={`${index}:${message.messageId ?? ''}:${message.textPartId ?? ''}`}
						from={message.role}
						className={`pal-chat-message ${message.role}${message.unsent ? ' unsent' : ''}${message.sending ? ' sending' : ''}`}
						data-transcript-entry-key={transcriptEntryKey({ kind: 'message', index, turn: 0 })}
						data-message-phase={message.phase}
					>
						<TurnHeading
							id={headingId}
							who={message.role === 'user' ? sentWho(message) : `${name} replied`}
							text={message.text}
						/>
						{message.role === 'user' ? (
							<MessageContent className="pal-chat-bubble">
								<PersonText text={message.text} messageId={message.messageId} />
								{message.unsent && (
									<div className="unsent-row">
										<span className="unsent-mark">Not sent</span>
										{renderUnsentAction?.(message)}
									</div>
								)}
							</MessageContent>
						) : (
							<RenderBoundary title="This turn couldn’t be shown." resetKey={message.messageId}>
								<MessageContent
									className="pal-chat-bubble"
									text={message.text}
									markdown
									// Only finished messages are listed here.
									done
									diagrams
								/>
							</RenderBoundary>
						)}
						{message.clipped && message.messageId && <WholeMessage messageId={message.messageId} />}
						{message.cutOff && (
							<p className="pal-chat-notice">
								{cutOffNote(visible, { kind: 'message', index, turn: turnOf(index) })}
							</p>
						)}
						{message.attachments && message.attachments.length > 0 && (
							<div className="pal-chat-attachments">
								<AttachmentList attachments={message.attachments} delivering={message.sending} />
							</div>
						)}
						<TurnHeadingContext.Provider value={headingId}>
							<MessageFooter
								time={message.unsent ? undefined : message.time}
								direction={timeRoleOf(message.role)}
								focusable
							>
								{message.role === 'user' && !message.sending && !message.unsent && (
									<PromptCopy
										text={message.text}
										cut={message.clipped ? message.messageId : undefined}
									/>
								)}
								{message.role === 'assistant' &&
									(!thread.running ||
										thread.timeline.some(
											(entry) =>
												entry.kind === 'message' &&
												entry.index === index &&
												(entry.turn !== thread.turn ||
													thread.turns[entry.turn]?.stopReason !== undefined),
										)) &&
									renderMessageAction?.(
										message,
										`${index}:${message.messageId ?? ''}:${message.textPartId ?? ''}`,
									)}
							</MessageFooter>
						</TurnHeadingContext.Provider>
					</Message>
				)
			})}
			{(status || sending) && (
				<output
					className="pal-chat-status"
					aria-live="polite"
					data-pal-chat-phase={sending ? 'working' : threadPhase(thread)}
				>
					{busy && (
						<span
							className="pal-chat-typing"
							data-still={indicator.mark === 'waiting' ? '' : undefined}
							aria-hidden="true"
						>
							<span />
							<span />
							<span />
						</span>
					)}
					{busy && <span className="sr-only">{words}</span>}
					{counting && <span className="sr-only">{indicator.spoken}</span>}
					{words && <span aria-hidden={busy || counting ? true : undefined}>{words}</span>}
					{elapsed && (
						<span className="pal-chat-elapsed" aria-hidden="true">
							· {elapsed}
						</span>
					)}
				</output>
			)}
			{!past && <ReplyAnnouncement thread={thread} name={name} />}
			{refusal && <p className="pal-chat-notice">{refusal}</p>}
			{thread.saving && <output className="pal-chat-notice">{savingNote(thread.saving)}</output>}
			{notice && <p className="pal-chat-notice">{notice}</p>}
		</div>
	)
}
