import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BackgroundJobRegistry, bindOwner } from '../../../runtime/jobs/registry.js'
import { TurnCancelled } from '../../../types/session/cancel-cause.js'
import type { ToolContext } from '../../../types/tool/index.js'
import type { CommandShellProbe } from '../../command-shell.js'
import {
	type PowerShellShell,
	decodePowerShellArgs,
	findPowerShells,
	setHostPowerShellsForTesting,
} from '../../powershell-shell.js'
import { forgetCarriedDirectories } from '../bash-cwd.js'
import { DISABLE_BACKGROUND_TASKS_ENV } from '../bash.js'
import {
	POWERSHELL_JOBS_UNSUPPORTED,
	POWERSHELL_NOT_IN_SANDBOX,
	POWERSHELL_TOOL_NAME,
	PowerShellTool,
	getPowerShellTools,
	powershellDangerousRefusal,
	powershellEditionBlock,
	powershellLongSleep,
	powershellNotFoundHint,
	powershellToolDescription,
} from '../powershell.js'

const { startSpawn, stopTree } = vi.hoisted(() => ({ startSpawn: vi.fn(), stopTree: vi.fn() }))

vi.mock('node:child_process', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:child_process')>()
	return { ...actual, spawn: startSpawn }
})
vi.mock('../../../process/kill-tree.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../../process/kill-tree.js')>()),
	killTree: stopTree,
}))

const PWSH7 = '/opt/microsoft/powershell/7/pwsh'
const PS51 = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'

function probe(platform: NodeJS.Platform, files: string[]): CommandShellProbe {
	return {
		platform,
		env: { PATH: '', ProgramFiles: 'C:\\Program Files', SystemRoot: 'C:\\Windows' },
		cwd: platform === 'win32' ? 'C:\\work' : '/work',
		isExecutable: (path) => files.includes(path),
	}
}

const pwsh7 = findPowerShells(probe('linux', [PWSH7]))[0] as PowerShellShell
const ps51 = findPowerShells(probe('win32', [PS51]))[0] as PowerShellShell

let sandboxless: string

beforeEach(() => {
	sandboxless = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-ps-')))
	setHostPowerShellsForTesting([pwsh7], true)
	// Set on the machine, this switches background jobs off and the cases about them test something else.
	vi.stubEnv(DISABLE_BACKGROUND_TASKS_ENV, '0')
})

afterEach(() => {
	startSpawn.mockReset()
	stopTree.mockReset()
	setHostPowerShellsForTesting(undefined)
	forgetCarriedDirectories()
	vi.unstubAllEnvs()
	vi.useRealTimers()
})

/** A live child; `finish` ends it the way the shell would. */
function child() {
	const stdout = new PassThrough()
	const stderr = new PassThrough()
	const emitter = Object.assign(new EventEmitter(), {
		pid: 2_147_483_000 as number | undefined,
		stdout,
		stderr,
		stdin: null,
		exitCode: null as number | null,
		signalCode: null,
		unref: () => undefined,
	})
	let started!: () => void
	const spawned = new Promise<void>((resolve) => {
		started = resolve
	})
	startSpawn.mockImplementation(() => {
		started()
		return emitter
	})
	return {
		stdout,
		stderr,
		/** Resolves when the tool has started its shell. */
		spawned,
		finish: (code: number | null = 0, signal: NodeJS.Signals | null = null) => {
			stdout.end()
			stderr.end()
			emitter.exitCode = code
			emitter.emit('exit', code, signal)
			emitter.emit('close', code, signal)
		},
	}
}

function turn(extra: Partial<ToolContext> = {}): ToolContext {
	return {
		workingDirectory: sandboxless,
		sessionId: 'session-1',
		runId: 'run-1',
		log: () => undefined,
		...extra,
	} as unknown as ToolContext
}

/** The script, the folder file and the argv of the call the tool made. */
function lastCall() {
	const call = startSpawn.mock.calls.at(-1) as [string, string[], Record<string, unknown>]
	const script = decodePowerShellArgs(call[1])
	const cwdFile = /WriteAllText\('((?:[^']|'')*)', \(Get-Location\)/u
		.exec(script)?.[1]
		?.replace(/''/gu, "'")
	return { file: call[0], args: call[1], options: call[2], script, cwdFile }
}

