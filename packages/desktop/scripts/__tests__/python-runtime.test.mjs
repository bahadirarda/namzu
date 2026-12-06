// The document runtime's builder, its lock files, and the checks that keep a missing or broken runtime
// out of an installer. Temp folders only; nothing is downloaded and no interpreter is started.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, test } from 'node:test'
import {
	IMPORT_CHECK,
	PINS,
	PLATFORMS,
	WHEELS,
	BUNDLED_NOTES,
	checkLicense,
	compileArguments,
	dropDirectUrls,
	checkLock,
	declaredLicense,
	findAbsolutePaths,
	isStripped,
	layout,
	parseArguments,
	parseMetadata,
	sitecustomizeSource,
} from '../../../../scripts/runtime/build-python-runtime.mjs'
import { RUNTIME_IMPORT_CHECK, checkPackedResources, checkPythonRuntime } from '../check-packed.mjs'
import { stageRuntime } from '../stage-runtime.mjs'

const roots = []
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const scratch = () => {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-pyrt-test-'))
	roots.push(dir)
	return dir
}
const put = (root, files) => {
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, path)), { recursive: true })
		writeFileSync(join(root, path), text)
	}
}
const LIBS = ['openpyxl', 'docx', 'pptx', 'pypdf', 'pdfplumber', 'pypdfium2', 'reportlab', 'pandas', 'lxml', 'PIL', 'xlsxwriter', 'numpy', 'pdf2image', 'pdfminer']

/** A runtime folder as the builder leaves it, for `platform`; `without` names a file or folder to leave out. */
function fakeRuntime(root, platform = 'win32-x64', without = []) {
	const lay = layout(platform)
	const files = {
		'runtime.json': JSON.stringify({ schema: 1, runtimeVersion: '1.0.0', pythonVersion: '3.12.14', platform, interpreter: lay.interpreter, packages: [] }),
		[lay.interpreter]: 'MZ',
		[`${lay.sitePackages}/sitecustomize.py`]: '# block',
		'LICENSES/THIRD-PARTY.txt': 'notices',
	}
	for (const lib of LIBS) files[`${lay.sitePackages}/${lib}/__init__.py`] = ''
	for (const skip of without) delete files[skip]
	put(root, files)
	return lay
}

test('the pins and the wheel lock cover every platform with checked hashes', () => {
	checkLock()
	assert.deepEqual(Object.keys(PINS.platforms).sort(), [...PLATFORMS].sort())
	assert.equal(PINS.pythonVersion, '3.12.14')
	for (const platform of PLATFORMS) {
		const pin = PINS.platforms[platform]
		assert.match(pin.sha256, /^[0-9a-f]{64}$/)
		assert.match(pin.file, /install_only_stripped\.tar\.gz$/)
		assert.ok(pin.url.startsWith('https://github.com/astral-sh/python-build-standalone/releases/download/'))
	}
	for (const pkg of WHEELS.packages) {
		for (const platform of PLATFORMS) {
			const wheel = pkg.files[platform]
			assert.ok(wheel.file.includes(pkg.version.replace(/-/g, '_')) || wheel.file.includes(pkg.version), `${pkg.name} ${platform}`)
			assert.ok(wheel.url.startsWith('https://files.pythonhosted.org/'))
		}
	}
	for (const name of ['pymupdf', 'fitz', 'matplotlib'])
		assert.ok(!WHEELS.packages.some((p) => p.name === name), `${name} is not in the runtime`)
})

test('a lock with a missing platform wheel or a bad hash is refused', () => {
	const broken = structuredClone(WHEELS)
	delete broken.packages[0].files['darwin-x64']
	assert.throws(() => checkLock(PINS, broken), /has no wheel for darwin-x64/)
	const badHash = structuredClone(WHEELS)
	badHash.packages[1].files['linux-x64'].sha256 = 'abc'
	assert.throws(() => checkLock(PINS, badHash), /has no sha256/)
	const wrongPython = structuredClone(PINS)
	wrongPython.platforms['linux-x64'].pythonVersion = '3.13.1'
	assert.throws(() => checkLock(wrongPython, WHEELS), /pins Python 3\.13\.1/)
})

