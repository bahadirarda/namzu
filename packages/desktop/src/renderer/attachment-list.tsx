import { type RefObject, useContext, useEffect, useRef, useState } from 'react'
import { formatSize } from '../shared/format-size.js'
import type { AttachmentView } from '../shared/protocol.js'
import { AttachmentSessionContext, usePicture } from './attachment-picture.js'
import { AttachmentTypeIcon } from './file-panel/file-icons.js'
import { fileFormatLabel, splitFileName } from './file-panel/file-kind.js'
import { LoaderCircleIcon, XIcon } from './icons.js'
import { ImageAnnotator } from './image-annotator.js'
import { ImageLightbox } from './image-lightbox.js'
import { Button } from './ui/button.js'
import './attachment-list.css'

/**
 * Removing a chip unmounts the focused button, which would drop focus to the
 * body. Focus goes to the next chip, else the previous one, else the composer.
 */
export function neighbourAfterRemoval(
	attachments: readonly { id: string }[],
	id: string,
): string | undefined {
	const index = attachments.findIndex((attachment) => attachment.id === id)
	if (index < 0) return undefined
	return (attachments[index + 1] ?? attachments[index - 1])?.id
}

/** What a chip says besides its name, and the one other thing it can do. */
export interface AttachmentDetail {
	note: string
	title?: string
	/** The name is words, not a file name: it is cut at its end, not in its middle. */
	words?: boolean
	action?: { label: string; onClick: () => void }
}

function AttachmentItem({
	attachment,
	detail,
	copy,
	onOpen,
	onRemove,
	disabled,
	card,
	tile,
	delivering,
	onOpenPicture,
}: {
	attachment: AttachmentView
	detail?: AttachmentDetail
	/** The chip stands for a copy of a file, not the file itself. */
	copy?: boolean
	onOpen?: () => void
	onRemove?: (id: string) => void
	disabled: boolean
	/** A sent image shows as a thumbnail card rather than a chip. */
	card: boolean
	/** A picture in the composer shows as a square thumbnail. */
	tile: boolean
	/** The preview is still on its way; its box is held so nothing moves when it lands. */
	delivering: boolean
	/** The picture was pressed: the list opens its lightbox on it. */
	onOpenPicture?: (id: string, opener: HTMLElement) => void
}) {
	const row = useRef<HTMLLIElement>(null)
	const sessionId = useContext(AttachmentSessionContext)
	const waiting = card && delivering && attachment.kind === 'image' && !attachment.preview
	const picture = usePicture(sessionId, attachment, !waiting)
	// A copy that was read back stands in for the one the transcript no longer holds.
	const shown = attachment.preview ?? (picture.status === 'ready' ? picture.url : undefined)
	const loading = !waiting && attachment.kind === 'image' && picture.status === 'loading'
	// The engine no longer holds this picture: the only case that says so.
	const unavailable = attachment.kind === 'image' && !shown && picture.status === 'gone'
	// Nothing was kept to show it from; the file is named, with no claim that it is lost.
	const withoutPreview =
		attachment.kind === 'image' && !shown && picture.status === 'none' && !waiting
	const asCard = card && attachment.kind === 'image'
	const asTile =
		tile && attachment.kind === 'image' && Boolean(shown || waiting || loading) && !unavailable
	return (
		<li
			ref={row}
			className={
				asCard
					? 'attachment-item attachment-card'
					: asTile
						? 'attachment-item attachment-tile'
						: 'attachment-item'
			}
			data-attachment-id={attachment.id}
			data-attachment-state={
				waiting || loading
					? 'pending'
					: unavailable
						? 'unavailable'
						: withoutPreview
							? 'no-preview'
							: undefined
			}
			tabIndex={unavailable || waiting || loading || withoutPreview ? -1 : undefined}
			// With the focus anywhere on it, Delete or Backspace takes it off, as its button does.
			onKeyDown={(event) => {
				if (!onRemove || disabled || event.repeat) return
				if (event.key !== 'Delete' && event.key !== 'Backspace') return
				if (event.ctrlKey || event.metaKey || event.altKey) return
				event.preventDefault()
				onRemove(attachment.id)
			}}
			aria-label={
				waiting || loading
					? `${attachment.name}: Loading preview`
					: unavailable
						? `${attachment.name}: Preview unavailable`
						: withoutPreview
							? `${attachment.name}: No preview for this file`
							: undefined
			}
		>
			{waiting || loading ? (
				// As large as the picture that takes its place.
				<span
					className={`attachment-card-box attachment-card-pending${asCard ? '' : ' attachment-tile-box'}`}
				>
					<LoaderCircleIcon aria-hidden="true" />
				</span>
			) : attachment.kind === 'image' ? (
				shown ? (
					<button
						type="button"
						className={
							asCard
								? 'attachment-image attachment-card-box'
								: asTile
									? 'attachment-image attachment-tile-box'
									: 'attachment-image'
						}
						aria-label={`Preview ${attachment.name}`}
						title={attachment.notes}
						onClick={(event) => onOpenPicture?.(attachment.id, event.currentTarget)}
					>
						<img src={shown} alt={attachment.name} />
					</button>
				) : (
					<span className="attachment-file-icon">
						<AttachmentTypeIcon name={attachment.name} kind={attachment.kind} />
					</span>
				)
			) : (
				<span className="attachment-file-icon">
					<AttachmentTypeIcon name={attachment.name} kind={attachment.kind} />
				</span>
			)}
			{onOpen ? (
				<button
					type="button"
					className="attachment-name text-left"
					onClick={onOpen}
					title={detail?.title ?? attachment.name}
				>
					<span>{attachment.name}</span>
					<small>{detail?.note ?? 'Selected lines'}</small>
				</button>
			) : detail ? (
				<span className="attachment-name" title={detail.title ?? attachment.name}>
					{detail.words ? (
						<span>{attachment.name}</span>
					) : (
						<AttachmentFileName name={attachment.name} />
					)}
					<small>{detail.note}</small>
				</span>
			) : (
				<span className="attachment-name" title={attachment.name}>
					<AttachmentFileName name={attachment.name} />
					<small>
						{attachmentTypeLine(attachment)} · {formatSize(attachment.size)}
						{copy && attachment.kind !== 'image' && ' · Copy'}
						{unavailable && ' · Preview unavailable'}
						{withoutPreview && ' · No preview for this file'}
					</small>
				</span>
			)}
			{detail?.action && (
				<Button
					variant="ghost-muted"
					size="xs"
					disabled={disabled}
					aria-label={`${detail.action.label}: ${attachment.name}`}
					onClick={detail.action.onClick}
				>
					{detail.action.label}
				</Button>
			)}
			{onRemove && (
				<Button
					variant="ghost-muted"
					size="icon-xs"
					className="attachment-remove"
					disabled={disabled}
					aria-label={`Remove ${attachment.name}`}
					onClick={() => onRemove(attachment.id)}
				>
					<XIcon />
				</Button>
			)}
		</li>
	)
}

