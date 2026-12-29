import {
	type ComponentProps,
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react'
import { authoredText } from '../shared/composed-message.js'
import { readShellRecord, shellLine } from '../shared/shell-record.js'
import { AttachmentList } from './attachment-list.js'
import { keepsCommand, useDraftEdits } from './command-intent.js'
import { ConfirmRemovalDialog } from './confirm-removal-dialog.js'
import {
	ArrowUpIcon,
	ChevronDownIcon,
	ChevronUpIcon,
	GripVerticalIcon,
	LoaderCircleIcon,
	PencilIcon,
	TrashIcon,
} from './icons.js'
import type { PendingMessages, PendingRow } from './pending-messages.js'
import { NOT_SENT_NOTE, UNCONFIRMED_NOTE } from './pending-messages.js'
import { ShellCell } from './shell-cell-view.js'
import { shellRecordCell } from './shell-record-cell.js'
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
	/** A failure, or `false`, means the words were not kept: the editor stays open with them. */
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
	/** Remove every one of these waiting messages, once the person has said so. */
	onClearAll?: (ids: string[]) => Promise<unknown>
	/** Put a waiting message before another, or last with `null`. Absent in an older shell. */
	onMove?: (id: string, before: string | null) => Promise<unknown>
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
	saving,
}: {
	/** The words are on their way to being kept: nothing more is typed into them. */
	saving: boolean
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
				readOnly={saving}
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
						if (!saving && (text.trim() || attached))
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
	button,
}: {
	tip: string
	name: string
	disabled: boolean | undefined
	onClick?: () => void
	children: ReactNode
	/** What else the button takes: the keys and the pointer of a row being moved. */
	button?: Omit<ComponentProps<typeof Button>, 'onClick' | 'disabled'>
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
						{...button}
						className={button?.className ?? 'pending-icon'}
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
	return (authoredText(shellLine(text)).trim() || text).replace(/\s+/g, ' ').trim()
}

/** A row that asks something of the person: the list starts open and its actions stay in sight. */
function needsPerson(row: PendingRow): boolean {
	return (
		row.paused === true ||
		row.recover === true ||
		row.movable === true ||
		row.kind === 'not-sent' ||
		row.note === UNCONFIRMED_NOTE
	)
}

/** What "Send now" does, for its tooltip: when Namzu reads the message. */
const SEND_NOW_WHEN = {
	step: 'Send now: Namzu reads it at its next step',
	stops: 'Send now: stops this reply first',
	starts: 'Send now: starts a new reply',
} as const

/** The ids of `order` with `id` at place `to`. */
function moved(order: readonly string[], id: string, to: number): string[] {
	const next = order.filter((item) => item !== id)
	next.splice(Math.max(0, Math.min(next.length, to)), 0, id)
	return next
}

/** A waiting message on its way to another place: picked up by key or held by the pointer. */
interface Move {
	id: string
	by: 'key' | 'pointer'
	/** The waiting messages in the order shown while it moves. */
	order: string[]
}

/**
 * The message the folded bar names as next: the first that is not held back, by its words or, with
 * none, its files. Nothing when every one of them is held.
 */
function nextPreview(rows: readonly PendingRow[]): string | undefined {
	const next = rows.find((row) => !row.paused && row.kind !== 'not-sent' && !row.recover)
	if (!next) return undefined
	return (
		previewText(next.text) || next.attachments?.map((file) => file.name).join(', ') || undefined
	)
}

