/**
 * What the model reads of a command's output, as against what the person's view
 * keeps. A progress bar that redraws one line with `\r`, colour a tool forced on
 * and a terminal title set with an OSC sequence cost the model's output budget and
 * say nothing; bytes that are not text say less than nothing. This is applied to
 * the text of the result only, before the output is trimmed to its budget; the
 * facts the person's view reads keep the raw text.
 */

import { looksBinary } from '../text-window.js'

// Escape sequences that carry a string: OSC (`ESC ]`), DCS (`ESC P`), SOS (`ESC X`), PM (`ESC ^`)
// and APC (`ESC _`). They end at BEL or ESC \; one that never ends stops at the end of its line, so
// an unfinished sequence cannot swallow the output that follows it.
// biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences are the point
const STRING_SEQUENCE = /\u001b[\]PX^_][^\u0007\u001b\n]*(?:\u0007|\u001b\\)?/g
// An OSC 8 hyperlink: the text it wraps and where it leads.
const HYPERLINK =
	// biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences are the point
	/\u001b\]8;[^;\u0007\u001b\n]*;([^\u0007\u001b\n]*)(?:\u0007|\u001b\\)([^\u001b\n]*)\u001b\]8;[^\u0007\u001b\n]*(?:\u0007|\u001b\\)/g

/** The 8-bit control characters written as their two-character escape forms. */
function sevenBit(text: string): string {
	if (!/[\u0090\u0098\u009b-\u009f]/.test(text)) return text
	return text
		.replace(/\u009b/g, '\u001b[')
		.replace(/\u009d/g, '\u001b]')
		.replace(/\u0090/g, '\u001bP')
		.replace(/\u0098/g, '\u001bX')
		.replace(/\u009e/g, '\u001b^')
		.replace(/\u009f/g, '\u001b_')
		.replace(/\u009c/g, '\u001b\\')
}

/**
 * A hyperlink keeps the address it leads to when that is not the text itself: the person sees a
 * label, and the model must not be told less than the terminal was.
 */
function showHyperlinkTargets(text: string): string {
	return text.replace(HYPERLINK, (_all, target: string, label: string) =>
		target === '' || label === target ? label : `${label} (${target})`,
	)
}

/** `text` without SGR/CSI, OSC and the other string escape sequences. */
export function stripEscapeSequences(text: string): string {
	if (!text.includes('\u001b') && !/[\u0090\u0098\u009b-\u009f]/.test(text)) return text
	return renderTerminalText(text, false)
}

/**
 * What a terminal would show for `text`: a carriage return moves to the start of the line and
 * what is written next overwrites it, erase-in-line clears, a backspace steps back, and every
 * other escape sequence is dropped. A line that was redrawn is therefore what the screen
 * held at the end, including the part of a longer earlier text that a shorter one did not
 * cover: a warning is not hidden by being overwritten, and not invented either.
 */
export function renderTerminalText(text: string, overwrite = true): string {
	const input = sevenBit(showHyperlinkTargets(sevenBit(text))).replace(STRING_SEQUENCE, '')
	if (!input.includes('\u001b') && !(overwrite && /[\r\b]/.test(input))) return input
	const lines: string[] = []
	let line: string[] = []
	let col = 0
	const put = (ch: string): void => {
		if (col < line.length) line[col] = ch
		else {
			while (line.length < col) line.push(' ')
			line.push(ch)
		}
		col++
	}
	for (let i = 0; i < input.length; i++) {
		const ch = input[i] as string
		if (ch === '\n') {
			lines.push(line.join(''))
			line = []
			col = 0
		} else if (ch === '\r') {
			if (overwrite) col = 0
			else put(ch)
		} else if (ch === '\b') {
			if (!overwrite) put(ch)
			else if (col > 0) col--
		} else if (ch === '\u001b') {
			const next = input[i + 1]
			if (next === '[') {
				let j = i + 2
				while (j < input.length && /[0-?]/.test(input[j] as string)) j++
				const params = input.slice(i + 2, j)
				while (j < input.length && /[ -/]/.test(input[j] as string)) j++
				const final = input[j]
				if (final !== undefined && /[@-~]/.test(final)) {
					if (overwrite && final === 'K') {
						if (params === '' || params === '0') line.length = Math.min(line.length, col)
						else if (params === '1')
							for (let k = 0; k < Math.min(col, line.length); k++) line[k] = ' '
						else if (params === '2') line = []
					}
					i = j
				} else i = j - 1
			} else if (next !== undefined && next !== '\n') i++
		} else put(ch)
	}
	lines.push(line.join(''))
	const out = lines.join('\n')
	return overwrite ? out.replace(/\r$/, '') : out
}

/**
 * A line that was redrawn with a carriage return is shown as the screen would show it.
 * A CRLF line end is an ordinary line end.
 */
export function collapseCarriageReturns(text: string): string {
	if (!text.includes('\r') && !text.includes('\b')) return text
	return renderTerminalText(text.replace(/\r\n/g, '\n'))
}

const MIN_TEXT_LINE = 6

/**
 * Output that looks binary is not shown, but it must not carry text that is not binary with it:
 * a command that starts with a stray byte could otherwise hide the error that follows. Runs of
 * lines that are bytes become one placeholder each, and lines that read as text stay.
 */
function withoutBinaryRuns(text: string, bytes: number | undefined): string {
	const lines = text.split('\n')
	const out: string[] = []
	let run = 0
	let kept = 0
	const flush = (): void => {
		if (run > 0) out.push(`[binary output, ${run} bytes, not shown]`)
		run = 0
	}
	for (const line of lines) {
		if (line.length >= MIN_TEXT_LINE && !looksBinary(line)) {
			flush()
			out.push(line)
			kept++
		} else run += Buffer.byteLength(line, 'utf8') + 1
	}
	flush()
	if (kept === 0)
		return `[binary output, ${bytes ?? Buffer.byteLength(text, 'utf8')} bytes, not shown]`
	return out.join('\n')
}

/** The model's text for one stream of output; `bytes` is its size before decoding, when known. */
export function modelShellText(text: string, bytes?: number): string {
	if (text === '') return text
	if (looksBinary(text)) return renderTerminalText(withoutBinaryRuns(text, bytes))
	return renderTerminalText(text.replace(/\r\n/g, '\n'))
}
