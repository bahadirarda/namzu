/**
 * The shell that runs one line from a reply's code box, in a new terminal tab.
 *
 * The line is handed to the shell as an argument rather than typed at its prompt: nothing a start-up
 * script asks can swallow it, and the shell can say where its output begins and ends. It says so with
 * two control sequences no terminal draws (`shared/command-marks.ts`). After the line the tab goes on
 * as an ordinary shell of the person's.
 */
import { type CommandShell, commandMark } from '../shared/command-marks.js'
import {
	type ShellChoice,
	type ShellEnvironment,
	type TerminalLaunch,
	resolveShell,
} from '../shared/terminal-tabs.js'

export interface CommandHost extends TerminalLaunch {
	shell: CommandShell
}

/**
 * Where a line from a reply runs: the terminal's own shell, and on Windows PowerShell, the one
 * shell there a reply's line is written for. None where the person chose Command Prompt or WSL, or
 * where no PowerShell is installed.
 */
export function commandShell(choice: ShellChoice, host: ShellEnvironment): CommandHost | undefined {
	if (host.platform !== 'win32') {
		const launch = resolveShell(choice, host)
		return { ...launch, shell: launch.title === 'pwsh' ? 'powershell' : 'posix' }
	}
	// A choice of WSL that is not installed falls back to the automatic one, as the terminal does.
	if (choice === 'cmd' || (choice === 'wsl' && host.find('wsl.exe'))) return undefined
	const pwsh = host.find('pwsh.exe')
	const windows = host.find('powershell.exe')
	const command = choice === 'powershell' && windows ? windows : (pwsh ?? windows)
	if (!command) return undefined
	return command === windows
		? { command, args: ['-NoLogo'], title: 'Windows PowerShell', shell: 'powershell5' }
		: { command, args: ['-NoLogo'], title: 'PowerShell', shell: 'powershell' }
}

/**
 * The shells that read `eval` and `trap` as POSIX says, so the line runs in the shell that stays,
 * and how each is asked. zsh's `command` reaches only programs; elsewhere it keeps a line that does
 * not parse from ending the script around it.
 */
const EVALS = new Map([
	['zsh', 'eval'],
	['bash', 'command eval'],
	['sh', 'command eval'],
	['dash', 'command eval'],
	['ash', 'command eval'],
	['ksh', 'command eval'],
])

/**
 * The line, shown as it would be at a prompt, then run between the two marks, and the shell that
 * stays. An interrupt goes straight to that shell, so the rest of the line is dropped, as a prompt
 * drops it. The names are read into variables first: the line is run with no arguments of its own.
 */
function posixScript(mark: string, run: string): string {
	return [
		'namzu_shell=$0 namzu_line=$1',
		'set --',
		// Without job control the command shares the shell's group, so an interrupt reaches both.
		'set +m',
		`printf '%s\\n' "\\$ $namzu_line"`,
		`namzu_end() { trap - INT; printf '\\033]${commandMark(mark, 'end')}\\007'; exec "$namzu_shell" -i; }`,
		'trap namzu_end INT',
		`printf '\\033]${commandMark(mark, 'begin')}\\007'`,
		run,
		'namzu_end',
	].join('\n')
}

function powershellScript(mark: string, line: string): string {
	const write = (edge: 'begin' | 'end') =>
		`[Console]::Write([char]27 + ']${commandMark(mark, edge)}' + [char]7)`
	const encoded = Buffer.from(line, 'utf8').toString('base64')
	return [
		// Decoded rather than written in, so no quote in the line can end this script's own.
		`$namzuLine = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))`,
		'Write-Host "PS> $namzuLine"',
		// The begin mark is written inside the block, so whoever has read it can interrupt the line and
		// still be told it is over: an error that ends it is said before the end mark, and `finally`
		// runs on an interrupt too.
		// `Out-Default` is what a prompt uses. It leaves a program the terminal to print to, where
		// `Out-Host` gives it a pipe, and draws a table before the end mark rather than after it.
		`try { ${write('begin')}; Invoke-Expression $namzuLine | Out-Default } catch { Write-Host $_.Exception.Message -ForegroundColor Red } finally { ${write('end')} }`,
	].join('\n')
}

export function commandLaunch(host: CommandHost, line: string, mark: string): TerminalLaunch {
	const { command, title, shell } = host
	if (shell !== 'posix')
		return {
			command,
			title,
			args: [
				'-NoLogo',
				'-NoExit',
				'-EncodedCommand',
				Buffer.from(powershellScript(mark, line), 'utf16le').toString('base64'),
			],
		}
	// A shell that reads another language (fish, tcsh) runs the line as its own child, which `sh` marks.
	const evaluate = EVALS.get(title)
	return evaluate
		? {
				command,
				title,
				args: ['-i', '-c', posixScript(mark, `${evaluate} "$namzu_line"`), command, line],
			}
		: {
				command: '/bin/sh',
				title,
				args: ['-c', posixScript(mark, '"$namzu_shell" -i -c "$namzu_line"'), command, line],
			}
}