/** The line under a file's name: its format when it has a known one, else the family it belongs to. */
export function attachmentTypeLine(attachment: {
	name: string
	kind: 'image' | 'text'
	mediaType?: string
}): string {
	if (attachment.kind === 'image') return 'Image'
	return (
		fileFormatLabel(attachment.name) ??
		(attachment.mediaType === 'text/plain' ? 'Text file' : 'File')
	)
}

/**
 * The items in the order each was first shown, so that a file added after a picture stays after it.
 * The order is this window's, kept apart for each conversation.
 */
export function useOrderAdded<T extends { id: string }>(items: readonly T[], scope: string): T[] {
	const places = useRef(new Map<string, Map<string, number>>())
	const next = useRef(0)
	const scoped = places.current.get(scope) ?? new Map<string, number>()
	places.current.set(scope, scoped)
	const present = new Set(items.map((item) => item.id))
	for (const id of scoped.keys()) if (!present.has(id)) scoped.delete(id)
	for (const item of items) if (!scoped.has(item.id)) scoped.set(item.id, next.current++)
	return [...items].sort((a, b) => (scoped.get(a.id) ?? 0) - (scoped.get(b.id) ?? 0))
}

/** The name, cut in the middle when it is long so the extension stays readable. */
function AttachmentFileName({ name }: { name: string }) {
	const { stem, ending } = splitFileName(name)
	if (!ending) return <span>{name}</span>
	return (
		<span className="attachment-name-split">
			<span className="attachment-name-stem">{stem}</span>
			<span className="attachment-name-ending">{ending}</span>
		</span>
	)
}

