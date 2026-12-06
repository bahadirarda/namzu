import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, test } from 'node:test'
import { checkToolchainPins } from '../../.github/scripts/check-toolchain-pins.mjs'

const repo = fileURLToPath(new URL('../..', import.meta.url))
const roots = []
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const FILES = [
	'packages/desktop/scripts/stage-toolchain.mjs',
	'packages/desktop/scripts/cua-driver-pin.json',
	'packages/computer-use/src/adapters/cua-driver/provision.ts',
	'packages/sdk/src/utils/toolchain-provision.ts',
	'scripts/runtime/pins.json',
]
/** A copy of just the files the check reads, so one pin can be broken without touching the repository. */
function copy() {
	const root = mkdtempSync(join(tmpdir(), 'namzu-pins-'))
	roots.push(root)
	for (const file of FILES) {
		mkdirSync(dirname(join(root, file)), { recursive: true })
		cpSync(join(repo, file), join(root, file))
	}
	return root
}
const edit = (root, file, change) => {
	const path = join(root, file)
	writeFileSync(path, change(readFileSync(path, 'utf8')))
}

test('the pins in the repository pass', async () => {
	assert.deepEqual(await checkToolchainPins(repo), [])
})

test('a pin that lost its hash fails', async () => {
	const root = copy()
	edit(root, 'packages/desktop/scripts/cua-driver-pin.json', (text) => text.replace('"exeSha256": "944c37c04f9d82628e5bf95f1a555e8ed0ae97c6448bee218f21427080d75aba"', '"exeSha256": ""'))
	const failures = await checkToolchainPins(root)
	assert.ok(failures.some((line) => /cua-driver x64 executable: sha256 is missing/.test(line)), failures.join('\n'))
})

test('a download from a host that is not the publisher fails', async () => {
	const root = copy()
	edit(root, 'scripts/runtime/pins.json', (text) => text.replace('https://github.com/astral-sh/python-build-standalone/releases/download/20260901/cpython-3.12.14%2B20260901-x86_64-pc-windows-msvc', 'https://example.com/cpython-3.12.14%2B20260901-x86_64-pc-windows-msvc'))
	const failures = await checkToolchainPins(root)
	assert.ok(failures.some((line) => /example\.com is not a publisher host/.test(line)), failures.join('\n'))
})

test('Desktop and the CLI pinning two different Gits fails', async () => {
	const root = copy()
	edit(root, 'packages/sdk/src/utils/toolchain-provision.ts', (text) => text.replace('e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28', '0'.repeat(64)))
	const failures = await checkToolchainPins(root)
	assert.ok(failures.some((line) => /toolchain-provision\.ts does not contain e9a9cad9/.test(line)), failures.join('\n'))
})

test('the computer use driver pinned two ways fails', async () => {
	const root = copy()
	edit(root, 'packages/computer-use/src/adapters/cua-driver/provision.ts', (text) => text.replace('7a8ce0f05b86f4af8d5e13daa266acd7da3f7a926c88541187fe8937e1428ad9', '1'.repeat(64)))
	const failures = await checkToolchainPins(root)
	assert.ok(failures.some((line) => /provision\.ts \(x64\) does not contain 7a8ce0f0/.test(line)), failures.join('\n'))
})

test('a platform with no Python pin fails', async () => {
	const root = copy()
	edit(root, 'scripts/runtime/pins.json', (text) => {
		const pins = JSON.parse(text)
		delete pins.platforms['win32-arm64']
		return JSON.stringify(pins)
	})
	const failures = await checkToolchainPins(root)
	assert.ok(failures.some((line) => /no pin for win32-arm64/.test(line)), failures.join('\n'))
})

test('ci.yml and release.yml both run the gate', () => {
	for (const file of ['.github/workflows/ci.yml', '.github/workflows/release.yml']) {
		assert.match(readFileSync(join(repo, file), 'utf8'), /node \.github\/scripts\/check-toolchain-pins\.mjs/, file)
	}
})
