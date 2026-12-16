#!/usr/bin/env node
// The content address of the Pal computer image's inputs, so a release can reuse an archive that is
// already published instead of building the same bytes again.
//
//   node pal-image-inputs.mjs hash [--root <repo>] [--salt <text>]   print the inputs hash
//   node pal-image-inputs.mjs stamp <dir> <hash>                    record it in <dir>/manifest.json
//
// The hash covers everything the build reads from this repository: the Dockerfile and every file it
// copies (packages/sandbox/local-computer, worker/server.js), the scripts that build, name and check
// the archive, and the build settings (tag, format, level). The base image and apt packages float, so
// the workflow passes a salt (the ISO week): an unchanged image is reused for at most a week before
// a fresh build picks up upstream fixes. The hash is stored in the manifest as `inputsHash`; an asset
// published before that field existed is simply never matched, which costs one rebuild.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
export const DEFAULT_ROOT = resolve(HERE, '../../..')
export const INPUT_PATHS = [
	'packages/sandbox/local-computer',
	'packages/sandbox/worker/server.js',
	'packages/desktop/scripts/name-pal-image.mjs',
	'packages/desktop/scripts/check-pal-image.mjs',
]
// The settings the workflow passes to build-image.mjs.
export const BUILD_SETTINGS = 'engine=docker stage=base tag=namzu-local-computer:2 format=zst'

function filesUnder(path) {
	if (!statSync(path).isDirectory()) return [path]
	return readdirSync(path)
		.sort()
		.flatMap((name) => filesUnder(join(path, name)))
}

export function palImageInputsHash({ root = DEFAULT_ROOT, salt = '' } = {}) {
	const hash = createHash('sha256')
	hash.update(`settings\0${BUILD_SETTINGS}\nsalt\0${salt}\n`)
	for (const input of INPUT_PATHS) {
		for (const file of filesUnder(join(root, input))) {
			const name = relative(root, file).split(sep).join('/')
			hash.update(`${name}\0${createHash('sha256').update(readFileSync(file)).digest('hex')}\n`)
		}
	}
	return hash.digest('hex')
}

/** Write inputsHash into <dir>/manifest.json. Returns the manifest. */
export function stampInputsHash(dir, inputsHash) {
	if (!/^[0-9a-f]{64}$/.test(inputsHash ?? '')) throw new Error('The inputs hash is not 64 hex characters.')
	const path = join(dir, 'manifest.json')
	const manifest = { ...JSON.parse(readFileSync(path, 'utf8')), inputsHash }
	writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`)
	return manifest
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const [command, ...rest] = process.argv.slice(2)
	const flag = (name) => {
		const i = rest.indexOf(name)
		return i >= 0 ? rest[i + 1] : undefined
	}
	if (command === 'hash') {
		process.stdout.write(`${palImageInputsHash({ root: flag('--root') ? resolve(flag('--root')) : DEFAULT_ROOT, salt: flag('--salt') ?? '' })}\n`)
	} else if (command === 'stamp' && rest[0] && rest[1]) {
		stampInputsHash(resolve(rest[0]), rest[1])
	} else {
		process.stderr.write('Usage: pal-image-inputs.mjs hash [--root <repo>] [--salt <text>] | stamp <dir> <hash>\n')
		process.exitCode = 2
	}
}
