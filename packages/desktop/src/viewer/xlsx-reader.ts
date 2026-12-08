import {
	MAX_CHARTS_PER_SHEET,
	MAX_TOTAL_POINTS,
	parseRange,
	readSheetCharts,
} from './chart-reader.js'
import { tinted } from './color.js'
import {
	type Book,
	type GridBorderSide,
	type GridCell,
	type GridSheet,
	type GridStyle,
	MAX_CELLS,
	MAX_COLUMNS,
	MAX_ROWS,
	type SheetChart,
	type SheetCut,
	emptySheet,
	emptyWorkbook,
} from './sheet-data.js'
import { type XmlParser, all, attr, browserParser, child, children, prefixedAttr } from './xml.js'
import { ViewerRefusal, assertPartsFit, openZip, readText, resolvePart } from './zip.js'

/** A part past this size once unpacked is refused; a page must not stall on one file. */
const MAX_PART_BYTES = 64 * 1024 * 1024
const MAX_SHEETS = 60

/** 'B3' -> { column: 1, row: 2 } */
export function cellRef(ref: string): { column: number; row: number } | undefined {
	const match = /^([A-Za-z]+)(\d+)$/.exec(ref)
	if (!match) return undefined
	let column = 0
	for (const ch of (match[1] as string).toUpperCase())
		column = column * 26 + (ch.charCodeAt(0) - 64)
	return { column: column - 1, row: Number(match[2]) - 1 }
}

// --- colours -----------------------------------------------------------------------------

const INDEXED = ['000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF']
const THEME_ORDER = [
	'lt1',
	'dk1',
	'lt2',
	'dk2',
	'accent1',
	'accent2',
	'accent3',
	'accent4',
	'accent5',
	'accent6',
	'hlink',
	'folHlink',
]

/** The colours of the workbook's theme, in the order a spreadsheet numbers them. */
function readTheme(doc: Document | undefined): string[] {
	const out: string[] = []
	if (!doc) return out
	const scheme = all(doc, 'clrScheme')[0]
	if (!scheme) return out
	const byName = new Map<string, string>()
	for (const slot of children(scheme)) {
		const holder = children(slot)[0]
		const value = attr(holder, 'val') ?? ''
		const last = attr(holder, 'lastClr')
		const hex = /^[0-9a-f]{6}$/i.test(value) ? value : last
		if (hex && /^[0-9a-f]{6}$/i.test(hex))
			byName.set(slot.localName || slot.tagName, hex.toUpperCase())
	}
	for (const name of THEME_ORDER) out.push(byName.get(name) ?? '')
	return out
}

function colorOf(element: Element | undefined, theme: string[]): string | undefined {
	if (!element) return undefined
	const rgb = attr(element, 'rgb')
	if (rgb && /^[0-9a-f]{6,8}$/i.test(rgb)) return `#${rgb.slice(-6).toUpperCase()}`
	const themeIndex = attr(element, 'theme')
	if (themeIndex !== undefined) {
		const base = theme[Number(themeIndex)]
		if (!base) return undefined
		return `#${tinted(base, Number(attr(element, 'tint') ?? 0))}`
	}
	const indexed = Number(attr(element, 'indexed'))
	// Only the first sixteen palette entries are told apart; the rest fall back to the theme's text.
	if (Number.isInteger(indexed) && indexed >= 0 && indexed < 16) return `#${INDEXED[indexed % 8]}`
	return undefined
}

// --- the styles of the workbook ----------------------------------------------------------

const BORDER_STYLES: Record<string, number> = {
	thin: 1,
	hair: 2,
	dotted: 3,
	dashed: 4,
	dashDot: 5,
	dashDotDot: 6,
	double: 7,
	medium: 8,
	mediumDashed: 9,
	mediumDashDot: 10,
	mediumDashDotDot: 11,
	slantDashDot: 12,
	thick: 13,
}

const on = (element: Element | undefined): boolean =>
	element !== undefined && !/^(0|false)$/i.test(attr(element, 'val') ?? '1')

