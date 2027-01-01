// Assemble the flat project that electron-builder packages into the Windows installer or the Mac app.
//
//   node scripts/stage-installer.mjs <out-dir> [--runtime-dir <built runtime folder>]
//                                    [--pal-computer-image <file> [--pal-computer-manifest <file>]]
//                                    [--target win32-x64|darwin-arm64|darwin-x64]
//
// <out-dir> receives: build/ (the app icon), package.json (generated from this package, same version), dist/ (the built
// desktop), node_modules/ (the main process's runtime dependencies), electron-builder.yml,
// extra/cli (the CLI and its dependencies as a flat, real-file node_modules: no links, no absolute
// paths), extra/runtime/python (the document runtime: CPython 3.12 with the document libraries, which
// local speech's venv also builds on; scripts/runtime/build-python-runtime.mjs makes it) and
// extra/toolchain (node, npm and npx shims, a pinned npm and, on Windows, a portable Git; see stage-toolchain.mjs),
// extra/computer-use (Windows: the pinned cua-driver; see stage-cua-driver.mjs) and
// extra/pal-computer (the Pal computer image's manifest only, from
// packages/sandbox/local-computer/build-image.mjs; the archive is checked against it here but is not
// staged: it is a release asset of its own that the app downloads the first time a Pal's computer is
// needed).
// A Mac target (on a Mac, for swiftc) has no Windows program and no Pal computer manifest; it has
// extra/mac-helper, the screen control helper built (stage-mac-helper.mjs), and extra/mac-native, the
// library the app loads to read its notification setting (stage-mac-notification-state.mjs).
// Nothing is written inside the repository. Run `pnpm -r build` first.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
	copyFileSync,
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { palImageAssetName } from './check-pal-image.mjs'
import { STAGED_CLI_FILES, ripgrepRequiredFile } from './check-staged-cli.mjs'
import { stageCuaDriver } from './stage-cua-driver.mjs'
import { stageToolchain } from './stage-toolchain.mjs'
import { kernelJsonText, readKernelFacts } from './kernel/facts.mjs'
import { isDeadWeight, prune, pruneDeadWeight, stageCliFolder } from './kernel/stage-cli.mjs'
import { parseTarget, pruneForeignPrebuilds } from './lean-cli.mjs'
import { stageMacHelper } from './stage-mac-helper.mjs'
import { stageMacNotificationState } from './stage-mac-notification-state.mjs'
import { stageRuntime } from './stage-runtime.mjs'

export { isDeadWeight, pruneDeadWeight, stageRuntime }

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = resolve(pkgRoot, '../..')

/**
 * What the main process loads by name while it runs. Everything else it uses is inside its own files
 * (vite.main.config.ts), the workspace's packages included, so nothing else is installed for it.
 */
export const RUNTIME_DEPENDENCIES = ['electron-updater', 'sherpa-onnx-node']

/** The versions the staged app installs of them, as package.json of the desktop app names them. */
export function runtimeDependencyVersions(desktop) {
	return Object.fromEntries(
		RUNTIME_DEPENDENCIES.map((name) => {
			const range = desktop.dependencies?.[name]
			if (!range) throw new Error(`${name} is not a dependency of @namzu/desktop.`)
			return [name, range]
		}),
	)
}

/**
 * The packages an installed tree holds only because something lists them as a peer dependency.
 *
 * `npm install` puts the non-optional peers of every package into the tree, but electron-builder
 * builds the list of files to pack from `dependencies` and `optionalDependencies` alone, so a package
 * reachable only as a peer is left out of the app archive and the app fails to start with a missing
 * module. This walks the installed tree twice from the app's own dependencies, once the way the
 * packer does and once also following the peers a package does not mark optional, and returns what
 * only the second walk reaches, as top-level folders of <nodeModules>.
 *
 * Throws when a peer-only package is installed below another package (a direct dependency would put
 * a second copy beside it) or when a required peer is not installed at all.
 */
