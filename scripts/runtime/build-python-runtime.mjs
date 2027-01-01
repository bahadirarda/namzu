// Build the document runtime: one CPython 3.12 with the document libraries, for one platform.
//
//   node scripts/runtime/build-python-runtime.mjs --platform <p> --out <dir> [--cache <dir>]
//        [--archive <dir>] [--host-python <python>] [--no-check]
//
// <p> is win32-x64, win32-arm64, darwin-arm64, darwin-x64 or linux-x64. <dir> must not exist or be
// empty; it receives <dir>/{runtime.json, LICENSES/, python/}. The
// interpreter comes from the pinned python-build-standalone "install_only_stripped" archive
// (pins.json), the libraries from the pinned wheels (wheels.json), every download checked against its
// sha256. Wheels are installed for the target by the build host's own interpreter (pip --platform), so
// any platform builds on a Linux host and no wheel is ever built from source.
//
// With --archive <dir> the folder is also packed as namzu-python-<version>-<platform>.tar.gz and its
// entry is merged into <dir>/namzu-python-<version>-manifest.json (file, bytes, sha256, rawBytes).
// Gzip, so that every target unpacks it with what it already has. The links inside the folder stay
// links. Packing needs GNU tar (--sort). Nothing is published here.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
	chmodSync,
	copyFileSync,
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export const PINS = JSON.parse(readFileSync(join(here, 'pins.json'), 'utf8'))
export const WHEELS = JSON.parse(readFileSync(join(here, 'wheels.json'), 'utf8'))

export const PLATFORMS = ['win32-x64', 'win32-arm64', 'darwin-arm64', 'darwin-x64', 'linux-x64']

/** The pip platform tags a target accepts: what the lock was resolved with. */
export const PIP_TAGS = {
	'win32-x64': ['win_amd64'],
	'win32-arm64': ['win_arm64'],
	'darwin-arm64': ['macosx_11_0_arm64'],
	'darwin-x64': ['macosx_11_0_x86_64', 'macosx_10_13_x86_64'],
	'linux-x64': ['manylinux_2_28_x86_64', 'manylinux_2_17_x86_64', 'manylinux2014_x86_64'],
}

/** The line a health check prints; the same import list as the engine's check (contract section 8). */
export const IMPORT_CHECK =
	"import openpyxl, docx, pptx, pypdf, pdfplumber, pypdfium2, reportlab, pandas, lxml, PIL, xlsxwriter, numpy, pdf2image, pdfminer; print('ok')"

export const PIP_BLOCK_MESSAGE =
	'The Namzu document libraries are fixed. Use the installed libraries, or tell the person what is missing.'

const win = (platform) => platform.startsWith('win32')

/** `<root>`-relative paths for a platform. */
export function layout(platform) {
	return win(platform)
		? { interpreter: 'python/python.exe', sitePackages: 'python/Lib/site-packages', stdlib: 'python/Lib' }
		: {
				interpreter: 'python/bin/python3',
				sitePackages: 'python/lib/python3.12/site-packages',
				stdlib: 'python/lib/python3.12',
			}
}

// ---- licences ------------------------------------------------------------------------------------------

const DENIED_LICENSE = /AGPL|LGPL|GPL|SSPL|GNU (Lesser |Affero )?General Public|\bProprietary\b|\bCommercial\b/i

/** Lower-case the header names of a METADATA file and return the repeated ones as arrays. */
export function parseMetadata(text) {
	const head = text.split(/\r?\n\r?\n/, 1)[0]
	const fields = {}
	let last
	for (const line of head.split(/\r?\n/)) {
		if (/^\s/.test(line) && last) {
			fields[last][fields[last].length - 1] += ` ${line.trim()}`
			continue
		}
		const index = line.indexOf(':')
		if (index < 0) continue
		last = line.slice(0, index).trim().toLowerCase()
		;(fields[last] ??= []).push(line.slice(index + 1).trim())
	}
	return fields
}

