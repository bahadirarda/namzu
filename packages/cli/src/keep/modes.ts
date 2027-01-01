/**
 * The terminal modes a program has switched on, read from what it prints. A viewer uses them to
 * leave its terminal as it found it; the holder uses them to set up a terminal that attaches late.
 */

const SEQUENCE =
	// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal sequences
	/\u001b(?:\[([?<>=]?)([0-9;:]*)([ -/]*)([@-~])|\](\d+);?([^\u0007\u001b]*)(?:\u0007|\u001b\\)|([=>c]))/gu
/** The start of a sequence whose end has not arrived. */
const UNFINISHED =
	// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal sequences
	/^\u001b(?:\[[?<>=]?[0-9;:]*[ -/]*|\][^\u0007]*)?$/u
const LONGEST_UNFINISHED = 4096

/** The private modes followed, apart from the alternate screen. */
const PRIVATE = new Set([
	1, 5, 6, 7, 9, 12, 25, 45, 66, 1000, 1001, 1002, 1003, 1004, 1005, 1006, 1007, 1015, 1016, 2004,
	2026, 2027, 2031, 2048,
])
const ON_BY_DEFAULT = new Set([7, 25])
const SYNCHRONIZED = 2026

export class ModeTracker {
	private carry = ''
	/** Modes that differ from a fresh terminal's. */
	private readonly changed = new Set<number>()
	private alternate: number | undefined
	private keyboard: { main: number[]; alternate: number[] } = { main: [], alternate: [] }
	private otherKeys = 0
	private keypad = false
	private cursorStyle = 0
	private insert = false
	private region = false
	private progress = false
	/** A status told to the terminal (OSC 7501), and iTerm2's own (OSC 21337). */
	private status = false
	private tabStatus = false
	private readonly colors = new Set<number>()

	/** Whether the program is on the alternate screen. */
	get onAlternateScreen(): boolean {
		return this.alternate !== undefined
	}

	feed(data: string): void {
		const input = this.carry + data
		this.carry = ''
		let end = 0
		for (const match of input.matchAll(SEQUENCE)) {
			end = match.index + match[0].length
			const [, prefix, params, middle, final, osc, text, single] = match
			if (single !== undefined) {
				if (single === 'c') this.reset()
				else this.keypad = single === '='
			} else if (osc !== undefined) this.operatingSystem(Number(osc), text ?? '')
			else this.control(prefix ?? '', params ?? '', middle ?? '', final ?? '')
		}
		const last = input.lastIndexOf('\u001b')
		if (last >= end && input.length - last <= LONGEST_UNFINISHED) {
			const tail = input.slice(last)
			if (UNFINISHED.test(tail)) this.carry = tail
		}
	}

	private control(prefix: string, params: string, middle: string, final: string): void {
		const numbers = params.split(';').map(Number)
		const first = numbers[0] ?? 0
		if (prefix === '?' && (final === 'h' || final === 'l')) {
			for (const mode of numbers) this.privateMode(mode, final === 'h')
		} else if (final === 'u') this.keyboardMode(prefix, numbers)
		else if (prefix === '>' && final === 'm') {
			if (first === 4) this.otherKeys = numbers[1] ?? 0
		} else if (prefix === '' && middle === ' ' && final === 'q') this.cursorStyle = first
		else if (prefix === '' && middle === '' && final === 'r') this.region = params !== ''
		else if (prefix === '' && (final === 'h' || final === 'l') && numbers.includes(4))
			this.insert = final === 'h'
	}

	private privateMode(mode: number, on: boolean): void {
		if (mode === 47 || mode === 1047 || mode === 1049) {
			this.alternate = on ? mode : undefined
			return
		}
		if (!PRIVATE.has(mode)) return
		if (on === ON_BY_DEFAULT.has(mode)) this.changed.delete(mode)
		else this.changed.add(mode)
	}

