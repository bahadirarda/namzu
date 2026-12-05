import { formatSize, shortFileName } from './format-size.js'

/** One picture as sent to the engine; larger pictures are scaled down first. */
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024
/** All pictures of one message together (the engine reads up to 24 MiB per request). */
export const MAX_TOTAL_IMAGE_BYTES = 24 * 1024 * 1024
/** A picture that is scaled down before it is sent. */
export const MAX_SOURCE_IMAGE_BYTES = 50 * 1024 * 1024
export const MAX_ATTACHMENT_COUNT = 20
/** Text up to this size goes into the message itself. */
export const MAX_TEXT_BYTES = 128 * 1024
export const MAX_TOTAL_TEXT_BYTES = 256 * 1024
/** Anything else (PDF, Office files, long text) is saved in the project for the model to read. */
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024
export const MAX_TOTAL_DOCUMENT_BYTES = 40 * 1024 * 1024
/** Everything a person holds in drafts at one time. */
export const MAX_STORED_ATTACHMENT_BYTES = 96 * 1024 * 1024

export const ATTACHMENT_COUNT_MESSAGE = `You can attach up to ${MAX_ATTACHMENT_COUNT} files to one message.`
export const ATTACHMENT_TOTAL_MESSAGE = `Pictures can add up to ${formatSize(MAX_TOTAL_IMAGE_BYTES)} per message. Send the rest in another message.`
export const ATTACHMENT_PICKER_HINT = `Pictures, documents and text files, up to ${MAX_ATTACHMENT_COUNT} at a time`

export function imageMediaType(bytes: Uint8Array): string | undefined {
	const matches = (signature: number[], offset = 0) =>
		signature.every((byte, index) => bytes[offset + index] === byte)
	if (matches([137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png'
	if (matches([255, 216, 255])) return 'image/jpeg'
	if (matches([71, 73, 70, 56, 55, 97]) || matches([71, 73, 70, 56, 57, 97])) return 'image/gif'
	if (matches([82, 73, 70, 70]) && matches([87, 69, 66, 80], 8)) return 'image/webp'
}

/** A phone photo in HEIC or HEIF: an ISO media file whose brand names one of those formats. */
export function isHeifPicture(bytes: Uint8Array): boolean {
	if (bytes.length < 12) return false
	const at = (offset: number, text: string) =>
		[...text].every((char, index) => bytes[offset + index] === char.charCodeAt(0))
	return (
		at(4, 'ftyp') &&
		['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'].some((brand) => at(8, brand))
	)
}

export function attachmentSizeError(name: string, size: number, image: boolean, source = false) {
	const limit = image
		? source
			? MAX_SOURCE_IMAGE_BYTES
			: MAX_ATTACHMENT_BYTES
		: MAX_DOCUMENT_BYTES
	if (size <= limit) return
	const kind = image ? 'Pictures' : 'Files'
	return `“${shortFileName(name)}” is ${formatSize(size)}. ${kind} can be up to ${formatSize(limit)}. Choose a smaller file.`
}

const DOCUMENT_TYPES: Record<string, string> = {
	pdf: 'application/pdf',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	doc: 'application/msword',
	ppt: 'application/vnd.ms-powerpoint',
	xls: 'application/vnd.ms-excel',
	odt: 'application/vnd.oasis.opendocument.text',
	ods: 'application/vnd.oasis.opendocument.spreadsheet',
	odp: 'application/vnd.oasis.opendocument.presentation',
	rtf: 'application/rtf',
	epub: 'application/epub+zip',
	ipynb: 'application/x-ipynb+json',
	zip: 'application/zip',
}

/** The kind of a saved file, from its start and its name; plain `application/octet-stream` when unknown. */
export function documentMediaType(name: string, bytes: Uint8Array): string {
	if ([37, 80, 68, 70, 45].every((byte, index) => bytes[index] === byte)) return 'application/pdf'
	const extension = /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase()
	return (extension && DOCUMENT_TYPES[extension]) || 'application/octet-stream'
}