describe('a PowerShell call', () => {
	it('runs the PowerShell the host found, with no profile, no prompt and a hidden window', async () => {
		const c = child()
		const pending = PowerShellTool.execute({ command: 'Get-Date', timeout: 5000 }, turn())
		c.stdout.write('Monday\n')
		await vi.waitFor(() => expect(startSpawn).toHaveBeenCalled())
		c.finish(0)
		const result = await pending
		const call = lastCall()
		expect(call.file).toBe(PWSH7)
		expect(call.args.slice(0, 6)).toEqual([
			'-NoLogo',
			'-NoProfile',
			'-NonInteractive',
			'-OutputFormat',
			'Text',
			'-EncodedCommand',
		])
		expect(call.options).toMatchObject({
			cwd: sandboxless,
			windowsHide: true,
			stdio: ['ignore', 'pipe', 'pipe'],
		})
		expect(call.script).toContain('\nGet-Date\n$__ok = $?\n')
		expect(call.script.endsWith('exit $__ec')).toBe(true)
		expect(result).toMatchObject({ success: true })
		expect(result.output).toBe('Monday\n')
		expect(result.facts).toMatchObject({
			kind: 'command',
			command: 'Get-Date',
			shell: 'powershell',
			exitCode: 0,
		})
	})

	it('says what a failed command printed and its exit code', async () => {
		const c = child()
		const pending = PowerShellTool.execute({ command: 'git nope', timeout: 5000 }, turn())
		c.stderr.write('git: nope is not a command\n')
		await vi.waitFor(() => expect(startSpawn).toHaveBeenCalled())
		c.finish(3)
		const result = await pending
		expect(result.success).toBe(false)
		expect(result.error).toBe('Command exited with code 3')
		expect(result.output).toContain('git: nope is not a command')
		expect(result.output).not.toContain('STDERR')
		expect(result.data).toMatchObject({ exitCode: 3, timedOut: false })
		expect(result.facts).toMatchObject({ kind: 'command', exitCode: 3, shell: 'powershell' })
	})

	it('tells the model what to do when a name is not a command', async () => {
		const c = child()
		const pending = PowerShellTool.execute({ command: 'frobnicate', timeout: 5000 }, turn())
		c.stderr.write(
			"frobnicate : The term 'frobnicate' is not recognized as the name of a cmdlet, function, script file, or operable program.\n",
		)
		await vi.waitFor(() => expect(startSpawn).toHaveBeenCalled())
		c.finish(1)
		const result = await pending
		expect(result.output).toContain('is not a PowerShell command or program')
		expect(powershellNotFoundHint('all fine')).toBeUndefined()
	})

	it('does not count a non-zero exit as an answer', async () => {
		const c = child()
		const pending = PowerShellTool.execute(
			{ command: 'Select-String zzz a.txt', timeout: 5000 },
			turn(),
		)
		await vi.waitFor(() => expect(startSpawn).toHaveBeenCalled())
		c.finish(1)
		expect((await pending).success).toBe(false)
	})

	it('refuses to run in a sandboxed turn', async () => {
		const result = await PowerShellTool.execute(
			{ command: 'Get-Date', timeout: 5000 },
			turn({ sandbox: {} as never }),
		)
		expect(result).toMatchObject({ success: false, error: POWERSHELL_NOT_IN_SANDBOX })
		expect(startSpawn).not.toHaveBeenCalled()
	})

	it('refuses, naming the way out, a command that cannot start the script', async () => {
		for (const command of ['using namespace System', 'param($x) $x', 'begin { 1 }']) {
			const result = await PowerShellTool.execute({ command, timeout: 5000 }, turn())
			expect(result.success).toBe(false)
			expect(result.error).toMatch(/Verb-Noun|\.ps1/u)
		}
		expect(startSpawn).not.toHaveBeenCalled()
	})

	it('refuses a command too long for one command line', async () => {
		const result = await PowerShellTool.execute(
			{ command: 'a'.repeat(10_001), timeout: 5000 },
			turn(),
		)
		expect(result.error).toMatch(/Write it to a file/u)
		expect(startSpawn).not.toHaveBeenCalled()
	})

	it('says so when no PowerShell starts', async () => {
		setHostPowerShellsForTesting([])
		const result = await PowerShellTool.execute({ command: 'Get-Date', timeout: 5000 }, turn())
		expect(result.success).toBe(false)
		expect(result.error).toMatch(/PowerShell could not be started/u)
	})
})

