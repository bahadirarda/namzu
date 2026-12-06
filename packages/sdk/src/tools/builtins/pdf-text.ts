/**
 * The text of a PDF read in JavaScript, with nothing installed. `pdfjs-dist`
 * is loaded on first use, so a Node that is too old for it (it needs 22.13)
 * still loads the kernel and only loses this road: the callers fall back to
 * `pdftotext` and `pdfinfo` when they exist.
 */

export interface PdfTextRead {
	readonly totalPages: number
	/** One string per page from `first` to `last` (clamped to the document). */
	readonly pages: readonly string[]
}

export type PdfTextFailure = 'password' | 'invalid' | 'unavailable'

export type PdfTextResult =
	| { readonly ok: true; readonly read: PdfTextRead }
	| { readonly ok: false; readonly reason: PdfTextFailure; readonly detail: string }

interface TextItem {
	readonly str: string
	readonly transform: readonly number[]
	readonly hasEOL?: boolean
}

interface PdfPageProxy {
	getTextContent(): Promise<{ items: readonly unknown[] }>
	cleanup(): void
}

interface PdfDocumentProxy {
	readonly numPages: number
	getPage(n: number): Promise<PdfPageProxy>
}

interface PdfLoadingTask {
	readonly promise: Promise<PdfDocumentProxy>
	destroy(): Promise<void>
}

interface PdfjsModule {
	getDocument(source: Record<string, unknown>): PdfLoadingTask
}

/** Text items read from one page; a page past this is cut, not laid out. */
const PAGE_ITEMS_MAX = 200_000
/** The whole read of one file; pdfjs runs in this process, so it is bounded. */
const PDF_READ_TIMEOUT_MS = 30_000

let loaded: Promise<PdfjsModule> | undefined

function loadPdfjs(): Promise<PdfjsModule> {
	loaded ??= import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as Promise<PdfjsModule>
	return loaded
}

function isTextItem(item: unknown): item is TextItem {
	return (
		typeof item === 'object' &&
		item !== null &&
		typeof (item as TextItem).str === 'string' &&
		Array.isArray((item as TextItem).transform)
	)
}

/**
 * Items grouped into lines by their baseline and sorted left to right, so a
 * table keeps its rows. A gap wider than a few characters becomes spaces.
 */
export function layoutItems(items: readonly TextItem[]): string {
	const placed = items
		.slice(0, PAGE_ITEMS_MAX)
		.filter((item) => item.str !== '')
		.map((item) => ({
			text: item.str,
			x: item.transform[4] ?? 0,
			y: item.transform[5] ?? 0,
			size: Math.abs(item.transform[3] ?? 0) || Math.abs(item.transform[0] ?? 0) || 10,
		}))
	// Sorted by baseline first, so rows are found in one pass (a page of a
	// million items must not cost a million times a million comparisons).
	placed.sort((a, b) => b.y - a.y)
	const rows: { y: number; size: number; cells: { x: number; text: string }[] }[] = []
	for (const item of placed) {
		const row = rows[rows.length - 1]
		if (row && Math.abs(row.y - item.y) <= row.size * 0.4)
			row.cells.push({ x: item.x, text: item.text })
		else rows.push({ y: item.y, size: item.size, cells: [{ x: item.x, text: item.text }] })
	}
	const lines: string[] = []
	for (const row of rows) {
		row.cells.sort((a, b) => a.x - b.x)
		let line = ''
		let end = Number.NEGATIVE_INFINITY
		for (const cell of row.cells) {
			if (line !== '') {
				const gap = cell.x - end
				const width = row.size * 0.5
				if (gap > width * 3) line += ' '.repeat(Math.min(12, Math.round(gap / width)))
				else if (gap > width * 0.3 && !line.endsWith(' ') && !cell.text.startsWith(' ')) line += ' '
			}
			line += cell.text
			end = cell.x + cell.text.length * row.size * 0.5
		}
		lines.push(line.replace(/\s+$/g, ''))
	}
	return lines.join('\n')
}

function classify(error: unknown): { reason: PdfTextFailure; detail: string } {
	const name = error instanceof Error ? error.name : ''
	const detail = error instanceof Error ? error.message : String(error)
	if (name === 'PasswordException') return { reason: 'password', detail }
	if (name === 'InvalidPDFException' || name === 'FormatError' || name === 'MissingPDFException')
		return { reason: 'invalid', detail }
	return { reason: 'unavailable', detail }
}

/**
 * The text of pages `first` to `last` (1-indexed, `last` may be infinite or
 * past the end), one string per page, and the page count. A failure says whether
 * the file is protected, damaged, or this road is simply not available here.
 */
export async function pdfText(
	bytes: Uint8Array,
	first: number,
	last: number,
	signal?: AbortSignal,
): Promise<PdfTextResult> {
	let pdfjs: PdfjsModule
	try {
		pdfjs = await loadPdfjs()
	} catch (error) {
		return { ok: false, reason: 'unavailable', detail: classify(error).detail }
	}
	let task: PdfLoadingTask | undefined
	try {
		// pdfjs takes ownership of the buffer it is given; hand it a copy.
		task = pdfjs.getDocument({
			data: new Uint8Array(bytes),
			useWorkerFetch: false,
			isEvalSupported: false,
			disableFontFace: true,
			useSystemFonts: false,
			verbosity: 0,
		})
		const loading = task
		const work = (async (): Promise<PdfTextResult> => {
			const document = await loading.promise
			const total = document.numPages
			const end = Math.min(last, total)
			const pages: string[] = []
			for (let n = first; n <= end; n += 1) {
				if (signal?.aborted) break
				const page = await document.getPage(n)
				const content = await page.getTextContent()
				pages.push(layoutItems(content.items.filter(isTextItem)))
				page.cleanup()
			}
			return { ok: true, read: { totalPages: total, pages } }
		})()
		work.catch(() => {})
		let timer: ReturnType<typeof setTimeout> | undefined
		const expired = new Promise<PdfTextResult>((resolve) => {
			timer = setTimeout(
				() =>
					resolve({
						ok: false,
						reason: 'unavailable',
						detail: 'Reading the PDF text took too long and was stopped.',
					}),
				PDF_READ_TIMEOUT_MS,
			)
		})
		try {
			return await Promise.race([work, expired])
		} finally {
			clearTimeout(timer)
			await task.destroy().catch(() => {})
		}
	} catch (error) {
		await task?.destroy().catch(() => {})
		return { ok: false, ...classify(error) }
	}
}