/** The licence a package declares: its SPDX expression, else the trove classifiers, else the free-text field. */
export function declaredLicense(fields) {
	const expression = fields['license-expression']?.[0]
	if (expression) return expression
	const classifiers = (fields.classifier ?? [])
		.filter((c) => c.startsWith('License ::'))
		.map((c) => c.split('::').pop().trim())
		.filter((c) => c && c !== 'OSI Approved')
	if (classifiers.length > 0) return classifiers.join(' OR ')
	const free = fields.license?.[0]
	if (free && free.length <= 80 && free.toUpperCase() !== 'UNKNOWN') return free
	return undefined
}

/** Throws for a package with no declared licence or a copyleft one (no GPL, LGPL or AGPL ships). */
export function checkLicense(name, license) {
	if (!license) throw new Error(`${name} declares no licence; the runtime ships only declared, permissive licences.`)
	if (DENIED_LICENSE.test(license))
		throw new Error(`${name} is under "${license}"; the runtime ships no GPL, LGPL or AGPL package.`)
}

// ---- stripping -----------------------------------------------------------------------------------------

const STDLIB_DROP = ['idlelib', 'tkinter', 'turtledemo', 'lib2to3', 'test', 'config-3.12-x86_64-linux-gnu']
const SITE_DROP_DIRS = new Set(['tests', 'test', '__pycache__'])
const FILE_DROP = /(\.pyc|\.pyo|\.pyi|\.a|\.lib|\.pdb)$/

/**
 * True for a file or folder the runtime does not ship. `rel` is the path inside the root with
 * forward slashes. Kept on purpose: ensurepip and venv (local speech builds its environment with
 * them), pip, and every dist-info (RECORD and licences).
 */
export function isStripped(rel, isDirectory, platform) {
	const parts = rel.split('/')
	const name = parts[parts.length - 1]
	if (isDirectory) {
		if (name === '__pycache__') return true
		const lay = layout(platform)
		const underStdlib = rel.startsWith(`${lay.stdlib}/`)
		const underSite = rel.startsWith(`${lay.sitePackages}/`)
		if (underSite && SITE_DROP_DIRS.has(name)) return true
		if (underStdlib && !underSite && parts.length === lay.stdlib.split('/').length + 1 && STDLIB_DROP.includes(name)) return true
		if (rel === 'python/include' || rel === 'python/libs' || rel === 'python/tcl' || rel === 'python/share') return true
		if (/^python\/lib\/(tcl|tk|itcl|thread|pkgconfig)/.test(rel) && parts.length === 3) return true
		return false
	}
	if (FILE_DROP.test(name)) return true
	if (/^(_tkinter|_test|_xxtest|_ctypes_test|xxlimited|xxsubtype|_testbuffer)/.test(name) && /\.(pyd|so)$/.test(name)) return true
	if (/^(tcl|tk)\d.*\.dll$/i.test(name)) return true
	if (/^lib(tcl|tk)\d.*\.(so|dylib)/.test(name)) return true
	return false
}

function walkRemove(root, platform, report) {
	const visit = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, entry.name)
			const rel = relative(root, path).split('\\').join('/')
			const isDir = entry.isDirectory()
			if (isStripped(rel, isDir, platform)) {
				report.removed += 1
				rmSync(path, { recursive: true, force: true })
			} else if (isDir) visit(path)
		}
	}
	visit(root)
}

/**
 * pip records where each wheel came from in <dist-info>/direct_url.json, which for a local wheel is a
 * file:// path into the build machine's download cache. It means nothing on the target, so it goes, with
 * its line in RECORD (a runtime must not name the folder it was built in).
 */
export function dropDirectUrls(site) {
	for (const entry of readdirSync(site)) {
		if (!entry.endsWith('.dist-info')) continue
		const dist = join(site, entry)
		if (!existsSync(join(dist, 'direct_url.json'))) continue
		rmSync(join(dist, 'direct_url.json'), { force: true })
		const record = join(dist, 'RECORD')
		if (!existsSync(record)) continue
		const kept = readFileSync(record, 'utf8')
			.split('\n')
			.filter((line) => !line.startsWith(`${entry}/direct_url.json,`))
		writeFileSync(record, kept.join('\n'))
	}
}

