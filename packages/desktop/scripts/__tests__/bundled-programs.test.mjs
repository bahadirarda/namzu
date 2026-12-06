import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, test } from 'node:test'
import { BUNDLED_PROGRAMS, bundledFiles, programsFor } from '../bundled-programs.mjs'
import { checkBundledPrograms, checkCuaDriver } from '../check-packed.mjs'
import { CUA_DRIVER_PIN, cuaDriverFor, stageCuaDriver } from '../stage-cua-driver.mjs'

const roots = []
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const scratch = () => {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-bundled-'))
	roots.push(dir)
	return dir
}
const put = (root, files) => {
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, path)), { recursive: true })
		writeFileSync(join(root, path), text)
	}
}
const sha = (data) => createHash('sha256').update(data).digest('hex')

test('every program has an id, plain words for Settings and at least one file on each platform it names', () => {
	const ids = new Set()
	for (const program of BUNDLED_PROGRAMS) {
		assert.ok(!ids.has(program.id), `${program.id} is listed twice`)
		ids.add(program.id)
		assert.ok(program.title && program.purpose.endsWith('.'), program.id)
		for (const platform of program.platforms) assert.ok(program.files(platform).length > 0, `${program.id} on ${platform}`)
	}
})

test('Windows carries the shell and the computer use driver, the other systems only node and npm', () => {
	const win = programsFor('win32').map((p) => p.id)
	assert.deepEqual(win, ['node', 'git', 'shell', 'native-helper', 'cua-driver'])
	assert.deepEqual(programsFor('linux').map((p) => p.id), ['node'])
	assert.ok(bundledFiles('win32').includes('toolchain/git/usr/bin/sh.exe'))
	assert.ok(bundledFiles('win32').includes('computer-use/cua-driver/cua-driver.exe'))
})

test('a build that lost a program fails and names the program in plain words', () => {
	const resources = scratch()
	const failures = checkBundledPrograms(resources, 'win32')
	assert.equal(failures.length, bundledFiles('win32').length)
	assert.ok(failures.some((line) => /Command shell/.test(line) && /usr\/bin\/sh\.exe/.test(line)))
	for (const file of bundledFiles('win32')) put(resources, { [file]: 'x' })
	assert.deepEqual(checkBundledPrograms(resources, 'win32'), [])
	assert.deepEqual(checkBundledPrograms(scratch(), 'linux').length, bundledFiles('linux').length)
})

test('the pin is complete and the same build as the one packages/computer-use downloads', () => {
	const source = readFileSync(new URL('../../../computer-use/src/adapters/cua-driver/provision.ts', import.meta.url), 'utf8')
	assert.match(source, new RegExp(`version: '${CUA_DRIVER_PIN.version.replaceAll('.', '\\.')}'`))
	assert.match(source, new RegExp(`tag: '${CUA_DRIVER_PIN.tag}'`))
	for (const [arch, asset] of Object.entries(CUA_DRIVER_PIN.win32)) {
		assert.match(asset.archiveSha256, /^[0-9a-f]{64}$/)
		assert.match(asset.exeSha256, /^[0-9a-f]{64}$/)
		for (const value of [asset.archive, asset.archiveSha256, asset.exeSha256, String(asset.archiveSize).replace(/(\d)(?=(\d{3})+$)/g, '$1_'), String(asset.exeSize).replace(/(\d)(?=(\d{3})+$)/g, '$1_')])
			assert.ok(source.includes(value), `${arch}: ${value} is not in computer-use's provision.ts`)
	}
	assert.equal(cuaDriverFor({ platform: 'linux', arch: 'x64' }), undefined)
	assert.match(cuaDriverFor({ platform: 'win32', arch: 'x64' }).url, /^https:\/\/github\.com\/trycua\/cua\/releases\/download\/cua-driver-rs-v/)
})

test('stageCuaDriver checks both hashes, writes the licence note and refuses a swapped executable', async () => {
	const work = scratch()
	put(join(work, 'src'), { 'cua-driver.exe': 'the driver' })
	const zip = join(work, 'cua.zip')
	execFileSync('python3', ['-I', '-c', 'import shutil,sys; shutil.make_archive(sys.argv[1], "zip", sys.argv[2])', zip.replace(/\.zip$/, ''), join(work, 'src')])
	const pin = {
		...CUA_DRIVER_PIN,
		win32: { x64: { ...CUA_DRIVER_PIN.win32.x64, archiveSha256: sha(readFileSync(zip)), exeSha256: sha('the driver'), exeSize: 10 } },
	}
	const out = join(work, 'out')
	mkdirSync(out)
	const target = { platform: 'win32', arch: 'x64' }
	assert.equal(await stageCuaDriver(out, target, { pin, archive: zip }), 10)
	const resources = join(out, 'extra')
	assert.equal(readFileSync(join(resources, 'computer-use/cua-driver/cua-driver.exe'), 'utf8'), 'the driver')
	assert.match(readFileSync(join(resources, 'computer-use/cua-driver/NAMZU-CUA-DRIVER.txt'), 'utf8'), /MIT License/)
	assert.deepEqual(checkCuaDriver(resources, 'win32', { hash: true }), [])
	assert.equal(existsSync(join(out, '.download-cua')), false, 'the scratch folder is gone')
	// Swapped after staging: the note's hash no longer matches.
	writeFileSync(join(resources, 'computer-use/cua-driver/cua-driver.exe'), 'something else')
	assert.match(checkCuaDriver(resources, 'win32', { hash: true })[0], /not the file that was staged/)

	await assert.rejects(
		stageCuaDriver(out, target, { pin: { ...pin, win32: { x64: { ...pin.win32.x64, exeSha256: '0'.repeat(64) } } }, archive: zip }),
		/does not match the pinned sha256/,
	)
	await assert.rejects(
		stageCuaDriver(out, target, { pin: { ...pin, win32: { x64: { ...pin.win32.x64, archiveSha256: '0'.repeat(64) } } }, archive: zip }),
		/does not match the pinned sha256/,
	)
})

test('a Linux staging carries no driver and says so', async () => {
	const out = scratch()
	assert.equal(await stageCuaDriver(out, { platform: 'linux', arch: 'x64' }), undefined)
	assert.match(readFileSync(join(out, 'extra/computer-use/README.txt'), 'utf8'), /no computer use driver/)
	assert.deepEqual(checkCuaDriver(out, 'linux'), [])
})

test('a Windows app without the driver or its note fails the check', () => {
	const resources = scratch()
	assert.match(checkCuaDriver(resources, 'win32')[0], /cua-driver\.exe is not packed/)
	put(resources, { 'computer-use/cua-driver/cua-driver.exe': 'x' })
	assert.match(checkCuaDriver(resources, 'win32')[0], /NAMZU-CUA-DRIVER\.txt is not packed/)
})

test('electron-builder packs extra/computer-use as resources/computer-use', () => {
	const config = readFileSync(new URL('../../electron-builder.yml', import.meta.url), 'utf8')
	assert.match(config, /- from: extra\/computer-use\n\s+to: computer-use\n/)
})
