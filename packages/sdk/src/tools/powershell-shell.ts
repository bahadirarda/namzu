/**
 * Which PowerShell the `powershell` tool runs, how a command is handed to it,
 * and when the tool is offered at all.
 *
 * ## Finding it
 *
 * Only absolute paths, never one inside the working folder, never a name looked
 * up through PATH text. On Windows, in this order:
 *
 * 1. `%ProgramFiles%\PowerShell\7\pwsh.exe`
 * 2. what `where.exe pwsh` prints (the Store package, a per-user install)
 * 3. `%ProgramFiles%\PowerShell\7-preview\pwsh.exe`
 * 4. `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`
 *
 * Off Windows (only where the tool was asked for): `NAMZU_POWERSHELL`, then
 * `/usr/bin/pwsh`, `/usr/local/bin/pwsh`, `/opt/microsoft/powershell/7/pwsh`,
 * `/snap/bin/pwsh`, then absolute PATH entries.
 *
 * The edition is read from the file name: `pwsh` is 7, `powershell` is 5.1.
 * Nothing is started to find that out. A first call checks that the program
 * starts (see {@link runnablePowerShell}) and moves to the next candidate when
 * it does not.
 *
 * ## Handing it a command
 *
 * The same argv the scheduled script runner uses (`powershellArgs`): the script
 * is one base64 argument, so no quoting layer touches a path or a quote; no
 * profile is loaded; nothing is asked of a person; stdin is the null device.
 */

import { execFile, execFileSync } from 'node:child_process'
import { delimiter, isAbsolute, join, posix, win32 } from 'node:path'

import {
	type CommandShell,
	type CommandShellProbe,
	insideDirectory,
	isExecutable,
	powershellArgs,
	windowsProgramName,
} from './command-shell.js'

/** The longest command text the tool accepts: the wrapped script has to fit one command line. */
export const POWERSHELL_TOOL_MAX_COMMAND_CHARS = 10_000

/** The two editions the tool tells the model about. */
export type PowerShellEditionName = '5.1' | '7'

export const POWERSHELL_ENV = 'NAMZU_POWERSHELL'
export const POWERSHELL_TOOL_ENV = 'NAMZU_POWERSHELL_TOOL'

/** A PowerShell, found, with its edition. */
export type PowerShellShell = CommandShell & {
	readonly powershell: true
	readonly powershellEdition: PowerShellEditionName
}

function programFiles(env: NodeJS.ProcessEnv): string {
	return env.ProgramFiles ?? env.PROGRAMFILES ?? 'C:\\Program Files'
}

function systemRoot(env: NodeJS.ProcessEnv): string {
	return env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? 'C:\\Windows'
}

