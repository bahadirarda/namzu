import { afterEach, describe, expect, it } from 'vitest'

import {
	type CommandShellProbe,
	setHostCommandShellForTesting,
	spawnHostShell,
} from '../command-shell.js'
import {
	POWERSHELL_TOOL_MAX_COMMAND_CHARS,
	type PowerShellShell,
	decodePowerShellArgs,
	findPowerShellTool,
	findPowerShells,
	hostPowerShell,
	powerShellCandidates,
	powershellCommandProblem,
	powershellToolEnv,
	powershellToolOffering,
	runnablePowerShell,
	setHostPowerShellsForTesting,
	wrapPowerShellScript,
} from '../powershell-shell.js'

const PWSH7 = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'
const PWSH_PREVIEW = 'C:\\Program Files\\PowerShell\\7-preview\\pwsh.exe'
const STORE_PWSH =
	'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.4.1.0_x64__8wekyb3d8bbwe\\pwsh.exe'
const PS51 = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'

function windows(options: {
	files?: readonly string[]
	where?: readonly string[] | Error
	env?: NodeJS.ProcessEnv
	cwd?: string
}): CommandShellProbe {
	const files = new Set((options.files ?? []).map((f) => f.toLowerCase()))
	return {
		platform: 'win32',
		env: options.env ?? { ProgramFiles: 'C:\\Program Files', SystemRoot: 'C:\\Windows' },
		cwd: options.cwd ?? 'C:\\work\\repo',
		isExecutable: (path) => files.has(path.toLowerCase()),
		windowsPowerShell: () => {
			if (options.where instanceof Error) throw options.where
			return options.where ?? []
		},
	}
}

function linux(options: {
	files?: readonly string[]
	env?: NodeJS.ProcessEnv
	cwd?: string
}): CommandShellProbe {
	const files = new Set(options.files ?? [])
	return {
		platform: 'linux',
		env: options.env ?? { PATH: '/usr/bin:/opt/tools' },
		cwd: options.cwd ?? '/work/repo',
		isExecutable: (path) => files.has(path),
	}
}

afterEach(() => {
	setHostPowerShellsForTesting(undefined)
	setHostCommandShellForTesting(undefined)
})

describe('finding PowerShell on Windows', () => {
	it('prefers PowerShell 7 in Program Files, then what where.exe finds, then preview, then 5.1', () => {
		const everything = windows({
			files: [PWSH7, STORE_PWSH, PWSH_PREVIEW, PS51],
			where: [STORE_PWSH],
		})
		expect(powerShellCandidates(everything)).toEqual([PWSH7, STORE_PWSH, PWSH_PREVIEW, PS51])
		expect(findPowerShells(everything).map((s) => s.path)).toEqual([
			PWSH7,
			STORE_PWSH,
			PWSH_PREVIEW,
			PS51,
		])
		expect(
			findPowerShellTool(windows({ files: [STORE_PWSH, PS51], where: [STORE_PWSH] }))?.path,
		).toBe(STORE_PWSH)
		expect(findPowerShellTool(windows({ files: [PWSH_PREVIEW, PS51] }))?.path).toBe(PWSH_PREVIEW)
		expect(findPowerShellTool(windows({ files: [PS51] }))?.path).toBe(PS51)
	})

	it('reads the edition from the file name and starts nothing', () => {
		expect(findPowerShellTool(windows({ files: [PWSH7] }))?.powershellEdition).toBe('7')
		expect(findPowerShellTool(windows({ files: [PS51] }))?.powershellEdition).toBe('5.1')
	})

	it('answers a shell that PowerShell is, read as cmd by the line readers', () => {
		const found = findPowerShellTool(windows({ files: [PWSH7] }))
		expect(found).toMatchObject({ powershell: true, dialect: 'cmd', source: 'platform' })
	})

	it('skips a candidate that is not executable, not absolute or inside the working folder', () => {
		expect(findPowerShellTool(windows({ files: [] }))).toBeUndefined()
		expect(
			findPowerShells(
				windows({
					files: ['C:\\work\\repo\\pwsh.exe', 'pwsh.exe', PS51],
					where: ['C:\\work\\repo\\pwsh.exe', 'pwsh.exe'],
				}),
			).map((s) => s.path),
		).toEqual([PS51])
	})

	it('skips where.exe hits that are not pwsh, and survives where.exe failing', () => {
		expect(
			findPowerShells(
				windows({ files: [PS51, 'C:\\x\\evil.exe'], where: ['C:\\x\\evil.exe'] }),
			).map((s) => s.path),
		).toEqual([PS51])
		expect(
			findPowerShellTool(windows({ files: [PS51], where: new Error('no where.exe') }))?.path,
		).toBe(PS51)
	})

	it('trusts an override only when it is a PowerShell program', () => {
		const env = { NAMZU_POWERSHELL: 'D:\\tools\\pwsh.exe', ProgramFiles: 'C:\\Program Files' }
		expect(findPowerShellTool(windows({ files: ['D:\\tools\\pwsh.exe', PWSH7], env }))?.path).toBe(
			'D:\\tools\\pwsh.exe',
		)
		expect(
			findPowerShellTool(windows({ files: ['D:\\tools\\pwsh.exe', PWSH7], env }))?.source,
		).toBe('override')
		const notPowerShell = {
			NAMZU_POWERSHELL: 'D:\\tools\\cmd.exe',
			ProgramFiles: 'C:\\Program Files',
		}
		expect(
			findPowerShellTool(windows({ files: ['D:\\tools\\cmd.exe', PWSH7], env: notPowerShell })),
		).toBeUndefined()
	})
})

