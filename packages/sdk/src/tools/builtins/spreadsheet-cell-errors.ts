/** What a cell without a usable value stands for; apart from the calculator, which is loaded on first use. */

export const ERROR_TEXT: Record<number, string> = {
	0: '#NULL!',
	7: '#DIV/0!',
	15: '#VALUE!',
	23: '#REF!',
	29: '#NAME?',
	36: '#NUM!',
	42: '#N/A',
	43: '#GETTING_DATA',
}

/** The outcome for a formula that cannot be worked out here. */
export const NOT_WORKED_OUT: unique symbol = Symbol('not worked out')
