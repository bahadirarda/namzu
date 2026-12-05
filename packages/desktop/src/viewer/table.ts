import { MAX_COLUMNS, MAX_ROWS, type Sheet, columnLabel } from './table-model.js'

/** Draws sheets as tabs over a grid with row numbers and column letters. */
export function showSheets(host: HTMLElement, sheets: Sheet[]): string {
	const bar = document.createElement('div')
	bar.className = 'bar tabs'
	bar.setAttribute('role', 'tablist')
	const grid = document.createElement('div')
	grid.className = 'grid'
	const note = document.createElement('div')
	note.className = 'note'
	host.replaceChildren(
		sheets.length > 1 ? bar : (document.createDocumentFragment() as unknown as Node),
		grid,
		note,
	)
	const select = (index: number) => {
		const sheet = sheets[index] as Sheet
		for (const [position, tab] of Array.from(bar.children).entries())
			tab.setAttribute('aria-selected', String(position === index))
		grid.replaceChildren(buildTable(sheet))
		grid.scrollTo(0, 0)
		const cut = sheet.rowCount > MAX_ROWS || sheet.columnCount > MAX_COLUMNS
		note.textContent = cut
			? `Showing the first ${Math.min(sheet.rowCount, MAX_ROWS).toLocaleString('en-US')} rows and ${Math.min(sheet.columnCount, MAX_COLUMNS)} columns of ${sheet.rowCount.toLocaleString('en-US')} rows and ${sheet.columnCount} columns. Open the file with its own app to see all of it.`
			: ''
		note.hidden = !cut
	}
	if (sheets.length > 1) {
		for (const [index, sheet] of sheets.entries()) {
			const tab = document.createElement('button')
			tab.type = 'button'
			tab.setAttribute('role', 'tab')
			tab.textContent = sheet.name
			tab.title = sheet.name
			tab.addEventListener('click', () => select(index))
			bar.append(tab)
		}
	}
	select(0)
	const first = sheets[0] as Sheet
	return sheets.length > 1
		? `${sheets.length} sheets`
		: `${first.rowCount.toLocaleString('en-US')} ${first.rowCount === 1 ? 'row' : 'rows'}`
}

function buildTable(sheet: Sheet): HTMLElement {
	const table = document.createElement('table')
	const columns = Math.min(Math.max(sheet.columnCount, 1), MAX_COLUMNS)
	const head = table.createTHead().insertRow()
	head.insertCell().outerHTML = '<th class="corner"></th>'
	for (let column = 0; column < columns; column += 1) {
		const cell = document.createElement('th')
		cell.scope = 'col'
		cell.textContent = columnLabel(column)
		head.append(cell)
	}
	const body = table.createTBody()
	const rows = Math.min(sheet.rows.length, MAX_ROWS)
	for (let index = 0; index < rows; index += 1) {
		const row = body.insertRow()
		const number = document.createElement('th')
		number.scope = 'row'
		number.textContent = String(index + 1)
		row.append(number)
		const values = sheet.rows[index] ?? []
		for (let column = 0; column < columns; column += 1) {
			const cell = row.insertCell()
			const value = values[column] ?? ''
			cell.textContent = value
			if (value !== '' && /^-?\d[\d.,]*%?$/.test(value)) cell.className = 'num'
		}
	}
	if (sheet.rows.length === 0) {
		const empty = document.createElement('p')
		empty.className = 'empty'
		empty.textContent = 'This sheet is empty.'
		const wrap = document.createElement('div')
		wrap.append(empty)
		return wrap
	}
	return table
}