describe('finding PowerShell off Windows', () => {
	it('looks in the fixed places, then absolute PATH entries', () => {
		expect(findPowerShellTool(linux({ files: ['/usr/bin/pwsh'] }))?.path).toBe('/usr/bin/pwsh')
		expect(findPowerShellTool(linux({ files: ['/opt/tools/pwsh'] }))?.path).toBe('/opt/tools/pwsh')
		expect(findPowerShellTool(linux({ files: [] }))).toBeUndefined()
	})

	it('never takes a program inside the working folder', () => {
		expect(
			findPowerShellTool(
				linux({
					files: ['/work/repo/bin/pwsh'],
					env: { PATH: '/work/repo/bin' },
					cwd: '/work/repo',
				}),
			),
		).toBeUndefined()
	})

	it('ignores relative PATH entries', () => {
		expect(
			findPowerShellTool(linux({ files: ['bin/pwsh'], env: { PATH: 'bin:.' } })),
		).toBeUndefined()
	})
})

describe('when the tool is offered', () => {
	const win = windows({ files: [PWSH7, PS51] })
	const noShell = windows({ files: [] })
	const posix = linux({ files: ['/usr/bin/pwsh'] })

	it('is on by default on Windows wherever a PowerShell is found', () => {
		expect(powershellToolOffering({ probe: win })).toEqual({
			offered: true,
			why: 'windows-default',
		})
		expect(powershellToolOffering({ probe: noShell })).toEqual({ offered: false, why: 'not-found' })
	})

	it('is off by default elsewhere, with a reason', () => {
		expect(powershellToolOffering({ probe: posix })).toEqual({
			offered: false,
			why: 'posix-default-off',
		})
	})

	it('is switched on off Windows by the environment or the setting', () => {
		expect(
			powershellToolOffering({
				probe: { ...posix, env: { PATH: '', NAMZU_POWERSHELL_TOOL: '1' } },
			}),
		).toEqual({ offered: true, why: 'switched-on' })
		expect(powershellToolOffering({ probe: posix, setting: 'on' })).toEqual({
			offered: true,
			why: 'switched-on',
		})
		expect(powershellToolOffering({ probe: linux({ files: [] }), setting: 'on' }).offered).toBe(
			false,
		)
	})

	it('is switched off on Windows by the environment or the setting', () => {
		expect(
			powershellToolOffering({
				probe: { ...win, env: { ...win.env, NAMZU_POWERSHELL_TOOL: '0' } },
			}),
		).toEqual({ offered: false, why: 'switched-off' })
		expect(powershellToolOffering({ probe: win, setting: 'off' })).toEqual({
			offered: false,
			why: 'switched-off',
		})
		expect(powershellToolOffering({ probe: win, setting: 'auto' }).offered).toBe(true)
	})

	it('lets the environment win over the setting', () => {
		expect(
			powershellToolOffering({
				probe: { ...win, env: { ...win.env, NAMZU_POWERSHELL_TOOL: 'off' } },
				setting: 'on',
			}).offered,
		).toBe(false)
	})

	it('is never offered to a sandboxed turn', () => {
		expect(powershellToolOffering({ probe: win, sandboxed: true })).toEqual({
			offered: false,
			why: 'sandbox',
		})
		expect(powershellToolOffering({ probe: win, sandboxed: true, setting: 'on' }).offered).toBe(
			false,
		)
	})

	it('reads the environment word', () => {
		expect(powershellToolEnv({ NAMZU_POWERSHELL_TOOL: 'TRUE' })).toBe('on')
		expect(powershellToolEnv({ NAMZU_POWERSHELL_TOOL: ' off ' })).toBe('off')
		expect(powershellToolEnv({ NAMZU_POWERSHELL_TOOL: 'maybe' })).toBeUndefined()
		expect(powershellToolEnv({})).toBeUndefined()
	})
})

