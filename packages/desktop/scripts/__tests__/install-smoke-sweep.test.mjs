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