describe('the floor', () => {
	it('refuses a command that cannot be undone, without running anything', async () => {
		const command = 'Format-Volume -DriveLetter D'
		const result = await PowerShellTool.execute({ command, timeout: 5000 }, turn())
		expect(result.success).toBe(false)
		expect(result.error).toBe(
			powershellDangerousRefusal(command, 'it erases or repartitions a disk'),
		)
		expect(result.error).toContain('Nothing ran.')
		expect(result.facts).toMatchObject({
			kind: 'failure',
			reason: 'blocked',
			subject: 'powershell',
		})
		expect(startSpawn).not.toHaveBeenCalled()
	})

	it('answers before review, so no mode reaches the question', async () => {
		const refused = await PowerShellTool.refuseBeforeReview?.(
			{ command: 'Set-ExecutionPolicy Bypass', timeout: 5000 },
			turn(),
		)
		expect(refused?.error).toContain('Dangerous command blocked')
	})

	it('marks the call destructive', () => {
		expect(PowerShellTool.isDestructive?.({ command: 'Restart-Computer', timeout: 1 })).toBe(true)
		expect(PowerShellTool.isDestructive?.({ command: 'Get-Date', timeout: 1 })).toBe(false)
	})

	it('also holds on an unreadable line', async () => {
		const command = 'if ($true) { Format-Volume -DriveLetter D }'
		const result = await PowerShellTool.execute({ command, timeout: 5000 }, turn())
		expect(result.error).toContain('Dangerous command blocked')
	})
})

describe('what the gate reads', () => {
	it('is a shell tool the shell lexer never vouches for, read by the PowerShell reader', () => {
		expect(PowerShellTool.name).toBe(POWERSHELL_TOOL_NAME)
		expect(PowerShellTool.commandArgument).toBe('command')
		expect(PowerShellTool.commandDialect?.({ sandboxed: false })).toBe('cmd')
		expect(PowerShellTool.commandLanguage).toBe('powershell')
		expect(PowerShellTool.category).toBe('shell')
		expect(PowerShellTool.permissions).toEqual(['shell_execute'])
	})

	it('is read-only for a vetted reader and for nothing else', () => {
		expect(PowerShellTool.isReadOnly?.({ command: 'Get-ChildItem -Recurse', timeout: 1 })).toBe(
			true,
		)
		expect(PowerShellTool.isConcurrencySafe?.({ command: 'Get-Date', timeout: 1 })).toBe(true)
		expect(PowerShellTool.isReadOnly?.({ command: 'Remove-Item a', timeout: 1 })).toBe(false)
		expect(PowerShellTool.isReadOnly?.({ command: 'Get-Date $x', timeout: 1 })).toBe(false)
		expect(
			PowerShellTool.isReadOnly?.({ command: 'Get-Date', timeout: 1, run_in_background: true }),
		).toBe(false)
		expect(PowerShellTool.isReadOnly?.(undefined as never)).toBe(false)
	})

	it('shows the classifier the edition with the command', () => {
		expect(PowerShellTool.classifierInput?.({ command: 'Get-Date', timeout: 1 })).toBe(
			'[powershell 7] Get-Date',
		)
		setHostPowerShellsForTesting([ps51])
		expect(PowerShellTool.classifierInput?.({ command: 'Get-Date', timeout: 1 })).toBe(
			'[powershell 5.1] Get-Date',
		)
	})

	it('presents the call as a command with the PowerShell label', () => {
		expect(
			PowerShellTool.presentCall?.({
				command: 'Get-Date',
				description: 'Read the clock',
				timeout: 1,
			}),
		).toMatchObject({
			kind: 'generic',
			facts: {
				kind: 'command',
				command: 'Get-Date',
				shell: 'powershell',
				description: 'Read the clock',
			},
		})
	})
})

