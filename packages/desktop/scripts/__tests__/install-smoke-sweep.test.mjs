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
