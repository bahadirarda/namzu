import type * as XlsxTypes from '@e965/xlsx'
import type FormulaParserType from 'fast-formula-parser'

/**
 * The three libraries below weigh about 70 ms and 15 MB to load, and most sessions never open a
 * spreadsheet, so they are loaded on the first read, not when the SDK is imported.
 */
let XLSX: typeof XlsxTypes
let FormulaParser: typeof FormulaParserType
let formulajs: Record<string, unknown>

async function loadReader(): Promise<void> {
	if (XLSX) return
	XLSX = await import('@e965/xlsx')
}

async function loadFormulas(): Promise<void> {
	if (FormulaParser) return
	const [parser, library] = await Promise.all([
		import('fast-formula-parser'),
		import('@formulajs/formulajs'),
	])
	FormulaParser = (parser as unknown as { default: typeof FormulaParserType }).default
	formulajs = library as unknown as Record<string, unknown>
}

/**
 * One reader for every spreadsheet the product opens (Excel, OpenDocument, the old binary
 * format): the same cells whichever app wrote the file, with a value for a formula whose file
 * carries none. The sheet helper, the read tool and the Desktop viewer all read through this.
 *
 * Nothing in the file is executed: macros are never looked at, and the package is measured
 * before it is expanded, so a small file that unpacks to gigabytes is refused, not read.
 */

/** Largest number of entries a package may declare. */
const MAX_ENTRIES = 5_000
/** Largest single entry once expanded. */
const MAX_ENTRY_BYTES = 64 * 1024 * 1024
/** Largest total of everything expanded during one read. */
const MAX_TOTAL_BYTES = 160 * 1024 * 1024
/** Formulas worked out in one read; past this the rest stay as the file has them. */
const MAX_COMPUTED = 100_000

export type SpreadsheetValue = string | number | boolean | null

export interface SpreadsheetCell {
	/** 1-based row and column. */
	readonly row: number
	readonly column: number
	/** `B4`. */
	readonly address: string
	/** The value: a date comes as `2024-03-05`, an error as its text (`#DIV/0!`). */
	readonly value: SpreadsheetValue
	/** The value as the workbook's own number format shows it (`12,345.68`). */
	readonly text: string
	/** The formula without its leading `=`. */
	readonly formula?: string
	/** True when the file held no value for this formula and it was worked out here. */
	readonly computed?: boolean
	/** The error code when the cell holds an error. */
	readonly error?: string
	/** Number format code, when the cell has one besides General. */
	readonly format?: string
}

export interface SpreadsheetMerge {
	readonly from: { readonly row: number; readonly column: number }
	readonly to: { readonly row: number; readonly column: number }
}

export interface SpreadsheetSheet {
	readonly name: string
	/** Rows that hold anything, and the widest used column, over the whole sheet. */
	readonly rowCount: number
	readonly columnCount: number
	/** Non-empty cells, row by row, inside the row and column limits asked for. */
	readonly cells: readonly SpreadsheetCell[]
	readonly merges: readonly SpreadsheetMerge[]
	/** Column widths in characters, by 0-based column, where the file sets them. */
	readonly columnWidths: Readonly<Record<number, number>>
	readonly hidden: boolean
}

export interface Spreadsheet {
	readonly sheets: readonly SpreadsheetSheet[]
}

export interface ReadSpreadsheetOptions {
	/** Cells past this row (1-based count) are left out of `cells`. Default: all. */
	readonly maxRows?: number
	readonly maxColumns?: number
}

/** A file that cannot be read, said so a person can act on it. */
export class SpreadsheetError extends Error {}

/** Measure a zip by its directory alone; refuse what would expand past the caps. */
function checkPackage(bytes: Uint8Array): void {
	const zip = bytes[0] === 0x50 && bytes[1] === 0x4b
	const binary = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0
	if (!zip && !binary) {
		throw new SpreadsheetError(
			'The file is not an Excel or OpenDocument spreadsheet (it does not start like one).',
		)
	}
	if (!zip) return
	if (bytes.length < 22) throw new SpreadsheetError('The file is damaged: it ends too early.')
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	let end = -1
	for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i--) {
		if (view.getUint32(i, true) === 0x06054b50) {
			end = i
			break
		}
	}
	if (end < 0) throw new SpreadsheetError('The file is damaged: its package directory is missing.')
	const count = view.getUint16(end + 10, true)
	if (count > MAX_ENTRIES) {
		throw new SpreadsheetError(
			`The file holds ${count} parts, more than the ${MAX_ENTRIES} this reader opens.`,
		)
	}
	let at = view.getUint32(end + 16, true)
	let total = 0
	for (let i = 0; i < count; i++) {
		if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) {
			throw new SpreadsheetError('The file is damaged: its package directory is unreadable.')
		}
		const size = view.getUint32(at + 24, true)
		total += size
		if (size > MAX_ENTRY_BYTES || total > MAX_TOTAL_BYTES) {
			throw new SpreadsheetError(
				`The file unpacks to more than ${Math.round(MAX_TOTAL_BYTES / 1048576)} MB, which is too large to read safely.`,
			)
		}
		at +=
			46 +
			view.getUint16(at + 28, true) +
			view.getUint16(at + 30, true) +
			view.getUint16(at + 32, true)
	}
}

