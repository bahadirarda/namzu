import { outputLinkPath } from './file-panel/project-refs.js'

/** Where a picture in a reply comes from, and so how it may be shown. */
export type ReplyImageSource =
	| { kind: 'data'; url: string }
	| { kind: 'file'; path: string }
	| { kind: 'remote' }
	| { kind: 'none' }

/** The raster kinds a reply may embed. SVG is left out: it is a document, not a picture. */
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,[A-Za-z0-9+/]+={0,2}$/i
/** A reply's picture larger than this (in characters of its address) is not drawn inline. */
export const MAX_DATA_IMAGE_CHARS = 24 * 1024 * 1024

export function isDataImage(url: string): boolean {
	return url.length <= MAX_DATA_IMAGE_CHARS && DATA_IMAGE.test(url)
}

/**
 * What the address of an `img` in a reply names. A data address of a raster picture shows as it
 * is; a path (relative, absolute or a file address) is read through the host, which decides
 * whether the conversation may see that file; a web address stays inert, as every web address
 * in a reply does until the person opens it.
 */
export function classifyReplyImage(src: string | undefined): ReplyImageSource {
	const value = src?.trim()
	if (!value) return { kind: 'none' }
	if (/^data:/i.test(value))
		return isDataImage(value) ? { kind: 'data', url: value } : { kind: 'none' }
	if (/^(?:https?|ftp|blob):/i.test(value) || value.startsWith('//')) return { kind: 'remote' }
	const absolute = outputLinkPath(value)
	if (absolute) return { kind: 'file', path: absolute }
	// A relative path names something in the conversation's folder; it may be written percent-encoded.
	if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value)) return { kind: 'none' }
	let path = value
	try {
		path = decodeURIComponent(value)
	} catch {
		// Keep the path as written.
	}
	return { kind: 'file', path }
}

/** The name a picture is saved under when its reply gave none. */
export function replyImageName(
	src: ReplyImageSource,
	alt: string | undefined,
	mediaType?: string,
): string {
	const extension = mediaType ? (/\/(?:x-)?([a-z0-9]+)/i.exec(mediaType)?.[1] ?? 'png') : 'png'
	const ext = extension === 'jpeg' ? 'jpg' : extension
	if (src.kind === 'file') {
		const base = src.path.split(/[\\/]/).pop()
		if (base) return base
	}
	const words = (alt ?? '')
		.replace(/[^\p{L}\p{N} _.-]+/gu, ' ')
		.trim()
		.replace(/\s+/g, ' ')
		.slice(0, 60)
	return `${words || 'image'}.${ext}`
}

/** The media type a `data:` address declares. */
export function dataUrlMediaType(url: string): string | undefined {
	return /^data:([^;,]+)[;,]/i.exec(url)?.[1]
}

// ---- Zoom and rotation of the large view ----

export const ZOOM_MIN = 0.1
export const ZOOM_MAX = 8
const ZOOM_STEP = 1.25

export function clampZoom(zoom: number): number {
	return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom))
}

/** One step in or out from the scale shown now. */
export function stepZoom(scale: number, direction: 1 | -1): number {
	return clampZoom(direction === 1 ? scale * ZOOM_STEP : scale / ZOOM_STEP)
}

/** A turn of a quarter, kept in 0..270. */
export function turnQuarter(rotation: number, direction: 1 | -1): number {
	return (((rotation + direction * 90) % 360) + 360) % 360
}

/** The scale that puts a whole picture, as turned, inside the room, never above its own size. */
export function fitScale(
	natural: { width: number; height: number },
	room: { width: number; height: number },
	rotation: number,
): number {
	const sideways = rotation % 180 !== 0
	const width = sideways ? natural.height : natural.width
	const height = sideways ? natural.width : natural.height
	if (width <= 0 || height <= 0 || room.width <= 0 || room.height <= 0) return 1
	return Math.min(1, room.width / width, room.height / height)
}

/** A wheel notch's change of scale: smooth for a fine wheel, one step for a coarse one. */
export function wheelZoom(scale: number, deltaY: number): number {
	if (deltaY === 0) return scale
	const notches = Math.max(-3, Math.min(3, -deltaY / 100))
	return clampZoom(scale * ZOOM_STEP ** notches)
}
