import {
	type Book,
	MAX_CELLS,
	MAX_COLUMNS,
	MAX_ROWS,
	columnLabel,
	emptySheet,
	emptyWorkbook,
} from './sheet-data.js'

/** Delimited text as rows of text, cut to what the grid is given. */
export { MAX_COLUMNS, MAX_ROWS, columnLabel }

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

/** A sheet of text as the grid's workbook; every value stays the text it was written as. */
export function toBook(sheet: Sheet, name = 'Sheet 1'): Book {
	const book = emptyWorkbook(name)
	const grid = emptySheet('sheet-0', name)
	let cells = 0
	let cut = sheet.rowCount > MAX_ROWS || sheet.columnCount > MAX_COLUMNS
	rows: for (const [r, line] of sheet.rows.entries()) {
		for (const [c, value] of line.entries()) {
			if (value === '') continue
			if (cells >= MAX_CELLS) {
				cut = true
				break rows
			}
			cells += 1
			let row = grid.cellData[r]
			if (!row) {
				row = {}
				grid.cellData[r] = row
			}
			row[c] = { v: value, t: 1 }
		}
	}
	grid.rowCount = Math.max(sheet.rows.length + 30, 100)
	grid.columnCount = Math.max(Math.min(sheet.columnCount, MAX_COLUMNS) + 6, 26)
	book.sheets[grid.id] = grid
	book.sheetOrder.push(grid.id)
	return {
		workbook: book,
		cuts: [{ name, rows: sheet.rowCount, columns: sheet.columnCount, cells, cut }],
	}
}
