import { nativeImage } from 'electron'

/**
 * A smaller copy of a picture for the transcript, or undefined when the picture is already small
 * (or cannot be read) and should be shown as it is. The copy is a JPEG, or a PNG when the
 * original is a PNG small enough to keep its sharp edges.
 */
export function shrinkPicture(
	bytes: Buffer,
	mediaType: string,
	longEdge: number,
): { mediaType: string; data: Buffer } | undefined {
	const image = nativeImage.createFromBuffer(bytes)
	if (image.isEmpty()) return undefined
	const { width, height } = image.getSize()
	const scale = Math.min(1, longEdge / Math.max(width, height))
	if (scale === 1 && bytes.byteLength <= 256 * 1024) return undefined
	const small =
		scale === 1
			? image
			: image.resize({
					width: Math.max(1, Math.round(width * scale)),
					height: Math.max(1, Math.round(height * scale)),
				})
	if (mediaType === 'image/png') {
		const png = small.toPNG()
		if (png.byteLength <= 512 * 1024 && png.byteLength < bytes.byteLength)
			return { mediaType: 'image/png', data: png }
	}
	const jpeg = small.toJPEG(80)
	return jpeg.byteLength < bytes.byteLength ? { mediaType: 'image/jpeg', data: jpeg } : undefined
}
