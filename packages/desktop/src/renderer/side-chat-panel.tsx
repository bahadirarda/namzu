import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'

import type { ChatMessage, DesktopApi, SideChatRequest } from '../shared/protocol.js'
import { ComposerSurface } from './composer-surface.js'
import { ReturnArrowIcon, XIcon } from './icons.js'
import { MessageActions, PromptCopy } from './message-actions.js'
import { Message, MessageContent, MessageFooter } from './message.js'
import { PersonText } from './person-text.js'
import { RenderBoundary } from './render-boundary.js'
import { finishedSentence } from './reply-announcement.js'
import { elapsedLabel } from './transcript-layout.js'
import { SHOWN_ELAPSED_MS, SLOW_REPLY, useStillSame } from './transcript-motion.js'
import { WorkMark } from './transcript.js'
import { TurnHeading, TurnHeadingContext } from './turn-heading.js'
import { Button } from './ui/button.js'
import { Textarea } from './ui/textarea.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import { useUnsavedWork } from './unsaved-work.js'

type SideMessage = Pick<ChatMessage, 'role' | 'text'>

function recentMessages(messages: readonly SideMessage[]): SideMessage[] {
	return messages.slice(-16).map(({ role, text }) => ({ role, text: text.slice(0, 2000) }))
}

export function SideChatPanel({
	api,
	sessionId,
	context,
	question,
	onClose,
}: {
	api: DesktopApi
	sessionId: string
	context: readonly SideMessage[]
	question: string
	onClose: () => void
}) {
	const [turns] = useState(() => recentMessages(context))
	const [messages, setMessages] = useState<readonly SideMessage[]>([])
	const [draft, setDraft] = useState('')
	const [pending, setPending] = useState(false)
	const [failure, setFailure] = useState('')
	// What the question being answered is doing, where the engine says: a file it reads, a search.
	const [activity, setActivity] = useState('')
	// Nothing here is saved: the whole exchange, its question and a reply on the way go with the app.
	useUnsavedWork(
		messages.length > 0 || pending || draft.trim() !== '',
		'A side chat, which isn’t saved',
	)
	const request = useRef<string | null>(null)
	const input = useRef<HTMLTextAreaElement>(null)
	const transcript = useRef<HTMLDivElement>(null)
	const headings = useId()

	const send = async (value: string) => {
		const text = value.trim()
		if (!text || request.current || !api.askSideChat) return
		const requestId = crypto.randomUUID()
		const payload: SideChatRequest = {
			requestId,
			question: text,
			turns,
			history: recentMessages(messages),
		}
		request.current = requestId
		setDraft('')
		setFailure('')
		setActivity('')
		setPending(true)
		const next: SideMessage[] = [...messages, { role: 'user', text }]
		setMessages(next)
		try {
			const answer = await api.askSideChat(sessionId, payload)
			if (request.current !== requestId) return
			if (answer) setMessages([...next, { role: 'assistant', text: answer }])
			else setFailure('No reply. Try sending your message again.')
		} catch (error) {
			if (request.current === requestId)
				setFailure(error instanceof Error ? error.message : 'Could not send the side message.')
		} finally {
			if (request.current === requestId) {
				request.current = null
				setPending(false)
			}
		}
	}

	const sendOpeningQuestion = useEffectEvent(() => void send(question))

	useEffect(
		() =>
			api.onEvent((event) => {
				if (
					event.kind === 'side-chat-activity' &&
					event.sessionId === sessionId &&
					event.requestId === request.current
				)
					setActivity(event.text)
			}),
		[api, sessionId],
	)

	// biome-ignore lint/correctness/useExhaustiveDependencies: React effect events are intentionally excluded.
	useEffect(() => {
		input.current?.focus()
		let mounted = true
		queueMicrotask(() => {
			if (mounted) sendOpeningQuestion()
		})
		return () => {
			mounted = false
			const id = request.current
			request.current = null
			if (id) void api.cancelSideChat?.(sessionId, id).catch(() => {})
		}
	}, [api, sessionId])

	// The same mark, clock and slow line as in a conversation. Nothing arrives before the whole
	// reply, so the wait is counted from the send.
	const [since, setSince] = useState(0)
	const [now, setNow] = useState(Date.now)
	useEffect(() => {
		if (!pending) return
		const began = Date.now()
		setSince(began)
		setNow(began)
		const timer = window.setInterval(() => setNow(Date.now()), 1000)
		return () => window.clearInterval(timer)
	}, [pending])
	const slow = useStillSame(pending ? `${since}` : undefined)
	const waited = since ? now - since : 0

	useEffect(() => {
		if (messages.length > 0 && transcript.current)
			transcript.current.scrollTop = transcript.current.scrollHeight
	}, [messages])

	return (
		<section
			className="temporary-side-chat"
			aria-label="Temporary side conversation"
			onKeyDown={(event) => {
				if (event.key === 'Escape') {
					event.stopPropagation()
					onClose()
				}
			}}
		>
			<header className="temporary-side-chat-head">
				<h2>Side conversation</h2>
				<Button
					type="button"
					variant="ghost-muted"
					size="icon-xs"
					className="pane-control"
					aria-label="Close the side conversation"
					title="Close"
					onClick={onClose}
				>
					<XIcon aria-hidden="true" />
				</Button>
			</header>
			<p className="temporary-side-chat-note">Not saved. Closing it discards the messages.</p>
			<div className="temporary-side-chat-scroll" ref={transcript}>
				<div className="normal-transcript temporary-side-chat-column" role="log" aria-live="off">
					{messages.length === 0 && !pending && (
						<p className="temporary-side-chat-empty">Ask something without leaving this work.</p>
					)}
					{messages.map(({ role, text }, index) => (
						<Message
							// biome-ignore lint/suspicious/noArrayIndexKey: this transcript is append-only
							key={index}
							from={role}
							className={`message ${role}`}
						>
							<TurnHeading
								id={`${headings}${index}`}
								who={role === 'user' ? 'You said' : 'Namzu replied'}
								text={text}
							/>
							{role === 'user' ? (
								<MessageContent className="message-bubble">
									<PersonText text={text} />
								</MessageContent>
							) : (
								<RenderBoundary title="This turn couldn’t be shown." resetKey={sessionId}>
									<MessageContent className="message-body" text={text} markdown settled diagrams />
								</RenderBoundary>
							)}
							<TurnHeadingContext.Provider value={`${headings}${index}`}>
								<MessageFooter direction={role === 'user' ? 'sent' : 'received'} focusable>
									{role === 'user' ? <PromptCopy text={text} /> : <MessageActions text={text} />}
								</MessageFooter>
							</TurnHeadingContext.Provider>
						</Message>
					))}
					{pending && (
						<output className="working" aria-live="polite" data-words="">
							<WorkMark state="running" />
							<span className="sr-only">{activity || (slow ? SLOW_REPLY : 'Working')}</span>
							<span className="working-label" aria-hidden="true">
								{activity || (slow ? SLOW_REPLY : 'Working')}
							</span>
							{waited >= SHOWN_ELAPSED_MS && (
								<span className="working-elapsed" aria-hidden="true">
									{elapsedLabel(waited)}
								</span>
							)}
						</output>
					)}
					{/* A failure is an alert of its own. */}
					<output className="sr-only" aria-live="polite" data-reply-announcement="">
						{!pending && messages.at(-1)?.role === 'assistant'
							? finishedSentence(messages.at(-1)?.text)
							: ''}
					</output>
					{failure && (
						<p role="alert" className="temporary-side-chat-failure">
							{failure}
						</p>
					)}
				</div>
			</div>
			<form
				className="temporary-side-chat-form"
				onSubmit={(event) => {
					event.preventDefault()
					void send(draft)
				}}
			>
				<ComposerSurface.Shell className="pal-composer-shell temporary-side-chat-composer">
					<ComposerSurface.Host>
						<ComposerSurface.Main>
							<div data-chat-composer-body className="relative">
								<div className="composer-input-stack">
									<Textarea
										unstyled
										ref={input}
										className="composer-input"
										aria-label="Message the side conversation"
										placeholder="Send a message"
										rows={1}
										maxLength={2000}
										value={draft}
										onChange={(event) => setDraft(event.target.value)}
										onKeyDown={(event) => {
											if (
												event.key === 'Enter' &&
												!event.shiftKey &&
												!event.nativeEvent.isComposing
											) {
												event.preventDefault()
												void send(draft)
											}
										}}
									/>
								</div>
							</div>
							<div className="pal-composer-send-actions flex shrink-0 items-center">
								{draft.trim() && (
									<Tooltip>
										<TooltipTrigger
											render={
												<button
													type="submit"
													className="composer-send"
													aria-label="Send message"
													disabled={pending}
												/>
											}
										>
											<ReturnArrowIcon className="size-3.5" />
										</TooltipTrigger>
										<TooltipPopup>Send message · Enter</TooltipPopup>
									</Tooltip>
								)}
							</div>
						</ComposerSurface.Main>
					</ComposerSurface.Host>
				</ComposerSurface.Shell>
			</form>
		</section>
	)
}