type RawCell = XlsxTypes.CellObject

function plainError(e: unknown): string {
	const message = e instanceof Error ? e.message : String(e)
	if (/password|encrypt/i.test(message)) {
		return 'The file is protected with a password, so it cannot be read.'
	}
	if (
		/unsupported file|not a spreadsheet|bad compressed|invalid|corrupt|end of|zip|CFB|file size/i.test(
			message,
		)
	) {
		return `The file is not a spreadsheet this reader understands, or it is damaged (${message}).`
	}
	return `The file could not be read as a spreadsheet: ${message}`
}

/**
 * A value shown in a number format. The format engine rejects a dot between date parts
 * (`dd.mm.yyyy`, common in Europe), so on failure the dots are written as literals and it is
 * tried again.
 */
function formatNumber(format: string, value: unknown): string {
	try {
		return XLSX.SSF.format(format, value)
	} catch {
		try {
			return XLSX.SSF.format(format.replace(/(?<!\\)\./g, '\\.'), value)
		} catch {
			return String(value)
		}
	}
}

function isoDate(d: Date): string {
	const iso = d.toISOString()
	return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 19).replace('T', ' ')
}

const ERROR_TEXT: Record<number, string> = {
	0: '#NULL!',
	7: '#DIV/0!',
	15: '#VALUE!',
	23: '#REF!',
	29: '#NAME?',
	36: '#NUM!',
	42: '#N/A',
	43: '#GETTING_DATA',
}

function flatten(value: unknown): unknown[] {
	if (Array.isArray(value)) return value.flatMap(flatten)
	return [value]
}

function unwrap(arg: unknown): unknown {
	if (arg && typeof arg === 'object' && !Array.isArray(arg) && 'value' in arg) {
		return (arg as { value: unknown }).value
	}
	return arg
}

/** XLOOKUP over one-dimensional lookup and result ranges, exact match only. */
function xlookup(...args: unknown[]): unknown {
	const [needle, lookup, result, missing] = args.map(unwrap)
	const keys = flatten(lookup)
	const values = flatten(result)
	const want = typeof needle === 'string' ? needle.toLowerCase() : needle
	const at = keys.findIndex((k) => (typeof k === 'string' ? k.toLowerCase() : k) === want)
	if (at >= 0) return values[at] ?? null
	return missing === undefined || missing === null ? { _error: '#N/A' } : missing
}

class Computer {
	private readonly cache = new Map<string, unknown>()
	private readonly busy = new Set<string>()
	private count = 0
	private readonly parser: FormulaParserType
	private readonly names = new Map<string, string>()

	constructor(private readonly book: XlsxTypes.WorkBook) {
		for (const name of book.Workbook?.Names ?? []) {
			if (name.Name && name.Ref) this.names.set(name.Name.toLowerCase(), name.Ref)
		}
		const base = new FormulaParser({ onCell: () => null, onRange: () => [[]] })
		const supported = new Set(base.supportedFunctions())
		const functions: Record<string, (...args: unknown[]) => unknown> = {}
		const library = formulajs
		for (const key of Object.keys(library)) {
			const fn = library[key]
			if (typeof fn !== 'function' || supported.has(key) || !/^[A-Z][A-Z0-9.]*$/.test(key)) continue
			functions[key] = (...args: unknown[]) => {
				const result = (fn as (...a: unknown[]) => unknown)(...args.map(unwrap))
				return result instanceof Error ? { _error: result.message } : result
			}
		}
		functions.XLOOKUP = xlookup
		// The number-format engine the reader already carries also gives TEXT its dotted dates.
		functions.TEXT = (...args: unknown[]) => {
			const [value, format] = args.map(unwrap)
			return formatNumber(String(format), value)
		}
		this.parser = new FormulaParser({
			functions,
			onCell: (ref) => this.valueAt(ref.sheet, ref.row, ref.col),
			onRange: (ref) => {
				const rows: unknown[][] = []
				for (let r = ref.from.row; r <= ref.to.row; r++) {
					const row: unknown[] = []
					for (let c = ref.from.col; c <= ref.to.col; c++) row.push(this.valueAt(ref.sheet, r, c))
					rows.push(row)
				}
				return rows
			},
			onVariable: (name) => this.named(name),
		})
	}

