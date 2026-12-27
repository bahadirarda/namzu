/**
 * The functions a formula without a stored value may use. A name that is not here is not worked
 * out: the parser's own list and the library beside it answer many of theirs with a wrong number
 * or wrong text, so each function is either written here or was checked before it was taken over.
 */

import {
	type FormulaErrorClass,
	NotWorkedOut,
	compare,
	criterion,
	equal,
	flatten,
	isError,
	numberInText,
	power,
	toNumber,
	toText,
	wildcard,
} from './spreadsheet-values.js'

/** The last row and column a sheet can have: where a whole column or row reference ends. */
export const SHEET_ROWS = 1_048_576
export const SHEET_COLUMNS = 16_384

/** What is known about an array beyond its items. */
export interface Grid {
	/** Empty cells of a whole column or row that lie past the workbook's last and were not read. */
	readonly unread: number
	/** What each of those stands for: `null` for a cell, else the operators' result over it. */
	readonly fill: unknown
	/** An operator over cells produced it: only an array formula or `SUMPRODUCT` may take it. */
	readonly lifted: boolean
}

/** An argument as the parser hands it over. */
interface Arg {
	value: unknown
	isArray?: boolean
	isRangeRef?: boolean
	isCellRef?: boolean
	omitted?: boolean
	/** Set instead of the two above for the functions that look at the reference itself. */
	ref?: unknown
}

interface Ref {
	sheet?: string
	row?: number
	col?: number
	from?: { row: number; col: number }
	to?: { row: number; col: number }
}

interface ParserContext {
	utils: { extractRefValue(value: unknown): { val: unknown } }
	retrieveRef(value: unknown): unknown
}

export type SheetFunction = (...args: unknown[]) => unknown

export interface FunctionSources {
	readonly errors: FormulaErrorClass
	grid(value: unknown): Grid | undefined
	/** Whether the formula being worked out is an array formula. */
	arrayFormula(): boolean
	/** A value in a number format. */
	format(format: string, value: unknown): string
	/** The parser's own functions. */
	readonly library: Readonly<Record<string, (...args: unknown[]) => unknown>>
	readonly formulajs: Readonly<Record<string, unknown>>
}

/** Functions that may take the result of an operator over cells in an array formula. */
const AGGREGATES = new Set(['SUM', 'PRODUCT', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'MEDIAN'])

