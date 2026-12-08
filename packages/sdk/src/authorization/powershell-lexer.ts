/**
 * A reader for the small, literal part of PowerShell that a permission rule can
 * vouch for.
 *
 * It reads a line the way a person reads a plain command: words, `-Name`
 * parameters, single- and double-quoted strings without any substitution,
 * canonical whole numbers, comments, and the separators `;`, a new line and `|`
 * (and `&&` and `||` on PowerShell 7, where they exist). Everything else is
 * refused: the line is then `opaque`, and nothing downstream may call it
 * read-only. Variables (`$x`), splats and arrays (`@`), sub-expressions and
 * grouping (`( )`), script blocks (`{ }`), type and index brackets (`[ ]`), the
 * comma operator, call and dot-source operators, redirections other than the
 * exact forms below, stop-parsing (`--%`), `using`, `#requires`, attached
 * parameter values (`-Path:x`), numbers PowerShell would re-spell (`0x10`,
 * `1e3`, `1.50`, `1kb`), a word glued to a quote (`a'b'`), look-alike quotes
 * and dashes, control characters, and an over-long line.
 *
 * The scan is one loop over the characters: nesting in the input cannot grow
 * the call stack, and every character is accounted for or the line is not
 * `complete`.
 */

/** Which PowerShell reads the line. `&&` and `||` exist only on 7. */
export type PowerShellEdition = '5.1' | '7'

/** The longest line this reader will look at. */
export const POWERSHELL_LEX_MAX_LENGTH = 16_384

export interface LexedWord {
	/** The text as written. */
	readonly text: string
	/** The word's value: quotes removed, a doubled quote made one. */
	readonly value: string
	readonly kind: 'bare' | 'single' | 'double' | 'parameter'
	readonly quoted: boolean
}

export interface LexedPowerShellCommand {
	readonly words: readonly LexedWord[]
	/** Which statement (a run of `|`-joined commands) the command belongs to. */
	readonly pipeline: number
	/** Its place in that statement. */
	readonly position: number
}

export interface PowerShellLex {
	readonly commands: readonly LexedPowerShellCommand[]
	/** The redirections that were accepted, as written (`2>$null`). */
	readonly redirections: readonly string[]
	/** Whether the line used `&&` or `||`. */
	readonly chained: boolean
	/** Every character was accounted for. */
	readonly complete: boolean
	readonly opaque: boolean
	readonly reasons: readonly string[]
}

// Quote look-alikes (U+2018 to U+201F) and dash look-alikes (U+2013 to U+2015): PowerShell
// reads them as the real thing, a person reading the line does not.
const LOOKALIKE = /[\u2013-\u2015\u2018-\u201f]/u
// Control characters other than tab and the line ends; NUL included.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the point is to find them
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u
// Unicode space that PowerShell reads as a space and a person does not see.
const ODD_SPACE = /[\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]/u

