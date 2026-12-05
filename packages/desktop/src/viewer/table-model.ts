/** What the table view draws: sheets of text, cut to a size a page can show at once. */
export const MAX_ROWS = 1_000
export const MAX_COLUMNS = 50

export interface Sheet {
	name: string
	rows: string[][]
	/** Rows and columns the sheet really has, which may be more than `rows` holds. */
	rowCount: number
	columnCount: number
}

export interface Workbook {
	sheets: Sheet[]
}

/** 0 -> A, 25 -> Z, 26 -> AA */
export function columnLabel(index: number): string {
	let label = ''
	let n = index
	do {
		label = String.fromCharCode(65 + (n % 26)) + label
		n = Math.floor(n / 26) - 1
	} while (n >= 0)
	return label
}

/** Rows of text from delimited text, quotes and doubled quotes as the format has them. */
export function parseDelimited(text: string, delimiter: string): Sheet {
	const rows: string[][] = []
	let row: string[] = []
	let cell = ''
	let quoted = false
	let rowCount = 0
	let columnCount = 0
	const endRow = () => {
		row.push(cell)
		cell = ''
		rowCount += 1
		columnCount = Math.max(columnCount, row.length)
		if (rows.length < MAX_ROWS) rows.push(row.slice(0, MAX_COLUMNS))
		row = []
	}
	const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
	for (let index = 0; index < body.length; index += 1) {
		const ch = body[index] as string
		if (quoted) {
			if (ch === '"') {
				if (body[index + 1] === '"') {
					cell += '"'
					index += 1
				} else quoted = false
			} else cell += ch
		} else if (ch === '"' && cell === '') quoted = true
		else if (ch === delimiter) {
			row.push(cell)
			cell = ''
		} else if (ch === '\n' || ch === '\r') {
			if (ch === '\r' && body[index + 1] === '\n') index += 1
			endRow()
		} else cell += ch
	}
	if (cell !== '' || row.length > 0) endRow()
	return { name: '', rows, rowCount, columnCount }
}

/** Tab for .tsv; otherwise whichever of comma, semicolon and tab the first line uses most. */
export function delimiterFor(name: string, text: string): string {
	if (name.toLowerCase().endsWith('.tsv')) return '\t'
	const first = text.slice(0, text.search(/[\r\n]/) === -1 ? text.length : text.search(/[\r\n]/))
	const count = (ch: string) => first.split(ch).length - 1
	const best = [',', ';', '\t'].reduce((a, b) => (count(b) > count(a) ? b : a), ',')
	return best
}
