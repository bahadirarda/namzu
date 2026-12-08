/**
 * The send floor's reading of a PowerShell line.
 *
 * `namzu send`, `namzu schedule say`, `namzu mcp approve` and `namzu acp --desktop` are a person's own
 * words and answers (see `send-floor.ts`). A PowerShell line reaches them in more ways than a `cmd` or
 * `sh` line: the program and the verb can be built from variables, `+`, `-f`, `-join` or a splat, the
 * program can be called through `&`, `.`, `Invoke-Expression` or `Start-Process`, and a script file can
 * hold the whole command. This reads the line as PowerShell and answers in the floor's two grades:
 *
 * - `visible`: the line spells a person-only command out (the CLI, then the verb, as words of one
 *   command), however it is launched. The floor refuses it.
 * - `unread`: the line may reach one but builds the program or the verb out of parts this reader cannot
 *   join. The floor asks a person.
 *
 * A line the SDK's PowerShell lexer reads completely (every word written out) is taken command by
 * command from it. Any other line goes through a tolerant tokenizer that keeps what the lexer refuses
 * (variables, groups, script blocks, call operators, backtick escapes, here-strings) and marks each word
 * that is not literal, so a verb built from variables is told from one written out.
 *
 * A command that only prints, searches or lists (`Write-Output`, `Select-String`, `Get-Content`, `git`)
 * is not a run of the CLI whatever words it is handed.
 */

import { lexPowerShellLine } from '@namzu/sdk'

/** The two grades, as the floor reports them. */
export interface PowerShellSendReading {
	readonly visible: string | null
	readonly unread: string | null
}

/** Reads text another shell would run (`cmd /c "…"`, `bash -c "…"`): the floor's own reading, passed in. */
export type OtherShellReader = (
	text: string,
	dialect: 'sh' | 'bash' | 'cmd',
) => PowerShellSendReading

const VISIBLE_CLI = 'the command line names a person-only CLI command'
const VISIBLE_COPY =
	'it links or copies the CLI under another name and runs something on the same line'
const UNREAD_BUILT =
	'the command line may build the CLI or its verb out of parts the reader cannot join'
const VISIBLE_SCRIPT =
	'it runs `namzu send` (or another person-only command) through a script the line wrote'
const UNREAD_SCRIPT =
	'it runs a script the line wrote, and the script mentions a person-only command'

interface Word {
	/** The text with quotes removed and backtick escapes undone. */
	readonly value: string
	/** The word is not written out: a variable, a group, a sub-expression, a splat, a wildcard. */
	readonly dynamic: boolean
	/** The word was a quoted string (its value may itself be a command line). */
	readonly quoted: boolean
	/** The word is a `-Name` parameter. */
	readonly parameter: boolean
}

interface Command {
	readonly words: readonly Word[]
	/** The command's place in its pipeline, from 0. */
	readonly position: number
	/** The statement the command's pipeline belongs to. */
	readonly pipeline: number
	/** The command was found inside a group, sub-expression or script block. */
	readonly nested: boolean
	/** The command's output is written to a file (`> f.ps1`). */
	readonly redirected: boolean
}

const MAX_DEPTH = 4

/** Programs that print, search or list text: a CLI name among their words is an argument, not a run. */
const TEXT_ONLY = new Set([
	'echo',
	'write-output',
	'write-host',
	'write-verbose',
	'write-debug',
	'write-warning',
	'write-error',
	'out-string',
	'out-host',
	'out-null',
	'select-string',
	'sls',
	'get-content',
	'gc',
	'cat',
	'type',
	'get-childitem',
	'gci',
	'ls',
	'dir',
	'get-item',
	'get-itemproperty',
	'get-command',
	'gcm',
	'get-help',
	'test-path',
	'resolve-path',
	'split-path',
	'join-path',
	'where.exe',
	'where',
	'which',
	'git',
	'grep',
	'rg',
	'findstr',
	'select-object',
	'select',
	'sort-object',
	'sort',
	'measure-object',
	'format-list',
	'format-table',
	'fl',
	'ft',
	'convertto-json',
	'convertfrom-json',
	'get-date',
	'get-location',
	'pwd',
	'set-location',
	'cd',
	'push-location',
	'pop-location',
	'remove-item',
	'rm',
	'del',
	'ri',
	'new-item',
	'ni',
	'mkdir',
	'md',
	'rmdir',
	'rd',
	'get-process',
	'start-sleep',
	'sleep',
])

/** Programs that write text to a file the line may run later. */
const WRITERS = new Set([
	'set-content',
	'sc',
	'add-content',
	'ac',
	'out-file',
	'new-item',
	'ni',
	'tee-object',
	'tee',
	'export-clixml',
])

