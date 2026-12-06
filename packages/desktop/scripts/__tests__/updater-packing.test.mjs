import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { UPDATER_PROTOCOL, checkUpdater } from '../check-packed.mjs'
import { parseArguments, stageUpdater } from '../stage-installer.mjs'

const roots = []
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const scratch = () => {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-updater-packing-'))
	roots.push(dir)
	return dir
}
const packed = (resources) => {
	mkdirSync(join(resources, 'updater'), { recursive: true })
	writeFileSync(join(resources, 'updater', 'namzu-updater.exe'), 'MZ')
}

test('the packed check says when the helper is not packed', () => {
	const resources = scratch()
	const [line] = checkUpdater(resources)
	assert.match(line, /updater\/namzu-updater\.exe is not packed/)
})

test('a packed helper passes without being run, and with the right self test answer', () => {
	const resources = scratch()
	packed(resources)
	assert.deepEqual(checkUpdater(resources), [])
	assert.deepEqual(checkUpdater(resources, () => `${UPDATER_PROTOCOL}\r\n`), [])
	// The range line a helper adds after its name does not change what the packing check compares.
	assert.deepEqual(checkUpdater(resources, () => `${UPDATER_PROTOCOL}\r\naccepts 1-1\r\n`), [])
})

test('a helper with another protocol, or one that does not run, is refused', () => {
	const resources = scratch()
	packed(resources)
	assert.match(checkUpdater(resources, () => 'namzu-native/1')[0], /not "namzu-updater\/1"/)
	assert.match(
		checkUpdater(resources, () => {
			throw new Error('spawn UNKNOWN')
		})[0],
		/did not run its self test: spawn UNKNOWN/,
	)
})

test('the helper is staged into extra/updater, and a missing one named on the line is an error', () => {
	const out = scratch()
	const exe = join(scratch(), 'namzu-updater.exe')
	writeFileSync(exe, 'MZ-helper')
	assert.equal(stageUpdater(out, exe), true)
	assert.equal(readFileSync(join(out, 'extra/updater/namzu-updater.exe'), 'utf8'), 'MZ-helper')
	assert.throws(() => stageUpdater(scratch(), join(out, 'no-such.exe')), /does not exist/)
	const empty = join(scratch(), 'empty.exe')
	writeFileSync(empty, '')
	assert.throws(() => stageUpdater(scratch(), empty), /is empty/)
})

test('without a helper a note is written and no executable is staged', () => {
	const out = scratch()
	assert.equal(stageUpdater(out, undefined), false)
	assert.ok(existsSync(join(out, 'extra/updater/README.txt')))
	assert.ok(!existsSync(join(out, 'extra/updater/namzu-updater.exe')))
})

test('--updater is read from the command line', () => {
	const exe = join(scratch(), 'namzu-updater.exe')
	const options = parseArguments([join(scratch(), 'out'), '--updater', exe])
	assert.equal(options.updater, exe)
	assert.throws(() => parseArguments(['out', '--updater']), /needs a file/)
})