/** The candidate programs, best first, before any is checked. */
export function powerShellCandidates(probe: CommandShellProbe): readonly string[] {
	const out: string[] = []
	const add = (path: string | undefined): void => {
		const candidate = path?.trim()
		if (candidate !== undefined && candidate !== '' && !out.includes(candidate)) out.push(candidate)
	}
	const override = probe.env[POWERSHELL_ENV]
	if (override !== undefined && override !== '') {
		// An override is the only candidate: the operator asked for that program.
		return [override]
	}
	if (probe.platform === 'win32') {
		add(win32.join(programFiles(probe.env), 'PowerShell', '7', 'pwsh.exe'))
		let hits: readonly string[] = []
		try {
			hits = probe.windowsPowerShell?.() ?? []
		} catch {
			hits = []
		}
		for (const hit of hits) if (windowsProgramName(hit.trim()) === 'pwsh') add(hit)
		add(win32.join(programFiles(probe.env), 'PowerShell', '7-preview', 'pwsh.exe'))
		add(
			win32.join(systemRoot(probe.env), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
		)
		return out
	}
	for (const fixed of [
		'/usr/bin/pwsh',
		'/usr/local/bin/pwsh',
		'/opt/microsoft/powershell/7/pwsh',
		'/snap/bin/pwsh',
	])
		add(fixed)
	for (const entry of (probe.env.PATH ?? '').split(delimiter)) {
		if (entry !== '' && isAbsolute(entry)) add(join(entry, 'pwsh'))
	}
	return out
}

function acceptable(candidate: string, probe: CommandShellProbe): PowerShellShell | undefined {
	const windows = probe.platform === 'win32'
	const program = windows
		? windowsProgramName(candidate)
		: (posix.basename(candidate).toLowerCase() ?? '')
	if (program !== 'pwsh' && program !== 'powershell') return undefined
	if (windows) {
		if (!win32.isAbsolute(candidate)) return undefined
		if (insideDirectory(candidate, probe.cwd ?? process.cwd())) return undefined
	} else {
		if (!posix.isAbsolute(candidate)) return undefined
		const cwd = probe.cwd ?? process.cwd()
		if (candidate === cwd || candidate.startsWith(`${cwd}/`)) return undefined
	}
	if (!probe.isExecutable(candidate)) return undefined
	return {
		path: candidate,
		dialect: 'cmd',
		source: probe.env[POWERSHELL_ENV] === candidate ? 'override' : 'platform',
		powershell: true,
		powershellEdition: program === 'pwsh' ? '7' : '5.1',
	}
}

/** Every PowerShell this host has, best first. */
export function findPowerShells(probe: CommandShellProbe): readonly PowerShellShell[] {
	const found: PowerShellShell[] = []
	for (const candidate of powerShellCandidates(probe)) {
		const shell = acceptable(candidate, probe)
		if (shell !== undefined) found.push(shell)
	}
	return found
}

/** The PowerShell the tool prefers, or undefined when the host has none. */
export function findPowerShellTool(probe: CommandShellProbe): PowerShellShell | undefined {
	return findPowerShells(probe)[0]
}

function hostProbe(): CommandShellProbe {
	return {
		env: process.env,
		platform: process.platform,
		isExecutable,
		windowsPowerShell: wherePwsh,
	}
}

/** `where.exe pwsh`, by absolute path. */
function wherePwsh(): readonly string[] {
	const root = systemRoot(process.env)
	try {
		return execFileSync(win32.join(root, 'System32', 'where.exe'), ['pwsh'], {
			encoding: 'utf8',
			windowsHide: true,
			stdio: ['ignore', 'pipe', 'ignore'],
			timeout: 5000,
		}).split(/\r?\n/u)
	} catch {
		return []
	}
}

let hostShells: readonly PowerShellShell[] | undefined

/** The PowerShells this host has, found once per process by file checks. */
export function hostPowerShells(): readonly PowerShellShell[] {
	hostShells ??= findPowerShells(hostProbe())
	return hostShells
}

/** The PowerShell the host would use, or undefined. */
export function hostPowerShell(): PowerShellShell | undefined {
	return hostPowerShells()[0]
}

/** The shell a job runs in: the one that passed the start check if there was one, else the best found. */
export function currentPowerShell(): PowerShellShell | undefined {
	return probedShell ?? hostPowerShell()
}

/** For tests: replace what the host has; `undefined` finds again on next use. */
export function setHostPowerShellsForTesting(
	shells: readonly PowerShellShell[] | undefined,
	/** Treat the first as having passed the start check. */
	started = false,
): void {
	hostShells = shells
	probedShell = started ? shells?.[0] : undefined
	probed = started ? Promise.resolve(probedShell) : undefined
}

type ProbeRunner = (path: string, args: readonly string[], timeoutMs: number) => Promise<boolean>

const defaultProbeRunner: ProbeRunner = (path, args, timeoutMs) =>
	new Promise((resolve) => {
		try {
			const child = execFile(path, [...args], { windowsHide: true, timeout: timeoutMs }, (error) =>
				resolve(error === null),
			)
			child.stdin?.end()
		} catch {
			resolve(false)
		}
	})

let probed: Promise<PowerShellShell | undefined> | undefined
let probedShell: PowerShellShell | undefined

/**
 * The first PowerShell that actually starts, checked once per process with
 * `-NoProfile -NonInteractive -Command exit 0`. A file that exists but cannot
 * run (a broken Store alias, a blocked program) is skipped for the next one.
 */
export function runnablePowerShell(
	options: {
		readonly shells?: readonly PowerShellShell[]
		readonly run?: ProbeRunner
		readonly timeoutMs?: number
	} = {},
): Promise<PowerShellShell | undefined> {
	if (options.shells !== undefined) return probeFirst(options)
	probed ??= probeFirst({ ...options, shells: hostPowerShells() }).then((shell) => {
		probedShell = shell
		return shell
	})
	return probed
}

async function probeFirst(options: {
	readonly shells?: readonly PowerShellShell[]
	readonly run?: ProbeRunner
	readonly timeoutMs?: number
}): Promise<PowerShellShell | undefined> {
	const run = options.run ?? defaultProbeRunner
	for (const shell of options.shells ?? []) {
		if (shell.path === undefined) continue
		const ok = await run(
			shell.path,
			['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'exit 0'],
			options.timeoutMs ?? 5000,
		)
		if (ok) return shell
	}
	return undefined
}

/** A command that cannot be put after the prologue, with what to do instead; undefined when it can. */
export function powershellCommandProblem(command: string): string | undefined {
	if (command.length > POWERSHELL_TOOL_MAX_COMMAND_CHARS) {
		return `The command is ${command.length} characters; the most one call takes is ${POWERSHELL_TOOL_MAX_COMMAND_CHARS}. Write it to a file with \`write\` and run the file.`
	}
	// Leading comments and blank lines do not count as the first statement.
	const head = command.replace(/^(?:\s+|#[^\n]*(?:\n|$)|<#[\s\S]*?#>)+/u, '')
	// `#Requires` is a comment to the strip above, so it is looked for on its own line first.
	if (/^\s*#requires\b/imu.test(command) || /^(?:using\s|param\s*\(|#requires\b)/iu.test(head)) {
		return '`using`, `param(` and `#Requires` cannot start a command here: put the part that needs them in a function with a Verb-Noun name, or run it from a .ps1 file with `.\\file.ps1`.'
	}
	if (/^(?:begin|process|end|dynamicparam|clean)\s*\{/iu.test(head)) {
		return 'A named block (`begin { }`, `process { }`, `end { }`) cannot start a command here: put it in a function with a Verb-Noun name.'
	}
	return undefined
}

function singleQuote(text: string): string {
	return `'${text.replace(/'/gu, "''")}'`
}

/**
 * The script a call runs: the command, then (on its own line, so a trailing
 * `#` comment cannot swallow it) the lines that record the exit status and,
 * for a foreground call, the folder the command ended in.
 *
 * The exit status is the command's own when it is a native program's, 1 when the
 * last statement failed, and 0 otherwise.
 *
 * A 1 is both "the program answered no" and "PowerShell could not run it". With
 * `programStatusFile`, that file is written only for the first: the status is a
 * program's own and PowerShell recorded no error on the way.
 */
export function wrapPowerShellScript(
	command: string,
	cwdFile?: string,
	programStatusFile?: string,
): string {
	const lines = [
		// What an earlier line of the prologue left behind is not this command's.
		...(programStatusFile === undefined ? [] : ['$global:LASTEXITCODE = $null; $Error.Clear()']),
		command,
		'$__ok = $?',
		'$__ec = if ($__ok) { 0 } elseif ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) { $LASTEXITCODE } else { 1 }',
	]
	if (programStatusFile !== undefined) {
		lines.push(
			`if (-not $__ok -and $Error.Count -eq 0 -and $LASTEXITCODE -eq $__ec) { try { [System.IO.File]::WriteAllText(${singleQuote(programStatusFile)}, '') } catch {} }`,
		)
	}
	if (cwdFile !== undefined) {
		lines.push(
			`try { [System.IO.File]::WriteAllText(${singleQuote(cwdFile)}, (Get-Location).ProviderPath, [System.Text.UTF8Encoding]::new($false)) } catch {}`,
		)
	}
	lines.push('exit $__ec')
	return lines.join('\n')
}

/** The text a call ran, rebuilt from the argv; for tests that read the script back. */
export function decodePowerShellArgs(args: readonly string[]): string {
	const at = args.indexOf('-EncodedCommand')
	const encoded = at < 0 ? undefined : args[at + 1]
	return encoded === undefined ? '' : Buffer.from(encoded, 'base64').toString('utf16le')
}

export { powershellArgs }

export type PowerShellToolSetting = 'auto' | 'on' | 'off'

let configuredSetting: PowerShellToolSetting | undefined

/**
 * The host's saved choice (`tools.powershell`), read by {@link powershellToolOffering}
 * when a call passes none. Set once before a session's tools are built; `undefined`
 * puts back the default.
 */
export function setPowerShellToolSetting(setting: PowerShellToolSetting | undefined): void {
	configuredSetting = setting
}

/** What `NAMZU_POWERSHELL_TOOL` says: `on`, `off`, or nothing. */
export function powershellToolEnv(env: NodeJS.ProcessEnv): 'on' | 'off' | undefined {
	const raw = env[POWERSHELL_TOOL_ENV]?.trim().toLowerCase()
	if (raw === undefined || raw === '') return undefined
	if (raw === '0' || raw === 'off' || raw === 'false' || raw === 'no') return 'off'
	if (raw === '1' || raw === 'on' || raw === 'true' || raw === 'yes') return 'on'
	return undefined
}

export interface PowerShellOffering {
	readonly offered: boolean
	readonly why:
		| 'sandbox'
		| 'switched-off'
		| 'not-found'
		| 'windows-default'
		| 'switched-on'
		| 'posix-default-off'
}

/**
 * Whether the `powershell` tool is offered.
 *
 * - A sandboxed turn: never. Its guest is Linux, and the tool runs on this computer.
 * - `NAMZU_POWERSHELL_TOOL=0` or the setting `off`: never.
 * - `NAMZU_POWERSHELL_TOOL=1` or the setting `on`: wherever a PowerShell exists.
 * - Otherwise: on Windows, wherever a PowerShell exists, next to `bash`. Off
 *   elsewhere, where `bash` is already there.
 */
export function powershellToolOffering(options: {
	readonly probe?: CommandShellProbe
	readonly setting?: PowerShellToolSetting
	readonly sandboxed?: boolean
}): PowerShellOffering {
	if (options.sandboxed === true) return { offered: false, why: 'sandbox' }
	const env = options.probe?.env ?? process.env
	const platform = options.probe?.platform ?? process.platform
	const setting = options.setting ?? configuredSetting
	const forced = powershellToolEnv(env) ?? (setting === 'auto' ? undefined : setting)
	if (forced === 'off') return { offered: false, why: 'switched-off' }
	// With no probe given, what the host has, found once per process.
	const found =
		options.probe === undefined
			? hostPowerShell() !== undefined
			: findPowerShellTool(options.probe) !== undefined
	if (!found) return { offered: false, why: 'not-found' }
	if (forced === 'on') return { offered: true, why: 'switched-on' }
	return platform === 'win32'
		? { offered: true, why: 'windows-default' }
		: { offered: false, why: 'posix-default-off' }
}