export function peerOnlyPackages(nodeModules, roots) {
	const manifests = new Map()
	const manifest = (dir) => {
		if (!manifests.has(dir)) {
			const file = join(dir, 'package.json')
			manifests.set(dir, existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null)
		}
		return manifests.get(dir)
	}
	// Node's lookup: the package folder below the nearest node_modules above `from`.
	const find = (name, from) => {
		for (let dir = from; ; dir = dirname(dir)) {
			const candidate = join(dir, 'node_modules', name)
			if (manifest(candidate)) return candidate
			if (dir === dirname(dir) || dir === dirname(nodeModules)) return undefined
		}
	}
	const walk = (withPeers) => {
		const seen = new Map()
		const missing = []
		const visit = (dir) => {
			if (seen.has(dir)) return
			seen.set(dir, manifest(dir))
			const pkg = manifest(dir)
			const wanted = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.optionalDependencies ?? {})]
			const optional = new Set(Object.keys(pkg.optionalDependencies ?? {}))
			if (withPeers)
				for (const name of Object.keys(pkg.peerDependencies ?? {}))
					if (pkg.peerDependenciesMeta?.[name]?.optional !== true) wanted.push(name)
			for (const name of wanted) {
				const found = find(name, dir)
				if (found) visit(found)
				else if (withPeers && !optional.has(name) && !(name in (pkg.dependencies ?? {})))
					missing.push(`${pkg.name} needs ${name}, which is not installed`)
			}
		}
		for (const name of roots) {
			const dir = join(nodeModules, name)
			if (!manifest(dir)) throw new Error(`${name} is not installed in ${nodeModules}.`)
			visit(dir)
		}
		return { seen, missing }
	}
	const direct = walk(false)
	const all = walk(true)
	if (all.missing.length > 0) throw new Error(`The staged tree lacks a required peer dependency: ${all.missing[0]}.`)
	const found = []
	for (const [dir, pkg] of all.seen) {
		if (direct.seen.has(dir)) continue
		if (dirname(dir) !== nodeModules && dirname(dirname(dir)) !== nodeModules)
			throw new Error(`${pkg.name} is installed below another package (${dir}) and only as a peer; pin it by hand.`)
		found.push({ name: pkg.name, version: pkg.version })
	}
	return found.sort((a, b) => a.name.localeCompare(b.name))
}

/** The `npm install` flags for the staged app: production packages, no scripts, for the target's platform. */
export function npmInstallArguments(target) {
	return [
		'install',
		'--omit=dev',
		'--ignore-scripts',
		'--no-audit',
		'--no-fund',
		'--no-package-lock',
		`--os=${target.platform}`,
		`--cpu=${target.arch}`,
	]
}

/**
 * The version of a package this workspace resolves (what pnpm's lockfile installed for the packages the
 * app is built from), or undefined when no workspace package installs it.
 */
function workspaceVersion(name) {
	for (const folder of ['desktop', 'sdk', 'computer-use']) {
		const file = join(repoRoot, 'packages', folder, 'node_modules', name, 'package.json')
		if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')).version
	}
	return undefined
}

const run = (program, args, options = {}) =>
	execFileSync(program, args, { stdio: 'inherit', ...options })
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

const TARGETS = ['win32-x64', 'darwin-arm64', 'darwin-x64']

