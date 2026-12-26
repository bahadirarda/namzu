import { Dialog } from '@base-ui/react/dialog'
import {
	Copy,
	Download,
	Pencil,
	RotateCcw,
	RotateCw,
	ScanLine,
	ZoomIn,
	ZoomOut,
} from 'lucide-react'
import {
	type KeyboardEvent,
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react'
import type { AttachmentView } from '../shared/protocol.js'
import { AttachmentSessionContext, useFullPicture, usePicture } from './attachment-picture.js'
import { ChevronRightIcon, XIcon } from './icons.js'
import { ActionTip } from './message-actions.js'
import { copyImageDataUrl } from './output-card.js'
import { plainErrorText } from './plain-error.js'
import {
	ZOOM_MAX,
	ZOOM_MIN,
	dataUrlMediaType,
	fitScale,
	replyImageName,
	stepZoom,
	turnQuarter,
	wheelZoom,
} from './reply-image.js'
import { isAnimatedPicture } from './shrink-image.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import './image-lightbox.css'

/** The neighbour `step` places away, kept inside the list: the pager stops at either end. */
export function lightboxStep(count: number, index: number, step: -1 | 1): number {
	return Math.min(count - 1, Math.max(0, index + step))
}

/** What the picture is drawn at: the whole picture in the room (`fit`), or a scale of its own size. */
type View = { zoom: 'fit' | number; rotation: number }
const FIT: View = { zoom: 'fit', rotation: 0 }

const isDataUrl = (url: string | undefined): url is string => !!url && /^data:/i.test(url)

/** A GIF, or a PNG or WebP that moves, would be saved as one still frame. */
function canDrawOn(url: string): boolean {
	const mediaType = dataUrlMediaType(url)
	if (!mediaType || mediaType === 'image/gif') return false
	// Only these can move, and an address written as text has no bytes to read.
	if (mediaType !== 'image/png' && mediaType !== 'image/webp') return true
	try {
		const data = atob(url.slice(url.indexOf(',') + 1))
		return !isAnimatedPicture(
			Uint8Array.from(data, (char) => char.charCodeAt(0)),
			mediaType,
		)
	} catch {
		return true
	}
}

/** Keys the viewer answers while it is open; undefined when the key is not one of them. */
export function viewerKeyAction(
	event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
): 'in' | 'out' | 'fit' | 'actual' | 'turn-right' | 'turn-left' | undefined {
	if (event.ctrlKey || event.metaKey || event.altKey) return undefined
	switch (event.key) {
		case '+':
		case '=':
			return 'in'
		case '-':
		case '_':
			return 'out'
		case '0':
			return 'fit'
		case '1':
			return 'actual'
		case 'r':
		case 'R':
			return event.shiftKey || event.key === 'R' ? 'turn-left' : 'turn-right'
		default:
			return undefined
	}
}

function ToolButton({
	label,
	onClick,
	disabled,
	pressed,
	children,
}: {
	label: string
	onClick: () => void
	disabled?: boolean
	pressed?: boolean
	children: ReactNode
}) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<button
						type="button"
						className="image-lightbox-tool"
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
				<ActionTip title={label} />
			</TooltipPopup>
		</Tooltip>
	)
}

