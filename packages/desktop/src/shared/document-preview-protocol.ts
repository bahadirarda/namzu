import type { CommandShortcuts } from './commands.js'

/**
 * Documents the file pane can draw: which files, how big, how a file proves it is the kind its name
 * says, and the messages between the pane and the page that draws it. The page runs in a frame with
 * no access to the app, so these messages are everything that crosses.
 */

export const DOCUMENT_PREVIEW_MAX_BYTES = 25 * 1024 * 1024

/** The kinds of document the viewer page can draw. */
export type DocumentFormat = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'csv'

const EXTENSIONS: Record<string, DocumentFormat> = {
	pdf: 'pdf',
	docx: 'docx',
	xlsx: 'xlsx',
	pptx: 'pptx',
	csv: 'csv',
	tsv: 'csv',
}

/** Old binary Office files and other word-processor files: shown with the system's app instead. */
const OPENED_ELSEWHERE = new Set(['doc', 'ppt', 'xls', 'odt', 'ods', 'odp', 'rtf'])

export function extensionOf(path: string): string {
	const name = path.slice(path.lastIndexOf('/') + 1)
	const dot = name.lastIndexOf('.')
	return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase()
}

/** The format a file name asks for, or undefined when the viewer does not draw it. */
export function documentFormatOf(path: string): DocumentFormat | undefined {
	return EXTENSIONS[extensionOf(path)]
}

/** A kind the viewer cannot draw but a person may still open with another program. */
export function isOfficeFileOpenedElsewhere(path: string): boolean {
	return OPENED_ELSEWHERE.has(extensionOf(path))
}

/** What the first bytes of a file say it is. */
export type DocumentSignature = 'zip' | 'pdf' | 'ole' | 'unknown'

export function sniffDocument(bytes: Uint8Array): DocumentSignature {
	const at = (index: number) => bytes[index]
	if (bytes.length >= 4 && at(0) === 0x50 && at(1) === 0x4b && at(2) === 0x03 && at(3) === 0x04)
		return 'zip'
	if (
		bytes.length >= 5 &&
		at(0) === 0x25 &&
		at(1) === 0x50 &&
		at(2) === 0x44 &&
		at(3) === 0x46 &&
		at(4) === 0x2d
	)
		return 'pdf'
	if (bytes.length >= 4 && at(0) === 0xd0 && at(1) === 0xcf && at(2) === 0x11 && at(3) === 0xe0)
		return 'ole'
	return 'unknown'
}

/** Whether the bytes are the kind of file `format` names. A text table has no signature. */
export function signatureMatches(format: DocumentFormat, signature: DocumentSignature): boolean {
	if (format === 'pdf') return signature === 'pdf'
	if (format === 'csv') return signature === 'unknown'
	return signature === 'zip'
}

/** What the file pane gets back for one document. */
export type ProjectDocument =
	| { kind: 'document'; format: DocumentFormat; name: string; size: number; bytes: Uint8Array }
	| { kind: 'refused'; reason: string }

/** The page's own policy: nothing loads from anywhere, and the page itself fetches nothing. */
export const VIEWER_POLICY =
	"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"

/** The `sandbox` attribute of the frame: scripts only, never the app's own origin. */
export const VIEWER_FRAME_SANDBOX = 'allow-scripts'

export const VIEWER_SCHEME = 'namzu-viewer'
export const VIEWER_URL = `${VIEWER_SCHEME}://app/viewer.html`

/** The keys that find in a file, as the app has them set; the page reads its own keys. */
export type ViewerFindKeys = { mac: boolean; overrides?: CommandShortcuts }

/** What the window's Find entries ask for. */
export type ViewerFindCommand = 'open' | 'next' | 'previous'

/** Messages from the pane to the page. */
export type ToViewer =
	| {
			type: 'open'
			format: DocumentFormat
			name: string
			bytes: ArrayBuffer
			dark: boolean
			find?: ViewerFindKeys
	  }
	| { type: 'find'; command: ViewerFindCommand }

/** Messages from the page to the pane. */
export type FromViewer =
	| { type: 'ready' }
	| { type: 'shown'; summary?: string }
	| { type: 'failed'; reason: string }
	| { type: 'print'; pages: PrintPage[] }

/** One page of a PDF as a picture for the print dialog; size is in points (1/72 inch). */
export type PrintPage = { bytes: ArrayBuffer; width: number; height: number }

export const PRINT_MAX_PAGES = 400
export const PRINT_MAX_PAGE_BYTES = 12 * 1024 * 1024

export function readFromViewer(value: unknown): FromViewer | undefined {
	if (typeof value !== 'object' || value === null) return undefined
	const message = value as Record<string, unknown>
	if (message.type === 'ready') return { type: 'ready' }
	if (message.type === 'shown')
		return {
			type: 'shown',
			...(typeof message.summary === 'string' ? { summary: message.summary.slice(0, 200) } : {}),
		}
	if (message.type === 'print') {
		if (!Array.isArray(message.pages) || message.pages.length > PRINT_MAX_PAGES) return undefined
		const pages: PrintPage[] = []
		for (const page of message.pages as Record<string, unknown>[]) {
			if (typeof page !== 'object' || page === null) return undefined
			const { bytes, width, height } = page
			if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > PRINT_MAX_PAGE_BYTES)
				return undefined
			if (typeof width !== 'number' || typeof height !== 'number') return undefined
			if (!(width > 0 && width < 20000 && height > 0 && height < 20000)) return undefined
			pages.push({ bytes, width, height })
		}
		return { type: 'print', pages }
	}
	if (message.type === 'failed')
		return {
			type: 'failed',
			reason: typeof message.reason === 'string' ? message.reason.slice(0, 300) : '',
		}
	return undefined
}
