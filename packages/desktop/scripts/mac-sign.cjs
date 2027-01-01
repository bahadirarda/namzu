// Signs a packed Namzu.app, inside out, in electron-builder's custom sign step (mac.sign).
//
// With a Developer ID identity every Mach-O file and every nested app or framework is signed with the
// hardened runtime and a secure timestamp, which notarisation requires, and each gets only the
// entitlements it uses (build/entitlements.mac*.plist). With the ad hoc identity "-" (a build without
// credentials, for tests only) there is no hardened runtime, because library validation would refuse
// the ad hoc libraries, and the app states what a later build must be to replace it, so that the
// updater can be tried without a certificate.
const { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync } = require('node:fs')
const { execFileSync } = require('node:child_process')
const { basename, dirname, join, relative } = require('node:path')

// The staged project has build/ beside this file; in the repository it is one folder up.
const BUILD = [join(__dirname, 'build'), join(__dirname, '..', 'build')].find((dir) =>
	existsSync(join(dir, 'entitlements.mac.plist')),
)

/** The app a later ad hoc build has to be for Squirrel to take it. */
const AD_HOC_REQUIREMENT = '=designated => identifier "ai.namzu.desktop"'

/** Whether a file begins as a Mach-O file, thin or universal. */
function isMachO(file) {
	const head = Buffer.alloc(8)
	const handle = openSync(file, 'r')
	try {
		if (readSync(handle, head, 0, 8, 0) < 8) return false
	} finally {
		closeSync(handle)
	}
	const magic = head.readUInt32BE(0)
	if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(magic)) return true
	// A universal file starts like a Java class file; its second word is a small count of parts.
	return magic === 0xcafebabe && head.readUInt32BE(4) < 30
}
exports.isMachO = isMachO

/** The file a bundle is signed through, which therefore is not signed on its own. */
function mainExecutable(bundle) {
	if (bundle.endsWith('.framework')) {
		const name = basename(bundle, '.framework')
		return (file) => basename(file) === name && dirname(dirname(file)) === join(bundle, 'Versions')
	}
	const plist = join(bundle, 'Contents', 'Info.plist')
	const named = existsSync(plist)
		? /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(readFileSync(plist, 'utf8'))?.[1]
		: undefined
	const file = join(bundle, 'Contents', 'MacOS', named ?? basename(bundle, '.app'))
	return (candidate) => candidate === file
}

/** Everything in the app to sign, deepest first, the app itself last. Links are not followed. */
function signTargets(app) {
	const found = []
	const walk = (dir, isMain) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, entry.name)
			if (entry.isDirectory()) {
				const bundle = entry.name.endsWith('.app') || entry.name.endsWith('.framework')
				walk(path, bundle ? mainExecutable(path) : isMain)
				if (bundle) found.push(path)
			} else if (entry.isFile() && !isMain(path) && isMachO(path)) found.push(path)
		}
	}
	walk(app, mainExecutable(app))
	const depth = (path) => path.split('/').length
	found.sort((a, b) => depth(b) - depth(a) || a.localeCompare(b))
	return [...found, app]
}
exports.signTargets = signTargets

/** The entitlements file of one target, or undefined for a library or a plain program. */
function entitlementsFor(app, path) {
	const inside = relative(app, path)
	if (inside === '') return 'entitlements.mac.plist'
	if (/^Contents\/Frameworks\/[^/]+\.app$/.test(inside)) {
		if (inside.endsWith('(Plugin).app')) return 'entitlements.mac.plugin.plist'
		if (inside.endsWith('(Renderer).app') || inside.endsWith('(GPU).app'))
			return 'entitlements.mac.jit.plist'
		return 'entitlements.mac.helper.plist'
	}
	// The document runtime's interpreter loads libraries other people built (the speech environment).
	if (/^Contents\/Resources\/runtime\/python\/(?:.*\/)?bin\/python[\d.]*$/.test(inside))
		return 'entitlements.mac.python.plist'
	return undefined
}
exports.entitlementsFor = entitlementsFor

function codesignArguments({ app, path, identity, keychain }) {
	const adHoc = identity === '-'
	const entitlements = entitlementsFor(app, path)
	return [
		'--force',
		'--sign',
		identity,
		...(keychain ? ['--keychain', keychain] : []),
		...(adHoc ? [] : ['--options', 'runtime', '--timestamp']),
		...(entitlements ? ['--entitlements', join(BUILD, entitlements)] : []),
		...(adHoc && path === app ? ['--requirements', AD_HOC_REQUIREMENT] : []),
		path,
	]
}
exports.codesignArguments = codesignArguments

const wait = () => new Promise((done) => setTimeout(done, 5_000))

exports.default = async function macSign(options, _packager, run = execFileSync, pause = wait) {
	const { app, identity, keychain } = options
	if (!identity) throw new Error('No signing identity was given for the Mac app.')
	const targets = signTargets(app)
	// Each part asks Apple's server for a timestamp of its own, and one refused answer among the many
	// says nothing about the app. An ad hoc signature asks nobody.
	const tries = identity === '-' ? 1 : 3
	for (const path of targets)
		for (let attempt = 1; ; attempt += 1) {
			try {
				run('codesign', codesignArguments({ app, path, identity, keychain }), { stdio: 'pipe' })
				break
			} catch (error) {
				if (attempt === tries) throw error
				console.log(`Signing ${relative(app, path) || basename(app)} again: ${error.message}`)
				await pause()
			}
		}
	run('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'pipe' })
	console.log(`Signed ${targets.length} parts of ${basename(app)} (${identity === '-' ? 'ad hoc' : 'Developer ID, hardened runtime'}).`)
}
