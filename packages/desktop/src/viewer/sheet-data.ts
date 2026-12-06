/**
 * The shape the grid is fed: a workbook as the grid's own data model, plain objects only, so it
 * can be built and tested without a page. Numbers in comments are the grid's enum values.
 */

/** Rows, columns and cells a sheet may carry into the grid; more is counted and said out loud. */
export const MAX_ROWS = 50_000
export const MAX_COLUMNS = 200
export const MAX_CELLS = 500_000
/** The header band the grid draws, which charts are positioned under. */
export const ROW_HEADER_WIDTH = 46
export const COLUMN_HEADER_HEIGHT = 20

export interface GridColor {
	rgb: string
}

export interface GridBorderSide {
	/** 1 thin, 2 hair, 3 dotted, 4 dashed, 7 double, 8 medium, 13 thick */
	s: number
	cl: GridColor
}

export interface GridStyle {
	fs?: number
	bl?: 0 | 1
	it?: 0 | 1
	ul?: { s: 0 | 1 }
	st?: { s: 0 | 1 }
	cl?: GridColor
	bg?: GridColor
	/** 1 left, 2 centre, 3 right */
	ht?: number
	/** 1 top, 2 middle, 3 bottom */
	vt?: number
	/** 3 wraps the text */
	tb?: number
	bd?: { t?: GridBorderSide; b?: GridBorderSide; l?: GridBorderSide; r?: GridBorderSide }
	n?: { pattern: string }
}

export interface GridCell {
	/** The value shown when the workbook carries one. */
	v?: string | number | boolean
	/** 1 text, 2 number, 3 true/false */
	t?: 1 | 2 | 3
	/** The formula, with its leading `=`. */
	f?: string
	/** Key into `styles`. */
	s?: string
}

export interface GridSheet {
	id: string
	name: string
	rowCount: number
	columnCount: number
	cellData: Record<number, Record<number, GridCell>>
	mergeData: { startRow: number; endRow: number; startColumn: number; endColumn: number }[]
	columnData: Record<number, { w?: number; hd?: 0 | 1 }>
	rowData: Record<number, { h?: number; hd?: 0 | 1 }>
	freeze?: { xSplit: number; ySplit: number; startRow: number; startColumn: number }
	/** 0 hides the grid lines */
	showGridlines?: 0 | 1
	defaultColumnWidth: number
	defaultRowHeight: number
	rowHeader: { width: number }
	columnHeader: { height: number }
}

export interface GridWorkbook {
	id: string
	name: string
	appVersion: string
	locale: string
	styles: Record<string, GridStyle>
	sheetOrder: string[]
	sheets: Record<string, GridSheet>
}

/** What a sheet really holds when it is more than the grid is given. */
export interface SheetCut {
	name: string
	rows: number
	columns: number
	cells: number
	cut: boolean
}

/** Where a chart sits on its sheet: cell corners plus offsets in EMU (9525 per pixel). */
export interface ChartCorner {
	col: number
	row: number
	colOff: number
	rowOff: number
}

export interface ChartAnchor {
	from?: ChartCorner
	to?: ChartCorner
	/** Size in EMU for a one-cell or absolute anchor. */
	size?: { cx: number; cy: number }
	/** Position in EMU for an absolute anchor. */
	pos?: { x: number; y: number }
}

export interface ChartSeries {
	name: string
	kind: 'bar' | 'line' | 'area' | 'scatter' | 'pie'
	color?: string
	values: (number | null)[]
	/** X values of a scatter series. */
	xs?: (number | null)[]
	stack?: 'stacked' | 'percent'
	/** Line and scatter: draw a marker / draw the joining line. */
	marker: boolean
	line: boolean
	labels?: 'value' | 'percent'
	pointColors?: Record<number, string>
}

export interface ChartModel {
	/** 'unsupported' charts are shown as a plain box with their title. */
	type: 'plot' | 'pie' | 'unsupported'
	title?: string
	horizontal: boolean
	categories: string[]
	series: ChartSeries[]
	/** Doughnut hole, percent of the radius. */
	hole?: number
	/** Gap between bar groups, percent of a bar. */
	gap: number
	legend?: 'b' | 't' | 'l' | 'r'
	xTitle?: string
	yTitle?: string
	xHidden?: boolean
	yHidden?: boolean
	xMin?: number
	xMax?: number
	yMin?: number
	yMax?: number
	gridlines: boolean
	reverseCategories: boolean
	/** Name of a kind that is not drawn. */
	unsupportedKind?: string
}

export interface SheetChart {
	anchor: ChartAnchor
	model: ChartModel
}

export interface Book {
	workbook: GridWorkbook
	cuts: SheetCut[]
	/** Charts per grid sheet id. */
	charts?: Record<string, SheetChart[]>
	/** One line about charts left out, or empty. */
	chartNote?: string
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

export function emptySheet(id: string, name: string): GridSheet {
	return {
		id,
		name,
		rowCount: 100,
		columnCount: 26,
		cellData: {},
		mergeData: [],
		columnData: {},
		rowData: {},
		defaultColumnWidth: 88,
		defaultRowHeight: 24,
		rowHeader: { width: ROW_HEADER_WIDTH },
		columnHeader: { height: COLUMN_HEADER_HEIGHT },
	}
}

export function emptyWorkbook(name: string): GridWorkbook {
	return {
		id: 'workbook',
		name,
		appVersion: '1.0.0',
		locale: 'enUS',
		styles: {},
		sheetOrder: [],
		sheets: {},
	}
}

/** One-line description of what was left out, or an empty string when nothing was. */
export function cutNote(cuts: SheetCut[]): string {
	const cut = cuts.filter((c) => c.cut)
	if (cut.length === 0) return ''
	const n = (value: number) => value.toLocaleString('en-US')
	const first = cut[0] as SheetCut
	const what = `${n(first.rows)} rows and ${n(first.columns)} columns`
	const more = cut.length > 1 ? ` (and ${cut.length - 1} more sheets)` : ''
	return `Showing the first part of "${first.name}", which has ${what}${more}. Open the file with its own app to see all of it.`
}
