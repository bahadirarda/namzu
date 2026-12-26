import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { authoredText } from '../shared/composed-message.js'
import { AttachmentList } from './attachment-list.js'
import { keepsCommand, useDraftEdits } from './command-intent.js'
import { ArrowUpIcon, LoaderCircleIcon, PencilIcon, TrashIcon } from './icons.js'
import type { PendingMessages, PendingRow } from './pending-messages.js'
import { NOT_SENT_NOTE, UNCONFIRMED_NOTE } from './pending-messages.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import { registerUnsavedWork, useUnsavedWork } from './unsaved-work.js'
import './pending-tail.css'

/** Words typed into a waiting message's editor and neither saved nor discarded. */
export interface PendingDraft {
	text: string
	/** Whether the name it starts with is still the one the person wrote. */
	command: boolean
}

export interface PendingActions {
	onSendNow: (id: string) => void
	/** Resolves once the new text is kept, or the attempt failed and said so. */
	/** Resolves to false when the new words could not be kept. */
	onSave: (id: string, text: string, command: boolean) => Promise<unknown>
	/** A row's editor opened or closed. Absent in an older shell. */
	/** What was typed for a message, kept while its editor is away; `undefined` forgets it. */
	draftOf?: (id: string) => PendingDraft | undefined
	onDraft?: (id: string, draft: PendingDraft | undefined) => void
	/** `unsaved`: the editor closed on words that were neither saved nor discarded. */
	onHold?: (id: string, open: boolean, unsaved?: boolean) => void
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
	draft,
	onDraft,
}: {
	row: PendingRow
	onSave: (text: string, command: boolean) => void
	onCancel: () => void
	draft: PendingDraft | undefined
	onDraft: (draft: PendingDraft | undefined) => void
}) {
	// Only the person's own words are edited. The quotes and files after them go back as they were,
	// so what was quoted is never read as typed.
	const authored = authoredText(row.text)
	const attached = row.text.slice(authored.length).replace(/^\n\n/, '')
	const [text, setText] = useState(draft?.text ?? authored)
	// New words live only here until they are saved, so a restart waits for them.
	useUnsavedWork(text !== authored, 'An edit of a waiting message')
	// Whether the name it starts with is still the one the person wrote.
	const command = useRef(draft?.command ?? row.command === true)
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
					onDraft(next === authored ? undefined : { text: next, command: command.current })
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
			<span className="pending-editor-hint">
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

/** One of a row's own actions as an icon; the tooltip says it in words, `name` which message. */
function IconAction({
	tip,
	name,
	disabled,
	onClick,
	children,
}: {
	tip: string
	name: string
	disabled: boolean | undefined
	onClick: () => void
	children: ReactNode
}) {
	return (
		<Tooltip
			onOpenChange={(_, details) => {
				// Escape closes the tooltip and still stops the reply or answers the card.
				if (details.reason === 'escape-key') details.allowPropagation()
			}}
		>
			<TooltipTrigger
				render={
					<Button
						variant="ghost-muted"
						size="icon-xs"
						aria-label={name}
						disabled={disabled}
						onClick={onClick}
					/>
				}
			>
				{children}
			</TooltipTrigger>
			<TooltipPopup>{tip}</TooltipPopup>
		</Tooltip>
	)
}

/** How many there are; that they wait is said only while every one of them can still be sent. */
function countText(rows: readonly PendingRow[]): string {
	const many = rows.length === 1 ? 'message' : 'messages'
	const stuck = rows.some(
		(row) => row.kind === 'not-sent' || row.recover || row.note === UNCONFIRMED_NOTE,
	)
	return `${rows.length} ${many}${stuck ? '' : ' waiting'}`
}

/** The message on one line: the person's own words first, what was quoted only when there are none. */
function previewText(text: string): string {
	return (authoredText(text).trim() || text).replace(/\s+/g, ' ').trim()
}

/**
 * Messages typed while a reply runs, as compact rows on top of the message box, in the order they
 * will be used. One stands alone with the count beside it; several stand under a line that counts
 * them. A message the model already received is no longer here; it is in the conversation.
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
	// The queue waits while a row is being edited, and lets go once the new words are kept.
	const saved = useRef<Promise<unknown>>(Promise.resolve())
	// The open editor holds words that are neither saved nor discarded.
	const unkept = useRef(false)
	const editorHold = useRef(actions.onHold)
	editorHold.current = actions.onHold
	const draftOf = useRef(actions.draftOf)
	draftOf.current = actions.draftOf
	useEffect(() => {
		if (editing === null) return
		// The one that was current as the editor opened: it knows which conversation the row is in.
		const report = editorHold.current
		saved.current = Promise.resolve()
		unkept.current = draftOf.current?.(editing) !== undefined
		report?.(editing, true)
		return () => {
			// Switching away or moving the tab drops what was typed: the old words must not go then.
			const dropped = unkept.current
			void saved.current.then(
				(kept) => report?.(editing, false, dropped || kept === false),
				() => report?.(editing, false, true),
			)
		}
	}, [editing])
	// A message that left while it was being edited leaves its editor with it.
	useEffect(() => {
		if (editing !== null && !rows.some((row) => row.id === editing && row.editable))
			onEditingChange(null)
	}, [rows, editing, onEditingChange])
	// A list too long for its room scrolls on its own, so a message that joins it is brought into view.
	const list = useRef<HTMLUListElement>(null)
	const seen = useRef(new Set<string>())
	useLayoutEffect(() => {
		const before = seen.current
		seen.current = new Set(rows.map((row) => row.id))
		// Rows that are all new are a list just shown, or another conversation's.
		if (!rows.some((row) => before.has(row.id))) return
		let at = rows.length - 1
		while (at >= 0 && before.has(rows[at]?.id ?? '')) at--
		const node = list.current
		const item = node?.children[at]
		if (!node || !item) return
		const room = node.getBoundingClientRect()
		const row = item.getBoundingClientRect()
		if (row.bottom > room.bottom) node.scrollTop += row.bottom - room.bottom
		else if (row.top < room.top) node.scrollTop -= room.top - row.top
	}, [rows])
	if (rows.length === 0) return null
	const header = rows.length > 1 || Boolean(hold)
	// An open editor holds words that are not kept yet. Resume would send the message as it was, and
	// another row's Edit would close this one, so both wait until it is saved or cancelled.
	const editorOpen = editing !== null
	// With every row held back the line above says so once; a row repeats it only when others differ.
	const allHeld = Boolean(hold) && rows.every((row) => row.paused)
	return (
		<section className="pending-tail" aria-label="Messages waiting to be read" data-pending-tail>
			{header && (
				<div className="pending-head">
					<span className="pending-count">{countText(rows)}</span>
					{hold && <span className="pending-hold">{hold}</span>}
					{hold && resumable && actions.onResume && (
						<Button
							className="pending-resume"
							variant="ghost-muted"
							size="xs"
							disabled={actions.disabled || editorOpen}
							onClick={actions.onResume}
						>
							Resume
						</Button>
					)}
				</div>
			)}
			<ul ref={list} className="pending-list">
				{rows.map((row) => {
					const editingRow = editing === row.id && row.editable
					const background = row.movable === true && actions.onRunInBackground !== undefined
					// The one button does both when a command is in the way.
					const sendNow = !background && actions.canSendNow && row.kind === 'queued' && !row.recover
					const notSent = row.kind === 'not-sent'
					// On its way into the reply or to the app: nothing to press, and it says it is moving.
					const onItsWay =
						(row.kind === 'sending' || row.kind === 'steer') && row.note !== UNCONFIRMED_NOTE
					const title =
						row.recover && row.note === UNCONFIRMED_NOTE
							? 'It may already have reached Namzu. Check the answer before you send it again.'
							: row.note
					const about = row.text.slice(0, 40)
					const shown = !allHeld && showsNote(row)
					const preview = previewText(row.text)
					return (
						<li
							key={row.id}
							className="pending-row"
							data-pending-message-id={row.id}
							data-pending-kind={row.kind}
							data-editing={editingRow || undefined}
						>
							{editingRow ? (
								<>
									<Editor
										row={row}
										draft={actions.draftOf?.(row.id)}
										onDraft={(draft) => {
											unkept.current = draft !== undefined
											actions.onDraft?.(row.id, draft)
										}}
										onCancel={() => {
											unkept.current = false
											actions.onDraft?.(row.id, undefined)
											onEditingChange(null)
										}}
										onSave={(text, command) => {
											unkept.current = false
											if (text === row.text) actions.onDraft?.(row.id, undefined)
											else {
												// Held until it is kept: the editor closes before that.
												const release = registerUnsavedWork()
												saved.current = actions.onSave(row.id, text, command).finally(release)
											}
											onEditingChange(null)
										}}
									/>
									{row.attachments && <AttachmentList attachments={row.attachments} delivering />}
								</>
							) : (
								<>
									{/* The words, files and note wrap among themselves; the actions stay beside them. */}
									<div className="pending-body">
										{!header && <span className="pending-count">{countText(rows)}</span>}
										{preview && (
											<span className="pending-preview" title={row.text}>
												{preview}
											</span>
										)}
										{row.attachments && <AttachmentList attachments={row.attachments} delivering />}
										<span
											className={shown ? 'pending-note' : 'sr-only'}
											title={shown ? title : undefined}
										>
											{row.note}
										</span>
									</div>
									<div className="pending-actions">
										{onItsWay && (
											<LoaderCircleIcon
												className="composer-send-spinner pending-spinner size-3.5"
												aria-hidden="true"
											/>
										)}
										{background && (
											<Button
												variant="ghost-muted"
												size="xs"
												aria-label={`Run the command in the background and send now: ${about}`}
												disabled={actions.disabled}
												onClick={() => actions.onRunInBackground?.(row)}
											>
												Run in background and send now
											</Button>
										)}
										{sendNow &&
											(row.endsCommand ? (
												<Button
													variant="ghost-muted"
													size="xs"
													aria-label={`Stop the command and send now: ${about}`}
													disabled={actions.disabled}
													onClick={() => actions.onSendNow(row.id)}
												>
													Stop command and send now
												</Button>
											) : (
												<IconAction
													tip="Send now"
													name={`Send now: ${about}`}
													disabled={actions.disabled}
													onClick={() => actions.onSendNow(row.id)}
												>
													<ArrowUpIcon aria-hidden="true" />
												</IconAction>
											))}
										{notSent && actions.onSendAgain && (
											<Button
												variant="ghost-muted"
												size="xs"
												aria-label={`Send again: ${about}`}
												disabled={actions.disabled}
												onClick={() => actions.onSendAgain?.(row.id)}
											>
												Send again
											</Button>
										)}
										{notSent && actions.onPutBack && (
											<IconAction
												tip="Put back in the box"
												name={`Put back in the box: ${about}`}
												disabled={actions.disabled}
												onClick={() => actions.onPutBack?.(row.id)}
											>
												<PencilIcon aria-hidden="true" />
											</IconAction>
										)}
										{row.recover && actions.onRecover && (
											<IconAction
												tip="Put back in the box"
												name={`Put back in the box: ${about}`}
												disabled={actions.disabled}
												onClick={() => actions.onRecover?.(row.id)}
											>
												<PencilIcon aria-hidden="true" />
											</IconAction>
										)}
										{row.editable && (
											<IconAction
												tip="Edit"
												name={`Edit: ${about}`}
												disabled={actions.disabled || editorOpen}
												onClick={() => onEditingChange(row.id)}
											>
												<PencilIcon aria-hidden="true" />
											</IconAction>
										)}
										{(row.editable || row.recover) && (
											<IconAction
												tip="Remove"
												name={`Remove: ${about}`}
												disabled={actions.disabled}
												onClick={() => actions.onRemove(row.id)}
											>
												<TrashIcon aria-hidden="true" />
											</IconAction>
										)}
									</div>
								</>
							)}
						</li>
					)
				})}
			</ul>
		</section>
	)
}