/** Arguments of this script. Pure, so the flags are tested without staging anything. */
export function parseArguments(args) {
	const options = {
		out: undefined,
		runtimeDir: undefined,
		palComputerImage: undefined,
		palComputerManifest: undefined,
		updater: process.env.NAMZU_UPDATER_EXE ? resolve(process.env.NAMZU_UPDATER_EXE) : undefined,
		target: parseTarget('win32-x64'),
	}
	const flags = {
		'--runtime-dir': 'runtimeDir',
		'--pal-computer-image': 'palComputerImage',
		'--pal-computer-manifest': 'palComputerManifest',
		'--updater': 'updater',
		'--target': 'target',
	}
	const positional = []
	for (let index = 0; index < args.length; index += 1) {
		const key = flags[args[index]]
		if (!key) {
			positional.push(args[index])
			continue
		}
		const value = args[index + 1]
		if (value === undefined || value.startsWith('--')) throw new Error(`${args[index]} needs a file.`)
		if (key === 'target') {
			if (!TARGETS.includes(value))
				throw new Error(`Unsupported installer target ${value}. Use ${TARGETS.join(', ')}.`)
			options.target = parseTarget(value)
		} else {
			options[key] = resolve(value)
		}
		index += 1
	}
	if (positional.length !== 1)
		throw new Error(
			'Usage: stage-installer.mjs <out-dir> [--runtime-dir <folder>] [--pal-computer-image <file> [--pal-computer-manifest <file>]] [--updater <namzu-updater.exe>] [--target win32-x64|darwin-arm64|darwin-x64]',
		)
	if (options.palComputerManifest && !options.palComputerImage)
		throw new Error('--pal-computer-manifest needs --pal-computer-image.')
	options.out = resolve(positional[0])
	if (options.palComputerImage && !options.palComputerManifest)
		options.palComputerManifest = join(dirname(options.palComputerImage), 'manifest.json')
	return options
}

/**
 * Put the swap helper (crates/namzu-updater, built for x86_64-pc-windows-msvc) into
 * <out>/extra/updater, where electron-builder packs it as resources/updater. A file that is named
 * and missing is an error: a release build passes it (--updater or NAMZU_UPDATER_EXE) and must
 * not ship without it. With none named, a note is written instead and the app updates through the
 * installer alone.
 */
export function stageUpdater(out, file) {
	const target = join(out, 'extra/updater')
	mkdirSync(target, { recursive: true })
	if (!file) {
		writeFileSync(
			join(target, 'README.txt'),
			'This build carries no namzu-updater.exe (stage-installer ran without --updater); updates go through the installer.\n',
		)
		return false
	}
	if (!existsSync(file)) throw new Error(`The swap helper ${file} does not exist; build it first (cargo build --release --locked --target x86_64-pc-windows-msvc -p namzu-updater).`)
	if (statSync(file).size === 0) throw new Error(`The swap helper ${file} is empty.`)
	cpSync(file, join(target, 'namzu-updater.exe'))
	return true
}

/** The reference the Pal computer provider is told to run; anything else is a test build. */
const PAL_IMAGE_REF = /^namzu-local-computer:\d+(-[A-Za-z0-9._]+)?$/

const MANIFEST_KEYS = [
	'revision',
	'imageRef',
	'imageId',
	'protocol',
	'sha256',
	'sizeBytes',
	'compressedBytes',
	'format',
	'file',
]

/**
 * Copy the Pal computer image's manifest into <out>/extra/pal-computer, after checking it describes
 * the archive given (name, size and SHA-256) and names it by its release asset name. The archive
 * itself stays out of the installer; the app downloads it on first use and trusts the digest in
 * this manifest, which came with the installer.
 */
export function stagePalComputer(out, imageFile, manifestFile) {
	const target = join(out, 'extra/pal-computer')
	mkdirSync(target, { recursive: true })
	if (!imageFile) {
		writeFileSync(
			join(target, 'README.txt'),
			'This build carries no Pal computer image manifest (stage-installer ran without --pal-computer-image).\n',
		)
		return undefined
	}
	if (!existsSync(imageFile)) throw new Error(`${imageFile} does not exist.`)
	if (!existsSync(manifestFile)) throw new Error(`${manifestFile} does not exist.`)
	const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
	for (const key of MANIFEST_KEYS)
		if (manifest[key] === undefined) throw new Error(`The Pal computer manifest has no "${key}".`)
	if (!PAL_IMAGE_REF.test(manifest.imageRef))
		throw new Error(
			`The Pal computer manifest names the image ${manifest.imageRef}; an installer carries only namzu-local-computer:<revision> (a test tag such as namzu-t2-base:2 is never bundled).`,
		)
	if (manifest.file !== basename(imageFile))
		throw new Error(`The manifest describes ${manifest.file}, not ${basename(imageFile)}.`)
	if (statSync(imageFile).size !== manifest.compressedBytes)
		throw new Error(`${basename(imageFile)} is not ${manifest.compressedBytes} bytes, as its manifest says.`)
	if (sha256(imageFile) !== manifest.sha256)
		throw new Error(`${basename(imageFile)} does not match the manifest sha256 ${manifest.sha256}.`)
	if (manifest.file !== palImageAssetName(manifest))
		throw new Error(
			`The manifest names ${manifest.file}; the archive is published as ${palImageAssetName(manifest)}, so a different archive never has the same name.`,
		)
	copyFileSync(manifestFile, join(target, 'manifest.json'))
	return manifest
}

