import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { palImageInputsHash, stampInputsHash } from '../pal-image-inputs.mjs'
import { placePalManifest } from '../place-pal-manifest.mjs'
import { mismatch, pickManifest, reuse } from '../reuse-pal-image.mjs'

const scratch = () => mkdtempSync(join(tmpdir(), 'pal-reuse-'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

function repo(files) {
	const root = scratch()
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(join(root, name, '..'), { recursive: true })
		writeFileSync(join(root, name), text)
	}
	return root
}
const BASE = {
	'packages/sandbox/local-computer/Dockerfile': 'FROM x',
	'packages/sandbox/local-computer/new-tab/a.html': 'a',
	'packages/sandbox/worker/server.js': 's',
	'packages/desktop/scripts/name-pal-image.mjs': 'n',
	'packages/desktop/scripts/check-pal-image.mjs': 'c',
}

test('the inputs hash follows the inputs and the salt, and nothing else', () => {
	const a = repo(BASE)
	const b = repo({ ...BASE, 'packages/desktop/src/unrelated.ts': 'x' })
	const c = repo({ ...BASE, 'packages/sandbox/local-computer/new-tab/a.html': 'changed' })
	const d = repo({ ...BASE, 'packages/sandbox/worker/server.js': 'changed' })
	try {
		const base = palImageInputsHash({ root: a, salt: 'w1' })
		assert.match(base, /^[0-9a-f]{64}$/)
		assert.equal(palImageInputsHash({ root: a, salt: 'w1' }), base)
		assert.equal(palImageInputsHash({ root: b, salt: 'w1' }), base, 'a file the build never reads does not matter')
		assert.notEqual(palImageInputsHash({ root: c, salt: 'w1' }), base)
		assert.notEqual(palImageInputsHash({ root: d, salt: 'w1' }), base)
		assert.notEqual(palImageInputsHash({ root: a, salt: 'w2' }), base)
	} finally {
		for (const r of [a, b, c, d]) rmSync(r, { recursive: true, force: true })
	}
})

test('the hash of the real repository can be computed', () => {
	assert.match(palImageInputsHash({ salt: 'x' }), /^[0-9a-f]{64}$/)
})

function manifestFor(bytes, extra = {}) {
	const manifest = {
		revision: 2,
		imageRef: 'namzu-local-computer:2',
		imageId: `sha256:${'cd'.repeat(32)}`,
		protocol: '1',
		sha256: sha(bytes),
		sizeBytes: 10,
		compressedBytes: bytes.length,
		format: 'zst',
		...extra,
	}
	manifest.file = `namzu-local-computer-2-${manifest.sha256.slice(0, 12)}.tar.zst`
	return manifest
}

test('stamping records the hash and nothing else changes', () => {
	const dir = scratch()
	try {
		const manifest = manifestFor(Buffer.from('hello'))
		writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
		const hash = 'ab'.repeat(32)
		assert.deepEqual(stampInputsHash(dir, hash), { ...manifest, inputsHash: hash })
		assert.throws(() => stampInputsHash(dir, 'short'))
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

test('only a manifest built from the same inputs is picked', () => {
	const hash = 'ab'.repeat(32)
	const m = (o) => ({ imageRef: 'namzu-local-computer:2', revision: 2, ...o })
	assert.equal(pickManifest([m({ inputsHash: 'cd'.repeat(32) }), m({})], hash), undefined)
	assert.equal(pickManifest([m({ inputsHash: hash, imageRef: 'other:2' })], hash), undefined)
	assert.equal(pickManifest([m({ inputsHash: hash, file: 'x' })], hash).file, 'x')
})

test('an archive that is not the one the manifest describes is refused', () => {
	const dir = scratch()
	try {
		const bytes = Buffer.from('hello')
		const manifest = manifestFor(bytes)
		const file = join(dir, manifest.file)
		writeFileSync(file, bytes)
		assert.equal(mismatch(manifest, file), undefined)
		writeFileSync(file, 'HELLO')
		assert.match(mismatch(manifest, file), /sha256/)
		writeFileSync(file, 'hello!')
		assert.match(mismatch(manifest, file), /bytes/)
		assert.match(mismatch({ ...manifest, file: 'namzu-local-computer-2.tar.zst' }, file), /release name/)
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

// A fake `gh` over a folder standing for the feed release.
function feed(files) {
	const root = scratch()
	for (const [name, bytes] of Object.entries(files)) writeFileSync(join(root, name), bytes)
	const run = (args) => {
		if (args[1] === 'view') return JSON.stringify({ assets: readdirSync(root).map((name) => ({ name })) })
		const pattern = args[args.indexOf('--pattern') + 1]
		const dir = args[args.indexOf('--dir') + 1]
		writeFileSync(join(dir, pattern), readFileSync(join(root, pattern)))
		return ''
	}
	return { root, run }
}

test('an unchanged image is taken from the feed, verified, and laid out like a build', () => {
	const bytes = Buffer.from('archive bytes')
	const hash = 'ab'.repeat(32)
	const manifest = manifestFor(bytes, { inputsHash: hash })
	const stem = manifest.file.replace(/\.tar\.zst$/, '')
	const { root, run } = feed({ [manifest.file]: bytes, [`${stem}.manifest.json`]: JSON.stringify(manifest) })
	const out = join(scratch(), 'out')
	try {
		assert.deepEqual(reuse({ hash, out, tag: 't' }, run), { reused: true, file: manifest.file })
		assert.deepEqual(readdirSync(out).sort(), ['manifest.json', manifest.file])
		assert.deepEqual(JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')), manifest)
		assert.equal(reuse({ hash: 'cd'.repeat(32), out: join(out, 'x'), tag: 't' }, run).reused, false)
	} finally {
		rmSync(root, { recursive: true, force: true })
		rmSync(join(out, '..'), { recursive: true, force: true })
	}
})

test('a feed archive that was altered is not reused', () => {
	const bytes = Buffer.from('archive bytes')
	const hash = 'ab'.repeat(32)
	const manifest = manifestFor(bytes, { inputsHash: hash })
	const stem = manifest.file.replace(/\.tar\.zst$/, '')
	const { root, run } = feed({ [manifest.file]: Buffer.from('archive BYTES'), [`${stem}.manifest.json`]: JSON.stringify(manifest) })
	const out = join(scratch(), 'out')
	try {
		const result = reuse({ hash, out, tag: 't' }, run)
		assert.equal(result.reused, false)
		assert.match(result.why, /sha256/)
		assert.ok(!existsSync(out))
	} finally {
		rmSync(root, { recursive: true, force: true })
		rmSync(join(out, '..'), { recursive: true, force: true })
	}
})

test('the manifest is placed into a staged project without its archive, replacing the placeholder', () => {
	const stage = scratch()
	const dir = scratch()
	try {
		mkdirSync(join(stage, 'extra/pal-computer'), { recursive: true })
		writeFileSync(join(stage, 'extra/pal-computer/README.txt'), 'no image')
		const manifest = manifestFor(Buffer.from('hello'))
		writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
		assert.equal(placePalManifest(stage, join(dir, 'manifest.json')).file, manifest.file)
		assert.deepEqual(readdirSync(join(stage, 'extra/pal-computer')), ['manifest.json'])
		writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, file: 'namzu-local-computer-2.tar.zst' }))
		assert.throws(() => placePalManifest(stage, join(dir, 'manifest.json')), /release asset name/)
		writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, imageRef: 'namzu-t2-base:2' }))
		assert.throws(() => placePalManifest(stage, join(dir, 'manifest.json')), /carries only/)
	} finally {
		rmSync(stage, { recursive: true, force: true })
		rmSync(dir, { recursive: true, force: true })
	}
})
