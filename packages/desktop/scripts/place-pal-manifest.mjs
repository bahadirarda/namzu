#!/usr/bin/env node
// Puts the Pal computer image's manifest into a staged installer project that was staged without it.
//
//   node place-pal-manifest.mjs <stage-dir> <manifest.json>
//
// The release workflow stages the installer project (the slow part) in parallel with building or
// fetching the image, so the manifest arrives afterwards, in the job that packs the installer. This
// does what stage-installer.mjs's stagePalComputer does for the manifest, minus the archive: the
// archive never goes into the installer, and the image job already read it back
// (check-pal-image.mjs archive) before this runs.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IMAGE_REF, palImageAssetName } from './check-pal-image.mjs'

const REQUIRED = ['revision', 'imageRef', 'imageId', 'protocol', 'sha256', 'sizeBytes', 'compressedBytes', 'format', 'file']

/** Replace <stage>/extra/pal-computer with the manifest alone. Returns the manifest. */
export function placePalManifest(stage, manifestFile) {
	if (!existsSync(manifestFile)) throw new Error(`${manifestFile} does not exist.`)
	const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
	for (const key of REQUIRED) if (manifest[key] === undefined) throw new Error(`The Pal computer manifest has no "${key}".`)
	if (manifest.imageRef !== IMAGE_REF)
		throw new Error(`The Pal computer manifest names the image ${manifest.imageRef}; an installer carries only ${IMAGE_REF}.`)
	if (!/^[0-9a-f]{64}$/.test(manifest.sha256)) throw new Error('The Pal computer manifest sha256 is not 64 hex characters.')
	if (manifest.file !== palImageAssetName(manifest))
		throw new Error(`The manifest names ${manifest.file}; its release asset name is ${palImageAssetName(manifest)}.`)
	const target = join(stage, 'extra/pal-computer')
	if (!existsSync(join(stage, 'extra'))) throw new Error(`${stage} is not a staged installer project (no extra/).`)
	mkdirSync(target, { recursive: true })
	for (const entry of readdirSync(target)) rmSync(join(target, entry), { force: true })
	copyFileSync(manifestFile, join(target, 'manifest.json'))
	return manifest
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const [stage, manifest] = process.argv.slice(2)
	if (!stage || !manifest) {
		process.stderr.write('Usage: place-pal-manifest.mjs <stage-dir> <manifest.json>\n')
		process.exitCode = 2
	} else {
		process.stdout.write(`${placePalManifest(resolve(stage), resolve(manifest)).file}\n`)
	}
}
