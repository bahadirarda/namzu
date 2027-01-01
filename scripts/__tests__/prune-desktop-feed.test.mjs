import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pruneList, pruneMacList } from '../../.github/scripts/prune-desktop-feed.mjs'

const IMG = 'namzu-local-computer-2-aaaaaaaaaaaa.tar.zst'
const OLD_IMG = 'namzu-local-computer-2-bbbbbbbbbbbb.tar.zst'
const feed = [
	'Namzu-Setup-0.9.0.exe',
	'Namzu-Setup-0.9.0.exe.blockmap',
	'Namzu-Setup-0.8.9.exe',
	'Namzu-Setup-0.8.9.exe.blockmap',
	'Namzu-Setup-0.8.8.exe',
	'Namzu-app-0.9.0.zip',
	'Namzu-app-0.8.9.zip',
	'SHA256SUMS-0.9.0',
	'SHA256SUMS-0.8.9',
	IMG,
	'namzu-local-computer-2-aaaaaaaaaaaa.manifest.json',
	OLD_IMG,
	'namzu-local-computer-2-bbbbbbbbbbbb.manifest.json',
	'latest.yml',
	'latest.json',
]

test('only the current version stays; older installers, archives, sums and images go', () => {
	assert.deepEqual(pruneList(feed, '0.9.0', IMG).sort(), [
		'Namzu-Setup-0.8.8.exe',
		'Namzu-Setup-0.8.9.exe',
		'Namzu-Setup-0.8.9.exe.blockmap',
		'Namzu-app-0.8.9.zip',
		'SHA256SUMS-0.8.9',
		'namzu-local-computer-2-bbbbbbbbbbbb.manifest.json',
		OLD_IMG,
	])
})

test('the image and its manifest are kept by name, however old the file is', () => {
	const out = pruneList(feed, '0.9.0', OLD_IMG)
	assert.ok(!out.includes(OLD_IMG) && !out.includes('namzu-local-computer-2-bbbbbbbbbbbb.manifest.json'))
	assert.ok(out.includes(IMG) && out.includes('namzu-local-computer-2-aaaaaaaaaaaa.manifest.json'))
})

test('nothing is deleted when the current installer, latest.yml or image is missing from the list', () => {
	assert.deepEqual(pruneList(feed.filter((n) => n !== 'Namzu-Setup-0.9.0.exe'), '0.9.0', IMG), [])
	assert.deepEqual(pruneList(feed.filter((n) => n !== 'latest.yml'), '0.9.0', IMG), [])
	assert.deepEqual(pruneList(feed.filter((n) => n !== IMG), '0.9.0', IMG), [])
	assert.deepEqual(pruneList([], '0.9.0', IMG), [])
})

test('older app archives stay while the current one is not on the feed (latest.json may still name them)', () => {
	const out = pruneList(feed.filter((n) => n !== 'Namzu-app-0.9.0.zip'), '0.9.0', IMG)
	assert.ok(!out.includes('Namzu-app-0.8.9.zip') && !out.includes('SHA256SUMS-0.8.9'))
	assert.ok(out.includes('Namzu-Setup-0.8.9.exe'))
})

test('unknown names, feed files and newer versions are left alone', () => {
	const odd = ['README.txt', 'notes.md', 'Namzu-Setup-9.9.9.exe', 'Namzu-Setup-latest.exe', 'Namzu-app-junk.zip', 'other.tar.zst', 'SHA256SUMS']
	assert.deepEqual(pruneList([...feed, ...odd], '0.9.0', IMG).filter((n) => odd.includes(n) || n.startsWith('latest')), [])
})

test('versions compare as numbers, and a pre-release is older than its release', () => {
	const list = ['Namzu-Setup-0.10.0.exe', 'latest.yml', IMG, 'Namzu-Setup-0.9.0.exe', 'Namzu-Setup-0.10.0-rc.1.exe']
	assert.deepEqual(pruneList(list, '0.10.0', IMG).sort(), ['Namzu-Setup-0.10.0-rc.1.exe', 'Namzu-Setup-0.9.0.exe'])
})

test('a bad version or image name is refused', () => {
	assert.throws(() => pruneList(feed, 'latest', IMG), /not a version/)
	assert.throws(() => pruneList(feed, '0.9.0', 'x.tar.zst'), /not a Pal computer archive/)
})

test('gh JSON with an assets array is read', () => {
	assert.deepEqual(pruneList({ assets: feed.map((name) => ({ name, size: 1 })) }, '0.9.0', IMG).length, 7)
})

test('the workflow prunes only after latest.yml, from one step that runs this script', () => {
	const yml = readFileSync(new URL('../../.github/workflows/desktop-release.yml', import.meta.url), 'utf8')
	const prune = yml.indexOf('prune-desktop-feed.mjs')
	assert.ok(prune > yml.indexOf('gh release upload "$FEED_TAG" --clobber installer/latest.yml'), 'after the feed files')
	assert.ok(prune > yml.indexOf('name: Publish the versioned release'), 'after the versioned release too')
	assert.ok(!/sort -V -r \| tail -n \+3/.test(yml), 'the keep-two-versions loops are gone')
})

const mac = ['latest-mac.yml', 'SHA256SUMS-mac']
for (const version of ['0.8.9', '0.9.0', '9.9.9'])
	for (const arch of ['arm64', 'x64']) mac.push(`Namzu-${version}-${arch}.zip`, `Namzu-${version}-${arch}.zip.blockmap`)

test('the Mac run removes older Mac files only, and the Windows run none of them', () => {
	assert.deepEqual(pruneMacList([...feed, ...mac], '0.9.0').sort(), [
		'Namzu-0.8.9-arm64.zip',
		'Namzu-0.8.9-arm64.zip.blockmap',
		'Namzu-0.8.9-x64.zip',
		'Namzu-0.8.9-x64.zip.blockmap',
	])
	assert.deepEqual(pruneList([...feed, ...mac], '0.9.0', IMG).filter((name) => mac.includes(name)), [])
})

test('no Mac file is removed before both processors and latest-mac.yml of this version are up', () => {
	assert.deepEqual(pruneMacList(mac.filter((n) => n !== 'latest-mac.yml'), '0.9.0'), [])
	assert.deepEqual(pruneMacList(mac.filter((n) => n !== 'Namzu-0.9.0-x64.zip'), '0.9.0'), [])
})
