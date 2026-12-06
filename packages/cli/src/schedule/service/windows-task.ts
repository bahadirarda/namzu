/**
 * Windows Task Scheduler, natively and from WSL.
 *
 * Two triggers: at the user's logon, and a time trigger that repeats every
 * five minutes forever. Task Scheduler's restart-on-failure reacts to a task
 * that fails to LAUNCH, not to a non-zero exit, so after `wsl --shutdown` or a
 * crash only the repetition brings the daemon back. `IgnoreNew` makes a
 * repetition a no-op while the daemon runs; `schedule service stop` therefore DISABLES
 * the task (ending it would be undone within five minutes).
 *
 * The task names its user (`DOMAIN\user`) on the principal and on the logon
 * trigger: a logon trigger without one applies to every user and needs
 * elevation to register. "Run only when the user is logged on"
 * (InteractiveToken): WSL fails to start from a non-interactive task.
 *
 * `schtasks /XML` reads UTF-16; the file is written UTF-16LE with a BOM to
 * match its declaration.
 */

import { existsSync } from 'node:fs'
import { win32 } from 'node:path'
import { EXIT_STOP_REQUESTED } from '../daemon/exit.js'
import { windowsArgument, xmlText } from './quote.js'
import type { ServiceProgram } from './systemd.js'

export interface TaskDefinition {
	/** `DOMAIN\user`, from `whoami.exe`. */
	readonly userId: string
	readonly description: string
	/** Windows path of the program. */
	readonly command: string
	readonly args: readonly string[]
	/** When the repetition starts; any past instant. */
	readonly startBoundary?: string
}

/**
 * The switch Namzu.exe understands as "run the schedule daemon and exit with its code". Namzu.exe is
 * a GUI-subsystem program, so a task that starts it shows no console window and needs no shell.
 * The Desktop main entry handles it before anything else (packages/desktop/src/main/schedule-launcher.ts).
 */
export const SCHEDULE_DAEMON_FLAG = '--schedule-daemon'
/** Names the packaged CLI entry the launcher starts, so an updated engine is not guessed at. */
export const SCHEDULE_DAEMON_CLI_FLAG = '--cli'

// A version folder is `app-` and a version that starts with a number (`app-0.8.47`); a folder
// someone named `app-tools` is not one, or a task in it would be registered again at every start.
const APP_FOLDER = /^app-\d+(\.\d+)*([-+._][A-Za-z0-9._+-]*)?$/i

/**
 * The stable launcher of a versioned Desktop install (docs/cli/desktop-launcher.md) for a path
 * inside it: `<root>\\app-<version>\\Namzu-app.exe` or `<root>\\Namzu.exe` itself, when `<root>`
 * holds `current.json` and `Namzu.exe`. Anything else (a flat install, a CLI install, a copy
 * somewhere else) answers undefined. The path is read as a Windows path whatever host runs this.
 */
export function versionedLauncher(
	exe: string,
	exists: (path: string) => boolean = existsSync,
): string | undefined {
	if (!win32.isAbsolute(exe)) return undefined
	const name = win32.basename(exe).toLowerCase()
	let root: string
	if (name === 'namzu-app.exe') {
		const folder = win32.dirname(exe)
		if (!APP_FOLDER.test(win32.basename(folder))) return undefined
		root = win32.dirname(folder)
	} else if (name === 'namzu.exe') root = win32.dirname(exe)
	else return undefined
	const launcher = win32.join(root, 'Namzu.exe')
	return exists(win32.join(root, 'current.json')) && exists(launcher) ? launcher : undefined
}

/** True for a path inside an `app-<version>` folder: a place a cleanup removes. */
function insideVersionFolder(path: string): boolean {
	return win32
		.normalize(path)
		.split('\\')
		.some((part) => APP_FOLDER.test(part))
}