describe('the script a call runs', () => {
	it('puts the command first and the status lines on their own lines', () => {
		expect(wrapPowerShellScript('Get-Date', 'C:\\t\\cwd-1')).toBe(
			[
				'Get-Date',
				'$__ok = $?',
				'$__ec = if ($__ok) { 0 } elseif ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) { $LASTEXITCODE } else { 1 }',
				"try { [System.IO.File]::WriteAllText('C:\\t\\cwd-1', (Get-Location).ProviderPath, [System.Text.UTF8Encoding]::new($false)) } catch {}",
				'exit $__ec',
			].join('\n'),
		)
	})

	it('leaves out the folder line for a job', () => {
		const script = wrapPowerShellScript('Get-Date')
		expect(script).not.toContain('WriteAllText')
		expect(script.endsWith('exit $__ec')).toBe(true)
	})

	it('records a status as the program’s own only when PowerShell had no error', () => {
		const lines = wrapPowerShellScript('rg x', undefined, 'C:\\t\\status').split('\n')
		expect(lines.slice(0, 3)).toEqual([
			'$global:LASTEXITCODE = $null; $Error.Clear()',
			'rg x',
			'$__ok = $?',
		])
		expect(lines).toContain(
			"if (-not $__ok -and $Error.Count -eq 0 -and $LASTEXITCODE -eq $__ec) { try { [System.IO.File]::WriteAllText('C:\\t\\status', '') } catch {} }",
		)
	})

	it('a trailing comment cannot swallow the status lines', () => {
		const lines = wrapPowerShellScript('Get-Date # now', 'f').split('\n')
		expect(lines[0]).toBe('Get-Date # now')
		expect(lines[1]).toBe('$__ok = $?')
	})

	it('doubles an apostrophe in the folder file name', () => {
		expect(wrapPowerShellScript('x', "C:\\Users\\O'Neil\\cwd")).toContain(
			"WriteAllText('C:\\Users\\O''Neil\\cwd'",
		)
	})

	it('round-trips through the encoded argument, whatever the characters', () => {
		const command = "Write-Output 'ğüşiöç ✓ 日本語 😀'"
		const shell = findPowerShellTool(windows({ files: [PWSH7] })) as PowerShellShell
		const calls: { file: string; args: string[] }[] = []
		spawnHostShell(wrapPowerShellScript(command, 'f'), {
			cwd: 'C:\\work',
			env: {},
			shell,
			platform: 'win32',
			spawnImpl: ((file: string, args: string[]) => {
				calls.push({ file, args })
				return {} as never
			}) as never,
		})
		expect(calls[0]?.file).toBe(PWSH7)
		expect(calls[0]?.args.slice(0, 5)).toEqual([
			'-NoLogo',
			'-NoProfile',
			'-NonInteractive',
			'-OutputFormat',
			'Text',
		])
		expect(decodePowerShellArgs(calls[0]?.args ?? [])).toContain(command)
	})

	it('hands the child no keyboard, no window and no process group on Windows', () => {
		const shell = findPowerShellTool(windows({ files: [PS51] })) as PowerShellShell
		let seen: Record<string, unknown> | undefined
		spawnHostShell('Get-Date', {
			cwd: 'C:\\work',
			env: {},
			shell,
			platform: 'win32',
			spawnImpl: ((_file: string, _args: string[], options: Record<string, unknown>) => {
				seen = options
				return {} as never
			}) as never,
		})
		expect(seen).toMatchObject({
			windowsHide: true,
			detached: false,
			stdio: ['ignore', 'pipe', 'pipe'],
		})
	})
})

