#!/usr/bin/env node
// Names the assets on the Desktop update feed (desktop-latest) that the current release does not use.
//
// The feed keeps only the current version: its installer and blockmap, its app archive and checksums,
// and the Pal computer image its manifest names. Everything older goes. The caller runs this AFTER the
// new files and latest.yml / latest.json are uploaded, and deletes what is printed.
//
//   node prune-desktop-feed.mjs --assets <assets.json> --version <x.y.z> --image <namzu-local-computer-...tar.zst>
//   node prune-desktop-feed.mjs --assets <assets.json> --version <x.y.z> --mac
//
// --mac names older Mac files only (Namzu-<version>-<arch>.zip and its blockmap), and only once this
// version's zips of both processors and latest-mac.yml are on the feed. The Mac files are published
// by a job of their own, after the Windows ones, so neither run removes the other's.
//
// <assets.json> is the output of `gh release view desktop-latest --json assets` (or a plain array of
// names). One name to delete per line on stdout. Printing nothing is always safe.
//
// Safety: if the current installer, latest.yml or the current image is not in the list, nothing is
// printed (the upload did not finish, so the old files are the feed). Older app archives are removed
// only when the current one is there, because latest.json names an archive. Names this script does not
// recognise, and any version newer than the current one, are left alone.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const VERSION = /^\d+\.\d+\.\d+(?:[-+.][0-9A-Za-z.]+)?$/

function compare(a, b) {
	const [ca, ...pa] = a.split('-')
	const [cb, ...pb] = b.split('-')
	const core = (v) => v.split(/[.+]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x))
	const x = core(ca)
	const y = core(cb)
	for (let i = 0; i < Math.max(x.length, y.length); i++) {
		if (x[i] === y[i]) continue
		if (x[i] === undefined) return -1
		if (y[i] === undefined) return 1
		if (typeof x[i] === 'number' && typeof y[i] === 'number') return x[i] - y[i]
		return String(x[i]) < String(y[i]) ? -1 : 1
	}
	// Same core: a pre-release sorts below the release.
	if (pa.length === 0 && pb.length > 0) return 1
	if (pa.length > 0 && pb.length === 0) return -1
	return 0
}

export function namesOf(assets) {
	const list = Array.isArray(assets) ? assets : assets?.assets
	if (!Array.isArray(list)) throw new Error('the asset list is not an array')
	return list.map((a) => (typeof a === 'string' ? a : a?.name)).filter((n) => typeof n === 'string' && n)
}

export function pruneList(assets, version, image) {
	if (!VERSION.test(version ?? '')) throw new Error(`"${version}" is not a version`)
	if (!/^namzu-local-computer-[^/]+\.tar\.zst$/.test(image ?? '')) throw new Error(`"${image}" is not a Pal computer archive name`)
	const names = namesOf(assets)
	const has = new Set(names)
	const exe = `Namzu-Setup-${version}.exe`
	if (!has.has(exe) || !has.has('latest.yml') || !has.has(image)) return []
	const keepManifest = `${image.slice(0, -'.tar.zst'.length)}.manifest.json`
	const olderThanCurrent = (v) => VERSION.test(v) && compare(v, version) < 0
	const appIsCurrent = has.has(`Namzu-app-${version}.zip`)
	const out = []
	for (const name of names) {
		let m = /^Namzu-Setup-(.+)\.exe(\.blockmap)?$/.exec(name)
		if (m) {
			if (olderThanCurrent(m[1])) out.push(name)
			continue
		}
		m = /^Namzu-app-(.+)\.zip$/.exec(name) ?? /^SHA256SUMS-(.+)$/.exec(name)
		if (m) {
			if (appIsCurrent && olderThanCurrent(m[1])) out.push(name)
			continue
		}
		if (/^namzu-local-computer-[^/]+\.tar\.zst$/.test(name)) {
			if (name !== image) out.push(name)
			continue
		}
		if (/^namzu-local-computer-[^/]+\.manifest\.json$/.test(name)) {
			if (name !== keepManifest) out.push(name)
		}
	}
	return out
}

export function pruneMacList(assets, version) {
	if (!VERSION.test(version ?? '')) throw new Error(`"${version}" is not a version`)
	const names = namesOf(assets)
	const has = new Set(names)
	const current = ['arm64', 'x64'].every((arch) => has.has(`Namzu-${version}-${arch}.zip`))
	if (!current || !has.has('latest-mac.yml')) return []
	return names.filter((name) => {
		const older = /^Namzu-(.+)-(?:arm64|x64)\.zip(?:\.blockmap)?$/.exec(name)?.[1]
		return older !== undefined && VERSION.test(older) && compare(older, version) < 0
	})
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2)
	const flag = (n) => {
		const i = args.indexOf(`--${n}`)
		return i >= 0 ? args[i + 1] : undefined
	}
	try {
		const file = flag('assets')
		if (!file) throw new Error('--assets <json file> is required')
		const assets = JSON.parse(readFileSync(file, 'utf8'))
		const names = args.includes('--mac')
			? pruneMacList(assets, flag('version'))
			: pruneList(assets, flag('version'), flag('image'))
		if (names.length) process.stdout.write(`${names.join('\n')}\n`)
	} catch (error) {
		process.stderr.write(`prune-desktop-feed: ${error instanceof Error ? error.message : error}\n`)
		process.exit(1)
	}
}