	private named(name: string): unknown {
		const ref = this.names.get(name.toLowerCase())
		if (!ref) return null
		const match =
			/^(?:'((?:[^']|'')+)'|([^!]+))!\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/i.exec(ref)
		if (!match) return null
		const sheet = (match[1] ?? match[2] ?? '').replace(/''/g, "'")
		const from = XLSX.utils.decode_cell(`${match[3]}${match[4]}`)
		const cell = { sheet, row: from.r + 1, col: from.c + 1 }
		if (!match[5]) return cell
		const to = XLSX.utils.decode_cell(`${match[5]}${match[6]}`)
		return { sheet, from: cell, to: { sheet, row: to.r + 1, col: to.c + 1 } }
	}

	private sheetNamed(name: string | undefined): XlsxTypes.WorkSheet | undefined {
		if (name === undefined) return undefined
		const lower = name.toLowerCase()
		const at = this.book.SheetNames.findIndex((n) => n.toLowerCase() === lower)
		const real = this.book.SheetNames[at]
		return real === undefined ? undefined : this.book.Sheets[real]
	}

	/** The value of a cell, worked out when the file left it out. */
	valueAt(sheet: string | undefined, row: number, col: number): unknown {
		const ws = this.sheetNamed(sheet)
		const cell = ws?.[XLSX.utils.encode_cell({ r: row - 1, c: col - 1 })] as RawCell | undefined
		if (!cell) return null
		return this.cellValue(`${sheet ?? ''}!${row}:${col}`, sheet, row, col, cell)
	}

	private cellValue(
		key: string,
		sheet: string | undefined,
		row: number,
		col: number,
		cell: RawCell,
	): unknown {
		if (cell.t === 'e') return { _error: ERROR_TEXT[Number(cell.v)] ?? String(cell.w ?? cell.v) }
		if (cell.t === 'd')
			return cell.v instanceof Date ? cell.v.getTime() / 86_400_000 + 25_569 : cell.v
		if (cell.t !== 'z' && cell.v !== undefined) return cell.v
		if (!cell.f) return null
		const result = this.compute(key, sheet, row, col, cell.f)
		return result
	}

	/** Work out one formula; the outcome is a value or `{ _error }`. */
	compute(
		key: string,
		sheet: string | undefined,
		row: number,
		col: number,
		formula: string,
	): unknown {
		if (this.cache.has(key)) return this.cache.get(key)
		if (this.busy.has(key)) return { _error: '#REF!' }
		if (this.count >= MAX_COMPUTED) return null
		this.count++
		this.busy.add(key)
		let out: unknown
		try {
			const text = formula.replace(/_xl(?:fn|ws|pm)\./gi, '')
			let result = this.parser.parse(text, { sheet, row, col })
			if (Array.isArray(result)) result = flatten(result)[0]
			out = normalise(result)
		} catch (e) {
			const code = (e as { error?: string }).error
			out = { _error: typeof code === 'string' ? code : '#NAME?' }
		}
		this.busy.delete(key)
		this.cache.set(key, out)
		return out
	}
}

function normalise(result: unknown): unknown {
	if (result === undefined || result === null) return 0
	if (result instanceof Error) return { _error: (result as { error?: string }).error ?? '#VALUE!' }
	if (typeof result === 'object' && '_error' in result) return result
	if (typeof result === 'object' && 'error' in result)
		return { _error: (result as { error: string }).error }
	if (result instanceof Date) return result.getTime() / 86_400_000 + 25_569
	return result
}

function toCell(
	computer: Pick<Computer, 'compute'>,
	sheetName: string,
	address: string,
	raw: RawCell,
	row: number,
	column: number,
): SpreadsheetCell | undefined {
	const formula = typeof raw.f === 'string' && raw.f !== '' ? raw.f : undefined
	const format = raw.z && raw.z !== 'General' ? String(raw.z) : undefined
	let value: SpreadsheetValue = null
	let text = raw.w ?? ''
	let computed = false
	let error: string | undefined
	if (raw.t === 'e') {
		error = ERROR_TEXT[Number(raw.v)] ?? String(raw.w ?? raw.v)
		value = error
		text = error
	} else if (raw.t === 'z' || raw.v === undefined) {
		if (!formula) return undefined
		const got = computer.compute(`${sheetName}!${row}:${column}`, sheetName, row, column, formula)
		computed = true
		if (got && typeof got === 'object' && '_error' in got) {
			error = String((got as { _error: unknown })._error)
			value = error
			text = error
		} else if (got === null || got === undefined) {
			value = null
		} else {
			value = got as SpreadsheetValue
			text = formatComputed(got, format)
		}
	} else if (raw.t === 'd' && raw.v instanceof Date) {
		value = isoDate(raw.v)
		text = raw.w ?? (format ? formatNumber(format, raw.v.getTime() / 86_400_000 + 25_569) : value)
	} else if (raw.t === 'b') {
		value = Boolean(raw.v)
		text = value ? 'TRUE' : 'FALSE'
	} else if (raw.t === 'n') {
		value = Number(raw.v)
		text = raw.w ?? String(value)
	} else {
		value = String(raw.v)
		text = raw.w ?? value
	}
	if (value === null && !formula) return undefined
	if (value === '' && !formula) return undefined
	return {
		row,
		column,
		address,
		value,
		text,
		...(formula ? { formula } : {}),
		...(computed ? { computed: true } : {}),
		...(error ? { error } : {}),
		...(format ? { format } : {}),
	}
}

