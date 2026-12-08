/**
 * How a shell command's exit code is judged.
 *
 * Some programs use a non-zero status to answer a question rather than to
 * report a failure: `grep` exits 1 when nothing matched, `diff` exits 1 when
 * the files differ, `test` exits 1 when the condition is false. Reading those
 * as failures turns a normal answer into a red error and sends the model off
 * to "fix" it. Every other command keeps the plain rule: non-zero is a failure.
 *
 * The command is judged by the last command on its line (the one whose status
 * the shell reports), but only when nothing earlier in an `&&` chain could
 * have supplied that status: after `cd missing && grep x f` a 1 may come from
 * `cd`, so the line is judged by the plain rule. Leading `VAR=value`
 * assignments and a leading `env` set the program's environment and do not
 * change which program ran, so they are skipped: `LC_ALL=C grep x f` is grep.
 * Words are read the way the shell reads them, so `LABEL="two words" grep x f`
 * is one assignment and then grep. An `env` whose program is not visible on
 * the line (`env -S 'false; grep x f'`) is left unclassified: the plain rule.
 */

/** What an exit code means for one command line. */
export interface ExitJudgement {
	/** The command failed. */
	readonly isError: boolean
	/** A short plain sentence for a non-zero status that is not a failure. */
	readonly note?: string
}

/** Longest line the splitter reads; a longer one gets the plain rule. */
const MAX_COMMAND_CHARS = 10_000

const PLAIN_FAILURE: ExitJudgement = { isError: true }

interface Parsed {
	/** Command texts in order, with the separator that preceded each. */
	readonly segments: readonly string[]
	readonly separators: readonly string[]
}

/**
 * Cut a line at unquoted `|`, `|&`, `||`, `&&`, `;`, `&` and newlines.
 * Undefined when the line has a shape this reading does not follow (an open
 * quote, a subshell or group, a here-document): the caller then keeps the
 * plain rule, which is the safe reading.
 */
function split(command: string): Parsed | undefined {
	const segments: string[] = []
	const separators: string[] = []
	let current = ''
	let pending = ''
	let quote: '"' | "'" | null = null
	const push = (): void => {
		segments.push(current)
		separators.push(pending)
		current = ''
	}
	for (let i = 0; i < command.length; i++) {
		const ch = command.charAt(i)
		const next = command.charAt(i + 1)
		if (quote === "'") {
			if (ch === "'") quote = null
			current += ch
			continue
		}
		if (ch === '\\') {
			current += ch + next
			i += 1
			continue
		}
		if (ch === '`') {
			const end = command.indexOf('`', i + 1)
			if (end === -1) return undefined
			current += command.slice(i, end + 1)
			i = end
			continue
		}
		if (ch === '$' && (next === '(' || next === '{')) {
			const close = next === '(' ? ')' : '}'
			let depth = 0
			let j = i + 1
			for (; j < command.length; j++) {
				const c = command.charAt(j)
				if (c === next) depth += 1
				else if (c === close && --depth === 0) break
			}
			if (j >= command.length) return undefined
			current += command.slice(i, j + 1)
			i = j
			continue
		}
		if (quote === '"') {
			if (ch === '"') quote = null
			current += ch
			continue
		}
		if (ch === '"' || ch === "'") {
			quote = ch
			current += ch
			continue
		}
		if (ch === '(' || ch === ')') return undefined
		if (ch === '<' && next === '<' && command.charAt(i + 2) !== '<') return undefined
		if (ch === '>' && next === '&') {
			// `2>&1` and `>&2` are redirects, not a background `&`.
			current += ch + next
			i += 1
			continue
		}
		if (ch === '&' && command.charAt(i - 1) === '>') {
			current += ch
			continue
		}
		if (ch === '|' || ch === '&' || ch === ';' || ch === '\n') {
			let sep = ch
			if ((ch === '|' || ch === '&') && next === ch) {
				sep = ch + ch
				i += 1
			} else if (ch === '|' && next === '&') {
				sep = '|&'
				i += 1
			}
			push()
			pending = sep === '\n' ? ';' : sep
			continue
		}
		current += ch
	}
	if (quote !== null) return undefined
	push()
	// A trailing separator (`a;`) leaves an empty last segment: drop it.
	const kept: string[] = []
	const keptSeparators: string[] = []
	segments.forEach((segment, index) => {
		if (segment.trim().length === 0) return
		kept.push(segment.trim())
		keptSeparators.push(separators[index] ?? '')
	})
	return kept.length === 0 ? undefined : { segments: kept, separators: keptSeparators }
}