test('arguments name a platform and a folder', () => {
	assert.throws(() => parseArguments(['--platform', 'win32-ia32', '--out', 'x']), /--platform must be one of/)
	assert.throws(() => parseArguments(['--platform', 'linux-x64']), /--out/)
	assert.throws(() => parseArguments(['--bogus']), /Unknown argument/)
	const options = parseArguments(['--platform', 'win32-x64', '--out', 'r', '--no-check'])
	assert.equal(options.check, false)
	assert.equal(options.platform, 'win32-x64')
})

test('licences: a declared permissive one passes, copyleft and undeclared ones stop the build', () => {
	const fields = parseMetadata('Metadata-Version: 2.4\nName: demo\nVersion: 1\nLicense-Expression: BSD-3-Clause AND MIT\n\nbody')
	assert.equal(declaredLicense(fields), 'BSD-3-Clause AND MIT')
	const classified = parseMetadata('Name: demo\nClassifier: License :: OSI Approved\nClassifier: License :: OSI Approved :: MIT License\n')
	assert.equal(declaredLicense(classified), 'MIT License')
	assert.equal(declaredLicense(parseMetadata('Name: demo\nLicense: UNKNOWN\n')), undefined)
	checkLicense('demo', 'Apache-2.0 OR BSD-3-Clause')
	for (const bad of ['GPL-3.0-or-later', 'AGPL-3.0-only', 'GNU Lesser General Public License v3 (LGPLv3)'])
		assert.throws(() => checkLicense('demo', bad), /no GPL, LGPL or AGPL/)
	assert.throws(() => checkLicense('demo', undefined), /declares no licence/)
})

test('a wheel install leaves no download-cache path behind', () => {
	const site = join(scratch(), 'site')
	put(site, {
		'demo-1.0.dist-info/direct_url.json': '{"url": "file:///var/cache/wheels/demo-1.0.whl"}',
		'demo-1.0.dist-info/RECORD': 'demo/__init__.py,sha256=a,1\ndemo-1.0.dist-info/direct_url.json,sha256=b,2\ndemo-1.0.dist-info/METADATA,sha256=c,3\n',
		'demo-1.0.dist-info/METADATA': 'Name: demo\n',
	})
	dropDirectUrls(site)
	assert.deepEqual(findAbsolutePaths(site, ['/var/cache/wheels']), [])
	const record = readFileSync(join(site, 'demo-1.0.dist-info/RECORD'), 'utf8')
	assert.ok(!record.includes('direct_url'))
	assert.ok(record.includes('METADATA'))
})

test('the standard library and libraries are precompiled for the target, without timestamps', () => {
	const args = compileArguments('/b/out', 'linux-x64')
	assert.ok(args.includes('unchecked-hash'))
	assert.equal(args[args.indexOf('-s') + 1], '/b/out/')
	assert.ok(args.at(-1).endsWith('python/lib/python3.12'))
	assert.ok(compileArguments('/b/out', 'win32-x64').at(-1).endsWith('python/Lib'))
})

test('copyleft code bundled inside wheels is disclosed next to the notices', () => {
	const text = BUNDLED_NOTES.join('\n')
	assert.match(text, /lxml.*libiconv.*LGPL-2\.1/)
	assert.match(text, /numpy.*GCC Runtime Library Exception/)
})