function formatComputed(value: unknown, format: string | undefined): string {
	if (typeof value === 'number' && format) {
		return formatNumber(format, value)
	}
	if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
	return String(value)
}

/** Read a workbook from its bytes: `.xlsx`, `.xlsm`, `.xls`, `.ods` and the like. */
export async function readSpreadsheet(
	bytes: Uint8Array,
	options: ReadSpreadsheetOptions = {},
): Promise<Spreadsheet> {
	checkPackage(bytes)
	await loadReader()
	let book: XlsxTypes.WorkBook
	try {
		book = XLSX.read(bytes, {
			type: 'buffer',
			cellFormula: true,
			cellNF: true,
			cellText: true,
			cellDates: true,
			cellStyles: true,
			// Without this a formula the file holds no value for is dropped, and shows as an empty cell.
			sheetStubs: true,
		})
	} catch (e) {
		throw new SpreadsheetError(plainError(e))
	}
	if (book.SheetNames.length === 0) {
		throw new SpreadsheetError('The file has no sheets.')
	}
	// The formula engine is only loaded for a file that holds a formula without its value.
	const needsEngine = book.SheetNames.some((n) => {
		const ws = book.Sheets[n]
		return (
			ws !== undefined &&
			Object.keys(ws).some((k) => {
				if (k.startsWith('!')) return false
				const raw = ws[k] as RawCell
				return Boolean(raw.f) && (raw.t === 'z' || raw.v === undefined)
			})
		)
	})
	if (needsEngine) await loadFormulas()
	let engine: Computer | undefined
	const computer = {
		compute: (...args: Parameters<Computer['compute']>) => {
			engine ??= new Computer(book)
			return engine.compute(...args)
		},
	}
	const maxRows = options.maxRows ?? Number.POSITIVE_INFINITY
	const maxColumns = options.maxColumns ?? Number.POSITIVE_INFINITY
	const hiddenByName = new Map(
		(book.Workbook?.Sheets ?? []).map((s) => [s.name, Boolean(s.Hidden)] as const),
	)
	const sheets: SpreadsheetSheet[] = []
	for (const name of book.SheetNames) {
		const ws = book.Sheets[name]
		if (!ws) continue
		const cells: SpreadsheetCell[] = []
		const rowsSeen = new Set<number>()
		let widest = 0
		const keys = Object.keys(ws).filter((k) => !k.startsWith('!'))
		const located = keys
			.map((address) => ({ address, at: XLSX.utils.decode_cell(address) }))
			.sort((a, b) => a.at.r - b.at.r || a.at.c - b.at.c)
		for (const { address, at } of located) {
			const raw = ws[address] as RawCell
			const row = at.r + 1
			const column = at.c + 1
			if (row > maxRows || column > maxColumns) {
				// Beyond the window only the sheet's size is measured; nothing is worked out.
				if (raw.t !== 'z' || raw.f) {
					rowsSeen.add(row)
					widest = Math.max(widest, column)
				}
				continue
			}
			const cell = toCell(computer, name, address, raw, row, column)
			if (!cell) continue
			cells.push(cell)
			rowsSeen.add(row)
			widest = Math.max(widest, column)
		}
		const merges: SpreadsheetMerge[] = (ws['!merges'] ?? []).map((m) => ({
			from: { row: m.s.r + 1, column: m.s.c + 1 },
			to: { row: m.e.r + 1, column: m.e.c + 1 },
		}))
		const columnWidths: Record<number, number> = {}
		;(ws['!cols'] ?? []).forEach((c, i) => {
			if (c && typeof c.wch === 'number') columnWidths[i] = c.wch
		})
		sheets.push({
			name,
			rowCount: rowsSeen.size,
			columnCount: widest,
			cells,
			merges,
			columnWidths,
			hidden: hiddenByName.get(name) ?? false,
		})
	}
	return { sheets }
}
