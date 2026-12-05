import {
	IMAGE_MANY_SIDE,
	IMAGE_SHRINK_BYTES,
	IMAGE_SHRINK_SIDE,
} from '../shared/attachment-limits.js'

/** Long sides tried in turn, each at these qualities, then a last small step. */
export const SHRINK_SIDES = [2000, 1500, 1125, 843, 632] as const
export const SHRINK_QUALITIES = [0.9, 0.8, 0.7] as const
export const SHRINK_LAST = { side: 500, quality: 0.7 } as const

export interface ShrinkStep {
	side: number
	quality: number
}

/** Every step in order: 2000 at .9 .8 .7, 1500 at .9 .8 .7 and so on, then 500 at .7. */
export const SHRINK_STEPS: readonly ShrinkStep[] = [
	...SHRINK_SIDES.flatMap((side) => SHRINK_QUALITIES.map((quality) => ({ side, quality }))),
	SHRINK_LAST,
]

/** Whether a picture is worth re-encoding: long side over 2000 px, or the file over 512,000 bytes. */
export function needsShrink(width: number, height: number, bytes: number): boolean {
	return Math.max(width, height) > IMAGE_SHRINK_SIDE || bytes > IMAGE_SHRINK_BYTES
}

/** WebP keeps transparency; every other source goes to JPEG on white. */
export function shrinkTarget(mediaType: string, webp: boolean): 'image/webp' | 'image/jpeg' {
	return webp &&
		(mediaType === 'image/png' || mediaType === 'image/gif' || mediaType === 'image/webp')
		? 'image/webp'
		: 'image/jpeg'
}

export interface Encoded {
	bytes: Uint8Array
	width: number
	height: number
}

export interface ShrinkInput {
	width: number
	height: number
	/** Size of the file as it was. */
	size: number
	/** One encoding at a long side and a quality; null when the encoder gave nothing. */
	encode: (step: ShrinkStep) => Promise<Encoded | null>
}

/** The size of the result the steps aim for: never more than 512,000 bytes, never more than the file. */
export const shrinkTargetBytes = (size: number): number => Math.min(IMAGE_SHRINK_BYTES, size)

/**
 * What to send instead of the picture as it is: the first step that reaches the target size, else
 * the smallest result. Nothing when the picture needs no work, or the result is no smaller and
 * the original is small enough in pixels to go as it is.
 */
export async function chooseShrink(input: ShrinkInput): Promise<Encoded | undefined> {
	const { width, height, size } = input
	if (!needsShrink(width, height, size)) return undefined
	const target = shrinkTargetBytes(size)
	let best: Encoded | undefined
	for (const step of SHRINK_STEPS) {
		const result = await input.encode(step)
		if (!result) continue
		if (!best || result.bytes.byteLength < best.bytes.byteLength) best = result
		if (result.bytes.byteLength <= target) break
	}
	if (!best) return undefined
	// A result that is not smaller is dropped, unless the original has a side no model request takes.
	if (best.bytes.byteLength >= size && Math.max(width, height) <= IMAGE_MANY_SIDE) return undefined
	return best
}

const scaled = (width: number, height: number, side: number) => {
	const scale = Math.min(1, side / Math.max(width, height))
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale)),
	}
}

let webpEncoder: boolean | undefined
/** Whether this browser encodes WebP from a canvas. */
export function canEncodeWebp(): boolean {
	if (webpEncoder === undefined) {
		try {
			webpEncoder = document
				.createElement('canvas')
				.toDataURL('image/webp')
				.startsWith('data:image/webp')
		} catch {
			webpEncoder = false
		}
	}
	return webpEncoder
}

export interface ShrunkPicture {
	name: string
	bytes: Uint8Array
}

/**
 * A picture ready to send: re-encoded the way `chooseShrink` says, or as it came. A picture that
 * cannot be read as an image goes as it came when it is small enough, else is refused by the caller.
 */
export async function shrinkPicture(
	file: File,
	mediaType: string,
): Promise<ShrunkPicture | undefined> {
	const bitmap = await createImageBitmap(file)
	try {
		const target = shrinkTarget(mediaType, canEncodeWebp())
		const chosen = await chooseShrink({
			width: bitmap.width,
			height: bitmap.height,
			size: file.size,
			encode: async ({ side, quality }) => {
				const { width, height } = scaled(bitmap.width, bitmap.height, side)
				const canvas = document.createElement('canvas')
				canvas.width = width
				canvas.height = height
				const context = canvas.getContext('2d', { alpha: target === 'image/webp' })
				if (!context) throw new Error('Canvas unavailable')
				if (target === 'image/jpeg') {
					context.fillStyle = '#fff'
					context.fillRect(0, 0, width, height)
				}
				context.drawImage(bitmap, 0, 0, width, height)
				const blob = await new Promise<Blob | null>((resolve) =>
					canvas.toBlob(resolve, target, quality),
				)
				if (!blob || blob.type !== target) return null
				return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height }
			},
		})
		if (!chosen) return undefined
		return {
			name: `${file.name.replace(/\.[^.]+$/, '')}.${target === 'image/webp' ? 'webp' : 'jpg'}`,
			bytes: chosen.bytes,
		}
	} finally {
		bitmap.close()
	}
}
