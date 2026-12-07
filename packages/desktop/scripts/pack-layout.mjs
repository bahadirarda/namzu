// Builds the versioned layout of one Desktop release from electron-builder's unpacked app.
//
//   node scripts/pack-layout.mjs --unpacked <win-unpacked> --launcher <namzu-launcher.exe>
//        --version <x.y.z> --out <dir> [--updater-dir <resources\updater of the app>]
//
// <out>/root/             what the thin installer installs: Namzu.exe (the launcher), current.json,
//                         resources\updater\namzu-updater.exe (the bridge copy an older client's
//                         swap helper looks for) and app-<version>\ (the whole app, ready)
// <out>/Namzu-app-<version>.zip   the archive of app-<version> the background update downloads
// <out>/latest.json                the feed file (schema 1) naming the archive, its SHA-512 and the
//                                  manifest digest
// <out>/SHA256SUMS                 checksums of the archive and latest.json
//
// The Electron program is renamed Namzu-app.exe; the launcher takes the name Namzu.exe, which every
// shortcut, the uninstall entry and namzu:// point at. Nothing here runs a program.
import { createHash } from 'node:crypto'
import {
	copyFileSync,
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { checkLayout } from './check-app-update-feed.mjs'
import { writeZip } from './zip-writer.mjs'

export const APP_EXE = 'Namzu-app.exe'
export const LAUNCHER_EXE = 'Namzu.exe'

const sha = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('hex')

/** Every file under `dir`, relative, `/` separated, sorted bytewise. */
export function listFiles(dir) {
	const found = []
	const walk = (folder, prefix) => {
		for (const entry of readdirSync(folder, { withFileTypes: true })) {
			const relative = prefix ? `${prefix}/${entry.name}` : entry.name
			if (entry.isDirectory()) walk(join(folder, entry.name), relative)
			else if (entry.isFile()) found.push(relative)
			else throw new Error(`${relative} is not a plain file or folder`)
		}
	}
	walk(dir, '')
	return found.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
}

/** The digest the feed and `.ready` carry: SHA-256 over `path NUL size NUL sha256 LF` lines. */
export function manifestDigest(files) {
	const sorted = [...files].sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))
	const text = sorted.map((f) => `${f.path}\0${f.size}\0${f.sha256}\n`).join('')
	return sha('sha256', Buffer.from(text))
}

/** manifest.json for the app folder (without manifest.json and .ready themselves). */
export function buildManifest(appDir, version) {
	const files = listFiles(appDir)
		.filter((p) => p !== 'manifest.json' && p !== '.ready')
		.map((path) => {
			const file = join(appDir, ...path.split('/'))
			return { path, size: statSync(file).size, sha256: sha('sha256', readFileSync(file)) }
		})
	return { manifest: { version, files }, digest: manifestDigest(files) }
}

export function packLayout({ unpacked, launcher, version, out, updater }) {
	if (!/^\d+\.\d+\.\d+([-+][0-9A-Za-z.+-]+)?$/.test(version)) throw new Error(`bad version ${version}`)
	const root = join(out, 'root')
	const appDir = join(root, `app-${version}`)
	mkdirSync(root, { recursive: true })
	cpSync(unpacked, appDir, { recursive: true })
	// The packed Electron program keeps its icon and signature fields; only its name changes.
	const exe = join(appDir, LAUNCHER_EXE)
	if (!existsSync(exe)) throw new Error(`${LAUNCHER_EXE} is not in ${unpacked}`)
	renameSync(exe, join(appDir, APP_EXE))
	// A package that carries a launcher lets the app replace a stale one (namzu-updater --update-launcher).
	copyFileSync(launcher, join(appDir, `${LAUNCHER_EXE}.new`))
	const { manifest, digest } = buildManifest(appDir, version)
	const manifestText = `${JSON.stringify(manifest, null, 1)}\n`
	// The archive: the app folder's files and manifest.json, never .ready (the helper writes that
	// once it has checked what it unpacked).
	writeFileSync(join(appDir, 'manifest.json'), manifestText)
	const archiveName = `Namzu-app-${version}.zip`
	const archive = join(out, archiveName)
	const entries = [...manifest.files.map((f) => f.path), 'manifest.json'].map((name) => ({
		name,
		file: join(appDir, ...name.split('/')),
	}))
	writeZip(archive, entries)
	writeFileSync(join(appDir, '.ready'), `${digest}\n`)

	// What the thin installer installs around the app folder.
	copyFileSync(launcher, join(root, LAUNCHER_EXE))
	writeFileSync(
		join(root, 'current.json'),
		`${JSON.stringify({ current: version, state: 'ok', launcherVersion: version }, null, 1)}\n`,
	)
	// The bridge copy: an older client's swap looks for the helper of the staged folder here.
	const helperSource = updater ?? join(appDir, 'resources', 'updater')
	const helperFile = join(helperSource, 'namzu-updater.exe')
	if (existsSync(helperFile)) {
		mkdirSync(join(root, 'resources', 'updater'), { recursive: true })
		copyFileSync(helperFile, join(root, 'resources', 'updater', 'namzu-updater.exe'))
	}

	const archiveBytes = readFileSync(archive)
	const feed = {
		schema: 1,
		version,
		archive: { name: archiveName, size: archiveBytes.length, sha512: sha('sha512', archiveBytes) },
		manifestDigest: digest,
	}
	const feedText = `${JSON.stringify(feed, null, 1)}\n`
	writeFileSync(join(out, 'latest.json'), feedText)
	writeFileSync(
		join(out, 'SHA256SUMS'),
		`${sha('sha256', archiveBytes)}  ${archiveName}\n${sha('sha256', Buffer.from(feedText))}  latest.json\n`,
	)
	// A layout whose app-update.yml names no feed would ship copies that can never update themselves
	// (Desktop 0.8.51 to 0.8.54); the file in the app folder and the archive's copy are both read.
	const feedProblems = checkLayout(out, version)
	if (feedProblems.length > 0)
		throw new Error(`The layout would ship without an update feed, so it was not produced:\n  ${feedProblems.join('\n  ')}`)
	return { root, appDir, archive, feed, digest }
}

function argsOf(argv) {
	const out = {}
	for (let i = 0; i < argv.length; i += 2) {
		const key = argv[i]
		if (!key?.startsWith('--') || argv[i + 1] === undefined) throw new Error(`bad argument ${key}`)
		out[key.slice(2)] = argv[i + 1]
	}
	return out
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
	try {
		const a = argsOf(process.argv.slice(2))
		for (const k of ['unpacked', 'launcher', 'version', 'out']) if (!a[k]) throw new Error(`--${k} is required`)
		const result = packLayout({
			unpacked: resolve(a.unpacked),
			launcher: resolve(a.launcher),
			version: a.version,
			out: resolve(a.out),
			updater: a['updater-dir'] ? resolve(a['updater-dir']) : undefined,
		})
		console.log(`layout root: ${result.root}${sep}`)
		console.log(`archive: ${result.archive} (${result.feed.archive.size} bytes)`)
		console.log(`manifest digest: ${result.digest}`)
	} catch (error) {
		console.error(String(error instanceof Error ? error.message : error))
		process.exit(1)
	}
}