	private keyboardMode(prefix: string, numbers: number[]): void {
		const stack = this.alternate === undefined ? this.keyboard.main : this.keyboard.alternate
		const first = numbers[0] ?? 0
		if (prefix === '>') stack.push(first)
		else if (prefix === '<') stack.splice(Math.max(0, stack.length - (first || 1)))
		else if (prefix === '=') {
			const mode = numbers[1] ?? 1
			const current = stack.pop() ?? 0
			stack.push(mode === 2 ? current | first : mode === 3 ? current & ~first : first)
		}
	}

	private operatingSystem(code: number, text: string): void {
		if (code === 9 && text.startsWith('4;')) this.progress = !text.startsWith('4;0')
		// The question `?` sets nothing; a clear of one record leaves the others.
		else if (code === 7501 && text.startsWith('state='))
			this.status = text === 'state=clear' ? false : this.status || !text.startsWith('state=clear')
		else if (code === 21337) this.tabStatus = !text.startsWith('status=;')
		else if (code >= 10 && code <= 12 && text !== '?') this.colors.add(code)
		else if (code >= 110 && code <= 112) this.colors.delete(code - 100)
	}

	private reset(): void {
		this.changed.clear()
		this.colors.clear()
		this.alternate = undefined
		this.keyboard = { main: [], alternate: [] }
		this.otherKeys = 0
		this.keypad = false
		this.cursorStyle = 0
		this.insert = false
		this.region = false
		this.progress = false
		this.status = false
		this.tabStatus = false
	}

	/** The sequences that undo everything switched on; the tracker then holds a fresh terminal. */
	restore(): string {
		// A cancel byte first, in case the output stopped in the middle of a sequence.
		let out = '\u0018'
		if (this.changed.delete(SYNCHRONIZED)) out += '\u001b[?2026l'
		out += '\u001b[0m\u001b]8;;\u001b\\'
		if (this.alternate !== undefined) {
			if (this.keyboard.alternate.length > 0) out += `\u001b[<${this.keyboard.alternate.length}u`
			out += `\u001b[?${this.alternate}l`
		}
		if (this.keyboard.main.length > 0) out += `\u001b[<${this.keyboard.main.length}u`
		for (const mode of this.changed) out += `\u001b[?${mode}${ON_BY_DEFAULT.has(mode) ? 'h' : 'l'}`
		if (this.otherKeys > 0) out += '\u001b[>4;0m'
		if (this.keypad) out += '\u001b>'
		if (this.cursorStyle !== 0) out += '\u001b[0 q'
		if (this.insert) out += '\u001b[4l'
		// Clearing the scroll region moves the cursor, so it is saved around it.
		if (this.region) out += '\u001b7\u001b[r\u001b8'
		for (const color of this.colors) out += `\u001b]1${color}\u0007`
		if (this.progress) out += '\u001b]9;4;0\u0007'
		if (this.status) out += '\u001b]7501;state=clear\u001b\\'
		if (this.tabStatus) out += '\u001b]21337;status=;indicator=;status-color=;detail=\u0007'
		this.reset()
		this.carry = ''
		return out
	}

	/**
	 * What sets a fresh terminal up as the program left its own: `before` goes ahead of the screen's
	 * redraw (which switches to the alternate screen itself) and `after` follows it.
	 */
	replay(): { before: string; after: string } {
		const push = (stack: number[]): string => stack.map((flags) => `\u001b[>${flags}u`).join('')
		let after = push(this.keyboard.alternate)
		for (const mode of this.changed)
			if (mode !== SYNCHRONIZED) after += `\u001b[?${mode}${ON_BY_DEFAULT.has(mode) ? 'l' : 'h'}`
		if (this.otherKeys > 0) after += `\u001b[>4;${this.otherKeys}m`
		if (this.keypad) after += '\u001b='
		if (this.cursorStyle !== 0) after += `\u001b[${this.cursorStyle} q`
		if (this.insert) after += '\u001b[4h'
		return { before: push(this.keyboard.main), after }
	}
}
