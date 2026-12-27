/**
 * Works out the formulas a workbook holds no value for. A number that comes out of here is one a
 * spreadsheet application would show; where that cannot be told, the cell stays without a value.
 */

import type * as XlsxTypes from '@e965/xlsx'
import type FormulaParserType from 'fast-formula-parser'

import { ERROR_TEXT, NOT_WORKED_OUT } from './spreadsheet-cell-errors.js'
import { type Grid, SHEET_COLUMNS, SHEET_ROWS, sheetFunctions } from './spreadsheet-functions.js'
import {
	type FormulaErrorClass,
	type FormulaErrorValue,
	NotWorkedOut,
	compare,
	equal,
	isError,
	power,
	toNumber,
	toText,
} from './spreadsheet-values.js'

/** Formulas worked out in one read; past this the rest are left without a value. */
const MAX_COMPUTED = 100_000
/** Cells one range may be read as: what a whole column and the one beside it come to. */
const MAX_RANGE_CELLS = 2_500_000

export interface FormulaLibraries {
	readonly XLSX: typeof XlsxTypes
	readonly FormulaParser: typeof FormulaParserType
	readonly formulajs: Readonly<Record<string, unknown>>
	readonly format: (format: string, value: unknown) => string
}

/** One formula cell waiting to be worked out. */
interface Job {
	readonly key: string
	readonly sheet: string
	readonly row: number
	readonly col: number
	readonly cell: XlsxTypes.CellObject
	/** Its formula was tried and is waiting for the cells it named. */
	opened: boolean
}

/** Thrown out of the parser when a formula names a cell that has not been worked out yet. */
class Waiting extends Error {}

/** A reference as the parser passes it about. */
interface Reference {
	sheet: string
	row: number
	col: number
	from: { row: number; col: number }
	to: { row: number; col: number }
	/** The letters it was written as, when it was read as a column. */
	word: string
}

/**
 * A name's reference keeps its own sheet: a `Sheet!` written before the name is assigned over it
 * by the parser, which would move the name to the cells of another sheet.
 */
function pinned(target: string, ref: Partial<Reference>): Partial<Reference> {
	return Object.defineProperty(ref, 'sheet', {
		enumerable: true,
		get: () => target,
		set: (given: string) => {
			if (given.toLowerCase() !== target.toLowerCase()) throw new NotWorkedOut()
		},
	})
}

/** A side of an operator: one value, or the cells of a range. */
type Operand = { rows: unknown[][]; grid: Grid | undefined } | { value: unknown }

export class Computer {
	private readonly results = new Map<string, unknown>()
	/** Cells on the chain of formulas now waiting for one another. */
	private readonly open = new Set<string>()
	private wanted = new Map<string, Job>()
	private count = 0
	private arrayFormula = false
	private readonly grids = new WeakMap<object, Grid>()
	private readonly parser: FormulaParserType
	private readonly errors: FormulaErrorClass
	private extent: { row: number; column: number } | undefined
	private readonly spills = new Map<string, XlsxTypes.Range[]>()

	constructor(
		private readonly book: XlsxTypes.WorkBook,
		private readonly libraries: FormulaLibraries,
	) {
		const { FormulaParser, formulajs, format } = libraries
		this.errors = FormulaParser.FormulaError
		const parser = new FormulaParser({
			onCell: (ref) => {
				const value = this.valueAt(ref.sheet, ref.row, ref.col)
				if (this.wanted.size > 0) throw new Waiting()
				return value
			},
			onRange: (ref) => this.range(ref),
			onVariable: (name, sheet) => this.named(name, sheet),
		})
		// The parser never has two formulas at once: a cell it needs is worked out before it is
		// parsed again, not from inside this parse.
		parser.functions = sheetFunctions({
			errors: this.errors,
			grid: (value) => (typeof value === 'object' && value ? this.grids.get(value) : undefined),
			arrayFormula: () => this.arrayFormula,
			format,
			library: { ...parser.functions },
			formulajs,
		})
		this.operators(parser)
		this.references(parser)
		// The parser answers with the first cell of a range that is a formula's whole result.
		parser.checkFormulaResult = (result) =>
			typeof result === 'object' && result !== null && 'ref' in result
				? parser.retrieveRef(result)
				: result
		this.parser = parser
	}