/**
 * Launch the scheduler with the same runtime mode as the CLI that registered it.
 *
 * - A Desktop install in the versioned layout (`electron`): the launcher `Namzu.exe` with the
 *   switch and the home, nothing from an `app-<version>` folder; the launcher passes the switch to
 *   the current version's app, attached.
 * - A Desktop install (`electron`) in the flat layout: the app's own executable with the launcher switch. It starts
 *   itself as a plain Node (ELECTRON_RUN_AS_NODE) on the CLI entry and waits for it.
 * - A CLI install: the Node that runs the CLI, behind `conhost.exe --headless` so a console program
 *   gets no window. No PowerShell and no encoded command in either form.
 */
export function windowsTaskAction(
	root: string,
	program: ServiceProgram,
	electron: boolean,
	exists: (path: string) => boolean = existsSync,
): Pick<TaskDefinition, 'command' | 'args'> {
	if (electron) {
		// A versioned install: the task names the stable launcher and no path inside an
		// `app-<version>` folder, so it survives every update and every cleanup. The launcher runs
		// the CURRENT version's app, which finds its own CLI when it starts (no --cli).
		const launcher = versionedLauncher(program.node, exists)
		if (launcher !== undefined)
			return { command: launcher, args: [SCHEDULE_DAEMON_FLAG, '--home', program.namzuHome] }
		return {
			command: program.node,
			args: [
				SCHEDULE_DAEMON_FLAG,
				SCHEDULE_DAEMON_CLI_FLAG,
				program.bin,
				'--home',
				program.namzuHome,
			],
		}
	}
	return {
		command: `${root}\\System32\\conhost.exe`,
		args: [
			'--headless',
			program.node,
			program.bin,
			'schedule',
			'service',
			'daemon',
			'--home',
			program.namzuHome,
		],
	}
}

/**
 * True when a registered task (`schtasks /Query /XML` output) still runs the old form: a hidden,
 * encoded PowerShell that started the app's Node. Security software blocks that form.
 */
export function isPowerShellTaskAction(xml: string): boolean {
	const exec = /<Exec>([\s\S]*?)<\/Exec>/i.exec(xml)?.[1] ?? ''
	const command = /<Command>([\s\S]*?)<\/Command>/i.exec(exec)?.[1] ?? ''
	const args = /<Arguments>([\s\S]*?)<\/Arguments>/i.exec(exec)?.[1] ?? ''
	return (
		/(^|[\\/])(powershell|pwsh)(\.exe)?\s*$/i.test(command.trim()) && /-EncodedCommand/i.test(args)
	)
}

/** What a registered task's `<Exec>` names. */
export function parseTaskAction(xml: string): { command: string; args: string } {
	const exec = /<Exec>([\s\S]*?)<\/Exec>/i.exec(xml)?.[1] ?? ''
	const unxml = (t: string) =>
		t
			.replaceAll('&lt;', '<')
			.replaceAll('&gt;', '>')
			.replaceAll('&quot;', '"')
			.replaceAll('&apos;', "'")
			.replaceAll('&amp;', '&')
	return {
		command: unxml(/<Command>([\s\S]*?)<\/Command>/i.exec(exec)?.[1] ?? '').trim(),
		args: unxml(/<Arguments>([\s\S]*?)<\/Arguments>/i.exec(exec)?.[1] ?? ''),
	}
}

/**
 * True when a registered task (`schtasks /Query /XML` output) starts a program inside an
 * `app-<version>` folder, or names one with `--cli`: after a cleanup removes that version it can no
 * longer start. Such a task is registered again with the stable launcher. Returns the program the
 * task named, so the new action can be built from it.
 */
export function versionFolderTaskProgram(xml: string): string | undefined {
	const { command, args } = parseTaskAction(xml)
	if (command === '') return undefined
	if (insideVersionFolder(command)) return command
	// Already the launcher but still naming a CLI in a version folder.
	const cli = /--cli\s+("([^"]*)"|\S+)/i.exec(args)
	const cliPath = cli?.[2] ?? cli?.[1]
	if (cliPath !== undefined && insideVersionFolder(cliPath) && /--schedule-daemon/.test(args))
		return command
	return undefined
}

