// Fails when a packed Desktop app would ship without an update feed.
//
//   node scripts/check-app-update-feed.mjs --layout <pack-layout out dir> [--version <x.y.z>]
//   node scripts/check-app-update-feed.mjs --file <app-update.yml>
//
// resources/app-update.yml is the only place an installed copy reads its feed from (the layout's own
// updater reads the folder URL from it, electron-updater reads the provider). A copy shipped with
// only `updaterCacheDirName` disables its own updates and can never fetch a fix for that: Desktop
// 0.8.51 to 0.8.54 did exactly that. The layout check reads the file inside app-<version>\ AND inside
// Namzu-app-<version>.zip, the archive the background update downloads. Nothing here runs a program.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'

const { appUpdateYmlProblems } = createRequire(import.meta.url)('./installer-after-pack.cjs')

export const APP_UPDATE_PATH = 'resources/app-update.yml'

/** The text of one entry of a plain zip (the shape zip-writer.mjs produces), or undefined. */
export function readZipEntry(zipFile, name) {
	const buf = readFileSync(zipFile)
	let end = buf.length - 22
	while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--
	if (end < 0) throw new Error(`${zipFile} is not a zip`)
	const count = buf.readUInt16LE(end + 10)
	let at = buf.readUInt32LE(end + 16)
	for (let i = 0; i < count; i++) {
		if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error(`${zipFile} has a bad central directory`)
		const method = buf.readUInt16LE(at + 10)
		const compressed = buf.readUInt32LE(at + 20)
		const nameLength = buf.readUInt16LE(at + 28)
		const extra = buf.readUInt16LE(at + 30)
		const comment = buf.readUInt16LE(at + 32)
		const local = buf.readUInt32LE(at + 42)
		const entryName = buf.toString('utf8', at + 46, at + 46 + nameLength)
		if (entryName === name) {
			const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
			const body = buf.subarray(dataAt, dataAt + compressed)
			return (method === 8 ? inflateRawSync(body) : body).toString('utf8')
		}
		at += 46 + nameLength + extra + comment
	}
	return undefined
}

/** Plain-words problems of one app-update.yml text; empty when it carries a feed. */
export function feedProblems(text, where) {
	if (text === undefined) return [`${where} is missing`]
	return appUpdateYmlProblems(text).map((p) => `${where}: ${p}`)
}

/** Checks the layout pack-layout.mjs wrote: the app folder's file and the archive's copy of it. */
export function checkLayout(out, version) {
	const root = join(out, 'root')
	const versions = version
		? [version]
		: readdirSync(root)
				.filter((n) => /^app-\d/.test(n))
				.map((n) => n.slice(4))
	if (versions.length === 0) return [`no app-<version> folder in ${root}`]
	const problems = []
	for (const v of versions) {
		const file = join(root, `app-${v}`, ...APP_UPDATE_PATH.split('/'))
		problems.push(...feedProblems(existsSync(file) ? readFileSync(file, 'utf8') : undefined, `app-${v}/${APP_UPDATE_PATH}`))
		const zip = join(out, `Namzu-app-${v}.zip`)
		if (!existsSync(zip)) problems.push(`Namzu-app-${v}.zip is missing`)
		else problems.push(...feedProblems(readZipEntry(zip, APP_UPDATE_PATH), `Namzu-app-${v}.zip ${APP_UPDATE_PATH}`))
	}
	return problems
}

function argsOf(argv) {
	const out = {}
	for (let i = 0; i < argv.length; i += 2) {
		if (!argv[i]?.startsWith('--') || argv[i + 1] === undefined) throw new Error(`bad argument ${argv[i]}`)
		out[argv[i].slice(2)] = argv[i + 1]
	}
	return out
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	try {
		const a = argsOf(process.argv.slice(2))
		let problems
		if (a.layout) problems = checkLayout(resolve(a.layout), a.version)
		else if (a.file) problems = feedProblems(existsSync(a.file) ? readFileSync(a.file, 'utf8') : undefined, a.file)
		else throw new Error('give --layout <dir> or --file <app-update.yml>')
		if (problems.length > 0) {
			console.error(`The packed app would ship without an update feed, so it cannot update itself:\n  ${problems.join('\n  ')}`)
			process.exit(1)
		}
		console.log('Update feed check passed: every packed app-update.yml names a provider, a url and a cache folder.')
	} catch (error) {
		console.error(String(error instanceof Error ? error.message : error))
		process.exit(1)
	}
}
