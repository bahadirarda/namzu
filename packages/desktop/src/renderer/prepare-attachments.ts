import {
	ATTACHMENT_TOTAL_MESSAGE,
	FILE_COUNT_MESSAGE,
	IMAGE_COUNT_MESSAGE,
	MAX_ATTACHMENT_BYTES,
	MAX_FILE_COUNT,
	MAX_IMAGE_COUNT,
	MAX_TOTAL_DOCUMENT_BYTES,
	MAX_TOTAL_IMAGE_BYTES,
	attachmentSizeError,
	imageMediaType,
	isHeifPicture,
	unsupportedPictureMessage,
} from '../shared/attachment-limits.js'
import { formatSize, shortFileName } from '../shared/format-size.js'
import type { AttachmentInput } from '../shared/protocol.js'
import { isAnimatedPicture, shrinkPicture } from './shrink-image.js'

export interface PreparedAttachments {
	uploads: AttachmentInput[]
	/** One plain sentence for each file that was left out and why. */
	notes: string[]
	/** Chosen files the conversation already reaches: named by path, never copied. */
	live?: { path: string; folder: boolean }[]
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
	const live: { path: string; folder: boolean }[] = []
	let total = 0
	let documents = 0
	let pictures = 0
	let others = 0
	let pictureCountSaid = false
	let fileCountSaid = false
	for (const file of files) {
		try {
			if ('skipped' in file && file.skipped !== undefined) {
				notes.push(file.skipped)
				continue
			}
			if ('live' in file && file.live) {
				live.push(file.live)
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
				notes.push(unsupportedPictureMessage(file.name))
				continue
			}
			// Twenty pictures and twenty other files: the rest are left out, with one plain line each kind.
			if (mediaType ? pictures >= MAX_IMAGE_COUNT : others >= MAX_FILE_COUNT) {
				if (mediaType && !pictureCountSaid) notes.push(IMAGE_COUNT_MESSAGE)
				if (!mediaType && !fileCountSaid) notes.push(FILE_COUNT_MESSAGE)
				if (mediaType) pictureCountSaid = true
				else fileCountSaid = true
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
					`“${shortFileName(file.name)}” wasn’t added. Files can add up to ${formatSize(MAX_TOTAL_DOCUMENT_BYTES)} per message. Send the rest in another message.`,
				)
				continue
			}
			if (!mediaType) documents += size
			const whole = {
				name: file.name,
				bytes: picked ? file.bytes : new Uint8Array(await file.arrayBuffer()),
			}
			// What a picture from a page carries stays with it through the re-encoding.
			const carried =
				picked && mediaType
					? {
							...(file.notes ? { notes: file.notes } : {}),
							...(file.context ? { context: file.context } : {}),
						}
					: {}
			const upload = {
				...(mediaType ? await shrunk(file, whole, picked, mediaType) : whole),
				...carried,
			}
			// A picture kept as it came that the engine would refuse: say so here, in the same words.
			const tooBig = mediaType
				? attachmentSizeError(file.name, upload.bytes.byteLength, true)
				: undefined
			if (tooBig) {
				notes.push(tooBig)
				continue
			}
			if (mediaType && total + upload.bytes.byteLength > MAX_TOTAL_IMAGE_BYTES) {
				notes.push(`“${shortFileName(file.name)}” wasn’t added. ${ATTACHMENT_TOTAL_MESSAGE}`)
				continue
			}
			if (mediaType) {
				total += upload.bytes.byteLength
				pictures += 1
			} else others += 1
			uploads.push(upload)
		} catch (error) {
			notes.push(
				error instanceof Error && error.message
					? error.message
					: `“${shortFileName(file.name)}” couldn’t be read.`,
			)
		}
	}
	return { uploads, notes, ...(live.length ? { live } : {}) }
}

/**
 * A picture is re-encoded when it is over 2000 px or 512 KB, and goes as it came when the result
 * is no smaller. One that cannot be read as an image goes as it came when it
 * is small enough, and is refused otherwise.
 */
async function shrunk(
	file: File | AttachmentInput,
	whole: AttachmentInput,
	picked: boolean,
	mediaType: string,
): Promise<AttachmentInput> {
	try {
		const source = picked
			? new File([Uint8Array.from(whole.bytes)], file.name, { type: mediaType })
			: (file as File)
		return (
			(await shrinkPicture(source, mediaType, isAnimatedPicture(whole.bytes, mediaType))) ?? whole
		)
	} catch {
		if (whole.bytes.byteLength <= MAX_ATTACHMENT_BYTES) return whole
		throw new Error(
			`“${shortFileName(file.name)}” could not be processed. Choose a smaller picture.`,
		)
	}
}