/** One style per `cellXfs` entry, in the grid's terms. */
function readCellStyles(doc: Document | undefined, theme: string[], dark: boolean): GridStyle[] {
	if (!doc) return []
	const group = (name: string) => {
		const holder = all(doc, name)[0]
		return holder ? children(holder) : []
	}
	const fonts = group('fonts')
	const fills = group('fills')
	const borders = group('borders')
	const plainText = (hex: string | undefined) =>
		hex === undefined || (dark && hex === '#000000') ? undefined : { rgb: hex }
	const side = (element: Element | undefined): GridBorderSide | undefined => {
		const kind = attr(element, 'style')
		if (!element || !kind || !(kind in BORDER_STYLES)) return undefined
		const hex = colorOf(child(element, 'color'), theme) ?? '#000000'
		return {
			s: BORDER_STYLES[kind] as number,
			cl: { rgb: dark && hex === '#000000' ? '#9A9A9A' : hex },
		}
	}
	const xfs = group('cellXfs')
	return xfs.map((xf) => {
		const style: GridStyle = {}
		const font = fonts[Number(attr(xf, 'fontId') ?? 0)]
		if (font) {
			if (on(child(font, 'b'))) style.bl = 1
			if (on(child(font, 'i'))) style.it = 1
			const underline = child(font, 'u')
			if (underline && attr(underline, 'val') !== 'none') style.ul = { s: 1 }
			if (on(child(font, 'strike'))) style.st = { s: 1 }
			const size = Number(attr(child(font, 'sz'), 'val'))
			if (Number.isFinite(size) && size > 0 && size !== 11) style.fs = size
			const color = plainText(colorOf(child(font, 'color'), theme))
			if (color) style.cl = color
		}
		const fill = fills[Number(attr(xf, 'fillId') ?? 0)]
		const pattern = child(fill, 'patternFill')
		if (pattern && attr(pattern, 'patternType') === 'solid') {
			const hex = colorOf(child(pattern, 'fgColor'), theme)
			if (hex && !(dark && hex === '#FFFFFF')) style.bg = { rgb: hex }
		}
		const border = borders[Number(attr(xf, 'borderId') ?? 0)]
		if (border) {
			const bd: NonNullable<GridStyle['bd']> = {}
			const l = side(child(border, 'left') ?? child(border, 'start'))
			const r = side(child(border, 'right') ?? child(border, 'end'))
			const t = side(child(border, 'top'))
			const b = side(child(border, 'bottom'))
			if (l) bd.l = l
			if (r) bd.r = r
			if (t) bd.t = t
			if (b) bd.b = b
			if (l || r || t || b) style.bd = bd
		}
		const alignment = child(xf, 'alignment')
		if (alignment) {
			const horizontal = attr(alignment, 'horizontal')
			if (horizontal === 'left') style.ht = 1
			else if (horizontal === 'center' || horizontal === 'centerContinuous') style.ht = 2
			else if (horizontal === 'right') style.ht = 3
			const vertical = attr(alignment, 'vertical')
			if (vertical === 'top') style.vt = 1
			else if (vertical === 'center') style.vt = 2
			if (/^(1|true)$/i.test(attr(alignment, 'wrapText') ?? '')) style.tb = 3
		}
		return style
	})
}

// --- what only the sheet's own XML says --------------------------------------------------

interface SheetXml {
	/** Style index of each cell, keyed row * 16384 + column. */
	xf: Map<number, number>
	rowInfo: Map<number, { h?: number; hd?: boolean }>
	freeze?: { xSplit: number; ySplit: number }
	gridlines: boolean
	/** The last row and column the sheet names, counting those past the limits. */
	rows: number
	columns: number
}

const TAG = '(?:[\\w.-]+:)?'
const CELL_TAG = new RegExp(`<${TAG}c\\s([^>]*)>`, 'g')
const ROW_TAG = new RegExp(`<${TAG}row\\s([^>]*)>`, 'g')
const PANE_TAG = new RegExp(`<${TAG}pane\\s([^>]*)>`)
const VIEW_TAG = new RegExp(`<${TAG}sheetView\\s([^>]*)>`)