/**
 * Whether an earlier command in an `&&` chain could be the one whose status
 * the line ended with: the last pipeline is joined to what precedes it by `&&`.
 */
function followsAndChain(parsed: Parsed): boolean {
	let index = parsed.segments.length - 1
	// Walk back over the pipeline the last command belongs to.
	while (index > 0 && (parsed.separators[index] === '|' || parsed.separators[index] === '|&')) {
		index -= 1
	}
	return parsed.separators[index] === '&&'
}

const NO_MATCHES = 'No matches found'

const SEARCH_WORDS = new Set(['grep', 'rg', 'egrep', 'fgrep'])

/** The subcommand of a `git` line, skipping global options (`-C <dir>`, `-c <k=v>`). */
function gitSubcommand(words: readonly string[]): string | undefined {
	if (words[0] !== 'git') return undefined
	for (let i = 1; i < words.length; i++) {
		const word = words[i] as string
		if (word.startsWith('-')) {
			if (word === '-C' || word === '-c') i += 1
			continue
		}
		return word
	}
	return undefined
}

/** A shell name: what may stand before the `=` of an assignment. */
const ASSIGNMENT_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

const WHITESPACE = /\s/

/** One word of a command line, with the quoting the shell would remove. */
interface Word {
	readonly value: string
	/** A leading `VAR=value` assignment: its name and `=` are both unquoted. */
	readonly assignment: boolean
}

/**
 * Cut a command into words the way the shell does: on unquoted whitespace,
 * with quotes removed and a backslash escaping the next character. Undefined
 * when a quote is left open; the caller then keeps the plain rule.
 *
 * An assignment is a word whose unquoted `NAME=` comes first: the value may
 * be quoted and hold spaces, so `LABEL="two words" grep x f` is an assignment
 * followed by grep, never a program named `two`.
 */
function words(command: string): Word[] | undefined {
	const found: Word[] = []
	let i = 0
	while (i < command.length) {
		while (i < command.length && WHITESPACE.test(command.charAt(i))) i += 1
		if (i >= command.length) break
		let value = ''
		let name = ''
		let plainName = true
		let assignment = false
		while (i < command.length && !WHITESPACE.test(command.charAt(i))) {
			const ch = command.charAt(i)
			if (ch === '\\') {
				const escaped = command.charAt(i + 1)
				if (escaped === '') return undefined
				value += escaped
				plainName = false
				i += 2
				continue
			}
			if (ch === "'") {
				const end = command.indexOf("'", i + 1)
				if (end === -1) return undefined
				value += command.slice(i + 1, end)
				plainName = false
				i = end + 1
				continue
			}
			if (ch === '"') {
				let j = i + 1
				let closed = false
				while (j < command.length) {
					const inner = command.charAt(j)
					if (inner === '\\') {
						value += command.charAt(j + 1)
						j += 2
						continue
					}
					if (inner === '"') {
						closed = true
						j += 1
						break
					}
					value += inner
					j += 1
				}
				if (!closed) return undefined
				plainName = false
				i = j
				continue
			}
			value += ch
			if (ch === '=' && !assignment && plainName && ASSIGNMENT_NAME.test(name)) {
				assignment = true
			} else if (!assignment) {
				name += ch
			}
			i += 1
		}
		found.push({ value, assignment })
	}
	return found
}

/** `env` options that take the next word as their argument. */
const ENV_OPTIONS_WITH_ARGUMENT = new Set(['-u', '--unset', '-C', '--chdir'])

/**
 * Where the program starts, or undefined when it is not visible on the line:
 * after any leading `VAR=value` assignments and a leading `env` with its own
 * options and assignments. `LC_ALL=C grep x f` and `env LC_ALL=C grep x f`
 * both run grep, so both are judged as grep.
 *
 * `env -S` and `env --split-string` take a command line of their own as the
 * operand, so the program after them is not the one on the line: the whole
 * word is left unclassified rather than guessed.
 */
