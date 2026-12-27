/**
 * The kitty graphics protocol, as far as a picture that lives in the text needs
 * it. A picture is sent once with an id and a box of `cols` by `rows` cells (a
 * "virtual placement"), and is then drawn wherever placeholder characters in
 * that id's colour are printed: it scrolls, clips and is erased with them.
 */

const APC = '\x1b_G'
const ST = '\x1b\\'
/** The most base64 one escape code carries. */
const CHUNK = 4096

const PLACEHOLDER = '\u{10EEEE}'

/** The combining mark that numbers a placeholder's row, by row (the protocol's own table). */
const ROW_MARKS = [
	0x0305, 0x030d, 0x030e, 0x0310, 0x0312, 0x033d, 0x033e, 0x033f, 0x0346, 0x034a, 0x034b, 0x034c,
	0x0350, 0x0351, 0x0352, 0x0357, 0x035b, 0x0363, 0x0364, 0x0365, 0x0366, 0x0367, 0x0368, 0x0369,
	0x036a, 0x036b, 0x036c, 0x036d, 0x036e, 0x036f,
] as const

/** Send a PNG as picture `id`, to be shown in `cols` by `rows` cells. Nothing is answered. */
export function transmitSequence(id: number, png: Buffer, cols: number, rows: number): string {
	const data = png.toString('base64')
	let out = ''
	for (let at = 0; at < data.length; at += CHUNK) {
		const more = at + CHUNK < data.length ? 1 : 0
		const control =
			at === 0 ? `a=T,U=1,f=100,t=d,i=${id},c=${cols},r=${rows},q=2,m=${more}` : `q=2,m=${more}`
		out += `${APC}${control};${data.slice(at, at + CHUNK)}${ST}`
	}
	return out
}

/** Forget picture `id` and free its data. */
export function deleteSequence(id: number): string {
	return `${APC}a=d,d=I,i=${id},q=2${ST}`
}

/**
 * One row of a picture's box. The first cell names its row; the cells after it
 * follow on. One terminal column per cell.
 */
export function placeholderLine(row: number, cols: number): string {
	const mark = ROW_MARKS[row]
	if (mark === undefined || cols < 1) return ''
	return `${PLACEHOLDER}${String.fromCodePoint(mark)}${PLACEHOLDER.repeat(cols - 1)}`
}

const PLACEHOLDERS = new RegExp(`(?:${PLACEHOLDER}\\p{M}*)+`, 'gu')

/**
 * Text read back off a screen without the pictures on it: their cells are not words. A line that
 * held nothing but a picture goes with it.
 */
export function withoutPictures(text: string): string {
	if (!text.includes(PLACEHOLDER)) return text
	return text
		.split('\n')
		.flatMap((line) => {
			if (!line.includes(PLACEHOLDER)) return [line]
			const words = line.replace(PLACEHOLDERS, '').trimEnd()
			return words.trim() === '' ? [] : [words]
		})
		.join('\n')
}

/** The text colour that names picture `id` on its placeholders. */
export function idColor(id: number): string {
	return `#${id.toString(16).padStart(6, '0')}`
}
