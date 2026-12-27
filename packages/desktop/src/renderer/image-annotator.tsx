/**
 * Draws on a picture that is still in the message box. Saving gives the marked copy and the words
 * of its numbered pins; the picture itself is untouched until then.
 */
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { Dialog } from '@base-ui/react/dialog'
import { Menu } from '@base-ui/react/menu'
import {
	ArrowUpRight,
	Circle,
	MessageSquarePlus,
	Minus,
	Pencil,
	Redo2,
	Square,
	Trash2,
	Type,
	Undo2,
} from 'lucide-react'
import {
	type KeyboardEvent,
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react'
import { MAX_PICTURE_NOTES, PICTURE_NOTE_LIMIT, pictureNote } from '../shared/picture-notes.js'
import { CheckIcon, ChevronDownIcon, XIcon } from './icons.js'
import { ActionTip } from './message-actions.js'
import { isMaterialPaste } from './paste-ranges.js'
import { plainErrorText } from './plain-error.js'
import { fitScale } from './reply-image.js'
import {
	COLORS,
	EMPTY_HISTORY,
	type History,
	type Mark,
	type Point,
	type Size,
	type Tool,
	WIDTHS,
	change,
	paintMarks,
	pinRadius,
	pins,
	redo,
	textSize,
	undo,
	unitOf,
} from './sketch.js'
import { Button } from './ui/button.js'
import { FLOATING_PADDING } from './ui/floating.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import { useUnsavedWork } from './unsaved-work.js'
import './image-annotator.css'

const SHAPES = [
	{ id: 'line', label: 'Line', keys: 'L', Icon: Minus },
	{ id: 'arrow', label: 'Arrow', keys: 'Shift+L', Icon: ArrowUpRight },
	{ id: 'rect', label: 'Rectangle', keys: 'R', Icon: Square },
	{ id: 'ellipse', label: 'Ellipse', keys: 'O', Icon: Circle },
] as const

const MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)
const UNDO_KEYS = MAC ? '⌘Z' : 'Ctrl+Z'
const REDO_KEYS = MAC ? '⇧⌘Z' : 'Ctrl+Shift+Z'

/** The tool a single key picks. */
function toolFor(event: KeyboardEvent): Tool | undefined {
	if (event.ctrlKey || event.metaKey || event.altKey) return undefined
	const key = event.key.toLowerCase()
	if (key === 'l') return event.shiftKey ? 'arrow' : 'line'
	if (event.shiftKey) return undefined
	return key === 'p'
		? 'pen'
		: key === 'r'
			? 'rect'
			: key === 'o'
				? 'ellipse'
				: key === 't'
					? 'text'
					: undefined
}

/** Words being typed at a place on the picture: a label, or the comment of a pin. */
type Entry = { at: Point; text: string } & (
	| { kind: 'text' }
	/** `index` of the pin being edited; a new one has none. */
	| { kind: 'note'; index?: number }
)

function ToolButton({
	label,
	keys,
	pressed,
	disabled,
	onClick,
	children,
}: {
	label: string
	keys?: string
	pressed?: boolean
	disabled?: boolean
	onClick: () => void
	children: ReactNode
}) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<button
						type="button"
						className="annotator-tool"
						aria-label={label}
						aria-pressed={pressed}
						disabled={disabled}
						onClick={onClick}
					/>
				}
			>
				{children}
			</TooltipTrigger>
			<TooltipPopup>
				<ActionTip title={label} description={keys} />
			</TooltipPopup>
		</Tooltip>
	)
}

function ChoiceMenu<Value extends string | number>({
	label,
	value,
	choices,
	onChoose,
	children,
}: {
	label: string
	value: Value | undefined
	choices: readonly { id: Value; label: string; mark?: ReactNode }[]
	onChoose: (value: Value) => void
	children: ReactNode
}) {
	return (
		<Menu.Root>
			<Tooltip>
				<TooltipTrigger
					render={<Menu.Trigger className="annotator-tool annotator-choice" aria-label={label} />}
				>
					{children}
					<ChevronDownIcon aria-hidden="true" className="annotator-chevron" />
				</TooltipTrigger>
				<TooltipPopup>{label}</TooltipPopup>
			</Tooltip>
			<Menu.Portal>
				<Menu.Positioner
					className="conversation-actions-positioner"
					sideOffset={6}
					collisionPadding={FLOATING_PADDING}
				>
					<Menu.Popup className="conversation-actions-popup" aria-label={label}>
						<Menu.RadioGroup value={value} onValueChange={(next) => onChoose(next as Value)}>
							{choices.map((choice) => (
								<Menu.RadioItem
									key={choice.id}
									value={choice.id}
									className="conversation-actions-item"
									closeOnClick
								>
									{choice.mark}
									<span className="menu-label">{choice.label}</span>
									{/* Kept on every row: a row's last span is where its check stands. */}
									<Menu.RadioItemIndicator keepMounted className="annotator-check">
										<CheckIcon aria-hidden="true" />
									</Menu.RadioItemIndicator>
								</Menu.RadioItem>
							))}
						</Menu.RadioGroup>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	)
}

