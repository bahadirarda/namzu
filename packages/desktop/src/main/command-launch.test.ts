import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { commandMark } from '../shared/command-marks.js'
import type { ShellEnvironment } from '../shared/terminal-tabs.js'
import { commandLaunch, commandShell } from './command-launch.js'

const windows = (...found: string[]): ShellEnvironment => ({
	platform: 'win32',
	env: {},
	find: (name) => (found.includes(name) ? `C:\\bin\\${name}` : undefined),
})
const unix = (SHELL: string): ShellEnvironment => ({
	platform: 'darwin',
	env: { SHELL },
	find: () => undefined,
})

describe('the shell a line from a reply runs in', () => {
	it('is the terminal’s own, and on Windows a PowerShell', () => {
		expect(commandShell('auto', unix('/bin/zsh'))).toMatchObject({ shell: 'posix' })
		expect(commandShell('auto', unix('/usr/local/bin/pwsh'))).toMatchObject({
			shell: 'powershell',
		})
		const both = windows('pwsh.exe', 'powershell.exe')
		expect(commandShell('auto', both)).toMatchObject({ shell: 'powershell' })
		expect(commandShell('powershell', both)).toMatchObject({ shell: 'powershell5' })
		expect(commandShell('auto', windows('powershell.exe'))).toMatchObject({
			shell: 'powershell5',
		})
		expect(commandShell('cmd', both)).toBeUndefined()
		expect(commandShell('wsl', windows('wsl.exe', 'pwsh.exe'))).toBeUndefined()
		expect(commandShell('auto', windows())).toBeUndefined()
	})

	it('is given the line to PowerShell as data, never as part of its own script', () => {
		const host = commandShell('auto', windows('pwsh.exe'))
		if (!host) throw new Error('no shell')
		const line = `Write-Output 'a'); Remove-Item x #`
		const { args } = commandLaunch(host, line, 'aaaa')
		expect(args.slice(0, 3)).toEqual(['-NoLogo', '-NoExit', '-EncodedCommand'])
		const script = Buffer.from(args[3] ?? '', 'base64').toString('utf16le')
		expect(script).not.toContain(line)
		expect(script).toContain(Buffer.from(line).toString('base64'))
	})

	it('leaves PowerShell’s programs the terminal to print to, not a pipe', () => {
		const host = commandShell('auto', windows('pwsh.exe'))
		if (!host) throw new Error('no shell')
		const { args } = commandLaunch(host, 'python3 build.py', 'aaaa')
		const script = Buffer.from(args[3] ?? '', 'base64').toString('utf16le')
		// `Out-Host` there would start a program with its output in a pipe; `Out-Default` does not.
		expect(script).toContain('Invoke-Expression $namzuLine | Out-Default }')
	})

	it('says PowerShell’s line has begun from inside the block that says it is over', () => {
		const host = commandShell('auto', windows('pwsh.exe'))
		if (!host) throw new Error('no shell')
		const { args } = commandLaunch(host, 'ls', 'aaaa')
		const script = Buffer.from(args[3] ?? '', 'base64').toString('utf16le')
		const at = (text: string) => script.indexOf(text)
		expect(at('try {')).toBeGreaterThan(-1)
		expect(at(commandMark('aaaa', 'begin'))).toBeGreaterThan(at('try {'))
		expect(at(commandMark('aaaa', 'begin'))).toBeLessThan(at('Invoke-Expression'))
		expect(at(commandMark('aaaa', 'end'))).toBeGreaterThan(at('finally {'))
	})

	it('runs a line of another language’s shell as that shell’s own child', () => {
		const host = commandShell('auto', unix('/usr/bin/fish'))
		if (!host) throw new Error('no shell')
		const launch = commandLaunch(host, 'ls', 'aaaa')
		expect(launch.command).toBe('/bin/sh')
		expect(launch.args.slice(-2)).toEqual(['/usr/bin/fish', 'ls'])
	})
})

/** Runs the launch with no terminal: the shell that stays afterwards reads the end of its input. */
function run(line: string): Promise<string> {
	const home = mkdtempSync(join(tmpdir(), 'namzu-command-'))
	const host = commandShell('auto', unix('/bin/sh'))
	if (!host) throw new Error('no shell')
	const { command, args } = commandLaunch(host, line, 'aaaa')
	return new Promise((resolve) => {
		const child = execFile(
			command,
			args,
			{ cwd: home, env: { HOME: home, PATH: '/usr/bin:/bin' } },
			(_error, stdout) => {
				rmSync(home, { recursive: true, force: true })
				resolve(stdout)
			},
		)
		child.stdin?.end()
	})
}

describe.skipIf(process.platform === 'win32')('a line run by a real shell', () => {
	const begin = `\u001b]${commandMark('aaaa', 'begin')}\u0007`
	const end = `\u001b]${commandMark('aaaa', 'end')}\u0007`

	it('is shown, then run between the marks, with its quotes and expansions its own', async () => {
		const line = `printf '%s-%s' "it's" $((1+1)) "$#"`
		expect(await run(line)).toBe(`$ ${line}\n${begin}it's-20-${end}`)
	})

	it('still ends between the marks when it does not parse or leaves with an error', async () => {
		for (const line of ['echo )', 'false']) {
			const out = await run(line)
			expect(out, line).toContain(begin)
			expect(out, line).toContain(end)
		}
	})
})
