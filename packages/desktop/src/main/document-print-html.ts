import { PRINT_MAX_PAGES, PRINT_MAX_PAGE_BYTES } from '../shared/document-preview-protocol.js'

/** One checked page: JPEG bytes and the page size in points. */
export type CheckedPage = { bytes: Uint8Array; width: number; height: number }

/** The pages a print request may carry, or a plain sentence when it is not one. Nothing here trusts the sender. */
export function checkPrintPages(pages: unknown): CheckedPage[] | string {
	if (!Array.isArray(pages) || pages.length === 0) return 'There is nothing to print.'
	if (pages.length > PRINT_MAX_PAGES) return 'This PDF has too many pages to print from here.'
	const checked: CheckedPage[] = []
	for (const page of pages as Record<string, unknown>[]) {
		if (typeof page !== 'object' || page === null) return 'That page could not be printed.'
		const raw = page.bytes
		const bytes =
			raw instanceof Uint8Array ? raw : raw instanceof ArrayBuffer ? new Uint8Array(raw) : undefined
		const { width, height } = page
		if (!bytes || bytes.byteLength > PRINT_MAX_PAGE_BYTES) return 'That page could not be printed.'
		// A page picture is a JPEG: it starts FF D8 FF.
		if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)
			return 'That page could not be printed.'
		if (
			typeof width !== 'number' ||
			typeof height !== 'number' ||
			!(width > 0 && width < 20000 && height > 0 && height < 20000)
		)
			return 'That page could not be printed.'
		checked.push({ bytes, width, height })
	}
	return checked
}

/** The page the print job is made from: one picture per sheet, fitted to the paper, no margins of its own. */
export function printPageHtml(count: number): string {
	const images = Array.from(
		{ length: count },
		(_, index) => `<img src="page-${index + 1}.jpg" alt="">`,
	).join('')
	return `<!doctype html><html><head><meta charset="utf-8"><style>
@page { margin: 0 }
html, body { margin: 0; padding: 0; background: #fff }
img { display: block; width: 100vw; height: 100vh; object-fit: contain; break-after: page }
img:last-child { break-after: auto }
</style></head><body>${images}</body></html>`
}
