import { MAX_COLUMNS, MAX_ROWS, type Sheet, type Workbook } from './table-model.js'
import {
	type XmlParser,
	all,
	attr,
	browserParser,
	child,
	children,
	localName,
	prefixedAttr,
} from './xml.js'
import { ViewerRefusal, openZip, readText, resolvePart } from './zip.js'

/** Sheet XML past this size is not parsed; a page must not stall on one file. */
const MAX_SHEET_XML = 20 * 1024 * 1024
const MAX_SHEETS = 40

const BUILT_IN_DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47])

function textOf(element: Element | undefined): string {
	if (!element) return ''
	let out = ''
	for (const part of children(element)) {
		const name = localName(part)
		if (name === 't') out += part.textContent ?? ''
		else if (name === 'r') out += textOf(part)
	}
	return out
}

function isDateFormat(code: string): boolean {
	// Quoted text and bracketed parts (colours, conditions, locales) are not date letters.
	const bare = code
		.replace(/"[^"]*"/g, '')
		.replace(/\[[^\]]*\]/g, '')
		.replace(/\\./g, '')
	return /[ymdhs]/i.test(bare) && !/^general$/i.test(bare)
}

function serialToDate(serial: number, system1904: boolean): string | undefined {
	if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_465) return undefined
	const whole = Math.floor(serial)
	// 1900 system: day 60 is the nonexistent 29 February 1900; before it the count is one day later.
	const epoch = system1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)
	const adjust = !system1904 && whole < 60 ? 1 : 0
	const date = new Date(epoch + (whole + adjust) * 86_400_000)
	const day = date.toISOString().slice(0, 10)
	const fraction = serial - whole
	if (fraction === 0) return day
	const seconds = Math.round(fraction * 86_400)
	const hh = String(Math.floor(seconds / 3600) % 24).padStart(2, '0')
	const mm = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')
	return whole === 0 ? `${hh}:${mm}` : `${day} ${hh}:${mm}`
}

function plainNumber(value: string): string {
	const n = Number(value)
	if (!Number.isFinite(n)) return value
	return String(Number.parseFloat(n.toPrecision(15)))
}

/** 'B3' -> { column: 1, row: 2 } */
export function cellRef(ref: string): { column: number; row: number } | undefined {
	const match = /^([A-Za-z]+)(\d+)$/.exec(ref)
	if (!match) return undefined
	let column = 0
	for (const ch of (match[1] as string).toUpperCase())
		column = column * 26 + (ch.charCodeAt(0) - 64)
	return { column: column - 1, row: Number(match[2]) - 1 }
}

interface Styles {
	dates: Set<number>
	percents: Set<number>
}

function readStyles(doc: Document | undefined): Styles {
	const dates = new Set<number>()
	const percents = new Set<number>()
	if (!doc) return { dates, percents }
	const custom = new Map<number, string>()
	for (const fmt of all(doc, 'numFmt')) {
		const id = Number(attr(fmt, 'numFmtId'))
		const code = attr(fmt, 'formatCode')
		if (Number.isFinite(id) && code !== undefined) custom.set(id, code)
	}
	const group = all(doc, 'cellXfs')[0]
	const xfs = group ? children(group, 'xf') : []
	xfs.forEach((xf, index) => {
		const id = Number(attr(xf, 'numFmtId') ?? 0)
		const code = custom.get(id)
		if (code !== undefined ? isDateFormat(code) : BUILT_IN_DATES.has(id)) dates.add(index)
		if (code !== undefined ? /%/.test(code) : id === 9 || id === 10) percents.add(index)
	})
	return { dates, percents }
}

/** The sheets of a spreadsheet package as text, the first 1,000 rows and 50 columns of each. */
export async function readXlsx(
	bytes: ArrayBuffer | Uint8Array,
	parse: XmlParser = browserParser,
): Promise<Workbook> {
	const zip = await openZip(bytes)
	const workbookText = await readText(zip, 'xl/workbook.xml')
	if (workbookText === undefined) throw new ViewerRefusal('This is not a spreadsheet.')
	const workbook = parse(workbookText)
	const relsText = (await readText(zip, 'xl/_rels/workbook.xml.rels')) ?? ''
	const targets = new Map<string, string>()
	if (relsText) {
		for (const rel of all(parse(relsText), 'Relationship')) {
			const id = attr(rel, 'Id')
			const target = attr(rel, 'Target')
			if (id && target) targets.set(id, resolvePart('xl', target))
		}
	}
	const system1904 = /^(1|true)$/i.test(attr(all(workbook, 'workbookPr')[0], 'date1904') ?? '')
	const sharedText = await readText(zip, 'xl/sharedStrings.xml')
	const shared: string[] = sharedText ? all(parse(sharedText), 'si').map((si) => textOf(si)) : []
	const stylesText = await readText(zip, 'xl/styles.xml')
	const styles = readStyles(stylesText ? parse(stylesText) : undefined)

	const sheets: Sheet[] = []
	const listed = all(workbook, 'sheet').slice(0, MAX_SHEETS)
	for (const [position, entry] of listed.entries()) {
		const name = attr(entry, 'name') ?? `Sheet ${position + 1}`
		const target =
			targets.get(prefixedAttr(entry, 'id') ?? '') ?? `xl/worksheets/sheet${position + 1}.xml`
		const xml = await readText(zip, target, MAX_SHEET_XML)
		if (xml === undefined) {
			sheets.push({ name, rows: [], rowCount: 0, columnCount: 0 })
			continue
		}
		const rows: string[][] = []
		let rowCount = 0
		let columnCount = 0
		let nextRow = 0
		for (const row of all(parse(xml), 'row')) {
			const rowIndex = (Number(attr(row, 'r')) || nextRow + 1) - 1
			nextRow = rowIndex + 1
			let nextColumn = 0
			for (const cell of children(row, 'c')) {
				const where = cellRef(attr(cell, 'r') ?? '')
				const column = where ? where.column : nextColumn
				nextColumn = column + 1
				const type = attr(cell, 't')
				const style = Number(attr(cell, 's') ?? 0)
				const raw = child(cell, 'v')?.textContent ?? ''
				let value = ''
				if (type === 's') value = shared[Number(raw)] ?? ''
				else if (type === 'inlineStr') value = textOf(child(cell, 'is'))
				else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE'
				else if (type === 'str' || type === 'e' || type === 'd') value = raw
				else if (raw !== '') {
					const n = Number(raw)
					value =
						styles.dates.has(style) && Number.isFinite(n)
							? (serialToDate(n, system1904) ?? plainNumber(raw))
							: styles.percents.has(style) && Number.isFinite(n)
								? `${Number.parseFloat((n * 100).toPrecision(12))}%`
								: plainNumber(raw)
				}
				if (value === '') continue
				rowCount = Math.max(rowCount, rowIndex + 1)
				columnCount = Math.max(columnCount, column + 1)
				if (rowIndex < MAX_ROWS && column < MAX_COLUMNS) {
					const line = rows[rowIndex] ?? []
					while (line.length <= column) line.push('')
					line[column] = value
					rows[rowIndex] = line
				}
			}
		}
		for (let index = 0; index < Math.min(rowCount, MAX_ROWS); index += 1) rows[index] ??= []
		sheets.push({ name, rows, rowCount, columnCount })
	}
	if (sheets.length === 0) throw new ViewerRefusal('This spreadsheet has no sheets.')
	return { sheets }
}
