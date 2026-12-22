import { useEffect, useRef, useState } from 'react'
import { authoredText } from '../shared/composed-message.js'
import { AttachmentList } from './attachment-list.js'
import { keepsCommand, useDraftEdits } from './command-intent.js'
import { Message, MessageContent } from './message.js'
import type { PendingMessages, PendingRow } from './pending-messages.js'
import { NOT_SENT_NOTE, UNCONFIRMED_NOTE } from './pending-messages.js'
import { PersonText } from './person-text.js'
import { Button } from './ui/button.js'
import { registerUnsavedWork, useUnsavedWork } from './unsaved-work.js'
import { WorkMark } from './work-mark.js'
import './pending-tail.css'

export interface PendingActions {
	onSendNow: (id: string) => void
	/** Resolves once the new text is kept, or the attempt failed and said so. */
	onSave: (id: string, text: string, command: boolean) => Promise<void>
	onRemove: (id: string) => void
	/** For a message that was not sent: send it, or move it back into the box. */
	onSendAgain?: (id: string) => void
	onPutBack?: (id: string) => void
	/** Move the command in the way to the background, and send this message now. */
	onRunInBackground?: (row: PendingRow) => void
	/** Release every parked message. Absent in an older shell. */
	onResume?: () => void
	/** For a message that cannot be sent as it is: take its words back into the box. */
	onRecover?: (id: string) => void
	/** The shell cannot take a waiting message in now from here. */
	canSendNow: boolean
	disabled?: boolean
}

function Editor({
	row,
	onSave,
	onCancel,
}: {
	row: PendingRow
	onSave: (text: string, command: boolean) => void
	onCancel: () => void
}) {
	// Only the person's own words are edited. The quotes and files after them go back as they were,
	// so what was quoted is never read as typed.
	const authored = authoredText(row.text)
	const attached = row.text.slice(authored.length).replace(/^\n\n/, '')
	const [text, setText] = useState(authored)
	// New words live only here until they are saved, so a restart waits for them.
	useUnsavedWork(text !== authored)
	// Whether the name it starts with is still the one the person wrote.
	const command = useRef(row.command === true)
	const edits = useDraftEdits()
	const ref = useRef<HTMLTextAreaElement>(null)
	useEffect(() => {
		const node = ref.current
		if (!node) return
		node.focus()
		node.setSelectionRange(node.value.length, node.value.length)
	}, [])
	return (
		<div className="pending-editor-wrap">
			<textarea
				ref={ref}
				className="pending-editor"
				aria-label="Edit waiting message"
				value={text}
				maxLength={50000 - (attached ? attached.length + 2 : 0)}
				rows={Math.min(6, Math.max(1, text.split('\n').length))}
				onChange={(event) => {
					const next = event.target.value
					const edit = edits.read(event.target, event.nativeEvent)
					command.current = keepsCommand(command.current, text, next, edit)
					setText(next)
				}}
				onSelect={(event) => edits.mark(event.currentTarget)}
				onCut={(event) => edits.mark(event.currentTarget)}
				onPaste={(event) => edits.mark(event.currentTarget)}
				onKeyDown={(event) => {
					edits.mark(event.currentTarget)
					if (event.key === 'Escape') {
						event.preventDefault()
						event.stopPropagation()
						onCancel()
					} else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
						event.preventDefault()
						if (text.trim() || attached)
							onSave([text, attached].filter(Boolean).join('\n\n'), command.current)
					}
				}}
			/>
			<span className="pending-note" data-find-skip>
				{attached ? 'Its quotes and files stay with it · ' : ''}Enter saves · Shift+Enter adds a
				line · Esc cancels
			</span>
		</div>
	)
}

/** The note says something the person has to know only when delivery is unsure or the message is parked. */
function showsNote(row: PendingRow): boolean {
	return (
		row.shows === true ||
		row.paused === true ||
		row.recover === true ||
		row.note === UNCONFIRMED_NOTE ||
		row.note === NOT_SENT_NOTE
	)
}

/**
 * Messages typed while a reply runs, at the end of the conversation where they will be read: a bubble
 * like any other message, with its actions under it, in the order they will be used. The working row
 * stays below. A message the model already received is no longer here; it is an ordinary bubble.
 */