function LightboxPicture({
	attachment,
	view,
	onView,
	onUrl,
	onScale,
	onDismiss,
}: {
	attachment: AttachmentView
	view: View
	onView: (next: View | ((current: View) => View)) => void
	onUrl: (url: string | undefined) => void
	onScale: (scale: number) => void
	onDismiss: () => void
}) {
	const sessionId = useContext(AttachmentSessionContext)
	const picture = usePicture(sessionId, attachment, true)
	const full = useFullPicture(sessionId, attachment, true)
	const url = full ?? attachment.preview ?? (picture.status === 'ready' ? picture.url : undefined)
	useEffect(() => onUrl(url), [url, onUrl])
	const stage = useRef<HTMLDivElement>(null)
	const [room, setRoom] = useState({ width: 0, height: 0 })
	const [natural, setNatural] = useState<{ width: number; height: number } | undefined>()
	useLayoutEffect(() => {
		const element = stage.current
		if (!element) return
		const measure = () => setRoom({ width: element.clientWidth, height: element.clientHeight })
		measure()
		if (typeof ResizeObserver === 'undefined') return
		const observer = new ResizeObserver(measure)
		observer.observe(element)
		return () => observer.disconnect()
	}, [])
	const scale = natural
		? view.zoom === 'fit'
			? fitScale(natural, room, view.rotation)
			: view.zoom
		: 1
	useEffect(() => onScale(scale), [scale, onScale])
	// The wheel zooms; it must be a non-passive listener to keep the page from scrolling under it.
	const latest = useRef({ scale, view })
	latest.current = { scale, view }
	useEffect(() => {
		const element = stage.current
		if (!element) return
		const onWheel = (event: WheelEvent) => {
			event.preventDefault()
			const next = wheelZoom(latest.current.scale, event.deltaY)
			onView((current) => ({ ...current, zoom: next }))
		}
		element.addEventListener('wheel', onWheel, { passive: false })
		return () => element.removeEventListener('wheel', onWheel)
	}, [onView])
	// Dragging moves a picture that is larger than the room.
	const drag = useRef<{ x: number; y: number; left: number; top: number } | undefined>(undefined)
	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		const element = stage.current
		if (!element || event.button !== 0) return
		if (element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight)
			return
		drag.current = {
			x: event.clientX,
			y: event.clientY,
			left: element.scrollLeft,
			top: element.scrollTop,
		}
		element.setPointerCapture?.(event.pointerId)
	}
	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const start = drag.current
		const element = stage.current
		if (!start || !element) return
		element.scrollLeft = start.left - (event.clientX - start.x)
		element.scrollTop = start.top - (event.clientY - start.y)
	}
	const endDrag = () => {
		drag.current = undefined
	}
	if (!url)
		return (
			<p className="image-lightbox-missing">
				{picture.status === 'loading' ? 'Loading picture' : 'This picture is not available'}
			</p>
		)
	const sideways = view.rotation % 180 !== 0
	const width = (natural?.width ?? 0) * scale
	const height = (natural?.height ?? 0) * scale
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: Mouse conveniences (drag, double-click, click outside); the toolbar and keys do the same.
		<div
			ref={stage}
			className="image-lightbox-stage"
			data-zoomed={view.zoom === 'fit' ? undefined : ''}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onClick={(event) => {
				if (event.target === event.currentTarget && view.zoom === 'fit') onDismiss()
			}}
			onPointerUp={endDrag}
			onPointerCancel={endDrag}
			onDoubleClick={() =>
				onView((current) => ({ ...current, zoom: current.zoom === 'fit' ? 1 : 'fit' }))
			}
		>
			<div
				className="image-lightbox-sizer"
				style={
					natural
						? { width: sideways ? height : width, height: sideways ? width : height }
						: undefined
				}
			>
				<img
					className="image-lightbox-picture"
					src={url}
					alt={attachment.name}
					draggable={false}
					data-scale={scale.toFixed(3)}
					onLoad={(event) =>
						setNatural({
							width: event.currentTarget.naturalWidth,
							height: event.currentTarget.naturalHeight,
						})
					}
					style={
						natural
							? { width, height, transform: `translate(-50%, -50%) rotate(${view.rotation}deg)` }
							: undefined
					}
				/>
			</div>
		</div>
	)
}

/**
 * A picture shown large over the dimmed window, with a pager through the pictures of its message.
 * Escape closes, the arrow keys step, focus stays inside and goes back to the tile that opened it.
 */
