// fast-formula-parser ships no type declarations; this is the part of it the spreadsheet reader uses.
declare module 'fast-formula-parser' {
	interface CellRef {
		sheet?: string
		row: number
		col: number
	}
	interface Config {
		onCell?: (ref: CellRef) => unknown
		onRange?: (ref: { sheet?: string; from: CellRef; to: CellRef }) => unknown[][]
		onVariable?: (name: string, sheet?: string, position?: CellRef) => unknown
	}
	class FormulaParser {
		constructor(config?: Config)
		/** Returned by a function or thrown out of one, it is the cell's error. */
		static FormulaError: new (
			code: string,
		) => Error & { readonly error: string }
		/** Every function a formula may call, by name; a name not here is refused. */
		functions: Record<string, (...args: unknown[]) => unknown>
		/** How its operators apply; the reader puts its own in. */
		utils: {
			extractRefValue(value: unknown): { val: unknown; isArray: boolean }
			applyInfix(left: unknown, infix: string, right: unknown): unknown
			applyPrefix(prefixes: string[], value: unknown): unknown
			applyPostfix(value: unknown, postfix: string): unknown
			/** A word of letters read as a whole column. */
			parseCol(word: string): { ref: { col: number; row: undefined } }
			/** `A1:B3`, its ends joined. */
			applyRange(ends: unknown[]): { ref: { sheet?: string } }
		}
		/** Where the formula being parsed stands. */
		position?: CellRef
		retrieveRef(value: unknown): unknown
		/** The grammar's own parser, holding what it could not read of the last formula. */
		parser: { errors: unknown[] }
		checkFormulaResult(result: unknown, allowReturnArray?: boolean): unknown
		parse(formula: string, position: CellRef, allowReturnArray?: boolean): unknown
	}
	export default FormulaParser
}