	/** The value of a formula cell: a value, `{ _error }` or `NOT_WORKED_OUT`. */
	compute(sheet: string, row: number, col: number, cell: XlsxTypes.CellObject): unknown {
		const key = `${sheet.toLowerCase()}!${row}:${col}`
		const stack: Job[] = [{ key, sheet, row, col, cell, opened: false }]
		// A list of work instead of recursion: a chain of thousands of formulas is ordinary.
		for (let job = stack.at(-1); job; job = stack.at(-1)) {
			if (this.results.has(job.key)) {
				this.open.delete(job.key)
				stack.pop()
				continue
			}
			if (!job.opened) {
				if (this.count >= MAX_COMPUTED) {
					this.results.set(job.key, NOT_WORKED_OUT)
					continue
				}
				this.count++
				job.opened = true
				this.open.add(job.key)
			}
			this.wanted = new Map()
			const result = this.evaluate(job)
			if (this.wanted.size === 0) {
				this.results.set(job.key, result)
				continue
			}
			const needed = [...this.wanted.values()]
			const back = needed.find((w) => this.open.has(w.key))
			if (back) {
				this.circle(stack, back.key)
				continue
			}
			for (let i = needed.length - 1; i >= 0; i--) stack.push(needed[i] as Job)
		}
		const result = this.results.get(key)
		return isError(result) ? { _error: result.error } : result
	}

	/** Every formula from `key` to the end of the chain refers to itself. */
	private circle(stack: Job[], key: string): void {
		let from = stack.length - 1
		while (from > 0 && !(stack[from]?.key === key && stack[from]?.opened)) from--
		for (const job of stack.slice(from)) {
			if (job.opened) this.results.set(job.key, new this.errors('#REF!'))
		}
	}

	private evaluate(job: Job): unknown {
		this.arrayFormula = job.cell.F !== undefined
		try {
			const formula = String(job.cell.f).replace(/_xl(?:fn|ws|pm)\./gi, '')
			const position = { sheet: job.sheet, row: job.row, col: job.col }
			let result = this.parser.parse(formula, position, true)
			// An error value comes back without the parser saying that it could not read the rest.
			if (this.parser.parser.errors.length > 0) return NOT_WORKED_OUT
			if (Array.isArray(result)) {
				const grid = this.grids.get(result)
				const one = result.length === 1 && (result[0] as unknown[]).length === 1
				// A range or a list as the result of an ordinary formula has no single value.
				if (grid && !this.arrayFormula && (!one || grid.lifted)) return NOT_WORKED_OUT
				result = (result[0] as unknown[])[0]
			}
			return this.settled(result)
		} catch {
			return NOT_WORKED_OUT
		}
	}

	private settled(result: unknown): unknown {
		if (result === undefined || result === null) return 0
		if (isError(result)) {
			// The parser's own word for a formula it could not read.
			return result.error === '#ERROR!' ? NOT_WORKED_OUT : result
		}
		if (typeof result === 'number') {
			if (Number.isNaN(result)) return new this.errors('#VALUE!')
			return Number.isFinite(result) ? result + 0 : new this.errors('#NUM!')
		}
		if (result instanceof Date) return result.getTime() / 86_400_000 + 25_569
		return typeof result === 'string' || typeof result === 'boolean' ? result : NOT_WORKED_OUT
	}

