/**
 * Small PDFs written by hand for the reader tests: a standard font with an
 * encoding that names the Turkish letters, so the text layer is real and no
 * font file is needed. Codes 128 to 134 are ş ı ğ İ ö ç ü.
 */

export const TURKISH_CODES = 'ş ı ğ İ ö ç ü'
const TURKISH_ESCAPED = '\\200 \\201 \\202 \\203 \\204 \\205 \\206'

export interface FixturePage {
	/** Content stream operators other than the font setup. Omit for an empty page. */
	readonly body?: string
}

/** `BT ... ET` showing `text` (already escaped for a PDF string) at `x`, `y`. */
export function textAt(text: string, x: number, y: number, size = 12): string {
	return `BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET\n`
}

export function turkishLine(x = 72, y = 700): string {
	return textAt(TURKISH_ESCAPED, x, y)
}

export function makePdf(pages: readonly FixturePage[]): Buffer {
	const objects: string[] = []
	const add = (body: string): number => objects.push(body)
	// 1 catalog, 2 pages, 3 font, then a page and its content per page.
	add('<< /Type /Catalog /Pages 2 0 R >>')
	const kids = pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ')
	add(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
	add(
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [128 /scedilla /dotlessi /gbreve /Idotaccent /odieresis /ccedilla /udieresis] >> >>',
	)
	for (const [index, page] of pages.entries()) {
		const content = page.body ?? '0.9 g 50 50 100 100 re f\n'
		add(
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
		)
		add(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}endstream`)
	}
	let out = '%PDF-1.4\n'
	const offsets: number[] = []
	for (const [index, body] of objects.entries()) {
		offsets.push(Buffer.byteLength(out, 'latin1'))
		out += `${index + 1} 0 obj\n${body}\nendobj\n`
	}
	const xref = Buffer.byteLength(out, 'latin1')
	out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
	for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`
	out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
	return Buffer.from(out, 'latin1')
}
