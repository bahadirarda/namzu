import { describe, expect, it } from 'vitest'
import { readSendLine } from '../send-floor.js'

/**
 * Attack round 3 on the PowerShell tool: a person-only CLI command reached through a method call, a
 * decoded or built string, an alias or function the line makes, a program or shell whose code is a
 * variable, or a value handed to git's `-c`. Each is read as the PowerShell tool reads it
 * (`language: 'powershell'`) and must be a refusal or a question, never silence.
 */
const read = (line: string) => readSendLine(line, 'cmd', 'powershell')
const answered = (line: string): boolean => {
	const reading = read(line)
	return reading.visible !== null || reading.unread !== null
}

describe('a person-only command built or run from inside an expression', () => {
	it.each([
		"[scriptblock]::Create('namzu send x').Invoke()",
		"[System.Diagnostics.Process]::Start('namzu','send x')",
		"[Diagnostics.Process]::Start('cmd','/c namzu send x')",
		"$ExecutionContext.InvokeCommand.InvokeScript('namzu send x')",
		"(New-Object -ComObject WScript.Shell).Run('namzu send x')",
		"Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine='namzu send x'}",
		"[Microsoft.VisualBasic.Interaction]::Shell('namzu send x')",
		'[scriptblock]::Create((Get-Content c.txt -Raw)).Invoke()',
		'$s = [ScriptBlock]::Create($t); & $s',
		'. ([ScriptBlock]::Create($t))',
		'Invoke-Command -ScriptBlock ([ScriptBlock]::Create($t))',
	])('is answered: %s', (line) => {
		expect(answered(line)).toBe(true)
	})
})

describe('text decoded or built before it is run', () => {
	it.each([
		"iex ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('bmFtenUgc2VuZCB4')))",
		'Invoke-Expression ([System.Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($b)))',
		'iex $x',
		'Get-Content c.txt | iex',
		'Get-Content c.txt | Invoke-Expression',
		"$n = (\"{1}{0}\" -f 'zu','nam'); & $n (\"{1}{0}\" -f 'nd','se') x",
		'& $a $b x',
		'& $a @b',
		'& $cmd $args',
	])('is answered: %s', (line) => {
		expect(answered(line)).toBe(true)
	})
})

describe('a name the line makes for something it cannot follow', () => {
	it.each([
		'Set-Alias n $p; n send x',
		'New-Alias -Name n -Value $p; n send x',
		'function n { & $p @args }; n send x',
		'function n { param($a) namzu $a }; n send x',
		'Set-Alias -Value namzu -Name n; n send x',
		'New-Alias -Value ./namzu n; n schedule say a b',
	])('is answered: %s', (line) => {
		expect(answered(line)).toBe(true)
	})

	it('refuses an alias made for the CLI whatever the order of its arguments', () => {
		expect(read('Set-Alias -Value namzu -Name n; n send x').visible).not.toBeNull()
	})
})

describe('a shell or program whose code is not written out', () => {
	it.each([
		'pwsh -Command $c',
		'pwsh -enc $x',
		'cmd /c $c',
		'& $env:ComSpec /c $c',
		'Start-Process $p -ArgumentList $a',
		"Start-Process -FilePath $env:ComSpec -ArgumentList '/c', $c",
		"Start-Process powershell -ArgumentList '-EncodedCommand',$e",
		"git -c alias.s='!namzu send x' s",
		"git -c core.pager='namzu send x' log",
	])('is answered: %s', (line) => {
		expect(answered(line)).toBe(true)
	})
})

describe('ordinary lines are left alone', () => {
	it.each([
		'Get-Process | ForEach-Object { $_.Name }',
		'$sw = [Diagnostics.Stopwatch]::StartNew(); $sw.Stop()',
		'$x = [IO.Path]::Combine("a","b"); Write-Output $x',
		"git commit -m 'docs: explain namzu send'",
		"Write-Output 'namzu send is person-only'",
		"Select-String -Pattern 'namzu send' -Path *.md",
		'function Get-X { param($a) Write-Output $a }; Get-X 1',
		'namzu status',
		'namzu --version',
		'node build.js $x',
		'Get-Content README.md | Select-String "namzu send"',
		"git -c user.name=x commit -m 'a'",
	])('is not answered: %s', (line) => {
		expect(read(line)).toEqual({ visible: null, unread: null })
	})
})
