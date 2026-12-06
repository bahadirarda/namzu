import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkNativeHelper } from '../check-packed.mjs'

const fresh = () => mkdtempSync(join(tmpdir(), 'namzu-native-packing-'))

test('a Windows app without resources/native/namzu-native.exe fails the check', () => {
	const resources = fresh()
	const failures = checkNativeHelper(resources, 'win32')
	assert.equal(failures.length, 1)
	assert.match(failures[0], /native\/namzu-native\.exe is not packed/)
})

test('a Windows app with the helper packed passes', () => {
	const resources = fresh()
	mkdirSync(join(resources, 'native'))
	writeFileSync(join(resources, 'native', 'namzu-native.exe'), 'x')
	assert.deepEqual(checkNativeHelper(resources, 'win32'), [])
})

test('other platforms carry no helper and are not asked for one', () => {
	const resources = fresh()
	assert.deepEqual(checkNativeHelper(resources, 'linux'), [])
	assert.deepEqual(checkNativeHelper(resources, 'darwin'), [])
})

test('electron-builder packs extra/native as resources/native', () => {
	const config = readFileSync(new URL('../../electron-builder.yml', import.meta.url), 'utf8')
	assert.match(config, /- from: extra\/native\n\s+to: native\n/)
})
