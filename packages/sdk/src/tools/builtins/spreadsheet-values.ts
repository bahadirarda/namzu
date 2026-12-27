/**
 * What the values in a formula mean, by Excel's rules: an empty cell, text that holds a number,
 * an error, and how two of them compare. Where Excel's answer depends on something this reader
 * does not have (the locale a number or date is typed in), it says so and gives no value.
 */

/** Thrown when a formula cannot be worked out here: its cell is left without a value. */
export class NotWorkedOut extends Error {}

/** The error values of the formula parser; one shared instance for each code. */
export interface FormulaErrorValue extends Error {
	readonly error: string
}
export type FormulaErrorClass = new (code: string) => FormulaErrorValue

/** An empty cell is `null`. */
export type Scalar = number | string | boolean | null | FormulaErrorValue

export function isError(value: unknown): value is FormulaErrorValue {
	return value instanceof Error
}

export function flatten(value: unknown): unknown[] {
	if (!Array.isArray(value)) return [value]
	const out: unknown[] = []
	for (const item of value) {
		if (Array.isArray(item)) for (const inner of flatten(item)) out.push(inner)
		else out.push(item)
	}
	return out
}

const NUMERIC = /^\s*[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?\s*%?\s*$/

/** `1.234,5`, `$5`, `05.03.2024`, `12:30`: a number or a date in some locale and not in another. */
const LOCAL_NUMBER = /^\s*[-+(]?\s*\p{Sc}?\s*\d[\d.,/:\s'-]*\)?\s*[%\p{Sc}]?\s*$/u

function plainNumber(text: string): number {
	const trimmed = text.trim()
	return trimmed.endsWith('%') ? Number(trimmed.slice(0, -1)) / 100 : Number(trimmed)
}

/** The number in a text used in arithmetic, or `undefined` when there is none. */
export function numberInText(text: string): number | undefined {
	if (NUMERIC.test(text)) return plainNumber(text)
	// Anything else with a digit may be read as a number or a date by a spreadsheet.
	if (/\d/.test(text)) throw new NotWorkedOut()
	return undefined
}

/** The number a criterion's operand holds; `Q1` and other names with digits are text. */
function operandNumber(text: string): number | undefined {
	if (NUMERIC.test(text)) return plainNumber(text)
	if (LOCAL_NUMBER.test(text)) throw new NotWorkedOut()
	return undefined
}

/** A value used in arithmetic: an empty cell is 0, an error stays itself. */
export function toNumber(value: unknown, errors: FormulaErrorClass): number | FormulaErrorValue {
	if (isError(value)) return value
	if (typeof value === 'number') return value
	if (value === null || value === undefined) return 0
	if (typeof value === 'boolean') return value ? 1 : 0
	const found = numberInText(String(value))
	return found === undefined ? new errors('#VALUE!') : found
}

/** `base ^ exponent`, with the errors a spreadsheet gives at zero. */
export function power(
	base: number,
	exponent: number,
	errors: FormulaErrorClass,
): number | FormulaErrorValue {
	if (base === 0 && exponent <= 0) return new errors(exponent === 0 ? '#NUM!' : '#DIV/0!')
	const result = base ** exponent
	return Number.isFinite(result) ? result : new errors('#NUM!')
}

/** A number as Excel writes it into text: fifteen significant digits. */
export function shown(value: number): string {
	const text = String(Number(value.toPrecision(15)))
	// Very large and very small numbers are written another way there.
	if (text.includes('e')) throw new NotWorkedOut()
	return text
}

export function toText(value: unknown): string {
	if (value === null || value === undefined) return ''
	if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
	if (typeof value === 'number') return shown(value)
	return String(value)
}

/**
 * Text as it is compared without regard to case. Lower case, so that `i` and the dotless `ı`
 * stay two letters and `_` sorts before the letters; one character in, one character out.
 */
function fold(text: string): string {
	const lower = text.toLowerCase()
	if (lower.length === text.length) return lower
	return Array.from(text, (char) => {
		const one = char.toLowerCase()
		return one.length === char.length ? one : char
	}).join('')
}

/** Where a character sorts: space, punctuation, digits, letters. Anything else has no place. */
function sortGroup(char: string): number | undefined {
	if (char === ' ') return 0
	if (/[0-9]/.test(char)) return 2
	if (/[a-z]/.test(char)) return 3
	return /[!"#$%&()*+,./:;<=>?@[\\\]^_`{|}~]/.test(char) ? 1 : undefined
}

/**
 * Order of two folded texts. Where the first difference is an accented letter, a hyphen, an
 * apostrophe or two punctuation marks, the order depends on the application's collation.
 */
function textOrder(a: string, b: string): number {
	if (a === b) return 0
	let at = 0
	while (at < a.length && a[at] === b[at]) at++
	if (at === a.length) return -1
	if (at === b.length) return 1
	const [x, y] = [a.charAt(at), b.charAt(at)]
	const [first, second] = [sortGroup(x), sortGroup(y)]
	if (first === undefined || second === undefined || (first === 1 && second === 1)) {
		throw new NotWorkedOut()
	}
	if (first !== second) return first - second
	return x < y ? -1 : 1
}

/** Two values as they are compared: an empty cell takes the kind of the other side. */
function comparable(left: unknown, right: unknown): [unknown, unknown] {
	const emptyAs = (other: unknown) =>
		typeof other === 'string' ? '' : typeof other === 'boolean' ? false : 0
	const kept = (value: unknown) => {
		if (typeof value === 'string') return fold(value)
		// 0.1+0.2 equals 0.3, as in a spreadsheet.
		return typeof value === 'number' ? Number(value.toPrecision(15)) : value
	}
	return [kept(left ?? emptyAs(right)), kept(right ?? emptyAs(left))]
}

/** Whether two values are equal as a formula compares them, without regard to case. */
export function equal(left: unknown, right: unknown): boolean {
	const [a, b] = comparable(left, right)
	return a === b
}

const RANK: Record<string, number> = { number: 0, string: 1, boolean: 2 }

/** Order of two values as a formula compares them: numbers, then text, then `FALSE` and `TRUE`. */
export function compare(left: unknown, right: unknown): number {
	const [a, b] = comparable(left, right)
	if (typeof a !== typeof b) return (RANK[typeof a] ?? 0) - (RANK[typeof b] ?? 0)
	if (typeof a === 'string') return textOrder(a, b as string)
	if (a === b) return 0
	return (a as number) < (b as number) ? -1 : 1
}

/** A wildcard pattern (`*`, `?`, `~` before either) as tests of a text. */
export interface Wildcard {
	/** Whether the whole text is what the pattern says. */
	matches(text: string): boolean
	/** Where the first match at or after `from` (0-based) starts, or -1. */
	search(text: string, from: number): number
}

/** The characters between two stars; `null` is a `?`. */
type Segment = (string | null)[]

/** Longer criteria are refused by a spreadsheet application too. */
const MAX_PATTERN = 255

export function wildcard(pattern: string): Wildcard {
	if (pattern.length > MAX_PATTERN) throw new NotWorkedOut()
	let last: Segment = []
	const segments: Segment[] = [last]
	const folded = fold(pattern)
	for (let i = 0; i < folded.length; i++) {
		let char = folded.charAt(i)
		if (char === '~' && /[*?~]/.test(folded.charAt(i + 1))) {
			char = folded.charAt(++i)
		} else if (char === '*') {
			last = []
			segments.push(last)
			continue
		} else if (char === '?') {
			last.push(null)
			continue
		}
		last.push(char)
	}
	const first = segments[0] as Segment
	const at = (text: string, segment: Segment, from: number) =>
		from + segment.length <= text.length &&
		segment.every((char, i) => char === null || char === text[from + i])
	const find = (text: string, segment: Segment, from: number) => {
		for (let i = from; i + segment.length <= text.length; i++) {
			if (at(text, segment, i)) return i
		}
		return -1
	}
	/**
	 * Where `parts`, each found as early as it can be, end. Never going back to an earlier star
	 * keeps a pattern of many of them from taking forever.
	 */
	const past = (text: string, parts: Segment[], from: number) => {
		let end = from
		for (const part of parts) {
			const found = find(text, part, end)
			if (found < 0) return -1
			end = found + part.length
		}
		return end
	}
	return {
		matches(given) {
			const text = fold(given)
			if (segments.length === 1) return text.length === first.length && at(text, first, 0)
			if (!at(text, first, 0)) return false
			const tail = segments[segments.length - 1] as Segment
			const end = past(text, segments.slice(1, -1), first.length)
			return (
				end >= 0 && text.length - tail.length >= end && at(text, tail, text.length - tail.length)
			)
		},
		search(given, from) {
			const text = fold(given)
			const start = find(text, first, from)
			if (start < 0) return -1
			return past(text, segments.slice(1), start + first.length) < 0 ? -1 : start
		},
	}
}

/** Whether a cell meets a criterion of `COUNTIF`, `SUMIF` and their kin. */
export function criterion(wanted: unknown): (value: unknown) => boolean {
	if (isError(wanted)) return (value) => value === wanted
	// A criterion that is an empty cell stands for 0.
	const given = wanted === null || wanted === undefined ? 0 : wanted
	if (typeof given === 'boolean') return (value) => value === given
	if (typeof given === 'number') return equalsNumber(given)
	const text = String(given)
	const [, operator = '', operand = ''] = /^(<>|>=|<=|>|<|=)?([\s\S]*)$/.exec(text) ?? []
	if (operator === '' || operator === '=' || operator === '<>') {
		const equal = equalsOperand(operand, operator)
		return operator === '<>' ? (value) => !equal(value) : equal
	}
	const holds = (order: number) =>
		operator === '>'
			? order > 0
			: operator === '<'
				? order < 0
				: operator === '>='
					? order >= 0
					: order <= 0
	const number = operandNumber(operand)
	// A number is compared with numbers only, text with text only.
	if (number !== undefined) {
		return (value) => typeof value === 'number' && holds(compare(value, number))
	}
	return (value) => typeof value === 'string' && holds(compare(value, operand))
}

function equalsNumber(wanted: number): (value: unknown) => boolean {
	return (value) => {
		if (typeof value === 'number') return compare(value, wanted) === 0
		// Whether a number stored as text counts differs between functions and versions.
		if (typeof value === 'string' && NUMERIC.test(value) && plainNumber(value) === wanted) {
			throw new NotWorkedOut()
		}
		return false
	}
}

function equalsOperand(operand: string, operator: string): (value: unknown) => boolean {
	if (operand === '') {
		// `""` meets an empty cell and empty text, `"="` only an empty cell; `"<>"` any filled one.
		return operator === '' ? (value) => value === null || value === '' : (value) => value === null
	}
	const upper = operand.toUpperCase()
	if (upper === 'TRUE' || upper === 'FALSE') return (value) => value === (upper === 'TRUE')
	if (/^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A)$/.test(upper)) {
		return (value) => isError(value) && value.error === upper
	}
	const number = operandNumber(operand)
	if (number !== undefined) return equalsNumber(number)
	const pattern = wildcard(operand)
	// A wildcard is about text: `"*"` does not count a number.
	return (value) => typeof value === 'string' && pattern.matches(value)
}
