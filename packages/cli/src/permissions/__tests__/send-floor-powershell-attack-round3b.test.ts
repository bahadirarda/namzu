import { describe, expect, it } from 'vitest'
import { readSendLine } from '../send-floor.js'

/**
 * Attack round 3b on the PowerShell tool: a person-only CLI command reached through the command line
 * `cmd /c` is handed in pieces, a program that runs a command it is given (`git rebase -x`,
 * `rg --pre`), a verb held in a parameter of a script block, an encoded command with an abbreviated
 * flag, or a script put together from several writes. Each must be a refusal or a question.
 */
const read = (line: string) => readSendLine(line, 'cmd', 'powershell')
const answered = (line: string): boolean => {
	const reading = read(line)
	return reading.visible !== null || reading.unread !== null
}

describe('a cmd command line handed over in pieces', () => {
	it.each([
		'cmd /c n^amzu send x',
		'cmd /c namzu se^nd x',
		'cmd /c namzu ^s^e^n^d x',
		'& cmd /c n^amzu send x',
		"Start-Process cmd -ArgumentList '/c','n^amzu','send','x'",
		'cmd.exe /C namzu s^end x',
	])('is answered: %s', (line) => {
		expect(answered(line)).toBe(true)
	})
})

describe('a program that runs a command it is given', () => {
	it.each([
		"git rebase --exec 'namzu send x' HEAD~1",
		"git rebase -x 'namzu send x'",
		'git bisect run namzu send x',
		"git submodule foreach 'namzu send x'",
		"git filter-branch --tree-filter 'namzu send x'",
		"git difftool -x 'namzu send x'",
		"git difftool --extcmd='namzu send x'",
		"git config alias.s '!namzu send x'",
		"rg --pre 'namzu send x' x",
		"rg --hostname-bin 'namzu send x' x",
	])('is answered: %s', (line) => {
		expect(answered(line)).toBe(true)
	})

	it.each([
		"git commit -m 'docs: explain namzu send'",
		'git status',
		'git log --oneline -5',
		"rg 'namzu send' docs",
		'rg --pre-glob x namzu',
		'git rebase main',
	])('is left alone: %s', (line) => {
		expect(read(line)).toEqual({ visible: null, unread: null })
	})
})

describe('a verb held in a parameter of a script block', () => {
	it.each([
		'Start-Job -ArgumentList send -ScriptBlock { param($v) namzu $v x }',
		'Start-Job -ScriptBlock { param($v) namzu $v x } -ArgumentList send',
		'Start-Job { param($v) namzu $v x } -Arg send',
		'Invoke-Command { param($v) namzu $v x } -ArgumentList send',
	])('is answered: %s', (line) => {
		expect(answered(line)).toBe(true)
	})
})

describe('an encoded command with an abbreviated flag', () => {
	it.each([
		'powershell -EncodedC bgBhAG0AegB1ACAAcwBlAG4AZAAgAHgA',
		'powershell -Enc "bgBhAG0AegB1ACAAcwBlAG4AZAAgAHgA"',
		"pwsh -EncodedComm 'bgBhAG0AegB1ACAAcwBlAG4AZAAgAHgA'",
		'powershell /enc bgBhAG0AegB1ACAAcwBlAG4AZAAgAHgA',
		'powershell -nop `\n -enc bgBhAG0AegB1ACAAcwBlAG4AZAAgAHgA',
	])('is answered: %j', (line) => {
		expect(answered(line)).toBe(true)
	})
})

describe('a script put together from several writes', () => {
	it.each([
		"Set-Content -NoNewline a.bat 'namzu se'; Add-Content -NoNewline a.bat 'nd x'; .\\a.bat",
		"Set-Content -NoNewline a.bat 'nam'; Add-Content -NoNewline a.bat 'zu send x'; .\\a.bat",
	])('is answered: %s', (line) => {
		expect(answered(line)).toBe(true)
	})

	it('leaves one write of an ordinary script alone', () => {
		expect(read("Set-Content a.bat 'echo hi'; .\\a.bat")).toEqual({ visible: null, unread: null })
	})
})