export function ImageLightbox({
	pictures,
	startId,
	opener,
	onClose,
	onAnnotate,
}: {
	pictures: readonly AttachmentView[]
	startId: string
	/** The tile that was pressed; focus returns to it. */
	opener: HTMLElement | null
	onClose: () => void
	/** Draws on the picture shown; absent where a picture can't be changed, such as a sent one. */
	onAnnotate?: (picture: AttachmentView, url: string) => void
}) {
	const [id, setId] = useState(startId)
	const [view, setView] = useState<View>(FIT)
	const [scale, setScale] = useState(1)
	const [url, setUrl] = useState<string | undefined>()
	const [note, setNote] = useState('')
	const found = pictures.findIndex((picture) => picture.id === id)
	const index = found < 0 ? 0 : found
	const current = pictures[index]
	const go = (step: -1 | 1) => {
		const next = pictures[lightboxStep(pictures.length, index, step)]
		if (next) {
			setId(next.id)
			setView(FIT)
			setNote('')
		}
	}
	// A numeric zoom is stepped from itself, so keys pressed in quick succession all count.
	const zoom = (direction: 1 | -1) =>
		setView((now) => ({
			...now,
			zoom: stepZoom(now.zoom === 'fit' ? scale : now.zoom, direction),
		}))
	const act = (action: NonNullable<ReturnType<typeof viewerKeyAction>>) => {
		if (action === 'in') zoom(1)
		else if (action === 'out') zoom(-1)
		else if (action === 'fit') setView((now) => ({ ...now, zoom: 'fit' }))
		else if (action === 'actual') setView((now) => ({ ...now, zoom: 1 }))
		else
			setView((now) => ({
				...now,
				rotation: turnQuarter(now.rotation, action === 'turn-left' ? -1 : 1),
			}))
	}
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
			event.preventDefault()
			go(event.key === 'ArrowLeft' ? -1 : 1)
			return
		}
		const action = viewerKeyAction(event)
		if (!action) return
		event.preventDefault()
		act(action)
	}
	const fileName =
		!current || /\.[a-z0-9]{2,5}$/i.test(current.name)
			? (current?.name ?? 'image.png')
			: replyImageName(
					{ kind: 'none' },
					current.name,
					dataUrlMediaType(url ?? '') ?? current.mediaType,
				)
	const say = (text: string) => setNote(text)
	const save = () => {
		const write = window.namzu?.saveImageCopy
		if (!write || !isDataUrl(url)) return say('Saving is not available for this picture.')
		write(fileName, url).then(
			(result) => say(result.saved ? 'Saved a copy.' : ''),
			(failure: unknown) => say(plainErrorText(failure, 'save a copy')),
		)
	}
	const copy = () => {
		if (!isDataUrl(url)) return say('Copying is not available for this picture.')
		copyImageDataUrl(url).then(
			() => say('Copied the picture.'),
			(failure: unknown) => say(plainErrorText(failure, 'copy the picture')),
		)
	}
	const onUrl = useCallback((next: string | undefined) => setUrl(next), [])
	const onScale = useCallback((next: number) => setScale(next), [])
	const annotating = Boolean(onAnnotate)
	const drawable = useMemo(
		() => (annotating && isDataUrl(url) && canDrawOn(url) ? url : undefined),
		[annotating, url],
	)
	if (!current) return null
	return (
		<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
			<Dialog.Portal>
				<Dialog.Backdrop className="image-lightbox-backdrop" />
				<Dialog.Popup
					className="image-lightbox"
					onKeyDown={onKeyDown}
					onClick={(event) => {
						if (event.target === event.currentTarget) onClose()
					}}
					finalFocus={() => (opener?.isConnected ? opener : true)}
				>
					<Dialog.Title className="sr-only">{current.name}</Dialog.Title>
					<Dialog.Close className="image-lightbox-close" aria-label="Close image preview">
						<XIcon aria-hidden="true" />
					</Dialog.Close>
					<div
						className="image-lightbox-tools"
						role="toolbar"
						aria-label="Picture tools"
						aria-orientation="horizontal"
					>
						{/* An animation would be saved as one still frame, so it is not drawn on. */}
						{onAnnotate && drawable && (
							<>
								<ToolButton label="Annotate image" onClick={() => onAnnotate(current, drawable)}>
									<Pencil aria-hidden />
								</ToolButton>
								<span className="image-lightbox-rule" aria-hidden />
							</>
						)}
						<ToolButton label="Zoom out" onClick={() => act('out')} disabled={scale <= ZOOM_MIN}>
							<ZoomOut aria-hidden />
						</ToolButton>
						<output className="image-lightbox-percent" aria-label="Zoom">
							{Math.round(scale * 100)}%
						</output>
						<ToolButton label="Zoom in" onClick={() => act('in')} disabled={scale >= ZOOM_MAX}>
							<ZoomIn aria-hidden />
						</ToolButton>
						<ToolButton
							label="Fit to window"
							onClick={() => act('fit')}
							pressed={view.zoom === 'fit'}
						>
							<ScanLine aria-hidden />
						</ToolButton>
						<ToolButton label="Actual size" onClick={() => act('actual')} pressed={view.zoom === 1}>
							<span className="image-lightbox-actual" aria-hidden>
								1:1
							</span>
						</ToolButton>
						<span className="image-lightbox-rule" aria-hidden />
						<ToolButton label="Rotate left" onClick={() => act('turn-left')}>
							<RotateCcw aria-hidden />
						</ToolButton>
						<ToolButton label="Rotate right" onClick={() => act('turn-right')}>
							<RotateCw aria-hidden />
						</ToolButton>
						<span className="image-lightbox-rule" aria-hidden />
						<ToolButton label="Save a copy" onClick={save} disabled={!isDataUrl(url)}>
							<Download aria-hidden />
						</ToolButton>
						<ToolButton label="Copy image" onClick={copy} disabled={!isDataUrl(url)}>
							<Copy aria-hidden />
						</ToolButton>
					</div>
					<LightboxPicture
						key={current.id}
						attachment={current}
						view={view}
						onView={setView}
						onUrl={onUrl}
						onScale={onScale}
						onDismiss={onClose}
					/>
					<output className="image-lightbox-note">{note}</output>
					{pictures.length > 1 && (
						<nav className="image-lightbox-pager" aria-label="Pictures in this message">
							<button
								type="button"
								className="image-lightbox-step image-lightbox-prev"
								aria-label="Previous picture"
								disabled={index === 0}
								onClick={() => go(-1)}
							>
								<ChevronRightIcon aria-hidden="true" />
							</button>
							<span className="image-lightbox-count" aria-live="polite">
								{index + 1} of {pictures.length}
							</span>
							<button
								type="button"
								className="image-lightbox-step"
								aria-label="Next picture"
								disabled={index === pictures.length - 1}
								onClick={() => go(1)}
							>
								<ChevronRightIcon aria-hidden="true" />
							</button>
						</nav>
					)}
				</Dialog.Popup>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