// One pattern per attribute name, built once: a sheet with tens of thousands of cells asks for the
// same few names that many times, and building a pattern for each ask is most of the scan.
const ATTRIBUTE_PATTERNS = new Map<string, RegExp>()
const attrOf = (tag: string, name: string): string | undefined => {
	let pattern = ATTRIBUTE_PATTERNS.get(name)
	if (pattern === undefined) {
		pattern = new RegExp(`(?:^|\\s)${name}="([^"]*)"`)
		ATTRIBUTE_PATTERNS.set(name, pattern)
	}
	return pattern.exec(tag)?.[1]
}

/**
 * The parts a text reader does not give: the style index of each cell, row heights, the frozen
 * panes. Found by local element name, so a workbook that writes `x:c` reads like one that writes `c`.
 */
function scanSheet(xml: string): SheetXml {
	const out: SheetXml = {
		xf: new Map(),
		rowInfo: new Map(),
		gridlines: true,
		rows: 0,
		columns: 0,
	}
	for (const match of xml.matchAll(ROW_TAG)) {
		const tag = match[1] as string
		const row = Number(attrOf(tag, 'r')) - 1
		if (!(row >= 0)) continue
		out.rows = Math.max(out.rows, row + 1)
		if (row >= MAX_ROWS) continue
		const height = Number(attrOf(tag, 'ht'))
		const custom = /^(1|true)$/i.test(attrOf(tag, 'customHeight') ?? '')
		const hidden = /^(1|true)$/i.test(attrOf(tag, 'hidden') ?? '')
		if ((custom && height > 0) || hidden)
			out.rowInfo.set(row, {
				...(custom && height > 0 ? { h: Math.round((height * 4) / 3) } : {}),
				...(hidden ? { hd: true } : {}),
			})
	}
	for (const match of xml.matchAll(CELL_TAG)) {
		const tag = match[1] as string
		const where = cellRef(attrOf(tag, 'r') ?? '')
		if (!where) continue
		out.columns = Math.max(out.columns, where.column + 1)
		const style = attrOf(tag, 's')
		if (style === undefined || style === '0') continue
		if (where.row >= MAX_ROWS || where.column >= MAX_COLUMNS) continue
		out.xf.set(where.row * 16384 + where.column, Number(style))
	}
	const pane = PANE_TAG.exec(xml)?.[1]
	if (pane && /^frozen/i.test(attrOf(pane, 'state') ?? '')) {
		const xSplit = Math.floor(Number(attrOf(pane, 'xSplit') ?? 0)) || 0
		const ySplit = Math.floor(Number(attrOf(pane, 'ySplit') ?? 0)) || 0
		if (xSplit > 0 || ySplit > 0) out.freeze = { xSplit, ySplit }
	}
	const view = VIEW_TAG.exec(xml)?.[1]
	if (view && /^(0|false)$/i.test(attrOf(view, 'showGridLines') ?? '')) out.gridlines = false
	return out
}

// --- the workbook ------------------------------------------------------------------------

export interface ReadOptions {
	/** Dark surroundings: the workbook's own black text and white fill give way to the theme. */
	dark?: boolean
}

function plainFormula(formula: string): string {
	return `=${formula.replace(/_xl(?:fn|ws)\.(?:_xlws\.)?/g, '')}`
}

/** The cells a range such as 'Sheet'!$B$2:$B$5 names, row by row then column by column; undefined when the sheet is not there. */
function resolveRange(
	read: import('@e965/xlsx').WorkBook,
	home: string,
	ref: string,
): (string | number | null)[] | undefined {
	const range = parseRange(ref)
	if (!range) return undefined
	const ws = read.Sheets[range.sheet ?? home]
	if (!ws) return undefined
	const data = (ws['!data'] ?? []) as (import('@e965/xlsx').CellObject | undefined)[][]
	const out: (string | number | null)[] = []
	for (let r = range.r1; r <= Math.min(range.r2, range.r1 + 5000) && out.length < 5000; r += 1) {
		for (let c = range.c1; c <= Math.min(range.c2, range.c1 + 200) && out.length < 5000; c += 1) {
			const cell = data[r]?.[c]
			if (!cell || cell.v === undefined || cell.v === null || cell.v === '') out.push(null)
			else if (cell.t === 'n' && typeof cell.v === 'number') out.push(cell.v)
			else out.push(String(cell.w ?? cell.v))
		}
	}
	return out
}

