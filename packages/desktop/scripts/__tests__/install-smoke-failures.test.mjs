import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// What the Windows install smoke makes of the app's log, run as it is written: the two functions and
// their list are taken out of the script and given one log per case. Needs PowerShell; the hosted
// Linux machines have it.
const smoke = fileURLToPath(new URL('../install-smoke.ps1', import.meta.url))
const pwsh = spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0']).status === 0

const line = (name, connection, exitCode) =>
	JSON.stringify({
		eventName: `namzu.desktop.${name}`,
		attributes: { 'namzu.desktop.connection': connection, 'namzu.desktop.exitCode': exitCode },
	})
const CASES = [
	['no log', undefined, []],
	['one good event', [line('started')], []],
	['a good start', [line('started'), line('cli_started', 'a'), line('engine_ready')], []],
	['one failure alone', [line('startup_failed')], ['startup_failed']],
	['one failure among others', [line('started'), line('startup_failed'), line('window_shown')], ['startup_failed']],
	['two failures', [line('started'), line('startup_failed'), line('ipc_failed')], ['startup_failed', 'ipc_failed']],
	['an engine that crashed', [line('cli_started', 'a'), line('cli_closed', 'a', 1)], ['cli_closed']],
	['an engine that ended unasked', [line('cli_started', 'a'), line('cli_closed', 'a', 0)], ['cli_closed']],
	['an engine put to sleep', [line('engine_stopped', 'a'), line('cli_closed', 'a', 0)], []],
	['another engine put to sleep', [line('engine_stopped', 'b'), line('cli_closed', 'a', 0)], ['cli_closed']],
	['an engine that crashed on its way to sleep', [line('engine_stopped', 'a'), line('cli_closed', 'a', 3)], ['cli_closed']],
]

const JUDGE = `
param([string]$Script, [string]$Folder, [int]$Count)
$ErrorActionPreference = 'Stop'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Script, [ref]$null, [ref]$null)
foreach ($name in 'Read-Events', 'Get-Failures') {
	$found = $ast.Find({ param($a) $a -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $a.Name -eq $name }, $true)
	Invoke-Expression $found.Extent.Text
}
$list = $ast.Find({ param($a) $a -is [System.Management.Automation.Language.AssignmentStatementAst] -and $a.Left.Extent.Text -eq '$FailureEvents' }, $true)
Invoke-Expression $list.Extent.Text
$take = $ast.Find({ param($a) $a -is [System.Management.Automation.Language.AssignmentStatementAst] -and $a.Left.Extent.Text -eq '$bad' }, $true)
for ($i = 0; $i -lt $Count; $i++) {
	$logPath = Join-Path $Folder "$i.ndjson"
	$events = @(Read-Events $logPath)
	Invoke-Expression $take.Extent.Text
	'{0}|{1}' -f $bad.Count, (($bad | ForEach-Object { $_.Name }) -join ',')
}
`

test('the install smoke names every failure the app logged, and no engine it put to sleep', { skip: !pwsh && 'no PowerShell' }, () => {
	const folder = mkdtempSync(join(tmpdir(), 'namzu-smoke-judge-'))
	try {
		const judge = join(folder, 'judge.ps1')
		writeFileSync(judge, JUDGE)
		for (const [index, [, lines]] of CASES.entries())
			if (lines) writeFileSync(join(folder, `${index}.ndjson`), `${lines.join('\n')}\n`)
		const run = spawnSync('pwsh', ['-NoProfile', '-File', judge, smoke, folder, String(CASES.length)], { encoding: 'utf8' })
		assert.equal(run.status, 0, run.stderr)
		const said = run.stdout.trim().split(/\r?\n/)
		assert.deepEqual(
			CASES.map(([name], index) => `${name}: ${said[index]}`),
			CASES.map(([name, , failures]) => `${name}: ${failures.length}|${failures.join(',')}`),
		)
	} finally {
		rmSync(folder, { recursive: true, force: true })
	}
})