const NUMBER_LIKE =
	/^[-+]?(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|(?:\d[\d_]*\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)(?:[kKmMgGtTpP][bB])?(?:[dDlLuU][lLuUyYsS]?)?$/u
const CANONICAL_INTEGER = /^-?(?:0|[1-9]\d{0,17})$/u
const REDIRECTION = /^([1-6*]?)>(\$null|&1)(?![^\s;|])/iu

const BARE_FORBIDDEN = new Set([
	'$',
	'@',
	'(',
	')',
	'{',
	'}',
	'[',
	']',
	',',
	'&',
	'>',
	'<',
	"'",
	'"',
	'`',
	';',
	'|',
])

function isSpace(ch: string): boolean {
	return ch === ' ' || ch === '\t'
}

function isLineEnd(ch: string): boolean {
	return ch === '\n' || ch === '\r'
}

/** Read one line of PowerShell, accepting only what is written out literally. */
export function lexPowerShellLine(
	line: string,
	options: { readonly edition: PowerShellEdition },
): PowerShellLex {
	const reasons = new Set<string>()
	const commands: LexedPowerShellCommand[] = []
	const redirections: string[] = []
	let chained = false
	let complete = true
	const refuse = (reason: string): void => {
		reasons.add(reason)
		complete = false
	}
	const result = (): PowerShellLex => ({
		commands,
		redirections,
		chained,
		complete,
		opaque: reasons.size > 0,
		reasons: [...reasons],
	})

	if (line.length > POWERSHELL_LEX_MAX_LENGTH) {
		refuse('the line is too long to read')
		return result()
	}
	if (LOOKALIKE.test(line)) {
		refuse('it uses a look-alike quote or dash')
		return result()
	}
	if (CONTROL.test(line)) {
		refuse('it holds a control character')
		return result()
	}
	if (ODD_SPACE.test(line)) {
		refuse('it holds a space character that is not a plain space')
		return result()
	}
	if (/#requires/iu.test(line)) {
		refuse('#requires can load a module')
		return result()
	}

	let words: LexedWord[] = []
	// A `|` at the end of a line continues on the next one: the next command is still piped.
	let afterPipe = false
	let pipeline = 0
	let position = 0
	const addWord = (word: LexedWord): void => {
		afterPipe = false
		words.push(word)
	}
	const endCommand = (): void => {
		if (words.length > 0) commands.push({ words, pipeline, position })
		words = []
	}
	const endStatement = (): void => {
		afterPipe = false
		endCommand()
		pipeline++
		position = 0
	}
	const pipe = (): void => {
		endCommand()
		position++
	}

	let i = 0
	const n = line.length
	// After a word, the next character has to be a boundary: anything else glues two elements.
	const atBoundary = (at: number): boolean => {
		if (at >= n) return true
		const ch = line[at] as string
		return isSpace(ch) || isLineEnd(ch) || ch === ';' || ch === '|'
	}

	while (i < n) {
		const ch = line[i] as string
		if (isSpace(ch)) {
			i++
			continue
		}
		if (isLineEnd(ch)) {
			if (!afterPipe) endStatement()
			i++
			continue
		}
		if (ch === ';') {
			endStatement()
			i++
			continue
		}
		if (ch === '|') {
			if (line[i + 1] === '|') {
				if (options.edition !== '7') {
					refuse('|| does not exist in Windows PowerShell 5.1')
					return result()
				}
				chained = true
				endStatement()
				i += 2
				continue
			}
			// A pipe with no command before it takes what the line before it printed (PowerShell 7 reads a
			// line that starts with `|` as a continuation), which would hide where its input came from.
			if (words.length === 0) {
				refuse('a pipe has no command before it')
				return result()
			}
			pipe()
			afterPipe = true
			i++
			continue
		}
		if (ch === '&') {
			if (line[i + 1] === '&' && options.edition === '7') {
				chained = true
				endStatement()
				i += 2
				continue
			}
			refuse('the call operator and && are not read here')
			return result()
		}
		if (ch === '#') {
			// A comment runs to the end of the line.
			while (i < n && !isLineEnd(line[i] as string)) i++
			continue
		}
		if (ch === '<' && line[i + 1] === '#') {
			const close = line.indexOf('#>', i + 2)
			if (close < 0) {
				refuse('a block comment is not closed')
				return result()
			}
			// A block comment is a boundary: `a<#x#>b` would be two elements, not one.
			i = close + 2
			if (!atBoundary(i)) {
				refuse('a block comment sits inside a word')
				return result()
			}
			continue
		}
		const redirect = REDIRECTION.exec(line.slice(i, i + 12))
		if (redirect !== null) {
			const stream = redirect[1] ?? ''
			const target = (redirect[2] ?? '').toLowerCase()
			// `2>&1` turns a native program's stderr into error records on 5.1.
			if (target === '&1' && (options.edition !== '7' || (stream !== '2' && stream !== '*'))) {
				refuse('this redirection is only read on PowerShell 7')
				return result()
			}
			redirections.push(redirect[0])
			i += redirect[0].length
			continue
		}
		if (ch === "'") {
			let value = ''
			let j = i + 1
			let closed = false
			while (j < n) {
				const c = line[j] as string
				if (c === "'") {
					if (line[j + 1] === "'") {
						value += "'"
						j += 2
						continue
					}
					closed = true
					break
				}
				value += c
				j++
			}
			if (!closed) {
				refuse('a quote is not closed')
				return result()
			}
			if (!atBoundary(j + 1)) {
				refuse('a quoted string is glued to another element')
				return result()
			}
			addWord({ text: line.slice(i, j + 1), value, kind: 'single', quoted: true })
			i = j + 1
			continue
		}
		if (ch === '"') {
			let value = ''
			let j = i + 1
			let closed = false
			while (j < n) {
				const c = line[j] as string
				if (c === '$' || c === '`') {
					refuse(
						c === '$'
							? 'a double-quoted string holds a variable or expression'
							: 'a double-quoted string holds an escape',
					)
					return result()
				}
				if (c === '"') {
					if (line[j + 1] === '"') {
						value += '"'
						j += 2
						continue
					}
					closed = true
					break
				}
				value += c
				j++
			}
			if (!closed) {
				refuse('a quote is not closed')
				return result()
			}
			if (!atBoundary(j + 1)) {
				refuse('a quoted string is glued to another element')
				return result()
			}
			addWord({ text: line.slice(i, j + 1), value, kind: 'double', quoted: true })
			i = j + 1
			continue
		}
		// A bare word: everything up to a space, a line end, `;` or `|`.
		let j = i
		while (j < n) {
			const c = line[j] as string
			if (isSpace(c) || isLineEnd(c) || c === ';' || c === '|') break
			if (BARE_FORBIDDEN.has(c)) {
				refuse(
					c === '$'
						? 'it uses a variable'
						: c === '@'
							? 'it uses a splat, an array or a here-string'
							: c === '(' || c === ')'
								? 'it uses parentheses'
								: c === '{' || c === '}'
									? 'it uses a script block'
									: c === '[' || c === ']'
										? 'it uses brackets'
										: c === ','
											? 'it uses the comma operator'
											: c === '>' || c === '<'
												? 'it redirects in a form that is not read'
												: c === '`'
													? 'it uses a backtick escape'
													: 'a quote sits inside a word',
				)
				return result()
			}
			j++
		}
		const text = line.slice(i, j)
		i = j
		if (text === '--%' || text.startsWith('--%')) {
			refuse('--% stops parsing')
			return result()
		}
		if (text.includes('::')) {
			refuse('it names a provider-qualified path')
			return result()
		}
		if (words.length === 0 && (text === '.' || text === '!' || text.startsWith('!'))) {
			refuse('the dot-source and not operators are not read here')
			return result()
		}
		if (words.length === 0 && text.toLowerCase() === 'using') {
			refuse('using can load a library')
			return result()
		}
		if (/^-[A-Za-z?]/u.test(text)) {
			if (text.includes(':')) {
				refuse('a parameter has its value attached')
				return result()
			}
			if (/^-[A-Za-z?][A-Za-z0-9_?]*$/u.test(text)) {
				addWord({ text, value: text, kind: 'parameter', quoted: false })
				continue
			}
			// `--flag=value`, `-x=y`: one literal word.
			addWord({ text, value: text, kind: 'bare', quoted: false })
			continue
		}
		if (/^[-+]?\.?\d/u.test(text) && NUMBER_LIKE.test(text) && !CANONICAL_INTEGER.test(text)) {
			refuse('a number PowerShell would read in another form')
			return result()
		}
		addWord({ text, value: text, kind: 'bare', quoted: false })
	}
	endStatement()
	return result()
}