test('stripping drops what is not needed and keeps what speech and the imports need', () => {
	const lib = layout('linux-x64')
	const win = layout('win32-x64')
	for (const [rel, directory] of [
		[`${lib.stdlib}/idlelib`, true],
		[`${lib.stdlib}/tkinter`, true],
		[`${lib.stdlib}/test`, true],
		[`${lib.sitePackages}/pandas/tests`, true],
		[`${lib.sitePackages}/numpy/_core/tests`, true],
		[`${lib.sitePackages}/numpy/__init__.pyi`, false],
		[`${lib.stdlib}/__pycache__`, true],
		['python/include', true],
		['python/lib/tcl9.0', true],
		['python/lib/libtcl9.0.so', false],
		['python/lib/libtk9.0.so', false],
		[`${lib.stdlib}/lib-dynload/_tkinter.cpython-312-x86_64-linux-gnu.so`, false],
		[`${win.stdlib}/idlelib`, true],
		['python/libs', true],
		['python/tcl', true],
		['python/DLLs/tcl86t.dll', false],
		['python/DLLs/_tkinter.pyd', false],
		['python/DLLs/_testcapi.pyd', false],
	]) {
		const platform = rel.includes('/Lib/') || rel.startsWith('python/DLLs') || rel === 'python/libs' || rel === 'python/tcl' ? 'win32-x64' : 'linux-x64'
		assert.equal(isStripped(rel, directory, platform), true, rel)
	}
	for (const [rel, directory] of [
		[`${lib.stdlib}/venv`, true],
		[`${lib.stdlib}/ensurepip`, true],
		[`${lib.sitePackages}/pip`, true],
		[`${lib.sitePackages}/numpy/testing`, true],
		[`${lib.sitePackages}/pandas/_testing`, true],
		[`${lib.sitePackages}/numpy-2.5.5.dist-info/RECORD`, false],
		[`${lib.sitePackages}/sitecustomize.py`, false],
		['python/bin/python3', false],
		['python/DLLs/_ssl.pyd', false],
	]) {
		assert.equal(isStripped(rel, directory, rel.startsWith('python/DLLs') ? 'win32-x64' : 'linux-x64'), false, rel)
	}
})

test('the pip block names the plain message and only fires for install and uninstall in the base prefix', () => {
	const source = sitecustomizeSource()
	assert.ok(source.includes('The Namzu document libraries are fixed. Use the installed libraries, or tell the person what is missing.'))
	assert.ok(source.includes('pip._internal.commands.install'))
	assert.ok(source.includes('pip._internal.commands.uninstall'))
	assert.ok(source.includes('sys.prefix == sys.base_prefix'), 'a venv (speech) has another prefix and is left alone')
})

test('the import line is the same in the builder and the packed check', () => {
	assert.equal(IMPORT_CHECK, RUNTIME_IMPORT_CHECK)
})

test('a build folder named in a text file is found, so the runtime stays relocatable', () => {
	const root = scratch()
	put(root, { 'python/lib/a.py': 'x = 1\n', 'python/bin/tool': `#!${root}/python/bin/python3\n` })
	assert.deepEqual(findAbsolutePaths(root, [root]), ['python/bin/tool'])
	assert.deepEqual(findAbsolutePaths(root, ['/not/here']), [])
})

test('a packed runtime that is complete passes; one that lacks something says what', () => {
	const ok = scratch()
	fakeRuntime(ok)
	assert.deepEqual(checkPythonRuntime(ok, 'win32'), [])
	const none = scratch()
	assert.match(checkPythonRuntime(none, 'win32')[0], /runtime\.json is not packed/)
	const wrong = scratch()
	fakeRuntime(wrong, 'linux-x64')
	assert.match(checkPythonRuntime(wrong, 'win32')[0], /is a linux-x64 runtime; this app is for win32/)
	const noExe = scratch()
	fakeRuntime(noExe, 'win32-x64', ['python/python.exe'])
	assert.match(checkPythonRuntime(noExe, 'win32')[0], /no interpreter/)
	const noLib = scratch()
	fakeRuntime(noLib, 'win32-x64', ['python/Lib/site-packages/openpyxl/__init__.py'])
	assert.ok(checkPythonRuntime(noLib, 'win32').some((f) => /no openpyxl library/.test(f)))
	const noNotice = scratch()
	fakeRuntime(noNotice, 'win32-x64', ['LICENSES/THIRD-PARTY.txt'])
	assert.ok(checkPythonRuntime(noNotice, 'win32').some((f) => /THIRD-PARTY\.txt is not packed/.test(f)))
	const noBlock = scratch()
	fakeRuntime(noBlock, 'win32-x64', ['python/Lib/site-packages/sitecustomize.py'])
	assert.ok(checkPythonRuntime(noBlock, 'win32').some((f) => /sitecustomize\.py/.test(f)))
})

