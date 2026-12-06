import { Dialog } from '@base-ui/react/dialog'
import { type KeyboardEvent, useContext, useState } from 'react'
import type { AttachmentView } from '../shared/protocol.js'
import { AttachmentSessionContext, useFullPicture, usePicture } from './attachment-picture.js'
import { ChevronRightIcon, XIcon } from './icons.js'
import './image-lightbox.css'

/** The neighbour `step` places away, kept inside the list: the pager stops at either end. */
export function lightboxStep(count: number, index: number, step: -1 | 1): number {
	return Math.min(count - 1, Math.max(0, index + step))
}

function LightboxPicture({ attachment }: { attachment: AttachmentView }) {
	const sessionId = useContext(AttachmentSessionContext)
	const picture = usePicture(sessionId, attachment, true)
	const full = useFullPicture(sessionId, attachment, true)
	const url = full ?? attachment.preview ?? (picture.status === 'ready' ? picture.url : undefined)
	return url ? (
		<img className="image-lightbox-picture" src={url} alt={attachment.name} />
	) : (
		<p className="image-lightbox-missing">
			{picture.status === 'loading' ? 'Loading picture' : 'This picture is not available'}
		</p>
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
}: {
	pictures: readonly AttachmentView[]
	startId: string
	/** The tile that was pressed; focus returns to it. */
	opener: HTMLElement | null
	onClose: () => void
}) {
	const [id, setId] = useState(startId)
	const found = pictures.findIndex((picture) => picture.id === id)
	const index = found < 0 ? 0 : found
	const current = pictures[index]
	const go = (step: -1 | 1) => {
		const next = pictures[lightboxStep(pictures.length, index, step)]
		if (next) setId(next.id)
	}
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
		event.preventDefault()
		go(event.key === 'ArrowLeft' ? -1 : 1)
	}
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
					<LightboxPicture key={current.id} attachment={current} />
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