export function sheetFunctions(sources: FunctionSources): Record<string, SheetFunction> {
	const { errors, library } = sources
	const fail = (code: string): never => {
		throw new errors(code)
	}

	const isUnion = (value: unknown): value is { data: unknown[] } =>
		typeof value === 'object' && value !== null && 'data' in value && 'refs' in value
	const isReference = (arg: Arg): boolean =>
		Boolean(arg.isRangeRef || arg.isCellRef || arg.isArray || arg.ref) ||
		Array.isArray(arg.value) ||
		isUnion(arg.value)
	const cells = (arg: Arg): unknown[] =>
		flatten(isUnion(arg.value) ? arg.value.data : arg.value).map((v) => v ?? null)
	/** One value, an error left as it is; more than one cell where one is asked for has no answer. */
	const single = (arg: Arg): unknown => {
		const value = arg.value
		if (isUnion(value)) throw new NotWorkedOut()
		if (!Array.isArray(value)) return value ?? null
		const only = value.length === 1 && (value[0] as unknown[]).length === 1
		if (!only || (sources.grid(value)?.unread ?? 0) > 0) throw new NotWorkedOut()
		return (value[0] as unknown[])[0] ?? null
	}
	const scalar = (arg: Arg): unknown => {
		const value = single(arg)
		if (isError(value)) throw value
		return value
	}
	const number = (arg: Arg): number => {
		const found = toNumber(scalar(arg), errors)
		if (isError(found)) throw found
		return found
	}
	const whole = (arg: Arg): number => Math.trunc(number(arg))
	const text = (arg: Arg): string => toText(scalar(arg))
	const truth = (value: unknown): boolean => {
		if (typeof value === 'boolean') return value
		if (typeof value === 'number') return value !== 0
		if (value === null) return false
		const upper = String(value).toUpperCase()
		if (upper !== 'TRUE' && upper !== 'FALSE') fail('#VALUE!')
		return upper === 'TRUE'
	}

	/** The numbers of the arguments: cells give their numbers only, a typed value is converted. */
	const numbers = (args: Arg[]): number[] => {
		const out: number[] = []
		for (const arg of args) {
			if (!isReference(arg)) {
				out.push(arg.omitted ? 0 : number(arg))
				continue
			}
			for (const value of cells(arg)) {
				if (isError(value)) throw value
				if (typeof value === 'number') out.push(value)
			}
		}
		return out
	}
	const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
	const lowest = (values: number[]) =>
		values.reduce((low, value) => Math.min(low, value), values[0] ?? 0)
	const highest = (values: number[]) =>
		values.reduce((high, value) => Math.max(high, value), values[0] ?? 0)
	const mean = (values: number[]) =>
		values.length === 0 ? fail('#DIV/0!') : sum(values) / values.length
	const ordered = (values: number[]) => [...values].sort((a, b) => a - b)
	const nth = (range: Arg, k: Arg, descending: boolean): number => {
		const values = ordered(numbers([range]))
		if (descending) values.reverse()
		const at = number(k)
		return values[Math.ceil(at) - 1] ?? fail('#NUM!')
	}
	const variance = (args: Arg[], sample: boolean): number => {
		const values = numbers(args)
		const count = values.length - (sample ? 1 : 0)
		if (count < 1) fail('#DIV/0!')
		const middle = mean(values)
		return sum(values.map((v) => (v - middle) ** 2)) / count
	}

	/** Round the size of a number at a decimal place, on the fifteen digits a sheet keeps. */
	const roundAt = (value: number, digits: number, round: (n: number) => number): number => {
		const factor = 10 ** Math.abs(digits)
		const scaled = digits >= 0 ? Math.abs(value) * factor : Math.abs(value) / factor
		const rounded = round(Number(scaled.toPrecision(15)))
		return Math.sign(value) * (digits >= 0 ? rounded / factor : rounded * factor)
	}

	const truths = (args: Arg[]): boolean[] => {
		const out: boolean[] = []
		for (const arg of args) {
			if (!isReference(arg)) {
				out.push(truth(scalar(arg)))
				continue
			}
			for (const value of cells(arg)) {
				if (isError(value)) throw value
				if (typeof value === 'boolean' || typeof value === 'number') out.push(Boolean(value))
			}
		}
		if (out.length === 0) fail('#VALUE!')
		return out
	}

	// ----- criteria ---------------------------------------------------------

	const rangeCells = (arg: Arg): unknown[] => (isReference(arg) ? cells(arg) : fail('#VALUE!'))
	const unread = (arg: Arg): number => sources.grid(arg.value)?.unread ?? 0
	/** A range's height and width. */
	const shape = (arg: Arg): string => {
		const rows = arg.value
		if (isUnion(rows)) return fail('#VALUE!')
		return Array.isArray(rows) ? `${rows.length}x${(rows[0] as unknown[]).length}` : '1x1'
	}
	/** Range and criterion pairs, as tests over the cells by their place in ranges shaped alike. */
	const tests = (args: Arg[], like: Arg): ((at: number) => boolean) => {
		const pairs: { values: unknown[]; meets: (value: unknown) => boolean }[] = []
		for (let i = 0; i < args.length; i += 2) {
			const range = args[i] as Arg
			const wanted = args[i + 1] ?? fail('#VALUE!')
			const values = rangeCells(range)
			if (shape(range) !== shape(like)) fail('#VALUE!')
			pairs.push({ values, meets: criterion(single(wanted as Arg)) })
		}
		return (at) => pairs.every(({ values, meets }) => meets(values[at]))
	}
	/** The numbers of `values` at the places every criterion meets. */
	const picked = (range: Arg, pairs: Arg[]): number[] => {
		const values = rangeCells(range)
		const meets = tests(pairs, range)
		const out: number[] = []
		for (let i = 0; i < values.length; i++) {
			if (!meets(i)) continue
			const value = values[i]
			if (isError(value)) throw value
			if (typeof value === 'number') out.push(value)
		}
		return out
	}
	/** `SUMIF` and `AVERAGEIF`, which take the parser's references: the values take the range's shape. */
	const conditional = (context: ParserContext, range: unknown, wanted: unknown, from: unknown) => {
		const read = (value: unknown) => context.utils.extractRefValue(value).val
		const rows = read(range)
		const keys = flatten(rows).map((v) => v ?? null)
		let values = keys
		if (from !== null && from !== undefined) {
			const to = (from as { ref?: Ref }).ref
			const shape = (range as { ref?: Ref }).ref
			if (!to || !shape) throw new NotWorkedOut()
			const start = to.from ?? { row: to.row as number, col: to.col as number }
			const height = shape.from && shape.to ? shape.to.row - shape.from.row : 0
			const width = shape.from && shape.to ? shape.to.col - shape.from.col : 0
			const end = {
				row: Math.min(SHEET_ROWS, start.row + height),
				col: Math.min(SHEET_COLUMNS, start.col + width),
			}
			values = flatten(context.retrieveRef({ ref: { sheet: to.sheet, from: start, to: end } })).map(
				(v) => v ?? null,
			)
		}
		// A list or a range of criteria gives one result for each, which is not done here.
		const meets = criterion(single({ value: read(wanted) }))
		const out: number[] = []
		for (let i = 0; i < keys.length; i++) {
			if (!meets(keys[i])) continue
			const value = values[i] ?? null
			if (isError(value)) throw value
			if (typeof value === 'number') out.push(value)
		}
		return out
	}

	// ----- lookups ----------------------------------------------------------

	const table = (arg: Arg): unknown[][] => {
		if (Array.isArray(arg.value)) return arg.value as unknown[][]
		return arg.isCellRef ? [[arg.value ?? null]] : fail('#VALUE!')
	}
	/** One row or one column as a list. */
	const vector = (arg: Arg): unknown[] => {
		const rows = table(arg)
		if (rows.length > 1 && (rows[0]?.length ?? 0) > 1) fail('#N/A')
		return flatten(rows)
	}
	const needle = (arg: Arg): unknown => scalar(arg) ?? fail('#N/A')
	const exact = (values: unknown[], wanted: unknown, patterns: boolean): number => {
		if (patterns && typeof wanted === 'string' && /[*?~]/.test(wanted)) {
			const pattern = wildcard(wanted)
			return values.findIndex((v) => typeof v === 'string' && pattern.matches(v))
		}
		return values.findIndex((v) => typeof v === typeof wanted && equal(v, wanted))
	}
	/**
	 * The last value not past the wanted one, in sorted cells. Unsorted, the answer depends on
	 * how the application searches, so there is none.
	 */
	const nearest = (values: unknown[], wanted: unknown, direction: 1 | -1): number => {
		let found = -1
		let previous: unknown
		for (let i = 0; i < values.length; i++) {
			const value = values[i]
			if (typeof value !== typeof wanted) continue
			if (previous !== undefined && compare(previous, value) * direction > 0) {
				throw new NotWorkedOut()
			}
			previous = value
			if (compare(value, wanted) * direction <= 0) found = i
		}
		return found
	}
	const found = (at: number): number => (at < 0 ? fail('#N/A') : at)
	const result = (value: unknown): unknown => {
		if (isError(value)) throw value
		return value ?? 0
	}
	const lookup = (rows: unknown[][], wanted: Arg, index: Arg, approximate?: Arg): unknown => {
		const column = whole(index)
		if (column < 1) fail('#VALUE!')
		if (column > (rows[0]?.length ?? 0)) fail('#REF!')
		const keys = rows.map((row) => row[0] ?? null)
		const near = approximate === undefined || (!approximate.omitted && truth(scalar(approximate)))
		const at = found(near ? nearest(keys, needle(wanted), 1) : exact(keys, needle(wanted), true))
		return result(rows[at]?.[column - 1])
	}
	const transposed = (rows: unknown[][]): unknown[][] =>
		(rows[0] ?? []).map((_, column) => rows.map((row) => row[column] ?? null))

	// ----- number formats -----------------------------------------------------

	/** `TEXT`: a value in a number format, where the format engine shows it as a spreadsheet does. */
	const inFormat = (value: unknown, format: string): string => {
		// Which number or date a text holds depends on the locale.
		if (typeof value === 'string' && /\d/.test(value)) throw new NotWorkedOut()
		// What is left of a format without its literal text, colours and elapsed times.
		const codes = format
			.replace(/"[^"]*"|\\.|[_*]./g, '')
			.replace(/\[(black|blue|cyan|green|magenta|red|white|yellow)\]/gi, '')
			.replace(/\[(h+|m+|s+)\]/gi, '$1')
			.replace(/general|am\/pm|a\/p|(?<=[0#?.])e(?=[+-])/gi, '')
		// A locale tag, a condition, or a letter of another language's date format.
		if (codes.includes('[') || /\p{L}/u.test(codes.replace(/[ymdhs]/gi, ''))) {
			throw new NotWorkedOut()
		}
		if (typeof value !== 'number') return sources.format(format, value)
		if (/[ymdhs]/i.test(codes)) {
			if (value < 0) fail('#VALUE!')
			return sources.format(format, value)
		}
		return sources.format(format, halved(value, format))
	}

	/**
	 * The number rounded as the format will show it: the format engine rounds the binary value,
	 * so 1.005 came out as `1.00` and -2.5 as `-2`.
	 */
	const halved = (value: number, format: string): number => {
		const sections = format.replace(/"[^"]*"|\\.|[_*].|\[[^\]]*\]/g, '').split(';')
		const section = sections[value > 0 ? 0 : value < 0 ? 1 : 2] ?? (sections[0] as string)
		// Zero, a fraction and a section without a digit have nothing to round.
		if (value === 0 || section.includes('/') || !/[0#?]/.test(section)) return value
		const decimals = /\.([0#?]*)/.exec(section)?.[1]?.length ?? 0
		let rounded: number
		if (/e[+-]/i.test(section)) {
			// With more than one digit before the point the exponent moves in steps.
			if (!/^[^0#?]*[0#?](\.|e)/i.test(section)) throw new NotWorkedOut()
			const exponent = Math.floor(Math.log10(Math.abs(value)))
			rounded = roundAt(value, decimals - exponent, Math.round)
		} else {
			const percents = section.split('%').length - 1
			const thousands = /[0#?](,+)(?![0#?,])/.exec(section)?.[1]?.length ?? 0
			const scale = 100 ** percents / 1000 ** thousands
			rounded = roundAt(value * scale, decimals, Math.round) / scale
		}
		// What rounds to nothing keeps its sign, as in `-0`.
		return rounded === 0 ? value : rounded
	}

	// ----- the list ---------------------------------------------------------

	/** Functions that deal with error values themselves. */
	const own: Record<string, (...args: Arg[]) => unknown> = {
		COUNT: (...args) =>
			args.reduce((count, arg) => {
				if (isReference(arg)) {
					return count + cells(arg).filter((v) => typeof v === 'number').length
				}
				const value = single(arg)
				const counts =
					typeof value === 'number' ||
					typeof value === 'boolean' ||
					(typeof value === 'string' && numberInText(value) !== undefined)
				return count + (counts ? 1 : 0)
			}, 0),
		COUNTA: (...args) =>
			args.reduce(
				(count, arg) =>
					count + (isReference(arg) ? cells(arg).filter((v) => v !== null).length : 1),
				0,
			),
		COUNTBLANK: (range) =>
			rangeCells(range).filter((v) => v === null || v === '').length + unread(range),
		COUNTIF: (range, wanted) => {
			const meets = criterion(single(wanted))
			const count = rangeCells(range).filter(meets).length
			return meets(null) ? count + unread(range) : count
		},
		COUNTIFS: (...args) => {
			const first = args[0] as Arg
			const length = rangeCells(first).length
			const meets = tests(args, first)
			let count = 0
			for (let i = 0; i < length; i++) if (meets(i)) count++
			const empty = args.every((arg, i) => i % 2 === 0 || criterion(single(arg))(null))
			return empty ? count + unread(first) : count
		},
		SUMIFS: (values, ...pairs) => sum(picked(values, pairs)),
		AVERAGEIFS: (values, ...pairs) => mean(picked(values, pairs)),
		MINIFS: (values, ...pairs) => lowest(picked(values, pairs)),
		MAXIFS: (values, ...pairs) => highest(picked(values, pairs)),
		VLOOKUP: (wanted, range, column, approximate) =>
			lookup(table(range), wanted, column, approximate),
		HLOOKUP: (wanted, range, row, approximate) =>
			lookup(transposed(table(range)), wanted, row, approximate),
		MATCH: (wanted, range, type) => {
			const values = vector(range)
			const kind = type === undefined ? 1 : type.omitted ? 0 : number(type)
			const at =
				kind === 0
					? exact(values, needle(wanted), true)
					: nearest(values, needle(wanted), kind > 0 ? 1 : -1)
			return found(at) + 1
		},
		LOOKUP: (wanted, range, answers) => {
			const values = vector(range)
			const from = answers === undefined ? values : vector(answers)
			if (from.length !== values.length) throw new NotWorkedOut()
			return result(from[found(nearest(values, needle(wanted), 1))])
		},
		XLOOKUP: (wanted, range, answers, missing, match, search) => {
			if (match !== undefined && !match.omitted && number(match) !== 0) throw new NotWorkedOut()
			if (search !== undefined && !search.omitted && number(search) !== 1) {
				throw new NotWorkedOut()
			}
			const values = vector(range)
			const from = vector(answers as Arg)
			if (from.length !== values.length) throw new NotWorkedOut()
			const at = exact(values, needle(wanted), false)
			if (at >= 0) return result(from[at])
			if (missing === undefined || missing.omitted) return fail('#N/A')
			return scalar(missing) ?? 0
		},
		IFERROR: (value, otherwise) => {
			const got = single(value)
			return isError(got) ? (scalar(otherwise) ?? 0) : (got ?? 0)
		},
		IFNA: (value, otherwise) => {
			const got = single(value)
			return isError(got) && got.error === '#N/A' ? (scalar(otherwise) ?? 0) : (got ?? 0)
		},
		IFS: (...args) => {
			for (let i = 0; i + 1 < args.length; i += 2) {
				if (truth(scalar(args[i] as Arg))) return scalar(args[i + 1] as Arg) ?? 0
			}
			return fail('#N/A')
		},
		ISBLANK: (value) => isReference(value) && single(value) === null,
		ISNUMBER: (value) => typeof single(value) === 'number',
		ISTEXT: (value) => typeof single(value) === 'string',
		ISNONTEXT: (value) => typeof single(value) !== 'string',
		ISLOGICAL: (value) => typeof single(value) === 'boolean',
		ISERROR: (value) => isError(single(value)),
		ISERR: (value) => {
			const got = single(value)
			return isError(got) && got.error !== '#N/A'
		},
		ISNA: (value) => {
			const got = single(value)
			return isError(got) && got.error === '#N/A'
		},
	}

	/** Functions an error among the arguments passes straight through. */
	const plain: Record<string, (...args: Arg[]) => unknown> = {
		SUM: (...args) => sum(numbers(args)),
		SUMSQ: (...args) => sum(numbers(args).map((v) => v * v)),
		PRODUCT: (...args) => {
			const values = numbers(args)
			return values.length === 0 ? 0 : values.reduce((total, value) => total * value, 1)
		},
		SUMPRODUCT: (...args) => {
			const arrays = args.map((arg) =>
				Array.isArray(arg.value) ? (arg.value as unknown[][]) : [[single(arg)]],
			)
			const shape = (rows: unknown[][]) => `${rows.length}x${rows[0]?.length}`
			const first = arrays[0] as unknown[][]
			if (arrays.some((rows) => shape(rows) !== shape(first))) fail('#VALUE!')
			// The empty cells past the last used one must add nothing.
			const grids = arrays.map((rows) => sources.grid(rows))
			if (
				grids.some((g) => (g?.unread ?? 0) > 0) &&
				grids.reduce((all, g) => all * (typeof g?.fill === 'number' ? g.fill : 0), 1) !== 0
			) {
				throw new NotWorkedOut()
			}
			const flat = arrays.map((rows) => flatten(rows))
			let total = 0
			for (let i = 0; i < (flat[0]?.length ?? 0); i++) {
				let product = 1
				for (const values of flat) {
					const value = values[i]
					if (isError(value)) throw value
					product *= typeof value === 'number' ? value : 0
				}
				total += product
			}
			// The cells past the last used one hold an error there, a division by nothing say.
			if (grids.some((g) => (g?.unread ?? 0) > 0 && isError(g?.fill))) throw new NotWorkedOut()
			return total
		},
		AVERAGE: (...args) => mean(numbers(args)),
		MIN: (...args) => lowest(numbers(args)),
		MAX: (...args) => highest(numbers(args)),
		MEDIAN: (...args) => {
			const values = ordered(numbers(args))
			if (values.length === 0) fail('#NUM!')
			const half = Math.floor(values.length / 2)
			const upper = values[half] as number
			return values.length % 2 === 1 ? upper : ((values[half - 1] as number) + upper) / 2
		},
		SMALL: (range, k) => nth(range, k, false),
		LARGE: (range, k) => nth(range, k, true),
		RANK: (value, range, order) => {
			const wanted = number(value)
			const values = numbers([range])
			if (!values.includes(wanted)) fail('#N/A')
			const ascending = order !== undefined && number(order) !== 0
			return 1 + values.filter((v) => (ascending ? v < wanted : v > wanted)).length
		},
		VAR: (...args) => variance(args, true),
		VARP: (...args) => variance(args, false),
		STDEV: (...args) => Math.sqrt(variance(args, true)),
		STDEVP: (...args) => Math.sqrt(variance(args, false)),
		AND: (...args) => truths(args).every(Boolean),
		OR: (...args) => truths(args).some(Boolean),
		XOR: (...args) => truths(args).filter(Boolean).length % 2 === 1,
		NOT: (value) => !truth(scalar(value)),
		TRUE: () => true,
		FALSE: () => false,
		NA: () => fail('#N/A'),
		N: (value) => {
			const got = scalar(value)
			return typeof got === 'number' ? got : got === true ? 1 : 0
		},
		T: (value) => {
			const got = scalar(value)
			return typeof got === 'string' ? got : ''
		},
		ISEVEN: (value) => whole(value) % 2 === 0,
		ISODD: (value) => whole(value) % 2 !== 0,
		ROUND: (value, digits) => roundAt(number(value), whole(digits), Math.round),
		ROUNDUP: (value, digits) => roundAt(number(value), whole(digits), Math.ceil),
		ROUNDDOWN: (value, digits) => roundAt(number(value), whole(digits), Math.floor),
		TRUNC: (value, digits) =>
			roundAt(number(value), digits === undefined ? 0 : whole(digits), Math.floor),
		INT: (value) => Math.floor(Number(number(value).toPrecision(15))),
		MOD: (value, divisor) => {
			const a = number(value)
			const b = number(divisor)
			if (b === 0) fail('#DIV/0!')
			// Exact for whole numbers, where half of a 15-digit one rounds to the next.
			if (Number.isSafeInteger(a) && Number.isSafeInteger(b)) return (((a % b) + b) % b) + 0
			const left = a - b * Math.floor(Number((a / b).toPrecision(15)))
			return Math.abs(left) < Math.abs(b) * 1e-12 ? 0 : Number(left.toPrecision(15))
		},
		NPV: (rate, ...args) => {
			const r = number(rate)
			return numbers(args).reduce((total, value, i) => total + value / (1 + r) ** (i + 1), 0)
		},
		TEXT: (value, format) => inFormat(scalar(value) ?? 0, text(format)),
		VALUE: (value) => {
			const got = scalar(value)
			// An empty cell is 0 to one application and an error to another.
			if (got === null) throw new NotWorkedOut()
			if (typeof got === 'number') return got
			if (typeof got === 'boolean') return fail('#VALUE!')
			return numberInText(toText(got)) ?? fail('#VALUE!')
		},
		UPPER: (value) => text(value).toUpperCase(),
		TRIM: (value) => text(value).replace(/ +/g, ' ').replace(/^ | $/g, ''),
		SUBSTITUTE: (value, from, to, which) => {
			const all = text(value)
			const old = text(from)
			if (old === '') return all
			const parts = all.split(old)
			if (which === undefined) return parts.join(text(to))
			const at = whole(which)
			if (at < 1) fail('#VALUE!')
			if (at >= parts.length) return all
			return `${parts.slice(0, at).join(old)}${text(to)}${parts.slice(at).join(old)}`
		},
		SEARCH: (what, within, start) => {
			const all = text(within)
			const from = start === undefined ? 1 : whole(start)
			if (from < 1 || from > all.length) fail('#VALUE!')
			const at = wildcard(text(what)).search(all, from - 1)
			return at < 0 ? fail('#VALUE!') : at + 1
		},
		CONCATENATE: (...args) => args.map(text).join(''),
		CONCAT: (...args) =>
			args
				.flatMap((arg) => (isReference(arg) ? cells(arg) : [scalar(arg)]))
				.map((v) => {
					if (isError(v)) throw v
					return toText(v)
				})
				.join(''),
		TEXTJOIN: (between, skipEmpty, ...args) => {
			const skip = truth(scalar(skipEmpty))
			const parts = args
				.flatMap((arg) => (isReference(arg) ? cells(arg) : [scalar(arg)]))
				.map((v) => {
					if (isError(v)) throw v
					return toText(v)
				})
			return parts.filter((part) => !skip || part !== '').join(text(between))
		},
	}

	for (const [name, other] of [
		['VAR.S', 'VAR'],
		['VAR.P', 'VARP'],
		['STDEV.S', 'STDEV'],
		['STDEV.P', 'STDEVP'],
		['RANK.EQ', 'RANK'],
	] as const) {
		plain[name] = plain[other] as (...args: Arg[]) => unknown
	}

	for (const name of ['PMT', 'FV', 'PV', 'IRR']) {
		const fn = sources.formulajs[name] as (...args: unknown[]) => unknown
		plain[name] = (...args) => {
			const given =
				name === 'IRR'
					? [numbers(args.slice(0, 1)), ...args.slice(1).map(number)]
					: args.map(number)
			const got = fn(...given)
			if (typeof got !== 'number') throw new NotWorkedOut()
			return got
		}
	}

	/**
	 * The parser's own function, given one value for each argument. Where an argument stands for
	 * text, a number is given as the fifteen digits a sheet shows, not as its binary value.
	 */
	const taken = (name: string, empty: (arg: Arg) => unknown, texts: number[] = []) => {
		plain[name] = (...args) =>
			library[name]?.(
				...args.map((arg, i) => {
					const given = scalar(arg) ?? empty(arg)
					const value = texts.includes(i) && typeof given !== 'string' ? toText(given) : given
					return { ...arg, value, isArray: false, isRangeRef: false }
				}),
			)
	}
	for (const name of ['ABS', 'SIGN', 'SQRT', 'EXP', 'LN', 'LOG', 'LOG10']) {
		taken(name, () => 0)
	}
	for (const name of ['PI', 'TODAY', 'NOW', 'DATE']) taken(name, () => 0)
	for (const name of ['LEFT', 'RIGHT', 'MID', 'LEN']) taken(name, () => '', [0])
	taken('REPLACE', () => '', [0, 3])
	taken('FIND', () => '', [0, 1])
	plain.POWER = (base, exponent) => {
		const got = power(number(base), number(exponent), errors)
		if (isError(got)) throw got
		return got
	}
	// Each of the three may pass its own unit: 25 hours are one in the morning.
	plain.TIME = (hours, minutes, seconds) => {
		const parts = [whole(hours), whole(minutes), whole(seconds)] as const
		const total = parts[0] * 3600 + parts[1] * 60 + parts[2]
		if (total < 0 || parts.some((part) => Math.abs(part) > 32_767)) fail('#NUM!')
		return (total % 86_400) / 86_400
	}
	plain.EXACT = (first, second) => text(first) === text(second)
	plain.REPT = (value, times) => {
		const all = text(value)
		const count = whole(times)
		if (count < 0 || all.length * count > 32_767) fail('#VALUE!')
		return all.repeat(count)
	}
	plain.LOWER = (value) => {
		const all = text(value)
		// The dotted capital has no one-letter lower case outside a Turkish locale.
		if (all.includes('\u0130')) throw new NotWorkedOut()
		return all.toLowerCase()
	}
	plain.PROPER = (value) => {
		const all = text(value)
		// Past plain letters, which capital an `I` or an `i` has depends on the locale.
		if (/\P{ASCII}/u.test(all)) throw new NotWorkedOut()
		return all.toLowerCase().replace(/(?<![a-z])[a-z]/g, (letter) => letter.toUpperCase())
	}
	// Past 127, which letter a number stands for depends on the computer's code page.
	plain.CHAR = (value) => {
		const code = whole(value)
		if (code < 1 || code > 255) fail('#VALUE!')
		if (code > 127) throw new NotWorkedOut()
		return String.fromCharCode(code)
	}
	plain.CODE = (value) => {
		const code = text(value).charCodeAt(0)
		if (Number.isNaN(code)) fail('#VALUE!')
		if (code > 127) throw new NotWorkedOut()
		return code
	}
	// An empty cell is no date.
	const noDate = () => {
		throw new NotWorkedOut()
	}
	/** Text is a date only when every locale reads it alike: `2024-03-05`, a time after it or not. */
	const oneReading = (value: unknown) => {
		if (typeof value !== 'string') return
		const match = /^\s*(\d{4})-(\d\d)-(\d\d)( \d{1,2}:\d\d(:\d\d(\.\d+)?)?)?\s*$/.exec(value)
		const [year, month, day] = [Number(match?.[1]), Number(match?.[2]), Number(match?.[3])]
		const date = new Date(Date.UTC(year, month - 1, day))
		const real = date.getUTCMonth() === month - 1 && date.getUTCDate() === day
		if (!match || !real || year <= 1900) throw new NotWorkedOut()
	}
	/** The parser's own date function; its first `dates` arguments are dates. */
	const dated = (name: string, dates: number) => {
		taken(name, noDate)
		const read = plain[name] as (...args: Arg[]) => unknown
		plain[name] = (...args) => {
			for (const arg of args.slice(0, dates)) oneReading(scalar(arg))
			return read(...args)
		}
	}
	dated('DATEVALUE', 1)
	for (const name of ['DAYS', 'DATEDIF', 'YEARFRAC']) dated(name, 2)
	for (const name of ['HOUR', 'MINUTE', 'SECOND']) taken(name, () => 0)
	// The first sixty days are numbered differently by the parser.
	for (const name of ['YEAR', 'MONTH', 'DAY']) {
		dated(name, 1)
		const read = plain[name] as (...args: Arg[]) => unknown
		plain[name] = (first, ...rest) => {
			const value = scalar(first)
			if (typeof value === 'number' && value < 61) throw new NotWorkedOut()
			return read(first, ...rest)
		}
	}

	// ----- calendar and steps, where the parser's own were wrong --------------

	const dayOf = (arg: Arg): number => {
		const serial = Math.floor(number(arg))
		if (serial < 61) throw new NotWorkedOut()
		return serial
	}
	const dateOf = (serial: number) => new Date((serial - 25_569) * 86_400_000)
	const serialOf = (year: number, month: number, day: number) =>
		Date.UTC(year, month, day) / 86_400_000 + 25_569
	/** 0 is Sunday. */
	const weekday = (serial: number) => dateOf(serial).getUTCDay()
	/** The day of the week a numbered kind of week starts on. */
	const weekStart = (kind: number): number =>
		kind === 1 ? 0 : kind === 2 ? 1 : kind >= 11 && kind <= 17 ? (kind - 10) % 7 : fail('#NUM!')
	const isoWeek = (serial: number): number => {
		const thursday = serial + 3 - ((weekday(serial) + 6) % 7)
		const year = dateOf(thursday).getUTCFullYear()
		return Math.floor((thursday - serialOf(year, 0, 1)) / 7) + 1
	}
	/** The same day some months on, held to the end of a shorter month. */
	const shifted = (serial: number, months: number, toEnd: boolean): number => {
		const date = dateOf(serial)
		const year = date.getUTCFullYear()
		const month = date.getUTCMonth() + months
		const last = dateOf(serialOf(year, month + 1, 0)).getUTCDate()
		return serialOf(year, month, toEnd ? last : Math.min(date.getUTCDate(), last))
	}
	const workdays = (holidays: Arg | undefined) => {
		const off = new Set(holidays ? numbers([holidays]).map(Math.floor) : [])
		return (serial: number) => weekday(serial) % 6 !== 0 && !off.has(serial)
	}

	plain.EDATE = (start, months) => shifted(dayOf(start), whole(months), false)
	plain.EOMONTH = (start, months) => shifted(dayOf(start), whole(months), true)
	plain.WEEKDAY = (date, kind) => {
		const day = weekday(dayOf(date))
		const which = kind === undefined ? 1 : whole(kind)
		if (which === 3) return (day + 6) % 7
		return ((day - weekStart(which) + 7) % 7) + 1
	}
	plain.ISOWEEKNUM = (date) => isoWeek(dayOf(date))
	plain.WEEKNUM = (date, kind) => {
		const serial = dayOf(date)
		const which = kind === undefined ? 1 : whole(kind)
		if (which === 21) return isoWeek(serial)
		const first = serialOf(dateOf(serial).getUTCFullYear(), 0, 1)
		const before = (weekday(first) - weekStart(which) + 7) % 7
		return Math.floor((serial - first + before) / 7) + 1
	}
	plain.NETWORKDAYS = (start, end, holidays) => {
		const from = dayOf(start)
		const to = dayOf(end)
		if (Math.abs(to - from) > 400_000) throw new NotWorkedOut()
		const open = workdays(holidays)
		let count = 0
		for (let day = Math.min(from, to); day <= Math.max(from, to); day++) if (open(day)) count++
		return from <= to ? count : -count
	}
	plain.WORKDAY = (start, days, holidays) => {
		let serial = dayOf(start)
		let left = whole(days)
		if (Math.abs(left) > 100_000) throw new NotWorkedOut()
		const step = Math.sign(left)
		const open = workdays(holidays)
		while (left !== 0) {
			serial += step
			if (serial < 61) throw new NotWorkedOut()
			if (open(serial)) left -= step
		}
		return serial
	}

	/** A multiple of `step` next to `value`, on the fifteen digits a sheet keeps. */
	const multiple = (value: number, step: number, round: (n: number) => number): number => {
		if (value > 0 && step < 0) fail('#NUM!')
		const times = round(Number((value / step).toPrecision(15)))
		return Number((times * step).toPrecision(15))
	}
	plain.CEILING = (value, step) => {
		const by = number(step)
		return by === 0 ? 0 : multiple(number(value), by, Math.ceil)
	}
	plain.FLOOR = (value, step) => {
		const by = number(step)
		if (by === 0) fail('#DIV/0!')
		return multiple(number(value), by, Math.floor)
	}

	/** An operator's result over cells goes only where an application would take it as an array. */
	const admit = (name: string, args: Arg[]) => {
		for (const arg of args) {
			const grid = sources.grid(arg.value)
			if (!grid?.lifted || name === 'SUMPRODUCT') continue
			if (!sources.arrayFormula() || !AGGREGATES.has(name)) throw new NotWorkedOut()
			if (grid.unread === 0) continue
			const adds = typeof grid.fill === 'number' && grid.fill !== 0
			if (name !== 'SUM' || adds || isError(grid.fill)) {
				throw new NotWorkedOut()
			}
		}
	}

	// Each takes the arguments in the parser's own shape, whatever it declares.
	const out: Record<string, unknown> = {}
	for (const [name, fn] of Object.entries(own)) {
		out[name] = (...args: Arg[]) => {
			admit(name, args)
			return fn(...args)
		}
	}
	for (const [name, fn] of Object.entries(plain)) {
		out[name] = (...args: Arg[]) => {
			admit(name, args)
			for (const arg of args) {
				if (isError(arg.value)) throw arg.value
			}
			return fn(...args)
		}
	}

	// The functions the parser hands itself and its references to, unread.
	for (const [name, axis] of [
		['ROW', 'row'],
		['ROWS', undefined],
		['COLUMN', 'col'],
		['COLUMNS', undefined],
	] as const) {
		out[name] = (context: ParserContext, given: unknown) => {
			// The size of an operator's result over cells or of a list is not told here.
			if (Array.isArray(given)) throw new NotWorkedOut()
			const ref = (given as { ref?: Ref & { word?: string } } | null | undefined)?.ref
			// A name of up to three letters reads as a column.
			if (ref?.word && ref.row === undefined && !ref.from) throw new NotWorkedOut()
			// `ROW` over several rows is one number for each; the parser gave the first alone.
			if (axis && ref?.from && ref.from[axis] !== ref.to?.[axis]) throw new NotWorkedOut()
			return given === undefined ? library[name]?.(context) : library[name]?.(context, given)
		}
	}
	out.CHOOSE = (_context: ParserContext, index: Arg, ...values: Arg[]) => {
		const at = whole(index)
		const chosen = values[at - 1] ?? fail('#VALUE!')
		return scalar(chosen) ?? 0
	}
	out.IF = (context: ParserContext, test: unknown, yes: unknown, no: unknown) => {
		const read = (value: unknown) => context.utils.extractRefValue(value).val
		const condition = scalar({ value: test === null ? null : read(test) })
		const chosen = truth(condition) ? yes : no === undefined ? false : no
		return chosen ?? 0
	}
	out.SUMIF = (context: ParserContext, range: unknown, wanted: unknown, values: unknown) =>
		sum(conditional(context, range, wanted, values))
	out.AVERAGEIF = (context: ParserContext, range: unknown, wanted: unknown, values: unknown) =>
		mean(conditional(context, range, wanted, values))
	out.INDEX = (
		context: ParserContext,
		source: unknown,
		row: unknown,
		column: unknown,
		area: unknown,
	) => {
		const read = (value: unknown): number =>
			value === null ? 0 : Math.trunc(number({ value: context.utils.extractRefValue(value).val }))
		if (area !== undefined && read(area) !== 1) throw new NotWorkedOut()
		if (isError(source)) throw source
		const ref = (source as { ref?: Ref }).ref
		const array = Array.isArray(source) ? (source as unknown[][]) : undefined
		if (!ref && !array) throw new NotWorkedOut()
		if (array) admit('INDEX', [{ value: array }])
		const from = ref?.from ?? { row: ref?.row ?? 1, col: ref?.col ?? 1 }
		const to = ref?.to ?? from
		const height = array ? array.length : to.row - from.row + 1
		const width = array ? (array[0]?.length ?? 0) : to.col - from.col + 1
		let r = read(row)
		let c = column === undefined ? 1 : read(column)
		if (column === undefined && height === 1 && width > 1) {
			c = r
			r = 1
		} else if (column === undefined && width > 1) {
			throw new NotWorkedOut()
		}
		if (r < 0 || c < 0) fail('#VALUE!')
		if (r > height || c > width) fail('#REF!')
		if (array) {
			const rows = r === 0 ? array : [array[r - 1] as unknown[]]
			const part = c === 0 ? rows : rows.map((line) => [line[c - 1]])
			return part.length === 1 && part[0]?.length === 1 ? result(part[0][0]) : part
		}
		const first = {
			row: r === 0 ? from.row : from.row + r - 1,
			col: c === 0 ? from.col : from.col + c - 1,
		}
		const last = {
			row: r === 0 ? to.row : first.row,
			col: c === 0 ? to.col : first.col,
		}
		const sheet = ref?.sheet
		if (first.row === last.row && first.col === last.col) return { ref: { sheet, ...first } }
		return { ref: { sheet, from: first, to: last } }
	}

	return out as Record<string, SheetFunction>
}