async function main() {
	const {
		out,
		runtimeDir,
		palComputerImage,
		palComputerManifest,
		updater,
		target,
	} = parseArguments(process.argv.slice(2))
	if (out === repoRoot || out.startsWith(`${repoRoot}/`) || out.startsWith(`${repoRoot}\\`))
		throw new Error('Stage outside the repository; build output does not belong in Git.')
	const desktop = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'))
	if (!existsSync(join(pkgRoot, desktop.main)))
		throw new Error('Build first: pnpm -r build')
	rmSync(out, { recursive: true, force: true })
	mkdirSync(out, { recursive: true })

	// 1. The app project: package.json is generated, so its version is the package's own.
	writeFileSync(
		join(out, 'package.json'),
		`${JSON.stringify(
			{
				name: 'namzu',
				productName: 'Namzu',
				version: desktop.version,
				description: 'Namzu, the operator application for AI agents.',
				author: { name: 'Namzu Contributors' },
				homepage: 'https://namzu.ai',
				license: desktop.license,
				type: 'module',
				main: desktop.main,
				dependencies: runtimeDependencyVersions(desktop),
			},
			null,
			2,
		)}\n`,
	)
	cpSync(join(pkgRoot, 'dist'), join(out, 'dist'), { recursive: true })
	cpSync(join(pkgRoot, 'build'), join(out, 'build'), { recursive: true })
	cpSync(join(pkgRoot, 'electron-builder.yml'), join(out, 'electron-builder.yml'))
	cpSync(join(pkgRoot, 'scripts/installer-after-pack.cjs'), join(out, 'installer-after-pack.cjs'))
	cpSync(join(pkgRoot, 'scripts/mac-sign.cjs'), join(out, 'mac-sign.cjs'))
	cpSync(join(pkgRoot, 'scripts/packed-smoke.mjs'), join(out, 'packed-smoke.mjs'))
	cpSync(join(pkgRoot, 'scripts/patch-installer-template.mjs'), join(out, 'patch-installer-template.mjs'))
	cpSync(join(pkgRoot, 'dist/main/kernel/native-probe.mjs'), join(out, 'native-probe.mjs'))
	cpSync(join(pkgRoot, 'scripts/check-packed.mjs'), join(out, 'check-packed.mjs'))
	// check-packed.mjs reads the list of bundled programs, so the staged project carries it too.
	cpSync(join(pkgRoot, 'scripts/bundled-programs.mjs'), join(out, 'bundled-programs.mjs'))
	// The package is for --target (Windows x64 by default) whatever machine stages it, so the
	// platform-specific optional packages (the speech engine's native addon) are chosen for it, not
	// for this host.
	run('npm', npmInstallArguments(target), { cwd: out })
	// Peers are direct dependencies of the packed app (see peerOnlyPackages), pinned to the version the
	// workspace itself resolves, so the app runs on what its packages were built and tested against.
	const stagedManifest = JSON.parse(readFileSync(join(out, 'package.json'), 'utf8'))
	for (let pass = 0; pass < 4; pass += 1) {
		const peers = peerOnlyPackages(join(out, 'node_modules'), Object.keys(stagedManifest.dependencies))
		if (peers.length === 0) break
		for (const peer of peers)
			stagedManifest.dependencies[peer.name] = workspaceVersion(peer.name) ?? peer.version
		stagedManifest.dependencies = Object.fromEntries(Object.entries(stagedManifest.dependencies).sort(([a], [b]) => a.localeCompare(b)))
		writeFileSync(join(out, 'package.json'), `${JSON.stringify(stagedManifest, null, 2)}\n`)
		console.log(`Staged peers pinned as dependencies: ${peers.map((p) => p.name).join(', ')}`)
		run('npm', npmInstallArguments(target), { cwd: out })
	}
	if (peerOnlyPackages(join(out, 'node_modules'), Object.keys(stagedManifest.dependencies)).length > 0)
		throw new Error('The staged app still has packages reachable only as peers.')
	const sherpaAddon = `sherpa-onnx-${target.platform === 'win32' ? 'win' : target.platform}-${target.arch}`
	if (!existsSync(join(out, `node_modules/${sherpaAddon}/sherpa-onnx.node`)))
		throw new Error(`The staged app has no ${sherpaAddon} addon; local listening would not work.`)

	prune(join(out, 'node_modules'), (entry) => entry.name === '.bin')
	pruneDeadWeight(join(out, 'node_modules'))
	pruneForeignPrebuilds(out, target)

	// 2. The CLI runtime: the shared staging steps (scripts/kernel/stage-cli.mjs), the same ones the
	// kernel staging uses, then the facts the staged engine states about itself.
	const cli = join(out, 'extra/cli')
	const staged = await stageCliFolder({ repoRoot, cli, target })
	const { report, targetName } = staged
	writeFileSync(join(cli, 'kernel.json'), kernelJsonText(await readKernelFacts({ cliDir: cli, target })))
	// What the Windows build machine checks on the packed tree (installer-after-pack.cjs): the native
	// packages this check found and the files it asserted, so the two machines never keep separate lists.
	writeFileSync(
		join(out, 'packed-smoke.json'),
		`${JSON.stringify({ target: targetName, natives: report.natives, requiredFiles: [...STAGED_CLI_FILES, ripgrepRequiredFile(target)] }, null, 2)}\n`,
	)

	const windows = target.platform === 'win32'

	// 3. The Pal computer image, when this build carries one (Windows; elsewhere the engine uses
	// Docker and reads no bundled manifest).
	const palComputer = windows ? stagePalComputer(out, palComputerImage, palComputerManifest) : undefined

	// 3b. The swap helper, when this build carries one (Windows; a Mac updates through Squirrel.Mac).
	const hasUpdater = windows && stageUpdater(out, updater)

	// 4. The document runtime: CPython 3.12 and the document
	// libraries, built for the target from pinned downloads, or a folder a build step already made.
	const runtime = await stageRuntime(out, target, runtimeDir)

	// 5. The toolchain: node, npm and npx for tool servers, and a portable Git on Windows.
	const toolchain = await stageToolchain(out, target)

	// 6. Screen control: the pinned driver on Windows, bundled so the first task needs no download;
	// the helper, built, on a Mac.
	const cuaDriverBytes = windows ? await stageCuaDriver(out, target) : 0
	const macHelper = target.platform === 'darwin' ? await stageMacHelper(out, target) : undefined
	if (target.platform === 'darwin') stageMacNotificationState(out, target)

	const imageMb = palComputer
		? `; pal computer image ${(palComputer.compressedBytes / 1e6).toFixed(1)} MB (downloaded on first use, not in the installer)`
		: ''
	console.log(`Staged ${out} (version ${desktop.version}, ${targetName}); document runtime ${(runtime.rawBytes / 1e6).toFixed(0)} MB; swap helper ${hasUpdater ? 'packed' : 'not packed'}; toolchain npm ${toolchain.npmMb} MB${toolchain.gitMb ? `, git ${toolchain.gitMb} MB` : ''}${cuaDriverBytes ? `; computer use driver ${(cuaDriverBytes / 1e6).toFixed(1)} MB` : ''}${macHelper ? `; screen control helper ${macHelper.hash}` : ''}${imageMb}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
