/**
 * Which blocks of code in a reply can be run from their box: one line, as it is seen, in a language
 * the terminal's shell reads. The person runs it by pressing; nothing here runs anything by itself.
 */
import type { CommandShell } from '../shared/command-marks.js'

const SHELL_LANGUAGES = new Set(['bash', 'sh', 'shell', 'shellscript', 'zsh'])
const POWERSHELL_LANGUAGES = new Set(['powershell', 'ps1', 'pwsh'])

/** What a line in a block of plain text has to begin with to be taken for a command. */
const PROGRAMS = new Set(
	'aws brew bun bunx cargo cd chmod cp curl deno docker gcloud gh git grep kubectl ls mkdir mv namzu node npm npx pip pip3 pnpm python python3 rg rm sed ssh tar uv wget yarn'.split(
		' ',
	),
)

/** Characters that are not seen where they stand: the line shown would not be the line run. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Co}\p{Zl}\p{Zp}]|(?:[\p{Mn}\p{Me}]\p{Mc}*){9,}/u
/** Letters written right to left beside Latin ones are drawn in another order than they are in. */
const RIGHT_TO_LEFT =
	/[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u

/** Words of a POSIX shell that no PowerShell reads. */
const NOT_POWERSHELL =
	/^(?:sudo\s+)?(?:export|source|brew|apt|apt-get)\s|^[A-Za-z_]\w*=|^rm\s+-(?:rf|fr|Rf)\b|^ls\s+-(?:la|al|lh|lah)\b|>\s*\/dev\/null|\s<\s/
/** `curl` with the options Windows PowerShell's own command of that name does not take. */
const NOT_POWERSHELL_5_CURL = /^curl\s(?:.*\s)?-(?:-|H\s+"|[fsSLXIdk][fsSLo]*\b)/

export interface ReplyCommand {
	command: string
	/** The button is there and cannot be pressed: the shell would not read this line. */
	blocked?: true
}

/** A line of plain text that reads as a command and nothing more. */
function namesProgram(line: string): boolean {
	if (/[|&;<>()`$\\]/.test(line)) return false
	const first = /^(?:sudo\s+)?(?:[A-Za-z_]\w*=\S*\s+)*(\S+)/.exec(line.trimStart())?.[1]
	return first !== undefined && (first.startsWith('./') || PROGRAMS.has(first))
}

/** Whether PowerShell would refuse a line written for a POSIX shell. */
function refusedByPowerShell(command: string, shell: CommandShell): boolean {
	// What stands in quotes, behind a comment or past `--%` is not a word of the shell's.
	const bare = command.replace(
		/"(?:`.|[^"`])*"|'[^']*'|\u201C[^\u201D]*\u201D|\s--%[^|&]*|\s#.*/g,
		'""',
	)
	// In a script block a semicolon does not start another command of the line.
	const parts = bare.split(bare.includes('{') ? /&&|\|/ : /&&|[|;]/).map((part) => part.trimStart())
	if (parts.some((part) => NOT_POWERSHELL.test(part))) return true
	if (shell !== 'powershell5') return false
	return /&&|\|\|/.test(bare) || parts.some((part) => NOT_POWERSHELL_5_CURL.test(part))
}

/** The command a block holds, or nothing when its box offers no run. */
export function runnableCommand(
	language: string,
	text: string,
	shell: CommandShell,
): ReplyCommand | undefined {
	const named = language.toLowerCase() || 'text'
	const powershell = shell !== 'posix'
	let command = text.trimEnd()
	if (named === 'text') {
		if (command.startsWith('!')) command = command.replace(/^![ \t]*/, '')
		else if (!namesProgram(command)) return undefined
	} else if (!SHELL_LANGUAGES.has(named) && !(powershell && POWERSHELL_LANGUAGES.has(named)))
		return undefined
	if (!command || /[\r\n]/.test(command) || command.trimStart().startsWith('#')) return undefined
	// A backslash at the end asks a POSIX shell for another line.
	if (!powershell && command.endsWith('\\')) return undefined
	if (UNSEEN.test(command) || (RIGHT_TO_LEFT.test(command) && /[A-Za-z]/.test(command)))
		return undefined
	return powershell && refusedByPowerShell(command, shell)
		? { command, blocked: true }
		: { command }
}
