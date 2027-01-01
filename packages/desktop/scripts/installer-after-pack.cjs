// electron-builder never copies a node_modules folder through extraResources, so the CLI's
// dependencies are put beside it here, before the installer is built from the unpacked app.
const { chmodSync, cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')

// electron-builder's Arch enum, as `context.arch` reports it.
const ARCH_NAMES = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64', 4: 'universal' }

/**
 * The pseudo-terminal binding is shipped as the Windows binaries it already carries and
 * nothing else. It lives in the CLI runtime under resources/cli, which is outside
 * the app archive, so its native files load as they are and no unpacking is needed.
 * What is removed: the other platforms' prebuilds, every debug-symbol file (about 30 MB
 * on win32-x64), a build tree a Linux staging machine may have left behind (the loader
 * tries it before the prebuilds), and the sources and headers only a compiler reads.
 */
function stripNodePty(dir, target) {
	if (!existsSync(dir)) return false
	const keep = `${target.platform}-${target.arch}`
	const prebuilds = join(dir, 'prebuilds')
	if (existsSync(prebuilds)) {
		if (!existsSync(join(prebuilds, keep)))
			throw new Error(`node-pty has no prebuilt binary for ${keep}.`)
		for (const entry of readdirSync(prebuilds)) {
			if (entry !== keep) rmSync(join(prebuilds, entry), { recursive: true, force: true })
		}
	}
	// macOS starts terminals through this program; some npm releases ship it without execute bits,
	// and a signed app in Applications is no place to repair it later.
	const spawnHelper = join(prebuilds, keep, 'spawn-helper')
	if (target.platform === 'darwin' && existsSync(spawnHelper)) chmodSync(spawnHelper, 0o755)
	for (const name of ['build', 'src', 'deps', 'third_party', 'scripts', 'binding.gyp'])
		rmSync(join(dir, name), { recursive: true, force: true })
	// The compiler's headers, which a deploy may leave beside the package under a versioned name.
	for (const entry of readdirSync(dir))
		if (entry.startsWith('node-addon-api')) rmSync(join(dir, entry), { recursive: true, force: true })
	const removePdb = (folder) => {
		for (const entry of readdirSync(folder, { withFileTypes: true })) {
			const path = join(folder, entry.name)
			if (entry.isDirectory()) removePdb(path)
			else if (entry.name.endsWith('.pdb')) rmSync(path, { force: true })
		}
	}
	removePdb(dir)
	return true
}
exports.stripNodePty = stripNodePty

/**
 * electron-updater reads resources/app-update.yml for its feed and for its cache folder name, and the
 * versioned layout's own updater reads the feed's folder URL from the same file. The build is always
 * run with `--publish never`, and then electron-builder does not write the file (or writes only part
 * of it) from the `publish` block, so this hook writes it, from that block and nowhere else: the
 * provider, the folder URL, the range-request setting and the cache folder name. An existing file's
 * lines are kept except the cache folder name. A build whose `publish` block names no feed is a
 * packaging mistake and fails, because a copy shipped without a feed can never update itself.
 * The file is flat `key: value` lines, so no YAML library is needed.
 */
const CACHE_LINE = 'updaterCacheDirName: namzu-updater'

/** The `publish` entry electron-builder resolved from electron-builder.yml (an object, or the first of a list). */
function publishEntry(publish) {
	const entry = Array.isArray(publish) ? publish[0] : publish
	return entry && typeof entry === 'object' ? entry : undefined
}
exports.publishEntry = publishEntry

/** The feed lines of a publish entry, or undefined when it names no usable feed. */
function feedLines(publish) {
	const entry = publishEntry(publish)
	if (!entry) return undefined
	if (entry.provider === 'generic' && typeof entry.url === 'string' && /^https?:\/\//.test(entry.url)) {
		const lines = ['provider: generic', `url: ${entry.url}`]
		if (typeof entry.useMultipleRangeRequest === 'boolean')
			lines.push(`useMultipleRangeRequest: ${entry.useMultipleRangeRequest}`)
		return lines
	}
	if (entry.provider === 'github' && typeof entry.owner === 'string' && typeof entry.repo === 'string')
		return ['provider: github', `owner: ${entry.owner}`, `repo: ${entry.repo}`]
	return undefined
}

/**
 * Whether an app-update.yml's text names a provider and a place to read from (a generic url, or a
 * github owner and repo). Returns the reasons it does not, empty when it does.
 */
function appUpdateYmlProblems(text) {
	const problems = []
	const provider = /^provider:\s*(\S+)\s*$/m.exec(text)?.[1]
	if (!provider) return ['it names no provider']
	if (provider === 'generic') {
		if (!/^url:\s*https?:\/\/\S+\s*$/m.test(text)) problems.push('provider generic but no url')
	} else if (provider === 'github') {
		if (!/^owner:\s*\S+/m.test(text) || !/^repo:\s*\S+/m.test(text))
			problems.push('provider github but no owner and repo')
	} else problems.push(`unsupported provider ${provider}`)
	if (!/^updaterCacheDirName:\s*\S+/m.test(text)) problems.push('it names no updaterCacheDirName')
	return problems
}
exports.appUpdateYmlProblems = appUpdateYmlProblems

function writeAppUpdateYml(file, publish) {
	const feed = feedLines(publish)
	const existing = existsSync(file)
		? readFileSync(file, 'utf8')
				.split(/\r?\n/)
				.filter((l, i, all) => l !== '' || i < all.length - 1)
		: []
	const kept = existing.filter((l) => !/^updaterCacheDirName\s*:/.test(l))
	// The publish block is the source of truth: its lines replace a file's own feed lines.
	const lines = feed ? [...kept.filter((l) => !/^(provider|url|owner|repo|useMultipleRangeRequest)\s*:/.test(l)), ...feed] : kept
	lines.push(CACHE_LINE)
	const text = `${lines.join('\n')}\n`
	const problems = appUpdateYmlProblems(text)
	if (problems.length > 0)
		throw new Error(
			`resources/app-update.yml would carry no update feed (${problems.join('; ')}). Set the publish block of electron-builder.yml (provider generic and the desktop-latest url); a copy shipped without a feed can never update itself.`,
		)
	writeFileSync(file, text)
}
exports.writeAppUpdateYml = writeAppUpdateYml

/** The packed Electron executable of a platform, inside electron-builder's unpacked app folder. */
function packedExecutable(appOutDir, platform, productFilename) {
	if (platform === 'win32') return join(appOutDir, `${productFilename}.exe`)
	if (platform === 'darwin') return join(appOutDir, `${productFilename}.app`, 'Contents', 'MacOS', productFilename)
	return join(appOutDir, productFilename)
}
exports.packedExecutable = packedExecutable

/** The folder that holds app.asar and the extra resources, for any platform's unpacked app. */
function resourcesFolder(appOutDir, platform, productFilename) {
	if (platform === 'darwin') return join(appOutDir, `${productFilename}.app`, 'Contents', 'Resources')
	return join(appOutDir, 'resources')
}
exports.resourcesFolder = resourcesFolder

/**
 * Fail the packaging, in plain words, when the packed app imports something it does not carry: a
 * package the main process, the preload, a worker or the engine needs but the archive lacks, a worker
 * or native file that is not unpacked, or a native file that names a Visual C++ runtime DLL that is
 * not beside it. The check reads the files and runs nothing, so it holds on every machine and for
 * every platform the installer is built for (scripts/check-packed.mjs says how).
 */
async function verifyComplete(context, { check, log = console.log } = {}) {
	const lib = check ?? (await import(pathToFileURL(join(__dirname, 'check-packed.mjs')).href))
	const resources = resourcesFolder(context.appOutDir, context.electronPlatformName, context.packager.appInfo.productFilename)
	// A build staged with the swap helper must pack it, and on Windows it must run its self test.
	// A build staged without one (stage-installer's note is there instead) is the installer-only path.
	// A Mac app updates through Squirrel.Mac and carries none.
	const carriesUpdater =
		context.electronPlatformName !== 'darwin' && !existsSync(join(resources, 'updater', 'README.txt'))
	const result = lib.checkPackedResources(resources, {
		requireToolchain: true,
		// The Windows driver must still be the file that was staged (its note records the SHA-256).
		checkCuaDriverHash: true,
		requirePythonRuntime: true,
		// The Windows build machine really runs the packed interpreter, with no PATH at all.
		runPython:
			process.platform === 'win32' && context.electronPlatformName === 'win32'
				? (file, args) =>
						require('node:child_process').execFileSync(file, args, { encoding: 'utf8', timeout: 120_000, env: { SystemRoot: process.env.SystemRoot ?? 'C:\\Windows' } })
				: undefined,
		requireUpdater: carriesUpdater,
		runUpdater:
			process.platform === 'win32' && context.electronPlatformName === 'win32'
				? (file, args) => require('node:child_process').execFileSync(file, args, { encoding: 'utf8', timeout: 30_000 })
				: undefined,
		platform: context.electronPlatformName,
	})
	if (result.failures.length > 0)
		throw new Error(`The packed app is missing something it needs, so it was not produced:\n  ${result.failures.join('\n  ')}`)
	const { app, engine } = result.report
	log(
		`Packed app completeness check passed: the app archive (${app.scanned} files, ${app.packages} packages) and the engine (${engine?.scanned ?? 0} files) import nothing they do not carry.`,
	)
	return result
}
exports.verifyComplete = verifyComplete

/**
 * Start the packed engine for the platform the installer is built for and fail the packaging, with a
 * plain message, when it does not work (packed-smoke.mjs says what is checked). On any other machine
 * the check is reported as skipped: a Windows program cannot be started on Linux. Nothing needs the
 * network, and `spawn` and `host` are parameters only so a test can stand in for the machine.
 */
async function verifyPacked(context, target, { smoke, spawn, host = process, log = console.log } = {}) {
	const lib = smoke ?? (await import(pathToFileURL(join(__dirname, 'packed-smoke.mjs')).href))
	const resources = () =>
		resourcesFolder(context.appOutDir, target.platform, context.packager.appInfo.productFilename)
	const manifestFile = join(context.packager.projectDir, 'packed-smoke.json')
	if (!lib.runsOn(target, host) && !existsSync(manifestFile)) {
		log(`Packed engine check skipped: ${target.platform}-${target.arch} installer built on ${host.platform}-${host.arch}.`)
		return { skipped: true }
	}
	if (!existsSync(manifestFile))
		throw new Error(
			`The staged folder has no packed-smoke.json (written by stage-installer.mjs), so the packed engine cannot be checked: ${manifestFile}.`,
		)
	const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
	const result = await lib.runPackedSmoke({
		target,
		host,
		exe: packedExecutable(context.appOutDir, target.platform, context.packager.appInfo.productFilename),
		cliDir: join(resources(), 'cli'),
		toolchainDir: join(resources(), 'toolchain'),
		natives: manifest.natives ?? [],
		requiredFiles: manifest.requiredFiles ?? [],
		scratchRoot: tmpdir(),
		...(spawn ? { spawn } : {}),
	})
	if (result.skipped) {
		log(`Packed engine check skipped: ${result.reason}.`)
		return result
	}
	if (result.failures.length > 0)
		throw new Error(`The packed installer does not work, so it was not produced:\n  ${result.failures.join('\n  ')}`)
	log(
		`Packed engine check passed: --version ${result.report.version}, acp --desktop answered initialize${result.report.killedAfterInitialize ? ' (it did not exit when its input ended and was stopped)' : ''}, ${result.report.natives.length} native packages loaded (${result.report.natives.join(', ')}); toolchain: ${(result.report.toolchain ?? []).join(', ')}.`,
	)
	return result
}
exports.verifyPacked = verifyPacked

/**
 * The pinned npm bundles its dependencies in npm/node_modules, and electron-builder drops every
 * node_modules folder it copies through extraResources, so the staged ones are copied here, beside
 * the rest of the packed toolchain. Without them npm and npx fail on a clean machine.
 */
function copyToolchainModules(projectDir, appOutDir, resources = join(appOutDir, 'resources')) {
	const staged = join(projectDir, 'extra', 'toolchain', 'npm', 'node_modules')
	if (!existsSync(staged)) throw new Error(`The staged toolchain has no npm/node_modules at ${staged}.`)
	const to = join(resources, 'toolchain', 'npm', 'node_modules')
	cpSync(staged, to, { recursive: true, dereference: false, verbatimSymlinks: true })
	return to
}
exports.copyToolchainModules = copyToolchainModules

exports.default = async function afterPack(context) {
	const resources = resourcesFolder(context.appOutDir, context.electronPlatformName, context.packager.appInfo.productFilename)
	const from = join(context.packager.projectDir, 'extra', 'cli', 'node_modules')
	const to = join(resources, 'cli', 'node_modules')
	if (!existsSync(from)) throw new Error(`The staged CLI has no node_modules at ${from}.`)
	cpSync(from, to, { recursive: true, dereference: false, verbatimSymlinks: true })
	// node-pty is an optional dependency of the CLI: a missing one only turns terminals off, but an
	// installer for this platform carries it, so its absence is a packaging mistake worth failing on.
	const arch = ARCH_NAMES[context.arch] ?? process.arch
	if (!stripNodePty(join(to, 'node-pty'), { platform: context.electronPlatformName, arch }))
		throw new Error(`The staged CLI has no node-pty at ${join(to, 'node-pty')}; terminals would be unavailable.`)
	rmSync(join(to, 'node-addon-api'), { recursive: true, force: true })
	copyToolchainModules(context.packager.projectDir, context.appOutDir, resources)
	writeAppUpdateYml(join(resources, 'app-update.yml'), context.packager.config.publish)
	await verifyComplete(context)
	await verifyPacked(context, { platform: context.electronPlatformName, arch })
	// A Mac build without credentials (package-mac.mjs) is signed ad hoc here, last, so that nothing
	// changes the app after its seal; electron-builder then signs nothing and reads no keychain.
	if (context.electronPlatformName === 'darwin' && process.env.NAMZU_MAC_ADHOC === '1')
		await require('./mac-sign.cjs').default({
			app: join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`),
			identity: '-',
		})
}
