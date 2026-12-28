import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AttachmentView } from '../shared/protocol.js'
import { ImageLightbox } from './image-lightbox.js'
import { OutputCardsContext } from './output-card.js'
import { classifyReplyImage, dataUrlMediaType } from './reply-image.js'
import './reply-picture.css'

/**
 * Pictures just taken off the page, held for one task: a reply's blocks are drawn again when its
 * text reads differently as a whole, and the one drawn in its place takes the picture over. Any other
 * picture is read anew, as its file may have changed.
 */
const handedOver = new Map<string, string>()

/** The picture of a reply, read through the host when it is a file; undefined while it loads or when it cannot be shown. */
function useReplyPicture(src: string | undefined): { url?: string; failed: boolean } {
	const ctx = useContext(OutputCardsContext)
	const source = classifyReplyImage(src)
	const read = ctx?.api.readSessionOutput
	const sessionId = ctx?.sessionId
	const path = source.kind === 'file' ? source.path : undefined
	const [loaded, setLoaded] = useState<{ path: string; url?: string; failed: boolean }>()
	const drawn = useRef<string>(undefined)
	drawn.current = loaded && loaded.path === path ? loaded.url : undefined
	// Before the paint, and after the block this one replaces has let its picture go.
	useLayoutEffect(() => {
		if (path === undefined || !sessionId) return
		const key = `${sessionId}\n${path}`
		const url = handedOver.get(key)
		if (url) setLoaded({ path, url, failed: false })
		return () => {
			if (!drawn.current) return
			handedOver.set(key, drawn.current)
			setTimeout(() => handedOver.delete(key), 0)
		}
	}, [path, sessionId])
	useEffect(() => {
		if (path === undefined || !read || !sessionId) return
		let current = true
		read(sessionId, path).then(
			(content) => {
				if (!current) return
				setLoaded({ path, url: content.image, failed: !content.image })
			},
			() => {
				if (!current) return
				setLoaded({ path, failed: true })
			},
		)
		return () => {
			current = false
		}
	}, [path, read, sessionId])
	if (source.kind === 'data') return { url: source.url, failed: false }
	if (source.kind !== 'file') return { failed: true }
	if (!read || !sessionId) return { failed: true }
	if (loaded && loaded.path === path) return { url: loaded.url, failed: loaded.failed }
	return { failed: false }
}

/**
 * A picture in a reply: shown in line when it is a data address or a file the conversation may
 * read, and opened large (with zoom, turn, save and copy) when pressed. A web address stays a
 * plain note, as before: Namzu loads nothing from the network for a reply.
 */
export function ReplyImage({ src, alt }: { src?: string; alt?: string }) {
	const { url, failed } = useReplyPicture(src)
	const [open, setOpen] = useState(false)
	const opener = useRef<HTMLButtonElement>(null)
	const label = alt?.trim() || 'Image'
	if (!url)
		return (
			<span className="notice reply-image-note" aria-busy={failed ? undefined : true}>
				{label}
			</span>
		)
	const picture: AttachmentView = {
		id: 'reply-image',
		name: label,
		kind: 'image',
		size: 0,
		mediaType: dataUrlMediaType(url) ?? 'image/png',
		preview: url,
	}
	return (
		<>
			<button
				type="button"
				ref={opener}
				className="reply-image"
				aria-label={`View image: ${label}`}
				aria-haspopup="dialog"
				onClick={() => setOpen(true)}
			>
				<img className="reply-image-picture" src={url} alt={alt ?? ''} draggable={false} />
			</button>
			{open && (
				<ImageLightbox
					pictures={[picture]}
					startId={picture.id}
					opener={opener.current}
					onClose={() => setOpen(false)}
				/>
			)}
		</>
	)
}