	private range(ref: {
		sheet?: string
		from: { row: number; col: number }
		to: { row: number; col: number }
	}): unknown[][] {
		// A whole column or row is read to where the workbook's cells end: a million
		// empty ones never finished. One extent for all sheets keeps two such ranges
		// the same size.
		const last = ref.to.row < SHEET_ROWS && ref.to.col < SHEET_COLUMNS ? undefined : this.used()
		const lastRow = ref.to.row < SHEET_ROWS ? ref.to.row : Math.max(ref.from.row, last?.row ?? 1)
		const lastColumn =
			ref.to.col < SHEET_COLUMNS ? ref.to.col : Math.max(ref.from.col, last?.column ?? 1)
		if ((lastRow - ref.from.row + 1) * (lastColumn - ref.from.col + 1) > MAX_RANGE_CELLS) {
			throw new NotWorkedOut()
		}
		const rows: unknown[][] = []
		for (let r = ref.from.row; r <= lastRow; r++) {
			const row: unknown[] = []
			for (let c = ref.from.col; c <= lastColumn; c++) row.push(this.valueAt(ref.sheet, r, c))
			rows.push(row)
		}
		if (this.wanted.size > 0) throw new Waiting()
		const size = (row: number, column: number) =>
			(row - ref.from.row + 1) * (column - ref.from.col + 1)
		const unread = size(ref.to.row, ref.to.col) - size(lastRow, lastColumn)
		this.grids.set(rows, { unread, fill: null, lifted: false })
		return rows
	}

	/** The value of a cell. A formula not yet worked out is noted as wanted, and stands empty. */
	private valueAt(sheet: string | undefined, row: number, col: number): unknown {
		const name = this.sheetName(sheet)
		if (name === undefined) return new this.errors('#REF!')
		const cell = this.book.Sheets[name]?.[
			this.libraries.XLSX.utils.encode_cell({ r: row - 1, c: col - 1 })
		] as XlsxTypes.CellObject | undefined
		if (cell) {
			if (cell.t === 'e') {
				return new this.errors(ERROR_TEXT[Number(cell.v)] ?? String(cell.w ?? cell.v))
			}
			if (cell.t === 'd' && cell.v instanceof Date) return cell.v.getTime() / 86_400_000 + 25_569
			if (cell.t !== 'z' && cell.v !== undefined) return cell.v
		}
		if (!cell?.f) {
			// A cell an array formula fills, with no value stored for it, is not empty.
			if (this.spilled(name, row - 1, col - 1)) throw new NotWorkedOut()
			return null
		}
		const key = `${name.toLowerCase()}!${row}:${col}`
		if (!this.results.has(key)) {
			this.wanted.set(key, { key, sheet: name, row, col, cell, opened: false })
			return null
		}
		const result = this.results.get(key)
		if (result === NOT_WORKED_OUT) throw new NotWorkedOut()
		return result
	}

	private spilled(sheet: string, r: number, c: number): boolean {
		let ranges = this.spills.get(sheet)
		if (!ranges) {
			ranges = []
			for (const [address, raw] of Object.entries(this.book.Sheets[sheet] ?? {})) {
				if (address.startsWith('!')) continue
				const cell = raw as XlsxTypes.CellObject
				if (cell.f && cell.F?.includes(':') && (cell.t === 'z' || cell.v === undefined)) {
					ranges.push(this.libraries.XLSX.utils.decode_range(cell.F))
				}
			}
			this.spills.set(sheet, ranges)
		}
		return ranges.some(({ s, e }) => r >= s.r && r <= e.r && c >= s.c && c <= e.c)
	}

