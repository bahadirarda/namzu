// Stage the document runtime for the installer (see stage-installer.mjs, step 4). A module of its own so
// it can be tested without a built workspace.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { buildRuntime } from '../../../scripts/runtime/build-python-runtime.mjs'

/**
 * Put the document runtime into <out>/extra/runtime/python, where electron-builder packs it as
 * resources/runtime/python. With `prebuilt` (a folder the builder made, e.g. one a CI job cached) it is
 * copied after its runtime.json is checked against the target; otherwise the builder runs for the
 * target. The copy that ships carries no `archive` entry (that belongs to the downloadable manifest).
 */
export async function stageRuntime(out, target, prebuilt, build = buildRuntime) {
	const platform = `${target.platform}-${target.arch}`
	const into = join(out, 'extra/runtime/python')
	mkdirSync(dirname(into), { recursive: true })
	let json
	if (prebuilt) {
		const file = join(prebuilt, 'runtime.json')
		if (!existsSync(file)) throw new Error(`${prebuilt} has no runtime.json; it is not a built document runtime.`)
		json = JSON.parse(readFileSync(file, 'utf8'))
		if (json.platform !== platform) throw new Error(`${prebuilt} is a ${json.platform} runtime; this installer is for ${platform}.`)
		cpSync(prebuilt, into, { recursive: true })
	} else {
		json = (await build({ platform, out: into, check: true, cache: process.env.NAMZU_RUNTIME_CACHE ? resolve(process.env.NAMZU_RUNTIME_CACHE) : join(tmpdir(), 'namzu-runtime-cache') })).runtime
	}
	if (!existsSync(join(into, json.interpreter))) throw new Error(`The staged runtime has no ${json.interpreter}.`)
	if (json.archive) {
		delete json.archive
		writeFileSync(join(into, 'runtime.json'), `${JSON.stringify(json, null, 2)}\n`)
	}
	return { ...json, rawBytes: folderSize(into) }
}

function folderSize(dir) {
	let total = 0
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name)
		total += entry.isDirectory() ? folderSize(path) : entry.isFile() ? statSync(path).size : 0
	}
	return total
}