describe('a command that cannot go after the prologue', () => {
	it('refuses using, param, #requires and named blocks as the first statement', () => {
		for (const command of [
			'using namespace System',
			'param($x)',
			'param ($x) $x',
			'#Requires -Version 7\nGet-Date',
			'# comment\nusing module x',
			'begin { 1 }',
			'process { 1 }',
			'END{ 1 }',
		]) {
			expect(powershellCommandProblem(command), command).toBeDefined()
		}
	})

	it('lets the same words stand later in the command or inside a name', () => {
		for (const command of [
			'Get-Date; using namespace x'.replace('; using namespace x', ''),
			'Write-Output param',
			'function Use-Thing { param($x) $x }',
			'Get-Content beginfile',
		]) {
			expect(powershellCommandProblem(command), command).toBeUndefined()
		}
	})

	it('refuses a command over the limit and says what to do', () => {
		const long = `Write-Output '${'a'.repeat(POWERSHELL_TOOL_MAX_COMMAND_CHARS)}'`
		expect(powershellCommandProblem(long)).toMatch(/Write it to a file with `write`/)
		expect(powershellCommandProblem('a'.repeat(POWERSHELL_TOOL_MAX_COMMAND_CHARS))).toBeUndefined()
	})

	it('keeps the longest accepted command under one command line', () => {
		const wrapped = wrapPowerShellScript(
			'a'.repeat(POWERSHELL_TOOL_MAX_COMMAND_CHARS),
			`C:\\${'x'.repeat(240)}`,
		)
		// UTF-16 doubles it and base64 takes 4 bytes for every 3: Windows allows 32,767 characters.
		expect(Math.ceil((wrapped.length + 400) * 2 * (4 / 3))).toBeLessThan(32_767)
	})
})

describe('the first PowerShell that starts', () => {
	const shells = findPowerShells(windows({ files: [PWSH7, PS51] }))

	it('is the first one when it starts', async () => {
		const run = async () => true
		await expect(runnablePowerShell({ shells, run })).resolves.toBe(shells[0])
	})

	it('moves to the next one when the first cannot start', async () => {
		const tried: string[] = []
		const run = async (path: string) => {
			tried.push(path)
			return path === PS51
		}
		await expect(runnablePowerShell({ shells, run })).resolves.toBe(shells[1])
		expect(tried).toEqual([PWSH7, PS51])
	})

	it('asks with a short, quiet command', async () => {
		const seen: { args: readonly string[]; timeoutMs: number }[] = []
		await runnablePowerShell({
			shells,
			run: async (_path, args, timeoutMs) => {
				seen.push({ args, timeoutMs })
				return true
			},
		})
		expect(seen[0]).toEqual({
			args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'exit 0'],
			timeoutMs: 5000,
		})
	})

	it('answers undefined when none starts', async () => {
		await expect(runnablePowerShell({ shells, run: async () => false })).resolves.toBeUndefined()
	})

	it('the host list can be replaced for a test', () => {
		setHostPowerShellsForTesting([...shells])
		expect(hostPowerShell()).toBe(shells[0])
	})
})