/** Notes on what the wheels carry inside them that their declared licence does not say. */
export const BUNDLED_NOTES = [
	'Components bundled inside some wheels, under their own licences (the texts are in LICENSES/<package>/):',
	'  lxml (Windows and macOS wheels): libiconv, LGPL-2.1, linked statically, with zlib, libxml2 and libxslt (MIT-style).',
	'  numpy: the GCC runtime library, GPL-3.0-or-later with the GCC Runtime Library Exception 3.1.',
	'  pip 26.2.1 (MIT, with its vendored libraries; its licence files stay in site-packages/pip-*.dist-info) is kept for local speech.',
]

/** The arguments that precompile the standard library and the libraries for the target. */
export function compileArguments(root, platform) {
	return ['-I', '-m', 'compileall', '-q', '-j', '0', '--invalidation-mode', 'unchecked-hash', '-s', `${root}${sep}`, join(root, layout(platform).stdlib)]
}

/** Total bytes of the regular files under a folder. */
export function folderBytes(dir) {
	let total = 0
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name)
		if (entry.isDirectory()) total += folderBytes(path)
		else if (entry.isFile()) total += statSync(path).size
	}
	return total
}

// ---- helpers -------------------------------------------------------------------------------------------

const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

async function download(url, expected, file) {
	if (existsSync(file) && sha256File(file) === expected) return file
	const response = await fetch(url)
	if (!response.ok) throw new Error(`Download of ${url} failed: ${response.status}`)
	const bytes = Buffer.from(await response.arrayBuffer())
	const actual = createHash('sha256').update(bytes).digest('hex')
	if (actual !== expected) throw new Error(`${url} has sha256 ${actual}, not the pinned ${expected}.`)
	mkdirSync(dirname(file), { recursive: true })
	writeFileSync(`${file}.partial`, bytes)
	renameSync(`${file}.partial`, file)
	return file
}

const run = (program, args, options = {}) =>
	execFileSync(program, args, { stdio: ['ignore', 'inherit', 'inherit'], ...options })

