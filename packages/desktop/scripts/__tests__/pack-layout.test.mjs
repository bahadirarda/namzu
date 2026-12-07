import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildManifest, listFiles, manifestDigest, packLayout } from '../pack-layout.mjs'

const vectors = JSON.parse(
	readFileSync(new URL('../../../../conformance/namzu-updater/manifest.json', import.meta.url), 'utf8'),
)

const FEED =
	'provider: generic\nurl: https://example.test/desktop-latest/\nuseMultipleRangeRequest: false\nupdaterCacheDirName: namzu-updater\n'

function fixture() {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-pack-layout-'))
	const unpacked = join(dir, 'win-unpacked')
	mkdirSync(join(unpacked, 'resources', 'updater'), { recursive: true })
	writeFileSync(join(unpacked, 'Namzu.exe'), 'electron program '.repeat(50))
	writeFileSync(join(unpacked, 'resources', 'app.asar'), 'asar '.repeat(500))
	writeFileSync(join(unpacked, 'resources', 'updater', 'namzu-updater.exe'), 'helper')
	writeFileSync(join(unpacked, 'locales-ŞÖ.pak'), 'x')
	writeFileSync(join(unpacked, 'resources', 'app-update.yml'), FEED)
	const launcher = join(dir, 'namzu-launcher.exe')
	writeFileSync(launcher, 'launcher')
	return { dir, unpacked, launcher, out: join(dir, 'out') }
}

test('the manifest digest matches the conformance vectors', () => {
	for (const item of vectors.parse.filter((p) => p.digest))
		assert.equal(manifestDigest(item.manifest.files), item.digest, item.name)
})

test('the layout holds the launcher, the pointer, the renamed app and a ready marker', () => {
	const f = fixture()
	const result = packLayout({ unpacked: f.unpacked, launcher: f.launcher, version: '0.8.48', out: f.out })
	assert.equal(readFileSync(join(result.root, 'Namzu.exe'), 'utf8'), 'launcher')
	assert.deepEqual(JSON.parse(readFileSync(join(result.root, 'current.json'), 'utf8')).current, '0.8.48')
	assert.ok(existsSync(join(result.appDir, 'Namzu-app.exe')))
	assert.ok(!existsSync(join(result.appDir, 'Namzu.exe')))
	assert.equal(readFileSync(join(result.appDir, 'Namzu.exe.new'), 'utf8'), 'launcher')
	assert.ok(existsSync(join(result.root, 'resources', 'updater', 'namzu-updater.exe')))
	const ready = readFileSync(join(result.appDir, '.ready'), 'utf8').trim()
	assert.equal(ready, result.digest)
	const manifest = JSON.parse(readFileSync(join(result.appDir, 'manifest.json'), 'utf8'))
	assert.equal(buildManifest(result.appDir, '0.8.48').digest, ready)
	assert.ok(!manifest.files.some((p) => p.path === '.ready' || p.path === 'manifest.json'))
	assert.ok(manifest.files.some((p) => p.path === 'Namzu-app.exe'))
	assert.ok(listFiles(result.appDir).includes('.ready'))
})

test('the feed names the archive by size and SHA-512 and the checksums agree', () => {
	const f = fixture()
	const result = packLayout({ unpacked: f.unpacked, launcher: f.launcher, version: '1.2.3', out: f.out })
	const feed = JSON.parse(readFileSync(join(f.out, 'latest.json'), 'utf8'))
	assert.equal(feed.schema, 1)
	assert.equal(feed.archive.name, 'Namzu-app-1.2.3.zip')
	assert.equal(feed.manifestDigest, result.digest)
	const bytes = readFileSync(result.archive)
	assert.equal(feed.archive.size, bytes.length)
	assert.match(feed.archive.sha512, /^[0-9a-f]{128}$/)
	assert.match(readFileSync(join(f.out, 'SHA256SUMS'), 'utf8'), /Namzu-app-1\.2\.3\.zip/)
})

test('the archive is a valid zip with every file and the manifest, and no .ready', () => {
	const f = fixture()
	const result = packLayout({ unpacked: f.unpacked, launcher: f.launcher, version: '1.2.3', out: f.out })
	const script = [
		'import sys,zipfile',
		'z=zipfile.ZipFile(sys.argv[1])',
		'assert z.testzip() is None',
		'print("\\n".join(sorted(z.namelist())))',
	].join(';')
	let listing
	try {
		listing = execFileSync('python3', ['-I', '-c', script, result.archive], { encoding: 'utf8' })
	} catch (error) {
		if (error.code === 'ENOENT') return
		throw error
	}
	const names = listing.trim().split('\n')
	assert.ok(names.includes('manifest.json'))
	assert.ok(names.includes('Namzu-app.exe'))
	assert.ok(names.includes('resources/app.asar'))
	assert.ok(names.includes('locales-ŞÖ.pak'))
	assert.ok(!names.includes('.ready'))
})

test('a bad version or a missing program is refused', () => {
	const f = fixture()
	assert.throws(() => packLayout({ unpacked: f.unpacked, launcher: f.launcher, version: '../x', out: f.out }))
	assert.throws(() =>
		packLayout({ unpacked: join(f.dir, 'nowhere'), launcher: f.launcher, version: '1.0.0', out: join(f.dir, 'o2') }),
	)
})

test('a layout whose app-update.yml names no feed is not produced', () => {
	const f = fixture()
	writeFileSync(join(f.unpacked, 'resources', 'app-update.yml'), 'updaterCacheDirName: namzu-updater\n')
	assert.throws(
		() => packLayout({ unpacked: f.unpacked, launcher: f.launcher, version: '0.8.55', out: f.out }),
		/without an update feed[\s\S]*names no provider/,
	)
})

test('a layout with no app-update.yml at all is not produced', () => {
	const f = fixture()
	rmSync(join(f.unpacked, 'resources', 'app-update.yml'))
	assert.throws(
		() => packLayout({ unpacked: f.unpacked, launcher: f.launcher, version: '0.8.55', out: f.out }),
		/app-update\.yml is missing/,
	)
})
