import {
	ATTACHMENT_COUNT_MESSAGE,
	ATTACHMENT_TOTAL_MESSAGE,
	MAX_ATTACHMENT_BYTES,
	MAX_ATTACHMENT_COUNT,
	MAX_TOTAL_DOCUMENT_BYTES,
	MAX_TOTAL_IMAGE_BYTES,
	attachmentSizeError,
	imageMediaType,
	isHeifPicture,
} from '../shared/attachment-limits.js'
import { shortFileName } from '../shared/format-size.js'
import type { AttachmentInput } from '../shared/protocol.js'

/** Long edges tried in turn when a picture is too large to send as it is. */
const RESIZE_EDGES = [4000, 2400, 1600, 1000]

async function resizeImage(file: File): Promise<AttachmentInput> {
	try {
		const bitmap = await createImageBitmap(file)
		try {
			for (const edge of RESIZE_EDGES) {
				const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height))
				const canvas = document.createElement('canvas')
				canvas.width = Math.max(1, Math.round(bitmap.width * scale))
				canvas.height = Math.max(1, Math.round(bitmap.height * scale))
				const context = canvas.getContext('2d', { alpha: false })
				if (!context) throw new Error('Canvas unavailable')
				context.fillStyle = '#fff'
				context.fillRect(0, 0, canvas.width, canvas.height)
				context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
				const blob = await new Promise<Blob | null>((resolve) =>
					canvas.toBlob(resolve, 'image/jpeg', 0.85),
				)
				if (blob && blob.size <= MAX_ATTACHMENT_BYTES)
					return {
						name: `${file.name.replace(/\.[^.]+$/, '')}.jpg`,
						bytes: new Uint8Array(await blob.arrayBuffer()),
					}
			}
			throw new Error('Image encoding failed')
		} finally {
			bitmap.close()
		}
	} catch {
		throw new Error(`“${shortFileName(file.name)}” could not be resized. Choose a smaller picture.`)
	}
}

export interface PreparedAttachments {
	uploads: AttachmentInput[]
	/** One plain sentence for each file that was left out and why. */
	notes: string[]
}

/**
 * Each file is prepared on its own. One that cannot be sent is left out with a note and the
 * others go on; pictures that no longer fit the message are left out the same way.
 */
export async function prepareAttachments(
	files: (File | AttachmentInput)[],
): Promise<PreparedAttachments> {
	const uploads: AttachmentInput[] = []
	const notes: string[] = []
	let total = 0
	let documents = 0
	for (const [index, file] of files.entries()) {
		if (index >= MAX_ATTACHMENT_COUNT) {
			notes.push(
				`${files.length - MAX_ATTACHMENT_COUNT} files weren’t added. ${ATTACHMENT_COUNT_MESSAGE}`,
			)
			break
		}
		try {
			if ('skipped' in file && file.skipped !== undefined) {
				notes.push(file.skipped)
				continue
			}
			const picked = !('size' in file)
			const size = picked ? file.bytes.byteLength : file.size
			const header = picked ? file.bytes : new Uint8Array(await file.slice(0, 12).arrayBuffer())
			const mediaType = imageMediaType(header)
			if (!size) {
				notes.push(`“${shortFileName(file.name)}” is empty. Choose another file.`)
				continue
			}
			if (!mediaType && isHeifPicture(header)) {
				notes.push(
					`“${shortFileName(file.name)}” is a HEIC picture. Namzu reads PNG, JPEG, GIF and WebP pictures. Save this one as JPEG or PNG.`,
				)
				continue
			}
			const error = attachmentSizeError(file.name, size, !!mediaType, true)
			if (error) {
				notes.push(error)
				continue
			}
			// Files other than pictures are held whole in memory: stop reading once the message cannot take more.
			if (!mediaType && documents + size > MAX_TOTAL_DOCUMENT_BYTES) {
				notes.push(
					`“${shortFileName(file.name)}” wasn’t added. Files can add up to 40 MB per message. Send the rest in another message.`,
				)
				continue
			}
			if (!mediaType) documents += size
			const upload =
				mediaType && size > MAX_ATTACHMENT_BYTES
					? await resizeImage(
							picked
								? new File([Uint8Array.from(file.bytes)], file.name, { type: mediaType })
								: file,
						)
					: {
							name: file.name,
							bytes: picked ? file.bytes : new Uint8Array(await file.arrayBuffer()),
						}
			if (mediaType && total + upload.bytes.byteLength > MAX_TOTAL_IMAGE_BYTES) {
				notes.push(`“${shortFileName(file.name)}” wasn’t added. ${ATTACHMENT_TOTAL_MESSAGE}`)
				continue
			}
			if (mediaType) total += upload.bytes.byteLength
			uploads.push(upload)
		} catch (error) {
			notes.push(
				error instanceof Error && error.message
					? error.message
					: `“${shortFileName(file.name)}” couldn’t be read.`,
			)
		}
	}
	return { uploads, notes }
}