describe('the timeout and the long wait', () => {
	it('clamps a long timeout to the tool maximum, like bash', () => {
		const parsed = PowerShellTool.inputSchema.parse({ command: 'x', timeout: 99_999_999 }) as {
			timeout: number
		}
		expect(parsed.timeout).toBeLessThanOrEqual(10 * 60 * 1000)
	})

	it('moves a command that outruns its timeout to the background instead of stopping it', async () => {
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const c = child()
		const bound = bindOwner(registry, 'turn-1', { workingDirectory: sandboxless })
		const pending = PowerShellTool.execute(
			{ command: 'npm run build', timeout: 120_000 },
			turn({ backgroundJobs: bound as never }),
		)
		await vi.advanceTimersByTimeAsync(0)
		c.stdout.write('building\n')
		await vi.advanceTimersByTimeAsync(120_000)
		const result = await pending
		const [job] = registry.list('turn-1')
		expect(job).toMatchObject({ command: 'npm run build', status: 'running' })
		expect(result.success).toBe(true)
		expect(result.output).toContain('moved to the background as job')
		expect(result.facts).toMatchObject({
			shell: 'powershell',
			background: true,
			continued: true,
			timeLimitMs: 120_000,
		})
		expect(stopTree).not.toHaveBeenCalled()
		c.finish(0)
	})

	it('kills a command that outruns its timeout when the host has no registry', async () => {
		vi.useFakeTimers()
		const c = child()
		const pending = PowerShellTool.execute({ command: 'npm run build', timeout: 1000 }, turn())
		await vi.advanceTimersByTimeAsync(1000)
		expect(stopTree).toHaveBeenCalledWith(expect.anything(), 'SIGTERM')
		c.finish(null, 'SIGTERM')
		const result = await pending
		expect(result.success).toBe(false)
		expect(result.error).toContain('timed out after 1000ms')
	})

	it('stops the command when the person stopped the reply, with a registry to hand', async () => {
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const c = child()
		const bound = bindOwner(registry, 'turn-1', { workingDirectory: sandboxless })
		const abort = new AbortController()
		const pending = PowerShellTool.execute(
			{ command: 'npm run build', timeout: 120_000 },
			turn({ backgroundJobs: bound as never, abortSignal: abort.signal }),
		).catch((err: unknown) => err)
		await vi.advanceTimersByTimeAsync(0)
		abort.abort(new TurnCancelled('user'))
		expect(stopTree).toHaveBeenCalledWith(expect.anything(), 'SIGTERM')
		c.finish(null, 'SIGTERM')
		await pending
		expect(registry.list('turn-1')).toHaveLength(0)
	})

	it('moves a command that is only waiting to the background too', async () => {
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const c = child()
		const bound = bindOwner(registry, 'turn-1', { workingDirectory: sandboxless })
		const pending = PowerShellTool.execute(
			{ command: 'Start-Sleep 20', timeout: 1000 },
			turn({ backgroundJobs: bound as never }),
		)
		await vi.advanceTimersByTimeAsync(1000)
		const result = await pending
		expect(stopTree).not.toHaveBeenCalled()
		expect(result.success).toBe(true)
		expect(result.data).toMatchObject({ movedToBackground: true })
		expect(registry.list('turn-1')).toMatchObject([
			{ command: 'Start-Sleep 20', status: 'running' },
		])
		c.finish(0)
	})

	it('runs a long leading wait where a job can be waited on, refusing none of them', async () => {
		const registry = new BackgroundJobRegistry()
		const bound = bindOwner(registry, 'turn-1', { workingDirectory: sandboxless })
		for (const command of ['Start-Sleep 30', 'Start-Sleep -Seconds 60; Get-Date', 'sleep 25']) {
			const context = turn({ backgroundJobs: bound as never })
			expect(
				await PowerShellTool.refuseBeforeReview?.({ command, timeout: 5000 }, context),
				command,
			).toBeUndefined()
			startSpawn.mockClear()
			const c = child()
			const pending = PowerShellTool.execute({ command, timeout: 5000 }, context)
			await c.spawned
			expect(lastCall().script, command).toContain(command)
			c.finish(0)
			const result = await pending
			expect(result.error, command).toBeUndefined()
			expect(result.success, command).toBe(true)
		}
	})

	it('tells the model how to wait for a condition instead', () => {
		const description = powershellToolDescription('7', true)
		expect(description).toContain('Do not wait with a long foreground Start-Sleep')
		expect(description).toContain('run_in_background')
		expect(description).not.toContain('until <check>')
	})

	it('reads the sleeps of a line', () => {
		expect(powershellLongSleep('Start-Sleep 30')).toBe('standalone Start-Sleep 30')
		expect(powershellLongSleep('Start-Sleep -Milliseconds 30000')).toBe('standalone Start-Sleep 30')
		expect(powershellLongSleep('Start-Sleep 10; Start-Sleep 10; Start-Sleep 10')).toBe(
			'chained sleeps adding up to 30s',
		)
		expect(powershellLongSleep('Start-Sleep 5')).toBeNull()
		expect(powershellLongSleep('Get-Date; Start-Sleep 30')).toBeNull()
		expect(powershellLongSleep('Start-Sleep -Milliseconds 500')).toBeNull()
	})
})