/** Arguments of this script; pure. */
export function parseArguments(args) {
	const options = { platform: undefined, out: undefined, cache: undefined, archive: undefined, hostPython: undefined, check: true }
	const flags = { '--platform': 'platform', '--out': 'out', '--cache': 'cache', '--archive': 'archive', '--host-python': 'hostPython' }
	for (let index = 0; index < args.length; index += 1) {
		const arg = args[index]
		if (arg === '--no-check') {
			options.check = false
			continue
		}
		const key = flags[arg]
		if (!key) throw new Error(`Unknown argument ${arg}.`)
		const value = args[index + 1]
		if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value.`)
		options[key] = key === 'platform' ? value : resolve(value)
		index += 1
	}
	if (!options.platform || !PLATFORMS.includes(options.platform))
		throw new Error(`--platform must be one of ${PLATFORMS.join(', ')}.`)
	if (!options.out) throw new Error('--out <dir> is required.')
	options.cache ??= process.env.NAMZU_RUNTIME_CACHE ? resolve(process.env.NAMZU_RUNTIME_CACHE) : join(tmpdir(), 'namzu-runtime-cache')
	return options
}

/** Throws when the pins and the wheel lock disagree with the contract (every platform, every package). */
export function checkLock(pins = PINS, wheels = WHEELS) {
	for (const platform of PLATFORMS) {
		const pin = pins.platforms[platform]
		if (!pin) throw new Error(`pins.json has no ${platform}.`)
		if (pin.pythonVersion !== pins.pythonVersion) throw new Error(`${platform} pins Python ${pin.pythonVersion}, not ${pins.pythonVersion}.`)
		if (!/^[0-9a-f]{64}$/.test(pin.sha256)) throw new Error(`${platform} has no sha256.`)
		if (!pin.file.includes('install_only_stripped')) throw new Error(`${platform} is not an install_only_stripped build.`)
		for (const pkg of wheels.packages) {
			const wheel = pkg.files[platform]
			if (!wheel) throw new Error(`${pkg.name} has no wheel for ${platform}; the build never compiles from source.`)
			if (!/^[0-9a-f]{64}$/.test(wheel.sha256)) throw new Error(`${pkg.name} for ${platform} has no sha256.`)
			if (!wheel.file.endsWith('.whl')) throw new Error(`${wheel.file} is not a wheel.`)
		}
	}
	for (const name of wheels.top)
		if (!wheels.packages.some((p) => p.name === name)) throw new Error(`${name} is in "top" but not in the lock.`)
}

// ---- the pip block -------------------------------------------------------------------------------------

/**
 * sitecustomize.py for the runtime's own site-packages. `pip install` and `pip uninstall` run by the
 * runtime's own interpreter stop with a plain message; the speech environment is a venv with another
 * prefix and never imports this file.
 */
export function sitecustomizeSource() {
	return `# Written by the Namzu runtime builder. The document libraries are fixed.
import sys

_BLOCKED = ("pip._internal.commands.install", "pip._internal.commands.uninstall")


class _Block:
    @staticmethod
    def find_spec(name, path=None, target=None):
        if name in _BLOCKED and sys.prefix == sys.base_prefix:
            sys.stderr.write(${JSON.stringify(PIP_BLOCK_MESSAGE)} + "\\n")
            raise SystemExit(1)
        return None


sys.meta_path.insert(0, _Block)
`
}

// ---- the build -----------------------------------------------------------------------------------------

function pipInstall(hostPython, siteDir, platform, wheelFiles) {
	const args = ['-I', '-m', 'pip', 'install', '--no-deps', '--no-index', '--only-binary=:all:', '--disable-pip-version-check', '--no-compile', '--target', siteDir, '--python-version', '3.12', '--implementation', 'cp', '--abi', 'cp312']
	for (const tag of PIP_TAGS[platform]) args.push('--platform', tag)
	args.push(...wheelFiles)
	run(hostPython, args, { env: { PATH: '/usr/bin:/bin', HOME: join(tmpdir(), 'namzu-runtime-pip-home') } })
}

async function hostPythonFor(options) {
	if (options.hostPython) return options.hostPython
	if (process.platform !== 'linux' && process.platform !== 'darwin')
		throw new Error('Build on Linux or macOS, or pass --host-python <python 3.12> (it only runs pip for the target).')
	// A Mac runs the pinned build of its own processor, also when the target is the other one.
	const pin = PINS.platforms[process.platform === 'darwin' ? `darwin-${process.arch}` : 'linux-x64']
	const archive = await download(pin.url, pin.sha256, join(options.cache, pin.file))
	const dir = join(options.cache, `host-${pin.sha256.slice(0, 12)}`)
	if (!existsSync(join(dir, 'python/bin/python3'))) {
		mkdirSync(dir, { recursive: true })
		run('tar', ['-xzf', archive, '-C', dir])
	}
	return join(dir, 'python/bin/python3')
}

/** Read every dist-info under site-packages: name, version, licence, and its licence files copied to LICENSES. */
function collectPackages(root, platform) {
	const site = join(root, layout(platform).sitePackages)
	const packages = []
	for (const entry of readdirSync(site).sort()) {
		if (!entry.endsWith('.dist-info')) continue
		const dist = join(site, entry)
		const fields = parseMetadata(readFileSync(join(dist, 'METADATA'), 'utf8'))
		const name = fields.name[0]
		if (name.toLowerCase() === 'pip') continue
		const license = declaredLicense(fields)
		checkLicense(name, license)
		const own = join(root, 'LICENSES', name)
		let copied = 0
		mkdirSync(own, { recursive: true })
		for (const file of readdirSync(dist, { withFileTypes: true })) {
			if (file.isFile() && /^(LICEN[CS]E|COPYING|NOTICE|AUTHORS)/i.test(file.name)) {
				copyFileSync(join(dist, file.name), join(own, file.name))
				copied += 1
			}
		}
		// Newer wheels keep their licence texts, nested, under licenses/ (or LICENSES/).
		for (const folder of ['licenses', 'LICENSES']) {
			if (!existsSync(join(dist, folder))) continue
			cpSync(join(dist, folder), own, { recursive: true })
			copied += 1
		}
		if (copied === 0) throw new Error(`${name} ships no licence text in its dist-info.`)
		packages.push({ name, version: fields.version[0], license })
	}
	return packages
}

/** Every text file under the root must be free of the build folder's absolute path (relocatable). */
export function findAbsolutePaths(root, needles) {
	const hits = []
	const visit = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, entry.name)
			if (entry.isDirectory()) visit(path)
			else if (entry.isFile() && statSync(path).size < 4_000_000 && /\.(py|txt|json|cfg|pth|ps1|bat|cmd|sh|toml)$|^[^.]*$/.test(entry.name)) {
				const text = readFileSync(path, 'latin1')
				if (needles.some((n) => text.includes(n))) hits.push(relative(root, path))
			}
		}
	}
	visit(root)
	return hits
}

export async function buildRuntime(options) {
	checkLock()
	const { platform, out, cache } = options
	if (existsSync(out) && readdirSync(out).length > 0) throw new Error(`${out} is not empty; give the build a new folder.`)
	mkdirSync(out, { recursive: true })
	mkdirSync(cache, { recursive: true })
	const lay = layout(platform)
	const pin = PINS.platforms[platform]
	const report = { removed: 0 }

	// 1. The interpreter.
	const archive = await download(pin.url, pin.sha256, join(cache, pin.file))
	run('tar', ['-xzf', archive, '-C', out])
	const bareBytes = folderBytes(out)

	// 2. The libraries: download, check, install for the target.
	const wheelDir = join(cache, `wheels-${platform}`)
	const wheelFiles = []
	for (const pkg of WHEELS.packages) {
		const wheel = pkg.files[platform]
		wheelFiles.push(await download(wheel.url, wheel.sha256, join(wheelDir, wheel.file)))
	}
	const host = await hostPythonFor(options)
	const site = join(out, lay.sitePackages)
	pipInstall(host, site, platform, wheelFiles)
	// pip --target leaves console scripts in <site>/bin; the runtime ships none.
	rmSync(join(site, 'bin'), { recursive: true, force: true })
	dropDirectUrls(site)

	// 3. Entry points and names: only python itself stays callable.
	if (win(platform)) {
		rmSync(join(out, 'python/Scripts'), { recursive: true, force: true })
		copyFileSync(join(out, 'python/python.exe'), join(out, 'python/python3.exe'))
	} else {
		const bin = join(out, 'python/bin')
		const keep = new Set(['python3', 'python3.12'])
		for (const name of readdirSync(bin)) if (!keep.has(name) && name !== 'python') rmSync(join(bin, name), { recursive: true, force: true })
		if (!existsSync(join(bin, 'python'))) symlinkSync('python3', join(bin, 'python'))
		for (const name of ['python3', 'python3.12']) if (existsSync(join(bin, name))) chmodSync(join(bin, name), 0o755)
	}

	// 4. The pip block, then the licences, before stripping so nothing is judged on a half-stripped tree.
	writeFileSync(join(site, 'sitecustomize.py'), sitecustomizeSource())
	const packages = collectPackages(out, platform)
	const pythonLicense = [join(out, 'python/LICENSE.txt'), join(out, lay.stdlib, 'LICENSE.txt')].find((f) => existsSync(f))
	mkdirSync(join(out, 'LICENSES'), { recursive: true })
	if (pythonLicense) copyFileSync(pythonLicense, join(out, 'LICENSES/PSF-LICENSE.txt'))
	else throw new Error('The interpreter archive has no LICENSE.txt.')
	writeFileSync(
		join(out, 'LICENSES/THIRD-PARTY.txt'),
		[
			`CPython ${PINS.pythonVersion} (PSF License, LICENSES/PSF-LICENSE.txt) from python-build-standalone ${PINS.pbsRelease} (MPL-2.0).`,
			'',
			...packages.map((p) => `${p.name} ${p.version}  ${p.license}  (LICENSES/${p.name}/)`),
			'',
			...BUNDLED_NOTES,
			'',
		].join('\n'),
	)

	// 5. Strip.
	const beforeStrip = folderBytes(out)
	walkRemove(out, platform, report)

	// 5b. Precompile for the target. The shell runs the interpreter with PYTHONDONTWRITEBYTECODE=1, so
	// without these files every run would compile pandas and numpy again (about 2.0 s against 0.6 s for the
	// import line on a fast Linux machine, several times that on a scanned Windows disk). Bytecode of one
	// CPython minor version is the same on every platform, so the Linux host compiles for any target.
	// unchecked-hash: valid whatever a copy does to file times; the sources are never edited here.
	const hostMinor = execFileSync(host, ['-I', '-c', 'import sys; print(sys.version_info[:2] == (3, 12))'], { encoding: 'utf8' }).trim()
	if (hostMinor !== 'True') throw new Error(`The build host's Python is not 3.12; its bytecode would not load in the runtime.`)
	run(host, compileArguments(out, platform))
	const afterStrip = folderBytes(out)

	// 6. Prove it is relocatable: no text file names this build's folder or its download cache.
	const absolute = findAbsolutePaths(out, [out, out.split('\\').join('/'), cache, cache.split('\\').join('/')])
	if (absolute.length > 0) throw new Error(`The runtime names its build folder in ${absolute.slice(0, 3).join(', ')}; it would not relocate.`)

	// 7. runtime.json.
	const runtime = {
		schema: 1,
		runtimeVersion: PINS.runtimeVersion,
		pythonVersion: PINS.pythonVersion,
		pbsRelease: PINS.pbsRelease,
		platform,
		builtAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
		interpreter: lay.interpreter,
		packages,
		notes: 'matplotlib is not included. pdftoppm is not shipped; render PDF pages with pypdfium2.',
	}
	writeFileSync(join(out, 'runtime.json'), `${JSON.stringify(runtime, null, 2)}\n`)

	// 8. The import check, when this machine can run the target.
	let importMs
	const hostPlatform = `${process.platform}-${process.arch}`
	if (options.check && hostPlatform === platform) {
		const started = Date.now()
		const said = execFileSync(join(out, lay.interpreter), ['-I', '-B', '-c', IMPORT_CHECK], {
			cwd: tmpdir(),
			env: { PATH: '/usr/bin:/bin' },
			encoding: 'utf8',
			timeout: 60_000,
		}).trim()
		if (said !== 'ok') throw new Error(`The runtime's import check printed "${said}".`)
		importMs = Date.now() - started
	}

	const sizes = { bareBytes, beforeStrip, rawBytes: afterStrip, removed: report.removed, importMs, archiveBytes: undefined }

	// 9. The archive and its manifest entry.
	if (options.archive) {
		mkdirSync(options.archive, { recursive: true })
		const file = `namzu-python-${PINS.runtimeVersion}-${platform}.tar.gz`
		const target = join(options.archive, file)
		run('tar', ['--sort=name', '--owner=0', '--group=0', '--numeric-owner', '-I', 'gzip -9 -n', '-cf', target, '-C', out, '.'])
		const entry = { platform, file, bytes: statSync(target).size, sha256: sha256File(target), rawBytes: afterStrip }
		const manifestFile = join(options.archive, `namzu-python-${PINS.runtimeVersion}-manifest.json`)
		const manifest = existsSync(manifestFile)
			? JSON.parse(readFileSync(manifestFile, 'utf8'))
			: { schema: 1, runtimeVersion: PINS.runtimeVersion, pythonVersion: PINS.pythonVersion, entries: [] }
		manifest.entries = [...manifest.entries.filter((e) => e.platform !== platform), entry].sort((a, b) => a.platform.localeCompare(b.platform))
		writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`)
		sizes.archiveBytes = entry.bytes
	}
	return { runtime, sizes }
}

const mb = (n) => (n / 1e6).toFixed(1)

async function main() {
	const options = parseArguments(process.argv.slice(2))
	const { runtime, sizes } = await buildRuntime(options)
	console.log(
		`Built ${runtime.platform} runtime ${runtime.runtimeVersion} (Python ${runtime.pythonVersion}, ${runtime.packages.length} packages) in ${options.out}\n` +
			`  bare interpreter ${mb(sizes.bareBytes)} MB, with libraries before strip ${mb(sizes.beforeStrip)} MB, shipped ${mb(sizes.rawBytes)} MB (${sizes.removed} entries stripped)` +
			(sizes.archiveBytes ? `, archive ${mb(sizes.archiveBytes)} MB` : '') +
			(sizes.importMs === undefined ? '; import check not run (other platform)' : `; import check ok in ${sizes.importMs} ms`),
	)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
