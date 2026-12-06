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
		functions?: Record<string, (...args: unknown[]) => unknown>
	}
	class FormulaParser {
		constructor(config?: Config)
		parse(formula: string, position: CellRef): unknown
		supportedFunctions(): string[]
	}
	export default FormulaParser
}
