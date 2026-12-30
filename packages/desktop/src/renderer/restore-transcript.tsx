import { type ComponentProps, type ReactNode, useLayoutEffect, useRef } from 'react'
import type { TranscriptSnapshot } from '../shared/transcript-snapshot.js'
import { ComposerSurface } from './composer-surface.js'
import { PlusIcon } from './icons.js'
import { Message, MessageContent } from './message.js'
import { PersonText } from './person-text.js'
import { dateSeparatorLabel } from './transcript-layout.js'
import { Button } from './ui/button.js'
import './restore-skeleton.css'

/**
 * The transcript's box, or what a start draws in its place while the restored conversation is read.
 * The box is made anew when that has been read, as it is after any restore.
 */
export function TranscriptFrame({
	instead,
	...box
}: ComponentProps<'div'> & { instead?: ReactNode }) {
	return instead ? <>{instead}</> : <div {...box} />
}

/**
 * The last messages of a conversation that is being brought back after a start, drawn as saved and
 * read only. The engine's own history replaces them as soon as it is read.
 *
 * Built from the live transcript's own parts (the same column, date line and message components and
 * classes), so the swap to the live view moves nothing.
 */
export function RestoredWords({ snapshot }: { snapshot: TranscriptSnapshot }) {
	const scroll = useRef<HTMLDivElement>(null)
	// The live view follows the end of the conversation; the saved one starts there too.
	useLayoutEffect(() => {
		const el = scroll.current
		if (el) el.scrollTop = el.scrollHeight
	}, [])
	return (
		<div className="transcript" data-skeleton="restored-words" aria-busy="true" ref={scroll}>
			<div className="conversation-body">
				<div className="normal-transcript">
					<div className="transcript-turn">
						<p className="transcript-date-separator">
							<time dateTime={new Date(snapshot.savedAt).toISOString()}>
								{dateSeparatorLabel(snapshot.savedAt)}
							</time>
						</p>
						{snapshot.messages.map((message, index) => (
							<Message
								// A saved picture never reorders: the position is its identity.
								// biome-ignore lint/suspicious/noArrayIndexKey: fixed list, never reordered
								key={index}
								from={message.role}
								className={`message ${message.role}`}
							>
								{message.role === 'user' ? (
									<MessageContent className="message-bubble">
										<PersonText text={message.text} />
									</MessageContent>
								) : (
									<MessageContent
										className="message-body"
										text={message.text}
										markdown
										settled
										diagrams
									/>
								)}
								{message.role === 'assistant' && <div className="message-footer" aria-hidden />}
							</Message>
						))}
					</div>
				</div>
			</div>
		</div>
	)
}

/**
 * Stands in for a conversation that is being brought back after a start when the last messages
 * were kept: they are drawn as saved, read only, and the composer says the engine is connecting.
 * The engine's own history replaces all of it as soon as it is read.
 *
 * It is built from the live transcript's own parts (the same lane, column, date line, message
 * and box components and classes) so the swap to the live view moves nothing: only the box and
 * the controls under it become usable.
 */
export function RestoreTranscript({ snapshot }: { snapshot: TranscriptSnapshot }) {
	return (
		<div
			className="restore-transcript"
			data-skeleton="restore-transcript"
			aria-live="polite"
			aria-busy="true"
		>
			<div className="conversation-lane">
				<RestoredWords snapshot={snapshot} />
			</div>
			<div className="composer-wrap restore-transcript-dock" aria-disabled="true">
				<div className="w-full shrink-0">
					<div className="composer-column relative z-10">
						<ComposerSurface.Shell className="normal-composer-shell">
							<ComposerSurface.Host>
								<ComposerSurface.Main>
									<div data-chat-composer-body className="relative">
										<span className="restore-transcript-composer-text">Connecting…</span>
									</div>
									<div data-chat-composer-footer>
										<div className="composer-footer-options">
											<Button
												variant="ghost-muted"
												size="icon-sm"
												className="composer-add"
												aria-label="Add"
												disabled
											>
												<PlusIcon />
											</Button>
										</div>
									</div>
								</ComposerSurface.Main>
							</ComposerSurface.Host>
						</ComposerSurface.Shell>
						<div className="composer-row" aria-hidden>
							<div className="composer-row-inner">
								<div className="composer-row-start">
									<span className="restore-transcript-chip" data-width="mode" />
								</div>
								<div className="composer-row-end">
									<span className="restore-transcript-chip" data-width="model" />
									<span className="restore-transcript-chip" data-width="ring" />
								</div>
							</div>
						</div>
						<div aria-hidden className="composer-dock-foot" />
					</div>
				</div>
			</div>
		</div>
	)
}
