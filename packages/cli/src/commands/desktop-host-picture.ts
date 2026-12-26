/**
 * Both sides of a changed picture for the Desktop Changes review, as data URLs. The caller reads
 * the bytes where it reads text (the work folder, confined, or a Git object); nothing is read here.
 * A file is a picture only when its name and its first bytes both say so, so a pointer file, a
 * link or a text saved under a picture's name is still compared as before.
 */

/** A side over this is not sent: the file panel's own bound for a picture. */
export const PICTURE_MAX_BYTES = 4 * 1024 * 1024
/** Both sides travel in one reply, and the app reads at most 8 MiB of one. */
export const PICTURE_PAIR_MAX_BYTES = 5.5 * 1024 * 1024

const PICTURE_NAME = /\.(avif|bmp|gif|ico|jpe?g|png|webp)$/i

export function isPicturePath(path: string): boolean {
	return PICTURE_NAME.test(path)
}

/** The media type the bytes themselves show, for the pictures the app can draw. */
export function pictureType(bytes: Uint8Array): string | undefined {
	const at = (offset: number, signature: readonly number[]) =>
		signature.every((byte, index) => bytes[offset + index] === byte)
	const text = (offset: number, value: string) =>
		at(
			offset,
			[...value].map((char) => char.charCodeAt(0)),
		)
	if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
	if (at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg'
	if (text(0, 'GIF87a') || text(0, 'GIF89a')) return 'image/gif'
	if (text(0, 'RIFF') && text(8, 'WEBP')) return 'image/webp'
	if (text(4, 'ftypavif') || text(4, 'ftypavis')) return 'image/avif'
	if (at(0, [0, 0, 1, 0])) return 'image/x-icon'
	// "BM" alone starts many a text; the four bytes after the size are zero in a bitmap.
	if (text(0, 'BM') && at(6, [0, 0, 0, 0])) return 'image/bmp'
	return undefined
}

/** One side as read: no file there, or its bytes, cut where `tooLarge`. */
export interface PictureRead {
	bytes: Buffer | null
	tooLarge: boolean
}

/** A side that has a file: its picture, or null where those bytes are not one. */
export type PictureSide = { src: string | null } | null

export interface PictureDiff {
	before: null
	after: null
	binary: true
	truncated: boolean
	picture?: { before: PictureSide; after: PictureSide }
}

/** The comparison of a picture, or null when neither side is one. */
export function pictureDiff(before: PictureRead, after: PictureRead): PictureDiff | null {
	const sides = [before, after]
	if (!sides.some((side) => side.bytes !== null && pictureType(side.bytes))) return null
	const total = sides.reduce((sum, side) => sum + (side.bytes?.length ?? 0), 0)
	const none = { before: null, after: null, binary: true } as const
	if (before.tooLarge || after.tooLarge || total > PICTURE_PAIR_MAX_BYTES)
		return { ...none, truncated: true }
	const side = ({ bytes }: PictureRead): PictureSide => {
		if (bytes === null) return null
		const type = pictureType(bytes)
		return {
			src: type ? `data:${type};base64,${bytes.toString('base64')}` : null,
		}
	}
	return {
		...none,
		truncated: false,
		picture: { before: side(before), after: side(after) },
	}
}