describe('a background PowerShell job', () => {
	it('is refused when the host cannot run PowerShell jobs', async () => {
		const jobs = { start: vi.fn(), get: vi.fn(), read: vi.fn() }
		const result = await PowerShellTool.execute(
			{ command: 'Get-Date', timeout: 5000, run_in_background: true },
			turn({ backgroundJobs: jobs as never }),
		)
		expect(result).toMatchObject({ success: false, error: POWERSHELL_JOBS_UNSUPPORTED })
		expect(jobs.start).not.toHaveBeenCalled()
	})

	it('is refused when the host has no registry', async () => {
		const result = await PowerShellTool.execute(
			{ command: 'Get-Date', timeout: 5000, run_in_background: true },
			turn(),
		)
		expect(result.error).toMatch(/provides no background job registry/u)
	})

	it('starts through the registry in PowerShell, without the folder line', async () => {
		const registry = new BackgroundJobRegistry()
		const c = child()
		const bound = bindOwner(registry, 'turn-1', { workingDirectory: sandboxless })
		expect(bound.supportsShell('powershell')).toBe(true)
		const result = await PowerShellTool.execute(
			{ command: 'npm test', timeout: 5000, run_in_background: true, description: 'Run the tests' },
			turn({ backgroundJobs: bound as never }),
		)
		expect(result.success).toBe(true)
		const call = lastCall()
		expect(call.file).toBe(PWSH7)
		expect(call.args).toContain('-EncodedCommand')
		expect(call.script).toContain('\nnpm test\n$__ok = $?\n')
		expect(call.script).not.toContain('WriteAllText')
		expect(result.facts).toMatchObject({ kind: 'command', shell: 'powershell', background: true })
		const [job] = registry.list('turn-1')
		expect(job).toMatchObject({ command: 'npm test', description: 'Run the tests' })
		c.finish(0)
	})

	it('a registry that spawns for a sandbox does not claim PowerShell', () => {
		const registry = new BackgroundJobRegistry()
		const bound = bindOwner(registry, 'o', { spawn: () => ({ child: {} as never }) })
		expect(bound.supportsShell('powershell')).toBe(false)
	})

	it('a job is never read-only', () => {
		expect(
			PowerShellTool.isReadOnly?.({ command: 'Get-Date', timeout: 1, run_in_background: true }),
		).toBe(false)
	})
})