/**
 * Messages typed while a reply runs, above the message box, in the order they will be used. One is
 * a row of its own with the count beside it; two or more fold into one bar that counts them, names
 * the next and opens them as a list. A message the model already received is no longer here; it is
 * in the conversation.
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
	// The row whose new words are being kept, and the editor open now: it closes only once they are.
	const [saving, setSaving] = useState<string>()
	const current = useRef(editing)
	current.current = editing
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
	// Folded or open, as the person left it; a list that asks something of them starts open.
	const [opened, setOpened] = useState<boolean>()
	useEffect(() => {
		if (editing !== null) setOpened(true)
	}, [editing])
	const [hovered, setHovered] = useState(false)
	const [focused, setFocused] = useState(false)
	// Down to one while the person is using the list, it stays a list until they leave it.
	const wasFolded = useRef(false)
	const folded = rows.length > 1 || (rows.length === 1 && wasFolded.current && (hovered || focused))
	wasFolded.current = folded
	// The messages the open "Remove all" question is about, as they were when it was asked.
	const [asking, setAsking] = useState<string[]>()
	const clearButton = useRef<HTMLButtonElement>(null)
	// Only what waits behind the reply has an order of the person's own.
	const movable = rows.filter((row) => row.kind === 'queued').map((row) => row.id)
	const upNext = nextPreview(rows)
	const canMove = folded && movable.length > 1 && actions.onMove !== undefined
	const [move, setMove] = useState<Move>()
	const [said, setSaid] = useState('')
	// The message being moved started or left: the move ends with it, and takes no Escape after it.
	if (move && (!canMove || !movable.includes(move.id))) setMove(undefined)
	/** Where the dragged message would go: after every other row whose middle the pointer is past. */
	const placeAt = (y: number, id: string) =>
		[...(list.current?.children ?? [])].filter((node) => {
			const other = node.getAttribute('data-pending-message-id')
			if (node.getAttribute('data-pending-kind') !== 'queued' || other === id) return false
			const box = node.getBoundingClientRect()
			return y > box.top + box.height / 2
		}).length
	const drop = (held: Move) => {
		const at = held.order.indexOf(held.id)
		const before = held.order[at + 1] ?? null
		if (held.order.join() === movable.join()) return setMove(undefined)
		// Shown where it was put until the app's own list says so.
		void actions.onMove?.(held.id, before).finally(() => {
			setMove(undefined)
			// The row moved in the page and dropped the keyboard with it: it goes back to its handle.
			if (held.by === 'key')
				requestAnimationFrame(() => {
					if (document.activeElement !== document.body) return
					list.current
						?.querySelector<HTMLElement>(
							`[data-pending-message-id="${CSS.escape(held.id)}"] .pending-handle`,
						)
						?.focus()
				})
		})
	}
	// Escape while the pointer holds a row puts it back and stops nothing.
	const dragging = move?.by === 'pointer'
	useEffect(() => {
		if (!dragging) return
		const cancel = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return
			event.preventDefault()
			event.stopPropagation()
			setMove(undefined)
			setSaid('Move cancelled.')
		}
		window.addEventListener('keydown', cancel, true)
		return () => window.removeEventListener('keydown', cancel, true)
	}, [dragging])
	const handle = (row: PendingRow) => ({
		className: 'pending-icon pending-handle',
		'aria-pressed': move?.id === row.id,
		onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
			if (event.button !== 0) return
			event.preventDefault()
			event.currentTarget.focus()
			event.currentTarget.setPointerCapture(event.pointerId)
			setMove({ id: row.id, by: 'pointer', order: movable })
		},
		onPointerMove: (event: ReactPointerEvent) => {
			if (move?.id !== row.id || move.by !== 'pointer') return
			const order = moved(move.order, row.id, placeAt(event.clientY, row.id))
			if (order.join() !== move.order.join()) setMove({ ...move, order })
		},
		onPointerUp: () => {
			if (move?.id === row.id && move.by === 'pointer') drop(move)
		},
		onPointerCancel: () => setMove(undefined),
		onKeyDown: (event: ReactKeyboardEvent) => {
			const picked = move?.id === row.id && move.by === 'key' ? move : undefined
			if (event.key === ' ' || event.key === 'Enter') {
				event.preventDefault()
				event.stopPropagation()
				if (picked) {
					setSaid(`Dropped at ${picked.order.indexOf(row.id) + 1} of ${picked.order.length}.`)
					drop(picked)
				} else {
					setSaid('Picked up. Arrows move it, Space drops it, Escape puts it back.')
					setMove({ id: row.id, by: 'key', order: movable })
				}
			} else if (picked && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
				event.preventDefault()
				event.stopPropagation()
				const to = picked.order.indexOf(row.id) + (event.key === 'ArrowUp' ? -1 : 1)
				const order = moved(picked.order, row.id, to)
				setMove({ ...picked, order })
				setSaid(`Moved to ${order.indexOf(row.id) + 1} of ${order.length}.`)
			} else if (picked && event.key === 'Escape') {
				event.preventDefault()
				event.stopPropagation()
				setMove(undefined)
				setSaid('Move cancelled.')
			}
		},
		onBlur: () => {
			// Left without a drop, by Tab or a press elsewhere: it stays where it was.
			if (move?.id === row.id && move.by === 'key') setMove(undefined)
		},
	})
	// The place each waiting message is drawn at; the list's own order in the page stays.
	const shownAt = (row: PendingRow, at: number) => {
		if (!move || row.kind !== 'queued') return at
		const slots = rows.flatMap((other, index) => (other.kind === 'queued' ? [index] : []))
		return slots[move.order.indexOf(row.id)] ?? at
	}
	// A list too long for its room scrolls on its own, so a message that joins it is brought into view.
	const list = useRef<HTMLUListElement>(null)
	const seen = useRef(new Set<string>())
	useLayoutEffect(() => {
		const before = seen.current
		seen.current = new Set(rows.map((row) => row.id))
		// Rows that are all new are a list just shown, or another conversation's.
		if (!rows.some((row) => before.has(row.id))) {
			setOpened(undefined)
			setAsking(undefined)
			return
		}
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
	// An open editor holds words that are not kept yet. Resume would send the message as it was, and
	// another row's Edit would close this one, so both wait until it is saved or cancelled.
	const editorOpen = editing !== null
	const open = !folded || editorOpen || (opened ?? rows.some(needsPerson))
	// With every row held back the line above says so once; a row repeats it only when others differ.
	const allHeld = Boolean(hold) && rows.every((row) => row.paused)
	const removable = rows.filter((row) => row.editable || row.recover).map((row) => row.id)
	// The question is about what still waits: a message that started meanwhile drops out of it.
	const askingNow = asking?.filter((id) => removable.includes(id))
	if (asking && !askingNow?.length) setAsking(undefined)
	const count = <span className="pending-count">{countText(rows)}</span>
	const holdLine = hold && (
		<div className="pending-hold-line">
			{!folded && count}
			<span className="pending-hold">{hold}</span>
			{resumable && actions.onResume && (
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
	)
	return (
		<section
			className="pending-tail"
			aria-label="Messages waiting to be read"
			data-pending-tail
			data-folded={folded || undefined}
			onPointerEnter={() => setHovered(true)}
			onPointerLeave={() => setHovered(false)}
			onFocus={() => setFocused(true)}
			onBlur={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
			}}
		>
			{folded && (
				<button
					type="button"
					className="pending-toggle"
					aria-expanded={open}
					disabled={editorOpen}
					onClick={() => setOpened(!open)}
				>
					{count}
					{!open && upNext && <span className="pending-next">Up next: {upNext}</span>}
					{open ? (
						<ChevronUpIcon className="pending-caret" aria-hidden="true" />
					) : (
						<ChevronDownIcon className="pending-caret" aria-hidden="true" />
					)}
				</button>
			)}
			{holdLine}
			<ul ref={list} className="pending-list" hidden={!open}>
				{rows.map((row, index) => {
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
					const command = readShellRecord(row.text)
					// A command that was never run cannot be sent as it is: only the box can run it.
					const neverRan = command !== undefined && command.state === undefined
					// One that waits for the person shows what it printed, as in the conversation.
					const printed = command?.state !== undefined && needsPerson(row) ? command : undefined
					return (
						<li
							key={row.id}
							className="pending-row"
							data-pending-message-id={row.id}
							data-pending-kind={row.kind}
							data-editing={editingRow || undefined}
							data-attention={needsPerson(row) || undefined}
							data-moving={move?.id === row.id || undefined}
							style={move ? { order: shownAt(row, index) } : undefined}
						>
							{editingRow ? (
								<>
									<Editor
										row={row}
										saving={saving === row.id}
										draft={actions.draftOf?.(row.id)}
										onDraft={(draft) => {
											unkept.current = draft !== undefined
											actions.onDraft?.(row.id, draft)
										}}
										onCancel={() => {
											unkept.current = false
											// Given up: a save that had failed says nothing any more.
											saved.current = Promise.resolve()
											actions.onDraft?.(row.id, undefined)
											onEditingChange(null)
										}}
										onSave={(text, command) => {
											unkept.current = false
											if (text === row.text) {
												actions.onDraft?.(row.id, undefined)
												onEditingChange(null)
												return
											}
											// Held until it is kept, also where the editor is closed under it.
											const release = registerUnsavedWork()
											const save = actions.onSave(row.id, text, command).finally(release)
											saved.current = save
											setSaving(row.id)
											const settle = (kept: unknown) => {
												setSaving((id) => (id === row.id ? undefined : id))
												if (current.current !== row.id) return
												// Not kept: the editor stays open with the words.
												if (kept !== false) onEditingChange(null)
												else unkept.current = true
											}
											void save.then(settle, () => settle(false))
										}}
									/>
									{row.attachments && <AttachmentList attachments={row.attachments} delivering />}
								</>
							) : (
								<>
									{/* The words, files and note wrap among themselves; the actions stay beside them. */}
									<div className="pending-body">
										{!folded && !hold && count}
										{printed ? (
											<ShellCell structured cell={shellRecordCell(printed)} />
										) : (
											preview && (
												<span className="pending-preview" title={row.text}>
													{preview}
												</span>
											)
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
										{canMove && row.kind === 'queued' && (
											<IconAction
												tip="Drag to reorder"
												name={`Move: ${about}`}
												disabled={actions.disabled || editorOpen}
												button={handle(row)}
											>
												<GripVerticalIcon aria-hidden="true" />
											</IconAction>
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
													tip={row.sends ? SEND_NOW_WHEN[row.sends] : 'Send now'}
													name={`Send now: ${about}`}
													disabled={actions.disabled}
													onClick={() => actions.onSendNow(row.id)}
												>
													<ArrowUpIcon aria-hidden="true" />
												</IconAction>
											))}
										{notSent && !neverRan && actions.onSendAgain && (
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
										{row.editable && !command && (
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
			{canMove && (
				<span className="sr-only" aria-live="assertive">
					{said}
				</span>
			)}
			{folded && open && removable.length > 0 && actions.onClearAll && (
				<div className="pending-foot">
					<Button
						ref={clearButton}
						variant="ghost-muted"
						size="xs"
						disabled={actions.disabled || editorOpen}
						onClick={(event) => {
							// Shift skips the question.
							if (event.shiftKey) void actions.onClearAll?.(removable)
							else setAsking(removable)
						}}
					>
						Remove all
					</Button>
				</div>
			)}
			{askingNow && askingNow.length > 0 && (
				<ConfirmRemovalDialog
					title={`Remove ${askingNow.length} waiting ${askingNow.length === 1 ? 'message' : 'messages'}?`}
					description="None of them will be sent."
					actionLabel="Remove all"
					failureAction="remove them"
					onConfirm={async () => {
						await actions.onClearAll?.(askingNow)
					}}
					onClose={() => setAsking(undefined)}
					returnFocus={() => clearButton.current}
				/>
			)}
		</section>
	)
}
