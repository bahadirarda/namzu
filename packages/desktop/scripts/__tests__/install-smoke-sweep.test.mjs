import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// A guard against edits: a stage run by hand beside an old copy must not start inside that copy's
// leftover sweep, which removes "<folder>.staging" mid-unpack. The behaviour is checked on Windows.
const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const smoke = read('../install-smoke-update.ps1')
const gc = read('../../src/main/update-gc.ts')

test('the update smoke waits for the old copy sweep before every stage run', () => {
	const stage = smoke.slice(smoke.indexOf('function Do-Stage()'))
	assert.match(stage.slice(0, stage.indexOf('\n}')), /Wait-OldSweep/)
})

test('the smoke default sweep delay is the app sweep delay', () => {
	const ms = Number(/export const sweepDelayMs = ([\d_]+)/.exec(gc)?.[1]?.replaceAll('_', ''))
	const sec = Number(/\[int\]\$SweepDelaySec = (\d+)/.exec(smoke)?.[1])
	assert.equal(sec * 1000, ms)
})

test('the install smoke runs every program the installer carries, with a stripped PATH', async () => {
	const { BUNDLED_PROGRAMS } = await import('../bundled-programs.mjs')
	const text = read('../install-smoke.ps1')
	// One named check per program of scripts/bundled-programs.mjs.
	const named = {
		node: "'bundled node:",
		git: "'bundled git:",
		shell: "'bundled shell",
		'cua-driver': "bundled['cua-driver']",
		'native-helper': 'namzu-native.exe',
	}
	for (const program of BUNDLED_PROGRAMS) assert.ok(text.includes(named[program.id]), `the smoke does not check ${program.id}`)
	// The environment is empty but for SystemRoot, ComSpec and a PATH of System32 alone.
	assert.match(text, /EnvironmentVariables\.Clear\(\)[\s\S]*\['PATH'\] = Join-Path \$env:SystemRoot 'System32'/)
	// A missing Visual C++ runtime is told apart from an ordinary non-zero exit.
	assert.match(text, /-1073741515/)
})

test('the manual-installer-over-stuck scenario is accepted by the script and run by the workflow', () => {
	const set = /\[ValidateSet\(([^)]*)\)\]\[string\]\$Scenario/.exec(smoke)?.[1] ?? ''
	assert.match(set, /'manual-installer-over-stuck'/)
	assert.match(smoke, /\$Scenario -eq 'manual-installer-over-stuck'/)
	assert.match(
		read('../../../../.github/workflows/desktop-install-smoke.yml'),
		/^\s+- manual-installer-over-stuck$/m,
	)
})

test('the manual-installer-over scenario is accepted by the script and run by the workflow', () => {
	const set = /\[ValidateSet\(([^)]*)\)\]\[string\]\$Scenario/.exec(smoke)?.[1] ?? ''
	assert.match(set, /'manual-installer-over'/)
	assert.match(smoke, /\$Scenario -eq 'manual-installer-over'\)/)
	assert.match(
		read('../../../../.github/workflows/desktop-install-smoke.yml'),
		/^\s+- manual-installer-over$/m,
	)
})

test('the update smoke keeps the launcher log and the blocked note with its results', () => {
	const copy = smoke.slice(smoke.indexOf('finally {'))
	assert.match(copy, /logs\\launcher\.ndjson/)
	assert.match(copy, /logs\\update-blocked\.json/)
})

test('the holder-service scenario names a missing smoke hook instead of failing for it', () => {
	const part = smoke.slice(smoke.indexOf("$Scenario -eq 'holder-service')"))
	assert.match(part.slice(0, 1800), /no smoke hook in this build/)
	assert.match(part.slice(0, 2400), /still saw an app of the old version/)
})

test('the smoke names the main app without matching the background service or a node-mode job', () => {
	const part = smoke.slice(smoke.indexOf('function Get-Main'))
	const body = part.slice(0, part.indexOf('\n}'))
	assert.match(body, /-notmatch 'schedule'/)
	assert.ok(body.includes("-notmatch '(^|\\s)-e\\s'"))
})

