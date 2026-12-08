import { describe, expect, it } from 'vitest'
import { readSendLine } from '../send-floor.js'

/**
 * Attack round 2 on the PowerShell tool: a person-only CLI command reached through a line the
 * `cmd` reading cannot join (a verb built from variables, a program held in a variable, a wildcard
 * in the program's path). Such a line is a question for a person; a line that spells the command
 * out is refused as before.
 */
describe('send floor, PowerShell lines built from parts', () => {
	const ASKED: readonly string[] = [
		'$a = "se"; $b = "nd"; namzu $a$b x',
		'namzu ("se" + "nd") x',
		'namzu ${v} x',
		'$env:NAMZU_BIN = "x"; & $env:NAMZU_BIN send x',
		'& $cli send x',
		'. $cli schedule say nightly x',
		'& (Get-Command x).Source send y',
		'& C:\\Users\\a\\AppData\\Roaming\\npm\\n*.cmd send y',
	]
	it.each(ASKED)('asks about %s', (line) => {
		const reading = readSendLine(line, 'cmd')
		expect(reading.visible === null ? reading.unread : reading.visible).not.toBeNull()
	})

	const REFUSED: readonly string[] = [
		'namzu send x y',
		'& "namzu" "send" x',
		'& namzu `send x',
		'Start-Process namzu -ArgumentList send',
		'namzu schedule say nightly x',
	]
	it.each(REFUSED)('still refuses %s', (line) => {
		expect(readSendLine(line, 'cmd').visible).not.toBeNull()
	})

	const LEFT_ALONE: readonly string[] = [
		'namzu --version',
		'namzu status | ForEach-Object { $_ }',
		'namzu --help | Select-String x',
		'Get-Content $x',
		'Write-Output ("a" + "b")',
	]
	it.each(LEFT_ALONE)('does not ask about %s', (line) => {
		const reading = readSendLine(line, 'cmd')
		expect(reading).toEqual({ visible: null, unread: null })
	})
})