export function taskXml(task: TaskDefinition): string {
	const start = task.startBoundary ?? '2026-01-01T00:00:00'
	return [
		'<?xml version="1.0" encoding="UTF-16"?>',
		'<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
		'  <RegistrationInfo>',
		`    <Description>${xmlText(task.description)}</Description>`,
		`    <Author>${xmlText(task.userId)}</Author>`,
		'  </RegistrationInfo>',
		'  <Triggers>',
		'    <LogonTrigger>',
		'      <Enabled>true</Enabled>',
		`      <UserId>${xmlText(task.userId)}</UserId>`,
		'    </LogonTrigger>',
		'    <TimeTrigger>',
		'      <Repetition>',
		'        <Interval>PT5M</Interval>',
		'        <StopAtDurationEnd>false</StopAtDurationEnd>',
		'      </Repetition>',
		`      <StartBoundary>${xmlText(start)}</StartBoundary>`,
		'      <Enabled>true</Enabled>',
		'    </TimeTrigger>',
		'  </Triggers>',
		'  <Principals>',
		'    <Principal id="Author">',
		`      <UserId>${xmlText(task.userId)}</UserId>`,
		'      <LogonType>InteractiveToken</LogonType>',
		'      <RunLevel>LeastPrivilege</RunLevel>',
		'    </Principal>',
		'  </Principals>',
		'  <Settings>',
		'    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
		'    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
		'    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
		'    <AllowHardTerminate>true</AllowHardTerminate>',
		'    <StartWhenAvailable>true</StartWhenAvailable>',
		'    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>',
		'    <IdleSettings>',
		'      <StopOnIdleEnd>false</StopOnIdleEnd>',
		'      <RestartOnIdle>false</RestartOnIdle>',
		'    </IdleSettings>',
		'    <AllowStartOnDemand>true</AllowStartOnDemand>',
		'    <Enabled>true</Enabled>',
		'    <Hidden>false</Hidden>',
		'    <RunOnlyIfIdle>false</RunOnlyIfIdle>',
		'    <WakeToRun>false</WakeToRun>',
		'    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>',
		'    <Priority>7</Priority>',
		'  </Settings>',
		'  <Actions Context="Author">',
		'    <Exec>',
		`      <Command>${xmlText(task.command)}</Command>`,
		`      <Arguments>${xmlText(task.args.map(windowsArgument).join(' '))}</Arguments>`,
		'    </Exec>',
		'  </Actions>',
		'</Task>',
		'',
	].join('\r\n')
}

/** The task file's bytes: UTF-16LE with a byte-order mark. */
export function taskXmlBytes(xml: string): Buffer {
	return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')])
}

/** The task's path in the scheduler's library. */
export function taskPath(name: string): string {
	return `\\namzu\\${name}`
}

/**
 * Delete the `\namzu` Task Scheduler folder that `/Create` made, when no
 * task (hidden ones included) and no subfolder is left in it. `schtasks
 * /Delete` removes a task and never its folder, and `schtasks /Query` does not
 * show an empty folder, so without this an uninstall left one behind.
 * Exits 1 only when the folder is still there and empty. A constant: nothing
 * is interpolated into it.
 */
export const REMOVE_EMPTY_TASK_FOLDER_SCRIPT = [
	"$ErrorActionPreference = 'Stop'",
	'$s = New-Object -ComObject Schedule.Service',
	'$s.Connect()',
	"try { $f = $s.GetFolder('\\namzu') } catch { exit 0 }",
	'if ($f.GetTasks(1).Count -gt 0 -or $f.GetFolders(0).Count -gt 0) { exit 0 }',
	"try { $s.GetFolder('\\').DeleteFolder('namzu', 0) } catch { exit 1 }",
	'exit 0',
].join('; ')