export function PendingTail({
	pending,
	actions,
	editing,
	onEditingChange,
}: {
	pending: PendingMessages
	actions: PendingActions
	editing: string | null
	onEditingChange: (id: string | null) => void
}) {
	const { rows, hold, resumable } = pending
	// A message that left while it was being edited leaves its editor with it.
	useEffect(() => {
		if (editing !== null && !rows.some((row) => row.id === editing && row.editable))
			onEditingChange(null)
	}, [rows, editing, onEditingChange])
	if (rows.length === 0) return null
	return (
		<section className="pending-tail" aria-label="Messages waiting to be read" data-pending-tail>
			{rows.map((row) => {
				const editingRow = editing === row.id && row.editable
				const background = row.movable === true && actions.onRunInBackground !== undefined
				// The one button does both when a command is in the way.
				const sendNow = !background && actions.canSendNow && row.kind === 'queued' && !row.recover
				const notSent = row.kind === 'not-sent'
				// A message already going into the reply has nothing to press: no empty row under it.
				const actionRow = showsNote(row) || sendNow || background || row.editable
				const title =
					row.recover && row.note === UNCONFIRMED_NOTE
						? 'It may already have reached Namzu. Check the answer before you send it again.'
						: row.note
				return (
					<Message
						key={row.id}
						from="user"
						className="message user pending-message"
						title={title}
						data-pending-message-id={row.id}
						data-pending-kind={row.kind}
						data-editing={editingRow || undefined}
					>
						{row.attachments && (
							<AttachmentList attachments={row.attachments} layout="cards" delivering />
						)}
						{editingRow ? (
							<Editor
								row={row}
								onCancel={() => onEditingChange(null)}
								onSave={(text, command) => {
									if (text !== row.text) {
										// Held until it is kept: the editor closes before that.
										const release = registerUnsavedWork()
										void actions.onSave(row.id, text, command).finally(release)
									}
									onEditingChange(null)
								}}
							/>
						) : (
							row.text.trim() && (
								<MessageContent className="message-bubble pending-bubble">
									<PersonText text={row.text} />
								</MessageContent>
							)
						)}
						{!editingRow && !actionRow && <span className="sr-only">{row.note}</span>}
						{!editingRow && actionRow && (
							<div className="pending-actions" data-find-skip>
								<span className={showsNote(row) ? 'pending-note' : 'sr-only'}>{row.note}</span>
								{background && (
									<Button
										variant="ghost-muted"
										size="xs"
										aria-label={`Run the command in the background and send now: ${row.text.slice(0, 40)}`}
										disabled={actions.disabled}
										onClick={() => actions.onRunInBackground?.(row)}
									>
										Run in background and send now
									</Button>
								)}
								{sendNow && (
									<Button
										variant="ghost-muted"
										size="xs"
										aria-label={`Send now: ${row.text.slice(0, 40)}`}
										disabled={actions.disabled}
										onClick={() => actions.onSendNow(row.id)}
									>
										Send now
									</Button>
								)}
								{notSent && actions.onSendAgain && (
									<Button
										variant="ghost-muted"
										size="xs"
										aria-label={`Send again: ${row.text.slice(0, 40)}`}
										disabled={actions.disabled}
										onClick={() => actions.onSendAgain?.(row.id)}
									>
										Send again
									</Button>
								)}
								{notSent && actions.onPutBack && (
									<Button
										variant="ghost-muted"
										size="xs"
										aria-label={`Put back in the box: ${row.text.slice(0, 40)}`}
										disabled={actions.disabled}
										onClick={() => actions.onPutBack?.(row.id)}
									>
										Put back in the box
									</Button>
								)}
								{row.recover && actions.onRecover && (
									<Button
										variant="ghost-muted"
										size="xs"
										aria-label={`Put back in the box: ${row.text.slice(0, 40)}`}
										disabled={actions.disabled}
										onClick={() => actions.onRecover?.(row.id)}
									>
										Put back in the box
									</Button>
								)}
								{row.editable && (
									<Button
										variant="ghost-muted"
										size="xs"
										aria-label={`Edit: ${row.text.slice(0, 40)}`}
										disabled={actions.disabled}
										onClick={() => onEditingChange(row.id)}
									>
										Edit
									</Button>
								)}
								{(row.editable || row.recover) && (
									<Button
										variant="ghost-muted"
										size="xs"
										aria-label={`Remove: ${row.text.slice(0, 40)}`}
										disabled={actions.disabled}
										onClick={() => actions.onRemove(row.id)}
									>
										Remove
									</Button>
								)}
							</div>
						)}
					</Message>
				)
			})}
			{hold && (
				<p className="pending-hold" data-find-skip>
					<span>{hold}</span>
					{resumable && actions.onResume && (
						<Button
							variant="ghost-muted"
							size="xs"
							disabled={actions.disabled}
							onClick={actions.onResume}
						>
							Resume
						</Button>
					)}
				</p>
			)}
			{rows.some((row) => row.kind === 'sending') && (
				<output className="working" aria-live="polite" data-find-skip>
					<WorkMark />
					<span className="working-label">Sending…</span>
				</output>
			)}
		</section>
	)
}
