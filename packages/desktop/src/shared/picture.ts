/**
 * A changed picture in the Changes review: which names are pictures, what the two sides look like,
 * and the check on what another program says they are. Only types Chromium draws are listed.
 */

/** One side over this is not sent: the file panel's own bound for a picture. */
export const PICTURE_MAX_BYTES = 4 * 1024 * 1024
/** Both sides travel in one reply from the engine, and the app reads at most 8 MiB of one. */
export const PICTURE_PAIR_MAX_BYTES = 5.5 * 1024 * 1024

const PICTURE_NAME = /\.(avif|bmp|gif|ico|jpe?g|png|webp)$/i
const PICTURE_SOURCE =
	/^data:image\/(avif|bmp|gif|x-icon|jpeg|png|webp);base64,[A-Za-z0-9+/]*={0,2}$/

export function isPicturePath(path: string): boolean {
	return PICTURE_NAME.test(path)
}

/** A side that has a file: its picture as a data URL, or null where those bytes are not one. */
export type PictureSideView = { src: string | null } | null

/** `before` null means the picture is new; `after` null means it is gone. */
export interface PictureDiffView {
	before: PictureSideView
	after: PictureSideView
}

function checkedSide(value: unknown): PictureSideView | undefined {
	if (value === null) return null
	if (!value || typeof value !== 'object') return undefined
	const { src } = value as { src?: unknown }
	if (src === null) return { src: null }
	if (
		typeof src !== 'string' ||
		src.length > (PICTURE_MAX_BYTES * 4) / 3 + 64 ||
		!PICTURE_SOURCE.test(src)
	)
		return undefined
	return { src }
}

/**
 * The picture sides the engine sent: only picture data URLs within the bound, so nothing the
 * window draws is ever an address to fetch. Undefined when any part is not acceptable.
 */
export function checkedPicture(value: unknown): PictureDiffView | undefined {
	if (!value || typeof value !== 'object') return undefined
	const raw = value as { before?: unknown; after?: unknown }
	const before = checkedSide(raw.before)
	const after = checkedSide(raw.after)
	return before === undefined || after === undefined ? undefined : { before, after }
}