/** `powershell.exe` arguments that run {@link REMOVE_EMPTY_TASK_FOLDER_SCRIPT}. */
export function removeEmptyTaskFolderArguments(): string[] {
	return [
		'-NoProfile',
		'-NonInteractive',
		'-ExecutionPolicy',
		'Bypass',
		'-EncodedCommand',
		Buffer.from(REMOVE_EMPTY_TASK_FOLDER_SCRIPT, 'utf16le').toString('base64'),
	]
}

/**
 * Task Scheduler's own results, and the Windows errors a task of ours can
 * end with, by their unsigned 32-bit value. `schtasks /Query /V` prints
 * them as signed decimals (`267009`, `-2147020576`), which say nothing.
 */
const TASK_RESULTS: ReadonlyMap<number, string> = new Map([
	[0x0, 'succeeded'],
	[0x41300, 'ready to run'],
	[0x41301, 'running'],
	[0x41302, 'disabled'],
	[0x41303, 'not run yet'],
	[0x41304, 'no more runs scheduled'],
	[0x41306, 'ended by a person or a stop'],
	[0x41307, 'no trigger is enabled'],
	[0x8004131f, 'an instance was already running, so a new one was not started'],
	// IgnoreNew answers the five-minute re-check this way while the
	// scheduler runs: the expected result, not a failure.
	[
		0x800710e0,
		'an instance was already running, so a new one was not started; expected, since the task checks every five minutes',
	],
	[0x80041326, 'the task is disabled'],
	[0x80070002, 'the program was not found'],
	[0x80070005, 'access was denied'],
	[0x8007010b, 'the start folder is not valid'],
	[0x800704dd, 'the user was not logged on'],
	[0xc000013a, 'ended when its console closed'],
	[0x40010004, 'ended by a sign-out or shutdown'],
])

/**
 * The daemon's own exit codes, which Task Scheduler reports as the last
 * result once `wsl.exe` (or `node`) exits.
 */
const DAEMON_EXITS: ReadonlyMap<number, string> = new Map([
	[1, 'the program exited with an error; see namzu schedule service logs'],
	[75, 'the scheduler exited: another one owns this NAMZU_HOME'],
	[EXIT_STOP_REQUESTED, 'the scheduler exited: namzu schedule service stop asked it to'],
])

/**
 * A task's last result in words, the number kept in parentheses as
 * `schtasks` printed it (and in hexadecimal when that is how Windows
 * documents it): `running (267009, 0x41301)`. An unknown result is the
 * number alone.
 */
export function describeTaskResult(raw: string): string {
	const text = raw.trim()
	let value: number
	if (/^0x[0-9a-f]{1,8}$/i.test(text)) value = Number.parseInt(text.slice(2), 16)
	else if (/^-?\d{1,10}$/.test(text)) value = Number(text)
	else return text
	const code = value >>> 0
	const hex = `0x${code.toString(16).toUpperCase()}`
	// A small exit code reads as itself; anything else in hexadecimal too.
	const number = code < 256 || /^0x/i.test(text) ? text : `${text}, ${hex}`
	const words =
		TASK_RESULTS.get(code) ??
		DAEMON_EXITS.get(code) ??
		(code < 256 ? 'the program exited' : undefined)
	if (words !== undefined) return `${words} (${number})`
	return number === text ? text : `${text} (${hex})`
}

/** `schtasks /Query … /FO LIST /V` → the fields a status line needs. */
export function parseTaskQuery(output: string): {
	status?: string
	state?: string
	lastResult?: string
} {
	const field = (label: RegExp): string | undefined => {
		for (const line of output.split(/\r?\n/)) {
			const match = /^([^:]+):\s*(.*)$/.exec(line)
			if (match && label.test((match[1] ?? '').trim())) return (match[2] ?? '').trim()
		}
		return undefined
	}
	const status = field(/^Status$/i)
	const state = field(/^Scheduled Task State$/i)
	const lastResult = field(/^Last Result$/i)
	return {
		...(status !== undefined ? { status } : {}),
		...(state !== undefined ? { state } : {}),
		...(lastResult !== undefined ? { lastResult } : {}),
	}
}
