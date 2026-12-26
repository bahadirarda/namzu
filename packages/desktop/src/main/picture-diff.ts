/**
 * Both sides of a changed picture, from bytes the caller read where it reads text. A file is a
 * picture only when its name and its first bytes both say so.
 */
import {
	PICTURE_PAIR_MAX_BYTES,
	type PictureDiffView,
	type PictureSideView,
} from '../shared/picture.js'
import { sniffImage } from './link-preview.js'

export function pictureType(bytes: Uint8Array): string | undefined {
	const zeros = [6, 7, 8, 9].every((index) => bytes[index] === 0)
	// "BM" alone starts many a text; the four bytes after the size are zero in a bitmap.
	if (bytes[0] === 0x42 && bytes[1] === 0x4d && zeros) return 'image/bmp'
	return sniffImage(bytes, 'icon')
}

/** One side as read: no file there, or its bytes, cut where `tooLarge`. */
export interface PictureRead {
	bytes: Buffer | null
	tooLarge: boolean
}

/** The comparison of a picture, or null when neither side is one. */
export function pictureDiff(
	before: PictureRead,
	after: PictureRead,
): {
	before: null
	after: null
	binary: true
	truncated: boolean
	picture?: PictureDiffView
} | null {
	const sides = [before, after]
	if (!sides.some((side) => side.bytes !== null && pictureType(side.bytes))) return null
	const total = sides.reduce((sum, side) => sum + (side.bytes?.length ?? 0), 0)
	const none = { before: null, after: null, binary: true } as const
	if (before.tooLarge || after.tooLarge || total > PICTURE_PAIR_MAX_BYTES)
		return { ...none, truncated: true }
	const side = ({ bytes }: PictureRead): PictureSideView => {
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