/** Programs that copy or link a file, so a copy of the CLI gets another name. */
const COPIERS = new Set([
	'copy-item',
	'copy',
	'cp',
	'cpi',
	'move-item',
	'move',
	'mv',
	'mi',
	'new-item',
	'ni',
	'ln',
	'mklink',
	'rename-item',
	'ren',
	'rni',
])

const EXPRESSION_RUNNERS = new Set(['invoke-expression', 'iex'])
const PROCESS_STARTERS = new Set(['start-process', 'saps', 'start'])
const ALIAS_MAKERS = new Set(['set-alias', 'sal', 'new-alias', 'nal'])
const FUNCTION_MAKERS = new Set(['function', 'filter', 'workflow'])
/** The options that hand a shell the code to run. */
const SHELL_CODE_FLAGS = /^(?:-c|-command|-e|-ec|-enc|-encodedcommand|\/c|\/k)$/i

/** Whether a word is `-Command` or `-CommandWithArgs` as PowerShell reads it, any unambiguous prefix. */
function isPowerShellCodeFlag(value: string): boolean {
	const flag = value.toLowerCase()
	return (
		/^[-/]c(?:o(?:m(?:m(?:a(?:n(?:d(?:w(?:i(?:t(?:h(?:a(?:r(?:g(?:s)?)?)?)?)?)?)?)?)?)?)?)?)?)?$/.test(
			flag,
		) || flag === '-cwa'
	)
}

/** Signs that text is being decoded or assembled at run time. */
const ENCODING_HINT = /frombase64string|\[char\]|-bxor|-replace|-join|\s-f\s/i
const SHELLS = /^(?:pwsh|powershell|cmd|sh|bash|dash|zsh|wsl|fish)$/
const SCRIPT_FILE = /\.(?:ps1|cmd|bat|psm1|sh)$/i
const LAUNCHERS =
	/^(?:node|nodejs|npx|pnpx|pnpm|npm|yarn|bun|bunx|deno|tsx|ts-node|env|timeout|nohup|sudo|start|call|wsl)$/

/** Start-Process parameters that take no value. */
const START_SWITCHES = new Set([
	'-wait',
	'-nonewwindow',
	'-passthru',
	'-usenewenvironment',
	'-loaduserprofile',
])
/** Start-Process parameters that take a value which is not the program or its arguments. */
const START_VALUES = new Set([
	'-verb',
	'-workingdirectory',
	'-windowstyle',
	'-redirectstandardoutput',
	'-redirectstandarderror',
	'-redirectstandardinput',
	'-credential',
	'-environment',
])