export function ImageAnnotator({
	name,
	url,
	notes,
	onSave,
	onClose,
	saveLabel = 'Save',
	saveUnmarked = false,
}: {
	name: string
	/** The whole picture as a data URL. */
	url: string
	/** The notes the picture already carries, from marks saved before. */
	notes?: string
	/** `marked` says whether anything was drawn or written on the copy. */
	onSave: (file: File, notes: string, marked: boolean) => Promise<void>
	/** The caller takes this off the screen and says where the keyboard goes. */
	onClose: () => void
	/** What the button that keeps the picture says. */
	saveLabel?: string
	/** The picture can be kept with nothing drawn on it. */
	saveUnmarked?: boolean
}) {
	const [history, setHistory] = useState<History>(EMPTY_HISTORY)
	const [tool, setTool] = useState<Tool>('pen')
	const [shape, setShape] = useState<(typeof SHAPES)[number]['id']>('arrow')
	const [color, setColor] = useState<string>(COLORS[0].value)
	const [width, setWidth] = useState<number>(WIDTHS[1].value)
	const [natural, setNatural] = useState<Size>()
	const [room, setRoom] = useState({ width: 0, height: 0 })
	const [draft, setDraft] = useState<Mark>()
	const [entry, setEntry] = useState<Entry>()
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState('')
	const [pasteRefused, setPasteRefused] = useState(false)
	const [asking, setAsking] = useState(false)
	const stage = useRef<HTMLDivElement>(null)
	const image = useRef<HTMLImageElement>(null)
	const canvas = useRef<HTMLCanvasElement>(null)
	const popup = useRef<HTMLDivElement>(null)
	const marks = history.marks
	const taken = notes ? notes.split('\n').length : 0
	const dirty = marks.length > 0 || Boolean(entry?.text.trim())
	useUnsavedWork(dirty, 'Marks on a picture')

	useLayoutEffect(() => {
		// The popup is drawn through a portal, a render after this one mounts.
		let observer: ResizeObserver | undefined
		let frame = 0
		const measure = () => {
			const element = stage.current
			if (!element) {
				frame = requestAnimationFrame(measure)
				return
			}
			const read = () => setRoom({ width: element.clientWidth, height: element.clientHeight })
			read()
			observer = new ResizeObserver(read)
			observer.observe(element)
		}
		measure()
		return () => {
			cancelAnimationFrame(frame)
			observer?.disconnect()
		}
	}, [])
	const scale = natural ? fitScale(natural, room, 0) : 1

	useEffect(() => {
		const context = canvas.current?.getContext('2d')
		if (!context || !natural) return
		context.clearRect(0, 0, natural.width, natural.height)
		paintMarks(context, draft ? [...marks, draft] : marks, natural, taken)
	}, [marks, draft, natural, taken])

	const commit = useCallback((next: readonly Mark[]) => {
		setError('')
		setHistory((was) => change(was, next))
	}, [])

	/** Puts the words being typed onto the picture; empty ones are dropped. */
	const keepEntry = () => {
		setPasteRefused(false)
		if (!entry) return
		const text = entry.text.trim()
		setEntry(undefined)
		if (entry.kind === 'text') {
			if (text) commit([...marks, { kind: 'text', at: entry.at, text, color, width }])
			return
		}
		if (!text) return
		commit(
			entry.index === undefined
				? [...marks, { kind: 'note', at: entry.at, text, color }]
				: marks.map((mark, index) =>
						index === entry.index && mark.kind === 'note' ? { ...mark, text } : mark,
					),
		)
	}

	/** Undo, Redo and Clear all finish with a comment being changed before they change the marks. */
	const settle = () => {
		if (entry?.kind !== 'note' || entry.index === undefined) return
		const mark = marks[entry.index]
		const text = entry.text.trim()
		if (mark?.kind === 'note' && text && text !== mark.text) keepEntry()
		else setEntry(undefined)
	}
	const move = (step: typeof undo) => {
		settle()
		setHistory(step)
	}

	const pointOf = (event: ReactPointerEvent<HTMLCanvasElement>): Point => {
		const box = event.currentTarget.getBoundingClientRect()
		return [
			((event.clientX - box.left) / box.width) * (natural?.width ?? 0),
			((event.clientY - box.top) / box.height) * (natural?.height ?? 0),
		]
	}
	const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
		if (event.button !== 0 || !natural || saving) return
		event.preventDefault()
		// A press beside an open field finishes it and does nothing else.
		if (entry) {
			keepEntry()
			return
		}
		const at = pointOf(event)
		if (tool === 'text') {
			setEntry({ kind: 'text', at, text: '' })
			return
		}
		if (tool === 'note') {
			const reach = pinRadius(unitOf(natural))
			// The pin on top is the last one drawn.
			let index = -1
			marks.forEach((mark, position) => {
				if (mark.kind === 'note' && Math.hypot(mark.at[0] - at[0], mark.at[1] - at[1]) <= reach)
					index = position
			})
			const pin = marks[index]
			if (pin?.kind === 'note') setEntry({ kind: 'note', at: pin.at, text: pin.text, index })
			else if (taken + pins(marks, taken).length >= MAX_PICTURE_NOTES)
				setError(`One picture takes ${MAX_PICTURE_NOTES} comments.`)
			else setEntry({ kind: 'note', at, text: '' })
			return
		}
		event.currentTarget.setPointerCapture(event.pointerId)
		setDraft(
			tool === 'pen'
				? { kind: 'pen', points: [at], color, width }
				: { kind: tool, from: at, to: at, color, width },
		)
	}
	const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
		if (!draft) return
		const at = pointOf(event)
		setDraft((was) =>
			!was || was.kind === 'text' || was.kind === 'note'
				? was
				: was.kind === 'pen'
					? { ...was, points: [...was.points, at] }
					: { ...was, to: at },
		)
	}
	const onPointerUp = () => {
		if (!draft) return
		setDraft(undefined)
		// A shape pressed and not dragged has no size to draw.
		if (
			draft.kind !== 'pen' &&
			draft.kind !== 'text' &&
			draft.kind !== 'note' &&
			Math.hypot(draft.to[0] - draft.from[0], draft.to[1] - draft.from[1]) * scale < 3
		)
			return
		commit([...marks, draft])
	}

	const close = () => {
		if (saving) return
		if (dirty) setAsking(true)
		else onClose()
	}
	const save = async () => {
		const picture = image.current
		if (!picture || !natural || saving) return
		// Words still in an open field are part of what is saved.
		const text = entry?.text.trim()
		const all: readonly Mark[] = !text
			? marks
			: entry?.kind === 'text'
				? [...marks, { kind: 'text', at: entry.at, text, color, width }]
				: entry?.index === undefined
					? [...marks, { kind: 'note', at: entry?.at as Point, text, color }]
					: marks.map((mark, index) =>
							index === entry.index && mark.kind === 'note' ? { ...mark, text } : mark,
						)
		if (!all.length && !saveUnmarked) return
		setEntry(undefined)
		setSaving(true)
		setError('')
		try {
			const out = document.createElement('canvas')
			out.width = natural.width
			out.height = natural.height
			const context = out.getContext('2d')
			if (!context) throw new Error('This picture could not be drawn on.')
			context.drawImage(picture, 0, 0, natural.width, natural.height)
			paintMarks(context, all, natural, taken)
			const blob = await new Promise<Blob | null>((done) => out.toBlob(done, 'image/png'))
			if (!blob) throw new Error('This picture could not be saved.')
			const lines = pins(all, taken).map(({ mark, number }) =>
				pictureNote(number, mark.at[0] / natural.width, mark.at[1] / natural.height, mark.text),
			)
			await onSave(
				new File([blob], name, { type: 'image/png' }),
				[...(notes ? [notes] : []), ...lines].join('\n'),
				all.length > 0,
			)
			onClose()
		} catch (failure) {
			setHistory((was) => (was.marks === all ? was : change(was, all)))
			setError(plainErrorText(failure, 'save your marks'))
			setSaving(false)
		}
	}

	const onKeyDown = (event: KeyboardEvent) => {
		// The window's shortcuts wait: one that opened another conversation would take the marks
		// with it. Escape and Tab stay the dialog's.
		if (event.key !== 'Escape' && event.key !== 'Tab') event.stopPropagation()
		// A field's own keys are its own.
		if (event.target instanceof HTMLElement && event.target.matches('input, textarea')) return
		const command = event.metaKey || event.ctrlKey
		const key = event.key.toLowerCase()
		if (command && key === 'z') {
			event.preventDefault()
			move(event.shiftKey ? redo : undo)
			return
		}
		if (command && key === 'y') {
			event.preventDefault()
			move(redo)
			return
		}
		const next = toolFor(event)
		if (!next) return
		event.preventDefault()
		if (next !== 'pen' && next !== 'text' && next !== 'note') setShape(next)
		setTool(next)
	}

	const current = SHAPES.find((item) => item.id === shape) ?? SHAPES[1]
	const changed = history.past.length > 0 || history.future.length > 0
	const fieldKey = (event: KeyboardEvent) => {
		if (event.nativeEvent.isComposing) return
		if (event.key === 'Escape') setEntry(undefined)
		else if (event.key === 'Enter' && !event.shiftKey) keepEntry()
		else return
		event.preventDefault()
		event.stopPropagation()
	}
	const place = entry && { left: entry.at[0] * scale, top: entry.at[1] * scale }
	/** Where a pin's field stands: under its pin, or above it near the foot of the picture. */
	const noteBox = () => {
		if (!natural || !place) return undefined
		const gap = pinRadius(unitOf(natural)) * scale + 6
		const tall = natural.height * scale
		const left = Math.max(0, Math.min(place.left, natural.width * scale - 260))
		return place.top + gap + 130 > tall && place.top > 130 + gap
			? { left, bottom: tall - place.top + gap }
			: { left, top: place.top + gap }
	}
	return (
		<>
			<Dialog.Root
				open
				onOpenChange={(open) => {
					if (open) return
					// Escape first leaves the field that is open.
					if (entry) setEntry(undefined)
					else close()
				}}
				disablePointerDismissal
			>
				<Dialog.Portal>
					<Dialog.Backdrop className="image-lightbox-backdrop" />
					<Dialog.Popup
						ref={popup}
						className="annotator"
						initialFocus={popup}
						finalFocus={false}
						onKeyDown={onKeyDown}
					>
						<Dialog.Title className="sr-only">Annotate image</Dialog.Title>
						<div className="annotator-tools" role="toolbar" aria-label="Drawing tools">
							<ToolButton
								label="Pen"
								keys="P"
								pressed={tool === 'pen'}
								onClick={() => setTool('pen')}
							>
								<Pencil aria-hidden />
							</ToolButton>
							<ChoiceMenu
								label="Shapes"
								value={tool === shape ? shape : undefined}
								choices={SHAPES.map((item) => ({
									id: item.id,
									label: item.label,
									mark: <item.Icon aria-hidden="true" />,
								}))}
								onChoose={(next) => {
									setShape(next)
									setTool(next)
								}}
							>
								<span className="annotator-current" data-on={tool === shape ? '' : undefined}>
									<current.Icon aria-hidden="true" />
								</span>
							</ChoiceMenu>
							<ToolButton
								label="Text"
								keys="T"
								pressed={tool === 'text'}
								onClick={() => setTool('text')}
							>
								<Type aria-hidden />
							</ToolButton>
							<ToolButton
								label="Add comment"
								pressed={tool === 'note'}
								onClick={() => setTool('note')}
							>
								<MessageSquarePlus aria-hidden />
							</ToolButton>
							<span className="annotator-rule" aria-hidden />
							<ChoiceMenu
								label="Ink color"
								value={color}
								choices={COLORS.map((item) => ({
									id: item.value,
									label: item.name,
									mark: <span className="annotator-swatch" style={{ background: item.value }} />,
								}))}
								onChoose={setColor}
							>
								<span className="annotator-swatch" style={{ background: color }} />
							</ChoiceMenu>
							<ChoiceMenu
								label="Line width"
								value={width}
								choices={WIDTHS.map((item) => ({ id: item.value, label: item.name }))}
								onChoose={setWidth}
							>
								<span className="annotator-width" style={{ height: Math.max(2, width / 2 + 1) }} />
							</ChoiceMenu>
							{changed && (
								<>
									<span className="annotator-rule" aria-hidden />
									<ToolButton
										label="Undo"
										keys={UNDO_KEYS}
										disabled={!history.past.length || saving}
										onClick={() => move(undo)}
									>
										<Undo2 aria-hidden />
									</ToolButton>
									<ToolButton
										label="Redo"
										keys={REDO_KEYS}
										disabled={!history.future.length || saving}
										onClick={() => move(redo)}
									>
										<Redo2 aria-hidden />
									</ToolButton>
									<ToolButton
										label="Clear all"
										disabled={!marks.length || saving}
										onClick={() => {
											setEntry(undefined)
											commit([])
										}}
									>
										<Trash2 aria-hidden />
									</ToolButton>
								</>
							)}
							<span className="annotator-rule" aria-hidden />
							<Button
								size="sm"
								disabled={(!dirty && !saveUnmarked) || saving || !natural}
								title={dirty || saveUnmarked ? undefined : 'No marks to save yet'}
								onClick={() => void save()}
							>
								{saving ? 'Saving…' : saveLabel}
							</Button>
							<ToolButton label="Close" disabled={saving} onClick={close}>
								<XIcon aria-hidden="true" />
							</ToolButton>
						</div>
						<div ref={stage} className="annotator-stage">
							<div
								className="annotator-picture"
								style={
									natural
										? { width: natural.width * scale, height: natural.height * scale }
										: undefined
								}
							>
								<img
									ref={image}
									src={url}
									alt={name}
									draggable={false}
									onLoad={(event) =>
										setNatural({
											width: event.currentTarget.naturalWidth,
											height: event.currentTarget.naturalHeight,
										})
									}
								/>
								{natural && (
									<canvas
										ref={canvas}
										width={natural.width}
										height={natural.height}
										data-tool={tool}
										onPointerDown={onPointerDown}
										onPointerMove={onPointerMove}
										onPointerUp={onPointerUp}
										onPointerCancel={() => setDraft(undefined)}
									/>
								)}
								{entry?.kind === 'text' && natural && (
									<input
										// biome-ignore lint/a11y/noAutofocus: the field was asked for by the press that made it.
										autoFocus
										className="annotator-label"
										aria-label="Text on the picture"
										value={entry.text}
										style={{
											...place,
											color,
											fontSize: textSize(width, unitOf(natural)) * scale,
										}}
										onChange={(event) => setEntry({ ...entry, text: event.target.value })}
										onKeyDown={fieldKey}
										onBlur={keepEntry}
									/>
								)}
								{entry?.kind === 'note' && natural && (
									<div className="annotator-note" style={noteBox()}>
										<textarea
											// biome-ignore lint/a11y/noAutofocus: the field was asked for by the press that made it.
											autoFocus
											aria-label="Comment"
											placeholder="Add a comment…"
											rows={2}
											maxLength={PICTURE_NOTE_LIMIT}
											value={entry.text}
											onChange={(event) => {
												setPasteRefused(false)
												setEntry({ ...entry, text: event.target.value })
											}}
											onPaste={(event) => {
												// Long pasted text is marked as not the person's words in the
												// message box; a comment here goes as their own.
												if (!isMaterialPaste(event.clipboardData.getData('text/plain'))) return
												event.preventDefault()
												setPasteRefused(true)
											}}
											onKeyDown={fieldKey}
										/>
										{pasteRefused && (
											<p className="annotator-note-refused" role="alert">
												Paste long text into the message box, where it stays marked as pasted.
											</p>
										)}
										<div className="annotator-note-actions">
											{entry.index !== undefined && (
												<Button
													type="button"
													size="xs"
													variant="ghost"
													className="annotator-delete"
													onClick={() => {
														commit(marks.filter((_, index) => index !== entry.index))
														setEntry(undefined)
													}}
												>
													Delete comment
												</Button>
											)}
											<Button
												type="button"
												size="xs"
												variant="ghost"
												onClick={() => setEntry(undefined)}
											>
												Cancel
											</Button>
											<Button
												type="button"
												size="xs"
												disabled={!entry.text.trim()}
												onClick={keepEntry}
											>
												Save comment
											</Button>
										</div>
									</div>
								)}
							</div>
						</div>
						{error && (
							<p className="annotator-error" role="alert">
								{error}
							</p>
						)}
					</Dialog.Popup>
				</Dialog.Portal>
			</Dialog.Root>
			{asking && (
				<AlertDialog.Root open onOpenChange={(open) => !open && setAsking(false)}>
					<AlertDialog.Portal>
						<AlertDialog.Backdrop className="dialog-scrim" />
						<AlertDialog.Viewport className="dialog-viewport">
							<AlertDialog.Popup className="dialog-popup" data-dialog-size="confirm">
								<AlertDialog.Title className="dialog-title">Discard your marks?</AlertDialog.Title>
								<AlertDialog.Description className="dialog-body">
									The marks on this picture are not saved. Discarding removes them.
								</AlertDialog.Description>
								<div className="dialog-actions">
									<Button variant="outline" onClick={() => setAsking(false)}>
										Keep editing
									</Button>
									<Button variant="destructive" onClick={onClose}>
										Discard
									</Button>
								</div>
							</AlertDialog.Popup>
						</AlertDialog.Viewport>
					</AlertDialog.Portal>
				</AlertDialog.Root>
			)}
		</>
	)
}