	/** Operators by Excel's rules: errors pass on, and a range is taken cell by cell. */
	private operators(parser: FormulaParserType): void {
		const errors = this.errors
		const operand = (given: unknown): Operand => {
			const value = parser.utils.extractRefValue(given).val
			if (Array.isArray(value)) {
				const grid = this.grids.get(value)
				const one = value.length === 1 && (value[0] as unknown[]).length === 1
				if (!one || (grid?.unread ?? 0) > 0) return { rows: value as unknown[][], grid }
				return { value: (value[0] as unknown[])[0] }
			}
			// A union of ranges has no value beside an operator.
			if (typeof value === 'object' && value !== null && !isError(value)) throw new NotWorkedOut()
			return { value }
		}
		const each = (left: Operand, right: Operand, of: (a: unknown, b: unknown) => unknown) => {
			if (!('rows' in left) && !('rows' in right)) return of(left.value, right.value)
			const rows = 'rows' in left ? left.rows : (right as { rows: unknown[][] }).rows
			const grids = [left, right].map((side) => ('rows' in side ? side.grid : undefined))
			if (
				'rows' in left &&
				'rows' in right &&
				(left.rows.length !== right.rows.length ||
					left.rows[0]?.length !== right.rows[0]?.length ||
					(grids[0]?.unread ?? 0) !== (grids[1]?.unread ?? 0))
			) {
				throw new NotWorkedOut()
			}
			const at = (side: Operand, r: number, c: number) =>
				'rows' in side ? side.rows[r]?.[c] : side.value
			const result = rows.map((row, r) => row.map((_, c) => of(at(left, r, c), at(right, r, c))))
			const cells = grids.find((grid) => grid !== undefined)
			// A list written into the formula needs no array formula; cells do.
			if (cells) {
				const past = (side: Operand) => ('rows' in side ? (side.grid?.fill ?? null) : side.value)
				this.grids.set(result, {
					unread: cells.unread,
					fill: cells.unread > 0 ? of(past(left), past(right)) : null,
					lifted: true,
				})
			}
			return result
		}
		const number = (value: unknown) => toNumber(value, errors)
		const passed = (a: unknown, b: unknown): FormulaErrorValue | undefined =>
			isError(a) ? a : isError(b) ? b : undefined

		const arithmetic = (infix: string) => (first: unknown, second: unknown) => {
			const a = number(first)
			if (isError(a)) return a
			const b = number(second)
			if (isError(b)) return b
			if (infix === '/' && b === 0) return new errors('#DIV/0!')
			if (infix === '^') return power(a, b, errors)
			const result = infix === '+' ? a + b : infix === '-' ? a - b : infix === '*' ? a * b : a / b
			if (!Number.isFinite(result)) return new errors('#NUM!')
			// What binary fractions leave of a difference that is nothing: 1.1-1-0.1. Past the
			// fifteenth digit only, or two 15-digit whole numbers one apart would be equal.
			const rest = (infix === '+' || infix === '-') && Math.abs(result) < Math.abs(a) * 1e-15
			return rest ? 0 : result
		}
		const comparison = (infix: string) => (a: unknown, b: unknown) => {
			const error = passed(a, b)
			if (error) return error
			if (infix === '=') return equal(a, b)
			if (infix === '<>') return !equal(a, b)
			const order = compare(a, b)
			if (infix === '<') return order < 0
			if (infix === '>') return order > 0
			return infix === '<=' ? order <= 0 : order >= 0
		}
		const join = (a: unknown, b: unknown) => passed(a, b) ?? toText(a) + toText(b)

		parser.utils.applyInfix = (first, infix, second) => {
			const of = infix === '&' ? join : /[<>=]/.test(infix) ? comparison(infix) : arithmetic(infix)
			return each(operand(first), operand(second), of)
		}
		parser.utils.applyPrefix = (prefixes, value) => {
			if (!prefixes.includes('-')) return value
			const negative = prefixes.filter((p) => p === '-').length % 2 === 1
			return each(operand(value), { value: null }, (a) => {
				const found = number(a)
				return isError(found) || !negative ? found : -found
			})
		}
		parser.utils.applyPostfix = (value) =>
			each(operand(value), { value: null }, (a) => {
				const found = number(a)
				return isError(found) ? found : found / 100
			})
	}