/** The last path segment, lower-cased, without a launcher extension. */
function programName(value: string): string {
	const base = value.replace(/["']/g, '').split(/[\\/]/).pop() ?? ''
	return base.toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, '')
}

/** Whether a literal word names the CLI: the program, a path to it, its package or its entry script. */
function namesCli(value: string): boolean {
	const text = value.replace(/["'`]/g, '').trim().toLowerCase()
	if (text === '') return false
	if (/^@namzu\/cli(?:@[a-z0-9._-]+)?$/.test(text)) return true
	const base = text.split(/[\\/]/).pop() ?? ''
	if (/^bin\.[cm]?[jt]s$/.test(base)) return true
	return /^namzu(?:\.(?:exe|cmd|bat|ps1))?$/.test(base)
}

/** Whether the line names the CLI at all, once the characters that build a word out of pieces are gone. */
function mentionsCli(line: string): boolean {
	const joined = line.toLowerCase().replace(/[`'"+,()\s]|-join|-f\b/g, '')
	return /namzu|bin\.[cm]?js/.test(joined)
}

const GUARDED_WORD = /(?:^|[^a-z0-9_.-])(?:send|say|approve|--desktop)(?![a-z0-9_-])/i

/** A quoted or list word that holds several words, as one word per piece. */
function splitText(word: Word): Word[] {
	if (!/[\s,]/.test(word.value) || word.parameter) return [word]
	return word.value
		.split(/[\s,]+/)
		.filter((part) => part !== '')
		.map((part) => ({ value: part, dynamic: word.dynamic, quoted: false, parameter: false }))
}

/**
 * What a run of the CLI with these arguments is: `visible` when a person-only verb is among the words in
 * its order, `ask` when the verb position holds a word that is not written out, otherwise null.
 */
function judgeArguments(args: readonly Word[]): 'visible' | 'ask' | null {
	const flat = args.flatMap(splitText)
	const lit = flat.filter((word) => !word.dynamic).map((word) => word.value.toLowerCase())
	if (lit.includes('send')) return 'visible'
	const schedule = lit.indexOf('schedule')
	if (schedule >= 0 && lit.indexOf('say', schedule + 1) >= 0) return 'visible'
	const mcp = lit.indexOf('mcp')
	if (mcp >= 0 && lit.indexOf('approve', mcp + 1) >= 0) return 'visible'
	const acp = lit.indexOf('acp')
	if (acp >= 0 && lit.slice(acp + 1).some((word) => /^--desktop(?:=|$)/.test(word)))
		return 'visible'
	// The verb position: the first word that is not an option. A word built from parts there may be anything.
	const first = flat.find((word) => word.dynamic || !word.value.startsWith('-'))
	if (first?.dynamic) return 'ask'
	// A guarded command word whose own verb is not written out (`namzu mcp $x`, `namzu schedule $x`).
	if (lit.some((word) => word === 'schedule' || word === 'mcp' || word === 'acp')) {
		if (flat.some((word) => word.dynamic)) return 'ask'
	}
	return null
}

/**
 * The raw text of a command as words: quotes, backticks and `+` taken out (`'na'+'mzu'` reads `namzu`),
 * split at the characters that group or separate (`(`, `)`, `,`, `=`, `;`, `{`, `}`, `[`, `]`, `.` is kept),
 * so a method call or a hashtable that holds the CLI and a person-only verb is read like a command line.
 */
function textWords(raw: string): Word[] {
	return raw
		.replace(/[`'"+!]/g, '')
		.split(/[\s,()=;{}[\]]+/)
		.filter((part) => part !== '')
		.map((part) => ({ value: part, dynamic: part.includes('$'), quoted: false, parameter: false }))
}

/** Words that make git or ripgrep run a command out of what they are given. */
const RUNS_A_COMMAND =
	/^(?:-x|--exec(?:=.*)?|--extcmd(?:=.*)?|--pre(?:=.*)?|--hostname-bin(?:=.*)?|--(?:tree|index|msg|env|commit|parent|tag-name|subdirectory)-filter(?:=.*)?|run|foreach|-c|--config-env.*|--upload-pack.*|--receive-pack.*|--exec-path.*|alias\..*|core\..*|.*=!.*|!.*)$/i

/** Text that runs a string as code from inside an expression: whatever string it is given cannot be read. */
const RUNS_TEXT = /scriptblock\]::create|invokescript|\.invoke\(/i

/** Methods and objects that start a program or run text from inside an expression. */
const RUNS_FROM_EXPRESSION =
	/scriptblock\]::create|\.invoke\(|invokescript|invokecommand|process\]::start|createprocess|interaction\]::shell|wscript\.shell|shell\.application|shellexecute|\.run\(|\.exec\(|\.create\(|win32_process|wmiclass/i

function plain(value: string, quoted = false): Word {
	return {
		value,
		dynamic: false,
		quoted,
		parameter: !quoted && /^-[A-Za-z?]/.test(value),
	}
}

interface Tokens {
	readonly commands: readonly Command[]
	readonly unbalanced: boolean
}

const OPEN_FOR: Readonly<Record<string, string>> = { '(': ')', '{': '}' }

/** The index of the `)` that closes a `$(` at `from` (the index after the `$(`), or -1. */
function closingParen(text: string, from: number): number {
	let depth = 1
	let quote = ''
	for (let i = from; i < text.length; i++) {
		const c = text[i] as string
		if (quote !== '') {
			if (c === '`' && quote === '"') i++
			else if (c === quote) quote = ''
			continue
		}
		if (c === "'" || c === '"') quote = c
		else if (c === '(') depth++
		else if (c === ')' && --depth === 0) return i
	}
	return -1
}

/**
 * The tolerant tokenizer: statements, pipelines and the commands inside groups, sub-expressions and
 * script blocks, with each word marked literal or built. It keeps what the lexer refuses; it is a reader
 * of the line, not an interpreter.
 */
function tokenize(line: string): Tokens {
	const out: Command[] = []
	let unbalanced = false
	let pipelines = 0
	const n = line.length

	/** Reads commands from `start` to the `closer` (or the end), and returns the index after it. */
	const run = (start: number, closer: string | null, nested: boolean): number => {
		let words: Word[] = []
		let position = 0
		let pipeline = pipelines++
		let redirected = false
		let skipTarget = false
		let value = ''
		let dynamic = false
		let quoted = false
		let started = false
		const endCommand = (): void => {
			if (words.length > 0) out.push({ words, position, pipeline, nested, redirected })
			words = []
			redirected = false
			skipTarget = false
		}
		const endStatement = (): void => {
			endCommand()
			position = 0
			pipeline = pipelines++
		}
		const flush = (): void => {
			if (started) {
				if (skipTarget) skipTarget = false
				else
					words.push({
						value,
						dynamic,
						quoted,
						parameter: !quoted && !dynamic && /^-[A-Za-z?]/.test(value),
					})
			}
			value = ''
			dynamic = false
			quoted = false
			started = false
		}
		let i = start
		while (i < n) {
			const c = line[i] as string
			if (closer !== null && c === closer) {
				flush()
				endCommand()
				return i + 1
			}
			if (c === '\n' || c === '\r') {
				flush()
				if (!/\|[ \t]*$/.test(line.slice(0, i))) endStatement()
				i++
				continue
			}
			if (c === ' ' || c === '\t') {
				flush()
				i++
				continue
			}
			if (c === '#' && !started) {
				while (i < n && line[i] !== '\n' && line[i] !== '\r') i++
				continue
			}
			if (c === '<' && line[i + 1] === '#') {
				flush()
				const close = line.indexOf('#>', i + 2)
				if (close < 0) {
					unbalanced = true
					return n
				}
				i = close + 2
				continue
			}
			if (c === ';') {
				flush()
				endStatement()
				i++
				continue
			}
			if (c === '|') {
				flush()
				endCommand()
				if (line[i + 1] === '|') {
					position = 0
					pipeline = pipelines++
					i += 2
				} else {
					position++
					i++
				}
				continue
			}
			if (c === '&') {
				flush()
				if (line[i + 1] === '&') {
					endStatement()
					i += 2
					continue
				}
				// The call operator: the word after it is the program.
				if (words.length === 0) words.push(plain('&'))
				i++
				continue
			}
			if (c === '>' || c === '<') {
				// `2>`, `*>`: a stream number in front belongs to the operator.
				if (started && /^[0-9*]$/.test(value) && !quoted && !dynamic) {
					value = ''
					started = false
				} else flush()
				const m = /^(?:>>?|<)(?:&[0-9])?/.exec(line.slice(i))
				const op = m?.[0] ?? c
				i += op.length
				if (/&[0-9]$/.test(op)) continue
				if (c === '>') redirected = true
				skipTarget = true
				continue
			}
			if (
				c === '(' ||
				c === '{' ||
				(c === '$' && line[i + 1] === '(') ||
				(c === '@' && /[({]/.test(line[i + 1] ?? ''))
			) {
				// A group, sub-expression, array or script block: what is inside is read as commands, and
				// the word it makes in this command is not written out.
				const opener = c === '$' || c === '@' ? (line[i + 1] as string) : c
				const open = c === '$' || c === '@' ? i + 2 : i + 1
				const end = run(open, OPEN_FOR[opener] ?? ')', true)
				value += line.slice(i, end)
				dynamic = true
				started = true
				i = end
				if (end >= n && !/[)}]$/.test(line)) unbalanced = true
				continue
			}
			if (c === ')' || c === '}') {
				// A closer with nothing open.
				unbalanced = true
				i++
				continue
			}
			if (c === '`') {
				started = true
				if (i + 1 < n && line[i + 1] !== '\n' && line[i + 1] !== '\r') value += line[i + 1]
				i += 2
				continue
			}
			if (c === "'") {
				let j = i + 1
				let text = ''
				let closed = false
				while (j < n) {
					if (line[j] === "'") {
						if (line[j + 1] === "'") {
							text += "'"
							j += 2
							continue
						}
						closed = true
						break
					}
					text += line[j]
					j++
				}
				if (!closed) unbalanced = true
				value += text
				started = true
				quoted = true
				i = j + 1
				continue
			}
			if (c === '"') {
				let j = i + 1
				let text = ''
				let closed = false
				while (j < n) {
					const d = line[j] as string
					if (d === '`') {
						text += line[j + 1] ?? ''
						j += 2
						continue
					}
					if (d === '"') {
						if (line[j + 1] === '"') {
							text += '"'
							j += 2
							continue
						}
						closed = true
						break
					}
					if (d === '$' && line[j + 1] === '(') {
						// A sub-expression in a string runs its commands.
						const close = closingParen(line, j + 2)
						const end = close < 0 ? n : close
						const inner = tokenize(line.slice(j + 2, end))
						for (const command of inner.commands) out.push({ ...command, nested: true })
						if (inner.unbalanced) unbalanced = true
						text += line.slice(j, close < 0 ? n : close + 1)
						dynamic = true
						j = close < 0 ? n : close + 1
						continue
					}
					if (d === '$' && /[a-zA-Z_{?:]/.test(line[j + 1] ?? '')) dynamic = true
					text += d
					j++
				}
				if (!closed) unbalanced = true
				value += text
				started = true
				quoted = true
				i = j + 1
				continue
			}
			if (
				c === '@' &&
				(line[i + 1] === "'" || line[i + 1] === '"') &&
				/^@['"][ \t]*[\r\n]/.test(line.slice(i, i + 12))
			) {
				// A here-string runs to the closing `'@` or `"@` at the start of a line.
				const quote = line[i + 1] as string
				const close = line.indexOf(`\n${quote}@`, i + 2)
				if (close < 0) unbalanced = true
				const body = close < 0 ? line.slice(i + 2) : line.slice(i + 2, close)
				value += body.replace(/^[ \t]*\r?\n/, '')
				started = true
				quoted = true
				if (quote === '"' && /\$[a-zA-Z_{(]/.test(body)) dynamic = true
				i = close < 0 ? n : close + 3
				continue
			}
			if (
				c === '$' ||
				(c === '@' && !started && /^@[A-Za-z_][\w:]*(?![\w:/@.\\-])/.test(line.slice(i)))
			) {
				// A variable or a splat (an `@` inside a word, as in `@namzu/cli@latest`, is only a letter).
				const m = /^[$@](?:\{[^}]*\}|[A-Za-z_][\w:]*|[?^$])/.exec(line.slice(i))
				value += m?.[0] ?? c
				dynamic = true
				started = true
				i += m?.[0].length ?? 1
				continue
			}
			if (c === '[' || c === ']' || c === '*' || c === '?') {
				// A type, an index or a wildcard: the word is not written out.
				value += c
				dynamic = true
				started = true
				i++
				continue
			}
			value += c
			started = true
			i++
		}
		flush()
		endCommand()
		if (closer !== null) unbalanced = true
		return n
	}
	run(0, null, false)
	return { commands: out, unbalanced }
}

/** The commands of a line: the SDK lexer's when it reads the whole line, else the tolerant tokenizer's. */
function commandsOf(line: string): Tokens {
	const lexed = lexPowerShellLine(line, { edition: '7' })
	if (lexed.complete) {
		return {
			unbalanced: false,
			commands: lexed.commands.map((command) => ({
				words: command.words.map((w) => ({
					value: w.value,
					dynamic: false,
					quoted: w.quoted,
					parameter: w.kind === 'parameter',
				})),
				position: command.position,
				pipeline: command.pipeline,
				nested: false,
				redirected: lexed.redirections.length > 0,
			})),
		}
	}
	return tokenize(line)
}

/** The words of a command without its call operators, split into the program and what it is handed. */
function split(command: Command): { head: Word | undefined; args: readonly Word[] } {
	let at = 0
	while (
		command.words[at] &&
		!command.words[at]?.quoted &&
		/^[&.]$/.test(command.words[at]?.value ?? '')
	)
		at++
	return { head: command.words[at], args: command.words.slice(at + 1) }
}

/** Start-Process: the program and the argument list, whichever way they are given. */
function processParts(args: readonly Word[]): { file: Word | undefined; argv: Word[] } {
	let file: Word | undefined
	const argv: Word[] = []
	for (let i = 0; i < args.length; i++) {
		const w = args[i] as Word
		const key = w.value.toLowerCase()
		if (w.parameter) {
			if (START_SWITCHES.has(key)) continue
			if (START_VALUES.has(key)) {
				i++
				continue
			}
			const next = args[i + 1]
			if (next === undefined) continue
			if (/^-(?:f(?:i(?:l(?:e(?:p(?:a(?:t(?:h)?)?)?)?)?)?)?)$/.test(key)) file = next
			else argv.push(next)
			i++
			continue
		}
		if (file === undefined) file = w
		else argv.push(w)
	}
	return { file, argv }
}

/** Reads one PowerShell line for a person-only CLI command. */
export function readPowerShellSendLine(
	line: string,
	other: OtherShellReader,
	depth = 0,
): PowerShellSendReading {
	let visible: string | null = null
	let unread: string | null = null
	const refuse = (why: string): void => {
		visible ??= why
	}
	const ask = (why: string): void => {
		unread ??= why
	}
	const merge = (reading: PowerShellSendReading): void => {
		if (reading.visible !== null) refuse(reading.visible)
		if (reading.unread !== null) ask(reading.unread)
	}
	const done = (): PowerShellSendReading => ({ visible, unread })
	if (depth > MAX_DEPTH) {
		if (mentionsCli(line)) ask(UNREAD_BUILT)
		return done()
	}
	const { commands, unbalanced } = commandsOf(line)
	if (unbalanced && mentionsCli(line) && GUARDED_WORD.test(line)) ask(UNREAD_BUILT)
	const mentioned = mentionsCli(line)

	// A name made for the CLI by `Set-Alias`: a later command by that name is the CLI. A name made by
	// `Set-Alias`, `New-Alias`, `function` or `filter` for anything else is still a name the reader cannot
	// follow: a later command by that name is asked about when it carries a person-only verb.
	const cliNames = new Set<string>()
	const madeNames = new Set<string>()
	for (const command of commands) {
		const { head, args } = split(command)
		if (head === undefined || head.dynamic) continue
		const headName = head.value.toLowerCase()
		if (FUNCTION_MAKERS.has(headName)) {
			const made = args.find((w) => !w.parameter)
			if (made !== undefined) madeNames.add(programName(made.value))
			continue
		}
		if (!ALIAS_MAKERS.has(headName)) continue
		const values = args.filter((w) => !w.parameter)
		for (const w of values) madeNames.add(programName(w.value))
		if (values.some((w) => !w.dynamic && namesCli(w.value)))
			for (const w of values) if (!namesCli(w.value)) cliNames.add(programName(w.value))
	}
	const isCli = (w: Word): boolean =>
		!w.dynamic && (namesCli(w.value) || cliNames.has(programName(w.value)))

	/** The first command of the line whose words, flattened, run the CLI with a person-only verb. */
	const judgeWords = (words: readonly Word[]): 'visible' | 'ask' | null => {
		const flat = words.filter((w) => !w.parameter || true).flatMap(splitText)
		const at = flat.findIndex(isCli)
		return at < 0 ? null : judgeArguments(flat.slice(at + 1))
	}

	/**
	 * The raw text of a command that is not a plain print or search, read as words: a person-only command
	 * written inside an argument, a hashtable or a method call (`CommandLine='namzu send x'`) is a question.
	 */
	const textNet = (command: Command): void => {
		const text = command.words
			.filter((w) => !w.value.startsWith('{'))
			.map((w) => w.value)
			.join(' ')
		if (judgeWords(textWords(text)) !== null) ask(UNREAD_BUILT)
	}

	let writesText = false
	// How many commands write text: a script put together out of several writes is read as one only
	// when the writes are put back together, which the text of the line alone does not do.
	let writeCount = 0
	let textNamesOperation = false
	let runsFile = false
	let copiesCli = false
	let runsProgram = false
	for (const command of commands) {
		const { head, args } = split(command)
		if (head === undefined) continue
		const calls = command.words.length > args.length + 1
		const name = head.dynamic ? '' : head.value.toLowerCase()
		const program = head.dynamic ? '' : programName(head.value)

		// A string made into code inside an expression (`[scriptblock]::Create($t).Invoke()`) is unreadable.
		if (!TEXT_ONLY.has(name) && !WRITERS.has(name)) {
			const joined = command.words
				.filter((w) => !w.value.startsWith('{'))
				.map((w) => w.value)
				.join(' ')
			if (RUNS_TEXT.test(joined)) ask(UNREAD_BUILT)
		}
		// `git -c alias.x='!namzu send x' x`: a value handed to git's `-c` is run as a command.
		if (program === 'git') {
			const configured = args.filter((_, index) => args[index - 1]?.value === '-c')
			if (judgeWords(textWords(configured.map((w) => w.value).join(' '))) !== null)
				ask(UNREAD_BUILT)
		}

		// A program that runs another program it is handed: `git rebase -x 'namzu send x'`, `git bisect run`,
		// `git submodule foreach`, `git filter-branch --tree-filter`, `git difftool -x`, `git config alias.x '!…'`,
		// `rg --pre 'namzu send x'`. The words are read as the line they hold.
		if ((program === 'git' || program === 'rg') && args.some((w) => RUNS_A_COMMAND.test(w.value))) {
			if (judgeWords(textWords(args.map((w) => w.value).join(' '))) !== null) ask(UNREAD_BUILT)
		}

		// A command's own words are text: when it writes a file, the text may be a script naming the CLI.
		if (WRITERS.has(name) || command.redirected) {
			writesText = true
			writeCount++
		}
		if (command.redirected || head.quoted || WRITERS.has(name) || TEXT_ONLY.has(name)) {
			const texts = command.words.flatMap(splitText)
			const at = texts.findIndex(isCli)
			if (at >= 0 && judgeArguments(texts.slice(at + 1)) === 'visible') textNamesOperation = true
		}

		if (head.dynamic) {
			runsProgram = true
			const verdict = judgeArguments(args)
			if (verdict === 'visible') ask(UNREAD_BUILT)
			else if (mentioned && (verdict === 'ask' || (calls && args.length === 0))) ask(UNREAD_BUILT)
			// Neither the program nor its first argument is written out (`& $a $b x`, `& $cmd @args`): nothing on
			// the line says what runs, so a person is asked, whether or not the line names the CLI.
			else if (calls && args[0]?.dynamic === true && !head.value.startsWith('{')) ask(UNREAD_BUILT)
			if (
				/comspec|cmd|pwsh|powershell/i.test(head.value) &&
				args.some((w, index) => w.dynamic && SHELL_CODE_FLAGS.test(args[index - 1]?.value ?? ''))
			)
				ask(UNREAD_BUILT)
			if (RUNS_FROM_EXPRESSION.test(head.value)) {
				// A program started from inside an expression (`[scriptblock]::Create(…).Invoke()`,
				// `[Diagnostics.Process]::Start(…)`, a COM shell's `.Run(…)`).
				const inText = judgeWords(textWords(command.words.map((w) => w.value).join(' ')))
				if (inText !== null || mentioned || ENCODING_HINT.test(line)) ask(UNREAD_BUILT)
			} else if (!head.value.startsWith('{')) textNet(command)
			continue
		}
		if (ALIAS_MAKERS.has(name)) continue
		// A name the line made for something the reader cannot follow, called with a person-only verb.
		if (!isCli(head) && madeNames.has(program) && !FUNCTION_MAKERS.has(name)) {
			const verdict = judgeArguments(args)
			if (verdict === 'visible' || (verdict === 'ask' && mentioned)) ask(UNREAD_BUILT)
		}
		if (COPIERS.has(name)) {
			const names = command.words.some(
				(w) =>
					(!w.dynamic && namesCli(w.value)) || (w.dynamic && /namzu|bin\.[cm]?js/i.test(w.value)),
			)
			if (names && name !== 'new-item' && name !== 'ni') copiesCli = true
			else if (
				names &&
				/symboliclink|hardlink|junction/i.test(command.words.map((w) => w.value).join(' '))
			)
				copiesCli = true
			continue
		}
		if (isCli(head)) {
			runsProgram = true
			const verdict = judgeArguments(args)
			if (verdict === 'visible') refuse(VISIBLE_CLI)
			else if (verdict === 'ask') ask(UNREAD_BUILT)
			continue
		}
		if (TEXT_ONLY.has(name) || WRITERS.has(name)) continue

		if (EXPRESSION_RUNNERS.has(name)) {
			runsProgram = true
			const values = args.filter((w) => !w.parameter)
			for (const w of values) if (w.quoted) merge(readPowerShellSendLine(w.value, other, depth + 1))
			const stdin = command.position > 0 && values.length === 0
			// Text that is built or decoded at run time cannot be read, whatever it names.
			if (values.some((w) => w.dynamic && !w.quoted)) ask(UNREAD_BUILT)
			if (stdin) readsStdin(commands, command, isCli, refuse, ask)
			continue
		}
		if (PROCESS_STARTERS.has(name)) {
			runsProgram = true
			runsFile = true
			const { file, argv } = processParts(args)
			if (file === undefined) continue
			// The program, or the code a shell is handed, is not written out: nothing says what starts.
			if (
				(file.dynamic && argv.some((w) => w.dynamic)) ||
				(!file.dynamic && SHELLS.test(programName(file.value)) && argv.some((w) => w.dynamic))
			)
				ask(UNREAD_BUILT)
			if (file.dynamic) {
				const verdict = judgeArguments(argv)
				if (verdict === 'visible' || (verdict === 'ask' && mentioned)) ask(UNREAD_BUILT)
				else if (argv.some((w) => w.dynamic) && mentioned) ask(UNREAD_BUILT)
				continue
			}
			if (isCli(file)) {
				const verdict = judgeArguments(argv)
				if (verdict === 'visible') refuse(VISIBLE_CLI)
				else if (verdict === 'ask') ask(UNREAD_BUILT)
				continue
			}
			const verdict = judgeWords(argv)
			if (verdict === 'visible') refuse(VISIBLE_CLI)
			else if (verdict === 'ask') ask(UNREAD_BUILT)
			if (SHELLS.test(programName(file.value)))
				readShellText(programName(file.value), argv, other, depth, merge)
			continue
		}
		if (SHELLS.test(program)) {
			runsProgram = true
			runsFile = true
			readShellText(program, args, other, depth, merge)
			const verdict = judgeWords(args)
			if (verdict === 'visible') refuse(VISIBLE_CLI)
			else if (verdict === 'ask') ask(UNREAD_BUILT)
			// The code handed to the shell is not written out (`pwsh -Command $c`, `cmd /c $c`).
			if (args.some((w, index) => w.dynamic && SHELL_CODE_FLAGS.test(args[index - 1]?.value ?? '')))
				ask(UNREAD_BUILT)
			const hasCode = args.some((w) => !w.parameter && w.value !== '' && w.value !== '-')
			if (command.position > 0 && !hasCode) readsStdin(commands, command, isCli, refuse, ask)
			continue
		}
		if (SCRIPT_FILE.test(head.value) || /^(?:invoke-item|ii)$/.test(name)) {
			runsProgram = true
			runsFile = true
			const verdict = judgeWords(args)
			if (verdict === 'visible') refuse(VISIBLE_CLI)
			else if (verdict === 'ask') ask(UNREAD_BUILT)
			continue
		}
		runsProgram = true
		if (calls) runsFile = true
		// Any other program: the CLI among the words it is handed (`node dist/bin.js send`, `npx @namzu/cli send`,
		// `cmd /c namzu send`).
		const verdict = judgeWords(args)
		if (verdict === 'visible') refuse(VISIBLE_CLI)
		else if (verdict === 'ask') ask(UNREAD_BUILT)
		else if (!SHELLS.test(program)) textNet(command)
		if (verdict === null && LAUNCHERS.test(program) && args.some((w) => w.dynamic)) {
			// `node $script send`: a launcher handed a program that is not written out.
			const after = judgeArguments(args)
			if (after === 'visible' || (after === 'ask' && mentioned)) ask(UNREAD_BUILT)
		}
	}
	// Text a line writes and then runs as a script: the reader cannot see the script, but the text names the
	// CLI and a person-only verb.
	if (writesText && textNamesOperation && runsFile && visible === null) refuse(VISIBLE_SCRIPT)
	else if (writesText && mentioned && GUARDED_WORD.test(line) && runsFile && visible === null)
		ask(UNREAD_SCRIPT)
	else if (
		writeCount >= 2 &&
		(mentioned || GUARDED_WORD.test(line)) &&
		runsFile &&
		visible === null
	)
		ask(UNREAD_SCRIPT)
	if (copiesCli && runsProgram) refuse(VISIBLE_COPY)
	return done()
}

/** `echo 'namzu send x' | iex`: what an earlier command of the pipeline hands a command that runs its input. */
function readsStdin(
	commands: readonly Command[],
	consumer: Command,
	isCli: (w: Word) => boolean,
	refuse: (why: string) => void,
	ask: (why: string) => void,
): void {
	const earlier = commands.filter(
		(c) => c.pipeline === consumer.pipeline && c.position < consumer.position,
	)
	const words = earlier.flatMap((c) => c.words).flatMap(splitText)
	const at = words.findIndex(isCli)
	if (at >= 0) {
		const verdict = judgeArguments(words.slice(at + 1))
		if (verdict === 'visible') refuse(VISIBLE_CLI)
		else if (verdict === 'ask') ask(UNREAD_BUILT)
		return
	}
	// What a command runs from its input cannot be read when the input is not text written on the line.
	ask(UNREAD_BUILT)
}

/** The text a shell is handed with `-Command`, `-c` or `/c`: read as the line of the shell it is. */
function readShellText(
	shell: string,
	args: readonly Word[],
	other: OtherShellReader,
	depth: number,
	merge: (reading: PowerShellSendReading) => void,
): void {
	// The words after the code flag, however the line cut them up: `cmd /c n^amzu send x` hands cmd one
	// command line, and cmd takes the carets out of it.
	const flat = args.flatMap(splitText)
	const flagAt = flat.findIndex((w) =>
		shell === 'cmd'
			? /^\/[ckr]$/i.test(w.value)
			: shell === 'pwsh' || shell === 'powershell'
				? isPowerShellCodeFlag(w.value)
				: false,
	)
	if (flagAt >= 0 && flagAt < flat.length - 1) {
		const joined = flat
			.slice(flagAt + 1)
			.map((w) => w.value)
			.join(' ')
		if (shell === 'cmd') merge(other(joined, 'cmd'))
		else merge(readPowerShellSendLine(joined, other, depth + 1))
	}
	for (const w of args) {
		if (w.parameter || !/\s/.test(w.value)) continue
		if (shell === 'pwsh' || shell === 'powershell')
			merge(readPowerShellSendLine(w.value, other, depth + 1))
		else if (shell === 'cmd') merge(other(w.value, 'cmd'))
		else merge(other(w.value, 'bash'))
	}
}
