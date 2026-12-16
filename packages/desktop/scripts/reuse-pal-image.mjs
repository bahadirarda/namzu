#!/usr/bin/env node
// Fetches the Pal computer image from the update feed when it was built from these very inputs.
//
//   node reuse-pal-image.mjs --hash <inputsHash> --out <dir> [--tag desktop-latest]
//
// Looks through the feed's <archive>.manifest.json assets for one whose inputsHash equals --hash,
// downloads the archive it names and checks it against that manifest (size, SHA-256, release name).
// On success <dir> holds manifest.json and the archive, exactly as a build leaves them, and
// `reused=true` goes to $GITHUB_OUTPUT. In every other case (no match, an asset that is missing or
// does not match, a network error) it prints why, writes `reused=false` and exits 0: the caller then
// builds, so reuse can only ever save time.
import { createHash } from 'node:crypto'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IMAGE_REF, palImageAssetName } from './check-pal-image.mjs'

/** The manifest among `manifests` built from `hash`, if any (newest revision first). */
export function pickManifest(manifests, hash) {
	return manifests
		.filter((m) => m && m.inputsHash === hash && m.imageRef === IMAGE_REF)
		.sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0))[0]
}

/** Why `archiveFile` is not the archive `manifest` describes, or undefined when it is. */
export function mismatch(manifest, archiveFile) {
	if (manifest.file !== palImageAssetName(manifest)) return `${manifest.file} is not the release name ${palImageAssetName(manifest)}`
	if (statSync(archiveFile).size !== manifest.compressedBytes) return `${manifest.file} is not ${manifest.compressedBytes} bytes`
	const sha = createHash('sha256').update(readFileSync(archiveFile)).digest('hex')
	if (sha !== manifest.sha256) return `${manifest.file} does not match the manifest sha256`
	return undefined
}

function gh(args) {
	const r = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
	if (r.status !== 0) throw new Error(`gh ${args[0]} ${args[1]} failed: ${(r.stderr || r.stdout).trim().slice(-300)}`)
	return r.stdout
}

export function reuse({ hash, out, tag }, run = gh) {
	const assets = JSON.parse(run(['release', 'view', tag, '--json', 'assets'])).assets.map((a) => a.name)
	const scratch = mkdtempSync(join(tmpdir(), 'reuse-pal-'))
	try {
		const manifests = []
		for (const name of assets.filter((n) => /^namzu-local-computer-[^/]+\.manifest\.json$/.test(n))) {
			run(['release', 'download', tag, '--pattern', name, '--dir', scratch, '--clobber'])
			manifests.push(JSON.parse(readFileSync(join(scratch, name), 'utf8')))
		}
		const manifest = pickManifest(manifests, hash)
		if (!manifest) return { reused: false, why: `no published image was built from inputs ${hash.slice(0, 12)}` }
		if (!assets.includes(manifest.file)) return { reused: false, why: `${manifest.file} is not on ${tag}` }
		run(['release', 'download', tag, '--pattern', manifest.file, '--dir', scratch, '--clobber'])
		const why = mismatch(manifest, join(scratch, manifest.file))
		if (why) return { reused: false, why }
		mkdirSync(out, { recursive: true })
		copyFileSync(join(scratch, manifest.file), join(out, manifest.file))
		copyFileSync(join(scratch, manifest.file.replace(/\.tar\.[a-z]+$/, '.manifest.json')), join(out, 'manifest.json'))
		return { reused: true, file: manifest.file }
	} finally {
		rmSync(scratch, { recursive: true, force: true })
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const arg = (name) => {
		const i = process.argv.indexOf(name)
		return i >= 0 ? process.argv[i + 1] : undefined
	}
	const hash = arg('--hash')
	const out = arg('--out')
	if (!/^[0-9a-f]{64}$/.test(hash ?? '') || !out) {
		process.stderr.write('Usage: reuse-pal-image.mjs --hash <inputsHash> --out <dir> [--tag desktop-latest]\n')
		process.exit(2)
	}
	let result
	try {
		result = reuse({ hash, out: resolve(out), tag: arg('--tag') ?? 'desktop-latest' })
	} catch (error) {
		result = { reused: false, why: error.message }
	}
	console.log(result.reused ? `Reusing ${result.file}; the inputs have not changed.` : `Building the image: ${result.why}.`)
	if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `reused=${result.reused}\n`)
}