	/** Where the parser loses what a reference said, and then read another cell than the named. */
	private references(parser: FormulaParserType): void {
		// A word of one to three letters standing alone reads as a column, which gave `=Tax*2`
		// the value 0. It is a name, or nothing.
		const column = parser.utils.parseCol.bind(parser.utils)
		parser.utils.parseCol = (word) => ({ ref: { ...column(word).ref, word } })
		const retrieve = parser.retrieveRef.bind(parser)
		parser.retrieveRef = (given) => {
			const ref = (given as { ref?: Partial<Reference> } | null)?.ref
			if (!ref?.word || ref.row !== undefined || ref.from) return retrieve(given)
			const named = this.named(ref.word, parser.position?.sheet)
			if (named === null) return new this.errors('#NAME?')
			if (ref.sheet !== undefined) named.sheet = ref.sheet
			return retrieve({ ref: named })
		}
		// The two ends of `INDEX(Data!A:A,1):INDEX(Data!A:A,3)` kept no sheet once joined.
		const join = parser.utils.applyRange.bind(parser.utils)
		parser.utils.applyRange = (ends) => {
			const refs = ends.map((end) => (end as { ref?: Partial<Reference> } | null)?.ref)
			if (ends.some((end, i) => isError(end) || refs[i]?.from)) throw new NotWorkedOut()
			const sheets = new Set(refs.map((ref) => ref?.sheet?.toLowerCase()))
			if (sheets.size > 1) throw new NotWorkedOut()
			const joined = join(ends)
			const sheet = refs[0]?.sheet
			if (sheet !== undefined) joined.ref.sheet = sheet
			return joined
		}
	}

	private named(name: string, sheet: string | undefined): Partial<Reference> | null {
		const lower = name.toLowerCase()
		const scope = this.book.SheetNames.indexOf(sheet ?? '')
		const defined = (this.book.Workbook?.Names ?? []).filter((n) => n.Name?.toLowerCase() === lower)
		const ref = (
			defined.find((n) => n.Sheet === scope) ?? defined.find((n) => n.Sheet === undefined)
		)?.Ref
		if (ref === undefined) return null
		const match =
			/^(?:'((?:[^']|'')+)'|([^!]+))!\$?([A-Z]+)(?:\$?(\d+))?(?::\$?([A-Z]+)(?:\$?(\d+))?)?$/i.exec(
				ref,
			)
		const [, quoted, bare, column, row, toColumn, toRow] = match ?? []
		// A name for a constant or a formula, or for whole rows, is not followed.
		const wholeColumns = row === undefined && toColumn !== undefined && toRow === undefined
		if (!match || (row === undefined && !wholeColumns)) throw new NotWorkedOut()
		const { decode_col } = this.libraries.XLSX.utils
		const target = (quoted ?? bare ?? '').replace(/''/g, "'")
		const from = { row: Number(row ?? 1), col: decode_col(String(column)) + 1 }
		if (toColumn === undefined) return pinned(target, from)
		const to = { row: Number(toRow ?? SHEET_ROWS), col: decode_col(toColumn) + 1 }
		return pinned(target, { from, to })
	}

	/** The last row and column that hold a cell on any sheet. */
	private used(): { row: number; column: number } {
		if (this.extent) return this.extent
		let row = 1
		let column = 1
		for (const sheet of Object.values(this.book.Sheets)) {
			for (const key of Object.keys(sheet)) {
				if (key.startsWith('!')) continue
				const at = this.libraries.XLSX.utils.decode_cell(key)
				row = Math.max(row, at.r + 1)
				column = Math.max(column, at.c + 1)
			}
		}
		this.extent = { row, column }
		return this.extent
	}

	private sheetName(name: string | undefined): string | undefined {
		if (name === undefined) return undefined
		const lower = name.toLowerCase()
		return this.book.SheetNames.find((n) => n.toLowerCase() === lower)
	}
}