/** A workbook as the grid's data: values, formulas, the workbook's own styles, widths, merges, panes. */
export async function readXlsx(
	bytes: ArrayBuffer | Uint8Array,
	parse: XmlParser = browserParser,
	options: ReadOptions = {},
): Promise<Book> {
	const dark = options.dark === true
	// The package is measured before anything reads it: a small file that unpacks to a mountain stops here.
	const zip = await openZip(bytes)
	assertPartsFit(zip, MAX_PART_BYTES)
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
	const listed = all(workbook, 'sheet').slice(0, MAX_SHEETS)
	const themeText = await readText(zip, 'xl/theme/theme1.xml')
	const theme = readTheme(themeText ? parse(themeText) : undefined)
	const stylesText = await readText(zip, 'xl/styles.xml')
	const cellStyles = readCellStyles(stylesText ? parse(stylesText) : undefined, theme, dark)

	const XLSX = await import('@e965/xlsx')
	let read: import('@e965/xlsx').WorkBook
	try {
		read = XLSX.read(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), {
			type: 'array',
			dense: true,
			cellFormula: true,
			cellNF: true,
			cellText: true,
			cellStyles: true,
			cellHTML: false,
			// Without stubs a formula that carries no stored result is dropped, and its cell shows empty.
			sheetStubs: true,
			sheetRows: MAX_ROWS,
		})
	} catch {
		throw new ViewerRefusal('This spreadsheet could not be read.')
	}

	const book = emptyWorkbook('Spreadsheet')
	const cuts: SheetCut[] = []
	const chartsBySheet: Record<string, SheetChart[]> = {}
	let droppedCharts = 0
	const chartPoints = { left: MAX_TOTAL_POINTS }
	const styleIds = new Map<string, string>()
	let budget = MAX_CELLS
	const styleFor = (xf: number, format: string | undefined): string | undefined => {
		const base = cellStyles[xf]
		const pattern = format && format !== 'General' && format !== '@' ? format : undefined
		if (!pattern && (!base || Object.keys(base).length === 0)) return undefined
		const key = `${xf}|${pattern ?? ''}`
		let id = styleIds.get(key)
		if (!id) {
			id = `s${styleIds.size}`
			styleIds.set(key, id)
			book.styles[id] = { ...(base ?? {}), ...(pattern ? { n: { pattern } } : {}) }
		}
		return id
	}

	let position = -1
	for (const name of read.SheetNames) {
		position += 1
		if (position >= MAX_SHEETS) break
		if ((read.Workbook?.Sheets?.[position]?.Hidden ?? 0) > 0) continue
		const ws = read.Sheets[name]
		if (!ws) continue
		const entry = listed[position]
		const target = entry
			? (targets.get(prefixedAttr(entry, 'id') ?? '') ?? `xl/worksheets/sheet${position + 1}.xml`)
			: undefined
		const xmlText = target ? await readText(zip, target, MAX_PART_BYTES) : undefined
		const found = xmlText ? scanSheet(xmlText) : undefined
		const id = `sheet-${position}`
		if (target && xmlText) {
			const { charts, dropped } = await readSheetCharts(
				zip,
				target,
				xmlText,
				parse,
				{ theme, resolve: (ref) => resolveRange(read, name, ref) },
				MAX_PART_BYTES,
				chartPoints,
			)
			if (charts.length > 0) chartsBySheet[id] = charts
			droppedCharts += dropped
		}
		const sheet: GridSheet = emptySheet(id, name)
		const data = (ws['!data'] ?? []) as (import('@e965/xlsx').CellObject | undefined)[][]
		const full = XLSX.utils.decode_range((ws['!fullref'] ?? ws['!ref'] ?? 'A1') as string)
		// The sheet's own extents count the rows a limited read leaves out.
		const realRows = Math.max(full.e.r + 1, found?.rows ?? 0)
		const realColumns = Math.max(full.e.c + 1, found?.columns ?? 0)
		let usedRows = 0
		let usedColumns = 0
		let cells = 0
		let cut = realRows > MAX_ROWS || realColumns > MAX_COLUMNS
		for (let r = 0; r < Math.min(data.length, MAX_ROWS); r += 1) {
			const line = data[r]
			if (!line) continue
			for (let c = 0; c < Math.min(line.length, MAX_COLUMNS); c += 1) {
				const raw = line[c]
				const xf = found?.xf.get(r * 16384 + c) ?? 0
				const out: GridCell = {}
				if (raw) {
					if (raw.f) out.f = plainFormula(String(raw.f))
					if (raw.t === 'n' && typeof raw.v === 'number') {
						out.v = raw.v
						out.t = 2
					} else if (raw.t === 'b') {
						out.v = Boolean(raw.v)
						out.t = 3
					} else if (raw.t === 'e') {
						out.v = String(raw.w ?? '#ERROR')
						out.t = 1
					} else if (raw.t === 's' || raw.t === 'd') {
						const text = raw.t === 'd' ? String(raw.w ?? raw.v ?? '') : String(raw.v ?? '')
						if (text !== '') {
							out.v = text
							out.t = 1
						}
					}
				}
				const numeric = out.t === 2 || out.f !== undefined || raw?.t === 'z'
				const style = styleFor(xf, numeric && raw?.z !== undefined ? String(raw.z) : undefined)
				if (style) out.s = style
				if (out.v === undefined && out.f === undefined && out.s === undefined) continue
				if (cells >= budget) {
					cut = true
					break
				}
				cells += 1
				let row = sheet.cellData[r]
				if (!row) {
					row = {}
					sheet.cellData[r] = row
				}
				row[c] = out
				usedRows = Math.max(usedRows, r + 1)
				usedColumns = Math.max(usedColumns, c + 1)
			}
			if (cells >= budget) break
		}
		budget -= cells
		sheet.rowCount = Math.max(usedRows + 30, 100)
		sheet.columnCount = Math.max(usedColumns + 6, 26)
		for (const merge of (ws['!merges'] ?? []) as import('@e965/xlsx').Range[]) {
			if (merge.s.r >= MAX_ROWS || merge.s.c >= MAX_COLUMNS) continue
			sheet.mergeData.push({
				startRow: merge.s.r,
				endRow: Math.min(merge.e.r, MAX_ROWS - 1),
				startColumn: merge.s.c,
				endColumn: Math.min(merge.e.c, MAX_COLUMNS - 1),
			})
		}
		;((ws['!cols'] ?? []) as import('@e965/xlsx').ColInfo[]).forEach((col, index) => {
			if (!col || index >= MAX_COLUMNS) return
			const entryOf: { w?: number; hd?: 0 | 1 } = {}
			if (col.hidden) entryOf.hd = 1
			else if (typeof col.wpx === 'number' && col.wpx > 0) entryOf.w = col.wpx
			if (entryOf.w !== undefined || entryOf.hd !== undefined) sheet.columnData[index] = entryOf
		})
		if (found) {
			for (const [row, info] of found.rowInfo) {
				sheet.rowData[row] = { ...(info.h ? { h: info.h } : {}), ...(info.hd ? { hd: 1 } : {}) }
			}
			if (found.freeze)
				sheet.freeze = {
					xSplit: found.freeze.xSplit,
					ySplit: found.freeze.ySplit,
					startColumn: found.freeze.xSplit,
					startRow: found.freeze.ySplit,
				}
			if (!found.gridlines) sheet.showGridlines = 0
		}
		book.sheets[id] = sheet
		book.sheetOrder.push(id)
		cuts.push({ name, rows: realRows, columns: realColumns, cells, cut })
	}
	if (book.sheetOrder.length === 0) throw new ViewerRefusal('This spreadsheet has no sheets.')
	const chartNote =
		droppedCharts > 0
			? `${droppedCharts} more ${droppedCharts === 1 ? 'chart was' : 'charts were'} left out (at most ${MAX_CHARTS_PER_SHEET} per sheet are drawn). Open the file with its own app to see all of them.`
			: ''
	return { workbook: book, cuts, charts: chartsBySheet, chartNote }
}