describe('the folder a call ends in', () => {
	it('is carried to the next call, apart from bash', async () => {
		const sub = join(sandboxless, 'sub')
		mkdirSync(sub)
		const first = child()
		const one = PowerShellTool.execute({ command: 'Set-Location sub', timeout: 5000 }, turn())
		await vi.waitFor(() => expect(startSpawn).toHaveBeenCalledTimes(1))
		writeFileSync(lastCall().cwdFile as string, sub)
		first.finish(0)
		const result = await one
		expect(result.output).not.toContain('Shell cwd is now')

		const second = child()
		const two = PowerShellTool.execute({ command: 'Get-Location', timeout: 5000 }, turn())
		await vi.waitFor(() => expect(startSpawn).toHaveBeenCalledTimes(2))
		expect(lastCall().options.cwd).toBe(sub)
		second.finish(0)
		await two
	})

	it('is put back, with a notice, when the command leaves the session folders', async () => {
		// The temp folder is a root unless the guard says otherwise; the folder
		// left to is made under it, so the guard has to be on for it to be outside.
		vi.stubEnv('NAMZU_GUARD_TEMP_DIR', '1')
		const outside = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-ps-out-')))
		const c = child()
		const pending = PowerShellTool.execute(
			{ command: 'Set-Location elsewhere', timeout: 5000 },
			turn(),
		)
		await vi.waitFor(() => expect(startSpawn).toHaveBeenCalled())
		writeFileSync(lastCall().cwdFile as string, outside)
		c.finish(0)
		const result = await pending
		expect(result.output).toContain(`Shell cwd was reset to ${sandboxless}`)
		const next = child()
		const again = PowerShellTool.execute({ command: 'Get-Location', timeout: 5000 }, turn())
		await vi.waitFor(() => expect(startSpawn).toHaveBeenCalledTimes(2))
		expect(lastCall().options.cwd).toBe(sandboxless)
		next.finish(0)
		await again
	})

	it('forgets a folder that does not exist any more', async () => {
		const gone = join(sandboxless, 'gone')
		mkdirSync(gone)
		const c = child()
		const pending = PowerShellTool.execute({ command: 'cd gone', timeout: 5000 }, turn())
		await vi.waitFor(() => expect(startSpawn).toHaveBeenCalled())
		writeFileSync(lastCall().cwdFile as string, gone)
		c.finish(0)
		await pending
		const { rmdirSync } = await import('node:fs')
		rmdirSync(gone)
		const next = child()
		const again = PowerShellTool.execute({ command: 'Get-Location', timeout: 5000 }, turn())
		await vi.waitFor(() => expect(startSpawn).toHaveBeenCalledTimes(2))
		expect(lastCall().options.cwd).toBe(sandboxless)
		next.finish(0)
		await again
	})
})

describe('what the model is told', () => {
	it('names the edition, and 5.1 is the reading of "unknown"', () => {
		expect(powershellEditionBlock('7')).toContain('PowerShell 7+ (pwsh)')
		expect(powershellEditionBlock('7')).toContain('`&&`')
		expect(powershellEditionBlock('5.1')).toContain('Windows PowerShell 5.1 (powershell.exe)')
		expect(powershellEditionBlock('5.1')).toContain('There is no `&&`')
		expect(powershellEditionBlock('unknown')).toContain('assume Windows PowerShell 5.1')
	})

	it('follows the edition of the host', () => {
		expect(PowerShellTool.description).toContain('PowerShell 7+ (pwsh)')
		setHostPowerShellsForTesting([ps51])
		expect(PowerShellTool.description).toContain('Windows PowerShell 5.1')
	})

	it('steers each tool to its job when both are present', () => {
		expect(powershellToolDescription('7', true)).toContain(
			'Use `bash` for git, npm and POSIX tooling',
		)
		expect(powershellToolDescription('7', false)).not.toContain('Use `bash` for git')
		expect(powershellToolDescription('7', false)).toContain('prefer it to `bash`')
	})

	it('tells the model not to use it for what the file tools do', () => {
		const text = powershellToolDescription('7', true)
		expect(text).toContain('not `Get-Content`')
		expect(text).toContain('-NonInteractive')
		expect(text).toContain('execution policy')
	})

	it('has no sandbox escape parameter', () => {
		const shape = (PowerShellTool.inputSchema as unknown as { shape: Record<string, unknown> })
			.shape
		expect(Object.keys(shape).sort()).toEqual([
			'command',
			'description',
			'run_in_background',
			'timeout',
		])
	})

	it('says nothing about other products', () => {
		const text = `${powershellToolDescription('7', true)} ${powershellToolDescription('5.1', false)}`
		expect(text).not.toMatch(/subagent/iu)
	})
})

describe('offering the tool to a host', () => {
	it('gives the one tool or none', () => {
		setHostPowerShellsForTesting([pwsh7])
		vi.stubEnv('NAMZU_POWERSHELL_TOOL', '1')
		expect(getPowerShellTools().map((tool) => tool.name)).toEqual(['powershell'])
		expect(getPowerShellTools({ sandboxed: true })).toEqual([])
		vi.stubEnv('NAMZU_POWERSHELL_TOOL', '0')
		expect(getPowerShellTools()).toEqual([])
	})
})