export function AttachmentList({
	attachments,
	describe,
	label: name,
	onOpen,
	opens,
	onRemove,
	onReplace,
	disabled = false,
	fallbackFocus,
	layout = 'chips',
	delivering = false,
}: {
	attachments: AttachmentView[]
	/** Chips that are not copies of a file: what each says under its name. */
	describe?: (id: string) => (AttachmentDetail & { openable: boolean }) | undefined
	/** The list's name for a screen reader, where the usual one would not fit. */
	label?: string
	onOpen?: (id: string) => void
	/** Which of them `onOpen` opens; without it, those `describe` does not mark as closed. */
	opens?: (id: string) => boolean
	onRemove?: (id: string) => void
	/** Saves a marked copy over a picture; given only for pictures not sent yet. */
	onReplace?: (id: string, file: File, notes: string) => Promise<void>
	/** All of them, or each by name. */
	disabled?: boolean | ((id: string) => boolean)
	/** Where focus goes when the last chip is removed. */
	fallbackFocus?: RefObject<HTMLElement | null>
	/** `cards` is the sent-message layout: image thumbnails above the bubble. `tray` is the composer's: one strip that wraps, in the order given. */
	layout?: 'chips' | 'cards' | 'tray'
	/** The message is still being delivered, so missing previews are loading, not lost. */
	delivering?: boolean
}) {
	const list = useRef<HTMLUListElement | null>(null)
	const [lightbox, setLightbox] = useState<{
		id: string
		opener: HTMLElement
	} | null>(null)
	const [annotating, setAnnotating] = useState<{
		attachment: AttachmentView
		url: string
		opener: HTMLElement
	} | null>(null)
	const pending = useRef<{
		removed: string
		target?: string
		sawDisabled: boolean
		waited: boolean
	}>(null)
	// Removal may disable every chip while it runs, which also drops focus; so the
	// handoff is asserted again once the list settles.
	const locked = (id: string) => (typeof disabled === 'function' ? disabled(id) : disabled)
	useEffect(() => {
		const current = pending.current
		if (!current) return
		if (attachments.some((item) => locked(item.id))) {
			current.sawDisabled = true
			return
		}
		if (!current.sawDisabled && attachments.some((item) => item.id === current.removed)) {
			// One render of grace; a removal that never lands must not steal focus later.
			if (current.waited) pending.current = null
			current.waited = true
			return
		}
		pending.current = null
		if (attachments.some((item) => item.id === current.removed)) return
		const next = current.target
			? list.current?.querySelector<HTMLElement>(
					`[data-attachment-id="${CSS.escape(current.target)}"] .attachment-remove`,
				)
			: undefined
		;(next ?? fallbackFocus?.current)?.focus()
	})
	if (attachments.length === 0) return null
	const renderItem = (attachment: AttachmentView) => {
		const openable =
			Boolean(onOpen) &&
			(opens ? opens(attachment.id) : describe?.(attachment.id)?.openable !== false)
		return (
			<AttachmentItem
				key={attachment.id}
				attachment={attachment}
				detail={describe?.(attachment.id)}
				// The box's own chips are the ones the person can still take off.
				copy={Boolean(onRemove) && !openable}
				onOpen={openable ? () => onOpen?.(attachment.id) : undefined}
				onRemove={
					onRemove &&
					((id) => {
						const target = neighbourAfterRemoval(attachments, id)
						pending.current = {
							removed: id,
							target,
							sawDisabled: false,
							waited: false,
						}
						// Before removal, so focus never falls to the page while the chip unmounts.
						;(target
							? list.current?.querySelector<HTMLElement>(
									`[data-attachment-id="${CSS.escape(target)}"] .attachment-remove`,
								)
							: fallbackFocus?.current
						)?.focus()
						onRemove(id)
					})
				}
				disabled={locked(attachment.id)}
				card={layout === 'cards'}
				tile={layout === 'tray'}
				delivering={delivering}
				onOpenPicture={(id, opener) => setLightbox({ id, opener })}
			/>
		)
	}
	const pictures = attachments.filter((a) => a.kind === 'image' && (a.preview || a.source))
	const viewer = annotating ? (
		<ImageAnnotator
			name={annotating.attachment.name}
			url={annotating.url}
			notes={annotating.attachment.notes}
			onSave={(file, notes) =>
				(onReplace as NonNullable<typeof onReplace>)(annotating.attachment.id, file, notes)
			}
			onClose={() => {
				const { opener } = annotating
				setAnnotating(null)
				// A saved copy is a new chip: the composer takes the keyboard when the old one is gone.
				requestAnimationFrame(() => (opener.isConnected ? opener : fallbackFocus?.current)?.focus())
			}}
		/>
	) : lightbox ? (
		<ImageLightbox
			pictures={pictures}
			startId={lightbox.id}
			opener={lightbox.opener}
			onClose={() => setLightbox(null)}
			onAnnotate={
				onReplace && !pictures.some((picture) => locked(picture.id))
					? (attachment, url) => {
							setAnnotating({ attachment, url, opener: lightbox.opener })
							setLightbox(null)
						}
					: undefined
			}
		/>
	) : null
	const label =
		name ?? (onOpen ? 'Line references' : onRemove ? 'Attached files' : 'Message attachments')
	if (layout !== 'cards')
		return (
			<>
				<ul
					ref={list}
					className={layout === 'tray' ? 'attachment-list attachment-strip' : 'attachment-list'}
					aria-label={label}
				>
					{attachments.map(renderItem)}
				</ul>
				{viewer}
			</>
		)
	// Files and pictures of a sent message share one row at its end, files first, wrapping where it is full.
	const isThumb = (attachment: AttachmentView) =>
		attachment.kind === 'image' &&
		(Boolean(attachment.preview) || Boolean(attachment.source) || delivering)
	const ordered = [...attachments.filter((a) => !isThumb(a)), ...attachments.filter(isThumb)]
	return (
		<div className="attachment-groups">
			<ul
				ref={list}
				className={
					attachments.some(isThumb)
						? 'attachment-list attachment-cards attachment-grid'
						: 'attachment-list attachment-cards'
				}
				aria-label={label}
			>
				{ordered.map(renderItem)}
			</ul>
			{attachments
				.filter((item) => item.notes)
				.map((item) => (
					<p key={item.id} className="attachment-notes">
						{item.notes?.replace(/ \(x: [\d.]+%, y: [\d.]+%\)/g, '')}
					</p>
				))}
			{viewer}
		</div>
	)
}