function programIndex(words: readonly Word[]): number | undefined {
	let index = 0
	while (true) {
		while (index < words.length && (words[index] as Word).assignment) index += 1
		if (index >= words.length) return undefined
		if ((words[index] as Word).value !== 'env') return index
		index += 1
		// `env` takes its options, then assignments, then the program.
		while (index < words.length) {
			const word = words[index] as Word
			if (word.assignment) {
				index += 1
				continue
			}
			const option = word.value
			if (option === '--') {
				index += 1
				break
			}
			if (!option.startsWith('-') || option === '-') break
			if (option === '-S' || option.startsWith('--split-string')) return undefined
			index += 1
			if (ENV_OPTIONS_WITH_ARGUMENT.has(option)) index += 1
		}
	}
}

function questionNote(command: string): string | undefined {
	const parsed = words(command)
	if (!parsed) return undefined
	const start = programIndex(parsed)
	if (start === undefined) return undefined
	const values = parsed.map((word) => word.value)
	const first = values[start] ?? ''
	if (first === 'git') {
		const sub = gitSubcommand(values.slice(start))
		if (sub === 'diff') return 'Files differ'
		if (sub === 'grep') return NO_MATCHES
		return undefined
	}
	if (SEARCH_WORDS.has(first)) return NO_MATCHES
	if (first === 'find') return 'Some directories were inaccessible'
	if (first === 'diff') return 'Files differ'
	if (first === 'test' || first === '[') return 'Condition is false'
	return undefined
}

/**
 * Judge a finished command's exit code.
 *
 * Exit 0 is never a failure. For `grep`, `rg`, `egrep`, `fgrep`, `find`,
 * `diff`, `test`, `[`, `git diff` and `git grep` as the last command of the
 * line, exit 1 is an answer (with a short note) and 2 or more is a failure.
 * Leading `VAR=value` assignments and a leading `env` are skipped before the
 * program is read, so `LC_ALL=C grep x f` is judged as grep. Anything else,
 * a line the reading cannot follow, or an `env` whose command sits in its own
 * operand (`-S`, `--split-string`), fails on any non-zero.
 */
export function judgeExit(command: string, exitCode: number): ExitJudgement {
	if (exitCode === 0) return { isError: false }
	if (exitCode !== 1 || command.length > MAX_COMMAND_CHARS) return PLAIN_FAILURE
	const parsed = split(command)
	if (!parsed || followsAndChain(parsed)) return PLAIN_FAILURE
	const note = questionNote(parsed.segments[parsed.segments.length - 1] as string)
	return note === undefined ? PLAIN_FAILURE : { isError: false, note }
}

const RUNTIME_PROGRAMS = ['node', 'npm', 'npx', 'pnpm', 'python', 'python3', 'cargo', 'rustc']

/**
 * A short next step for a command the shell could not find (exit 127).
 *
 * Only a runtime the model is likely to want again is named; any other missing
 * command keeps the plain failure. The hint points at one lookup and at keeping
 * the working command, so the next attempts do not probe the machine again.
 */
export function commandNotFoundHint(
	exitCode: number | undefined,
	stderr: string,
): string | undefined {
	if (exitCode !== 127) return undefined
	for (const program of RUNTIME_PROGRAMS) {
		const found = new RegExp(`(?:^|[\\s:])${program}: (?:command )?not found`, 'm')
		if (found.test(stderr)) {
			return `[${program} is not on this shell's PATH. Look it up once (command -v ${program}, or the tool's usual install folder) and call it by that full path. On WSL a Windows install is ${program}.exe and takes Windows paths (wslpath -w). Keep the command that works and reuse it.]`
		}
	}
	return undefined
}

/**
 * What to tell the model when git refused to read the folder it ran in as a
 * repository because the folder only looks like a bare one (every command a
 * session starts carries `safe.bareRepository=explicit`).
 */
export function bareRepositoryHint(stderr: string): string | undefined {
	if (!/safe\.bareRepository is 'explicit'/.test(stderr)) return undefined
	return '[git did not treat this folder as a repository: it only looks like a bare one (HEAD, objects and refs outside a .git folder), and git here reads a bare repository only when it is named. For a real bare repository, name it: git --git-dir=. <command>. For a normal checkout, run git from inside the working tree.]'
}
