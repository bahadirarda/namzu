import { formatSize, shortFileName } from './format-size.js'

/** A picture is scaled down to this long side, and re-encoded to this size, before it is sent. */
export const IMAGE_SHRINK_SIDE = 2000
export const IMAGE_SHRINK_BYTES = 512_000
/** A model request that holds more than 20 pictures is refused above this long side. */
export const IMAGE_MANY_SIDE = 3000
/** One picture as sent to the engine; a larger one never leaves the renderer. */
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024
/** All pictures of one message together; pictures are shrunk long before this. */
export const MAX_TOTAL_IMAGE_BYTES = 24 * 1024 * 1024
/** One file of any kind, as picked from disk. */
export const MAX_FILE_BYTES = 30 * 1024 * 1024
/** A picture that is scaled down before it is sent. */
export const MAX_SOURCE_IMAGE_BYTES = MAX_FILE_BYTES
export const MAX_IMAGE_COUNT = 20
export const MAX_FILE_COUNT = 20
/** Pictures and other files together: the most one message can name. */
export const MAX_ATTACHMENT_COUNT = MAX_IMAGE_COUNT + MAX_FILE_COUNT
/** Text up to this size goes into the message itself. */
export const MAX_TEXT_BYTES = 128 * 1024
/** The name a paste too long for the box is attached under. Its bytes exist nowhere else. */
export const PASTE_FILE_NAME = 'pasted-text.txt'
export const MAX_TOTAL_TEXT_BYTES = 256 * 1024
/** Anything else (PDF, Office files, long text) is saved in the project for the model to read. */
export const MAX_DOCUMENT_BYTES = MAX_FILE_BYTES
export const MAX_TOTAL_DOCUMENT_BYTES = 60 * 1024 * 1024
/** Everything a person holds in drafts at one time. */
export const MAX_STORED_ATTACHMENT_BYTES = 96 * 1024 * 1024

export const IMAGE_COUNT_MESSAGE = `Maximum of ${MAX_IMAGE_COUNT} images allowed.`
export const FILE_COUNT_MESSAGE = `Maximum of ${MAX_FILE_COUNT} file attachments per message.`
/** Said when a pick names more files than a message can hold of both kinds. */
export const ATTACHMENT_COUNT_MESSAGE = `Maximum of ${MAX_IMAGE_COUNT} images and ${MAX_FILE_COUNT} file attachments per message.`
/** A phone-photo format Namzu cannot read: plain, and says what to do. */
export const unsupportedPictureMessage = (name: string) =>
	`“${shortFileName(name)}” is an unsupported file type. Namzu reads PNG, JPEG, GIF and WebP pictures; save this one as JPEG or PNG.`
export const ATTACHMENT_TOTAL_MESSAGE = `Pictures can add up to ${formatSize(MAX_TOTAL_IMAGE_BYTES)} per message. Send the rest in another message.`
export const ATTACHMENT_PICKER_HINT = `Up to ${MAX_IMAGE_COUNT} pictures and ${MAX_FILE_COUNT} other files at a time`

/**
 * The chooser's file types: everything first, so no file is hidden until a person looks for it,
 * then pictures and documents for anyone who wants a narrower list.
 */
export const ATTACHMENT_PICKER_FILTERS = [
	{ name: 'All Files (*.*)', extensions: ['*'] },
	{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] },
	{
		name: 'Documents',
		extensions: [
			'pdf',
			'docx',
			'pptx',
			'xlsx',
			'odt',
			'rtf',
			'txt',
			'md',
			'json',
			'yaml',
			'yml',
			'toml',
			'csv',
			'ts',
			'tsx',
			'js',
			'jsx',
			'py',
			'rs',
			'css',
			'html',
			'log',
		],
	},
]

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

/**
 * The plain refusal for a file over its limit, or nothing when it fits. A picture that reaches
 * the main process (`source` false) was shrunk before it came, so its own cap is the engine's.
 */
export function attachmentSizeError(name: string, size: number, image: boolean, source = false) {
	const limit = image && !source ? MAX_ATTACHMENT_BYTES : MAX_FILE_BYTES
	if (size <= limit) return
	return `“${shortFileName(name)}” is over the ${formatSize(limit)} limit. Choose a smaller file.`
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