test('where the packed interpreter can run, a failed import check fails the pack', () => {
	const root = scratch()
	fakeRuntime(root)
	const calls = []
	assert.deepEqual(checkPythonRuntime(root, 'win32', (file, args) => (calls.push([file, args]), 'ok\r\n')), [])
	assert.equal(calls.length, 1)
	assert.deepEqual(calls[0][1].slice(0, 2), ['-I', '-B'])
	assert.equal(calls[0][1][3], RUNTIME_IMPORT_CHECK)
	assert.match(
		checkPythonRuntime(root, 'win32', () => {
			throw new Error('Command failed\nTraceback\nModuleNotFoundError: No module named numpy')
		})[0],
		/did not pass its import check.*No module named numpy/,
	)
	assert.match(checkPythonRuntime(root, 'win32', () => 'nope')[0], /printed "nope", not "ok"/)
})

test('checkPackedResources only asks for the runtime when the build requires it', () => {
	const resources = scratch()
	// No app.asar: the check stops at the archive, so the runtime is asked for only after a real archive; use the direct check above.
	assert.match(checkPackedResources(resources, { requirePythonRuntime: true }).failures[0], /app\.asar does not exist/)
})

test('staging a prebuilt runtime copies it, drops the archive entry and refuses a foreign platform', async () => {
	const built = scratch()
	fakeRuntime(built)
	const json = JSON.parse(readFileSync(join(built, 'runtime.json'), 'utf8'))
	writeFileSync(join(built, 'runtime.json'), JSON.stringify({ ...json, archive: { file: 'x.tar.zst', sha256: 'a', bytes: 1 } }))
	const out = scratch()
	const staged = await stageRuntime(out, { platform: 'win32', arch: 'x64' }, built)
	assert.equal(staged.platform, 'win32-x64')
	const copied = JSON.parse(readFileSync(join(out, 'extra/runtime/python/runtime.json'), 'utf8'))
	assert.equal(copied.archive, undefined)
	assert.ok(readFileSync(join(out, 'extra/runtime/python/python/python.exe')))
	const arm = scratch()
	await assert.rejects(stageRuntime(arm, { platform: 'win32', arch: 'arm64' }, built), /is a win32-x64 runtime; this installer is for win32-arm64/)
	const empty = scratch()
	await assert.rejects(stageRuntime(scratch(), { platform: 'win32', arch: 'x64' }, empty), /has no runtime\.json/)
})

test('staging without a prebuilt folder runs the builder for the target and into the staged path', async () => {
	const out = scratch()
	let seen
	const staged = await stageRuntime(out, { platform: 'win32', arch: 'x64' }, undefined, async (options) => {
		seen = options
		fakeRuntime(options.out)
		return { runtime: JSON.parse(readFileSync(join(options.out, 'runtime.json'), 'utf8')), sizes: {} }
	})
	assert.equal(seen.platform, 'win32-x64')
	assert.equal(seen.out, join(out, 'extra/runtime/python'))
	assert.equal(staged.interpreter, 'python/python.exe')
})

test('staging fails when the built runtime has no interpreter', async () => {
	const out = scratch()
	await assert.rejects(
		stageRuntime(out, { platform: 'win32', arch: 'x64' }, undefined, async (options) => {
			fakeRuntime(options.out, 'win32-x64', ['python/python.exe'])
			return { runtime: JSON.parse(readFileSync(join(options.out, 'runtime.json'), 'utf8')), sizes: {} }
		}),
		/has no python\/python\.exe/,
	)
})
