import { createContext, useEffect, useState } from 'react'
import type { AttachmentView } from '../shared/protocol.js'

/**
 * The conversation whose saved pictures the attachment chips below may be read from; null while
 * it is drawn and not opened yet, so that they are read from it once it is.
 */
export const AttachmentSessionContext = createContext<string | null | undefined>(undefined)

/**
 * What a sent picture shows.
 * `loading`: its small copy is on the way. `ready`: it has a copy to draw. `gone`: the engine no
 * longer holds the picture. `none`: nothing was kept to read it from (an older engine).
 */
export type PictureState =
	| { status: 'ready'; url: string }
	| { status: 'loading' }
	| { status: 'gone' }
	| { status: 'none' }

export type ReadPicture = (
	sessionId: string,
	source: { messageId: string; index: number },
	full: boolean,
) => Promise<string>

/** What an image chip shows, given what is known about it. */
export function pictureState(
	attachment: Pick<AttachmentView, 'kind' | 'preview' | 'source'>,
	reading: 'idle' | 'loading' | 'failed',
	loaded: string | undefined,
	canRead: boolean,
): PictureState {
	if (attachment.preview) return { status: 'ready', url: attachment.preview }
	if (loaded) return { status: 'ready', url: loaded }
	if (!attachment.source || !canRead) return { status: 'none' }
	return reading === 'failed' ? { status: 'gone' } : { status: 'loading' }
}

/** Small copies already read, so scrolling back or switching tabs does not ask the engine again. */
const MAX_REMEMBERED = 64
const remembered = new Map<string, string>()
const rememberedKey = (sessionId: string, source: { messageId: string; index: number }) =>
	`${sessionId}\u0000${source.messageId}\u0000${source.index}`
/** A copy larger than this is shown but not kept, so 64 of them cannot hold hundreds of MiB. */
const MAX_REMEMBERED_CHARS = 1024 * 1024
function remember(key: string, url: string) {
	if (url.length > MAX_REMEMBERED_CHARS) return
	remembered.delete(key)
	remembered.set(key, url)
	while (remembered.size > MAX_REMEMBERED) {
		const oldest = remembered.keys().next().value
		if (oldest === undefined) break
		remembered.delete(oldest)
	}
}
export function forgetRememberedPictures() {
	remembered.clear()
}

export const readPictureFromHost: ReadPicture | undefined =
	typeof window === 'undefined'
		? undefined
		: (sessionId, source, full) => {
				const read = window.namzu?.readAttachmentImage
				return read
					? read(sessionId, source.messageId, source.index, full)
					: Promise.reject(new Error('unavailable'))
			}

/**
 * The picture for a chip without a copy of its own: read once from the conversation and kept for
 * as long as the chip shows. An evicted copy comes back through here, so eviction costs a read,
 * not the picture.
 */
export function usePicture(
	sessionId: string | null | undefined,
	attachment: AttachmentView,
	enabled: boolean,
	read: ReadPicture | undefined = readPictureFromHost,
): PictureState {
	const source = attachment.source
	const key = sessionId && source ? rememberedKey(sessionId, source) : undefined
	const wanted = enabled && attachment.kind === 'image' && !attachment.preview && !!key
	const [loaded, setLoaded] = useState<{ key: string; url: string } | undefined>(undefined)
	const [failed, setFailed] = useState<string | undefined>(undefined)
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the session and source
	useEffect(() => {
		if (!wanted || !key || !sessionId || !source || !read) return
		const kept = remembered.get(key)
		if (kept) {
			setLoaded({ key, url: kept })
			return
		}
		let current = true
		read(sessionId, source, false).then(
			(url) => {
				remember(key, url)
				if (current) setLoaded({ key, url })
			},
			() => {
				if (current) setFailed(key)
			},
		)
		return () => {
			current = false
		}
	}, [wanted, key])
	const url = loaded && loaded.key === key ? loaded.url : key ? remembered.get(key) : undefined
	return pictureState(
		attachment,
		key && failed === key ? 'failed' : 'loading',
		url,
		(wanted && !!read) || sessionId === null,
	)
}

/** The whole picture, read when the person opens it; nothing of it stays after the view closes. */
export function useFullPicture(
	sessionId: string | null | undefined,
	attachment: AttachmentView,
	open: boolean,
	read: ReadPicture | undefined = readPictureFromHost,
): string | undefined {
	const source = attachment.source
	const [full, setFull] = useState<{ id: string; url: string } | undefined>(undefined)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the source is read once per opening
	useEffect(() => {
		if (!open || !sessionId || !source || !read) {
			setFull(undefined)
			return
		}
		let current = true
		read(sessionId, source, true).then(
			(url) => {
				if (current) setFull({ id: attachment.id, url })
			},
			() => undefined,
		)
		return () => {
			current = false
		}
	}, [open, sessionId, attachment.id])
	return open && full && full.id === attachment.id ? full.url : undefined
}