const scenarioPart = (name) => {
	const start = smoke.indexOf(`$Scenario -eq '${name}'`)
	assert.ok(start > 0, `no branch for ${name}`)
	return smoke.slice(start)
}

test('every Restart to update request of the holder-job scenario is checked to have been heard', () => {
	const part = scenarioPart('holder-job')
	const body = part.slice(0, part.indexOf("elseif ($Scenario -eq 'rollback-crash')"))
	assert.doesNotMatch(body, /Request-Update-Restart\s*$/m)
	assert.equal((body.match(/Request-Update-Restart-Heard/g) ?? []).length, 2)
	assert.match(smoke, /function Request-Update-Restart-Heard[\s\S]*?Test-Path -LiteralPath \$restartFile/)
	// The first request waits for the app to know about the staged update.
	assert.match(body, /Count-Event 'update_staged'[\s\S]*Request-Update-Restart-Heard/)
})

test('the published-service scenario has a project, or the app never logs engine_ready', () => {
	const part = scenarioPart('holder-service-published')
	const body = part.slice(0, part.indexOf('Start-And-Wait'))
	assert.match(body, /Seed-Data/)
})

test('the manual-installer scenario starts the service the way a task does and does not wait for one nothing made', () => {
	const part = scenarioPart('manual-installer-over-stuck')
	const body = part.slice(0, part.indexOf("elseif ($Scenario -eq 'holder-service-published')"))
	assert.match(body, /Check \(Start-Schedule-Service \$newVersion \$namzuHome\)/)
	assert.doesNotMatch(body, /Wait-Until \{[^}]*schedule[^}]*\} 360/)
})

test('a migrate scenario does not run against an old installer that is not flat, and says so with exit 3', () => {
	const part = smoke.slice(smoke.indexOf('if ($migrate) {'))
	const body = part.slice(0, part.indexOf('Seed-Data'))
	assert.match(body, /Test-Path -LiteralPath \$pointerFile\) \{ throw \('SKIP: /)
	assert.match(smoke, /if \(\$skipReason\) \{[\s\S]*exit 3/)
	// Never a pass: the result file says skipped and not ok.
	assert.match(smoke, /ok = \(\$failures\.Count -eq 0 -and -not \$skipReason\)/)
})

test('the old app of a migrate scenario is closed only while it runs (a launcher exits at once)', () => {
	const body = smoke.slice(smoke.indexOf('if ($migrate) {'), smoke.indexOf("elseif ($Scenario -eq 'manual-installer-over-stuck')"))
	assert.doesNotMatch(body, /\$oldApp\.CloseMainWindow\(\)/)
	assert.match(body, /Close-If-Running \$oldApp/)
})

test('the rollback-crash scenario ends the new version at its start and checks it was still on trial', () => {
	const part = scenarioPart('rollback-crash')
	const body = part.slice(0, part.indexOf('} else {'))
	assert.match(body, /Restart-To-Update \$newVersion \$nextVersion -EndAtStart/)
	const fn = smoke.slice(smoke.indexOf('function Restart-To-Update'))
	const endAt = fn.slice(0, fn.indexOf('\n}'))
	assert.match(endAt, /\$trial -eq 'trial'/)
	// The end at the start comes before the wait for the new engine, which is when the version marks itself good.
	assert.ok(endAt.indexOf('Kill-Main $ToVersion') < endAt.lastIndexOf("Wait-Event 'engine_ready'"))
})

test('the workflow shows exit 3 of the update smoke as a warning and still fails on any other code', () => {
	const flow = read('../../../../.github/workflows/desktop-install-smoke.yml')
	assert.match(flow, /\$LASTEXITCODE -eq 3\) \{.*::warning::.*exit 0 \}/)
	assert.match(flow, /\$LASTEXITCODE -ne 0\) \{ throw "the update smoke/)
})
