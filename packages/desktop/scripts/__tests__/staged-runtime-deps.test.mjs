import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { RUNTIME_DEPENDENCIES, runtimeDependencyVersions } from '../stage-installer.mjs'

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '../..')
const desktop = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'))

/** The packages a source loads by name while it runs; an `import` is drawn into the bundle instead. */
const loadedByName = (text) =>
	[...text.matchAll(/createRequire\(import\.meta\.url\)\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]).filter((name) => !name.startsWith('node:'))

test('the app installs exactly the packages its main process loads by name', () => {
	assert.deepEqual(loadedByName("createRequire(import.meta.url)('a')\ncreateRequire(import.meta.url)('node:sqlite')\nimport 'b'"), ['a'])
	const main = join(pkgRoot, 'src/main')
	const found = new Set()
	for (const file of readdirSync(main, { recursive: true, encoding: 'utf8' }))
		if (/\.m?ts$/.test(file) && !/\.test\.ts$/.test(file)) for (const name of loadedByName(readFileSync(join(main, file), 'utf8'))) found.add(name)
	assert.deepEqual([...found].sort(), [...RUNTIME_DEPENDENCIES].sort())
})

test('they are installed at the versions the desktop package names', () => {
	const versions = runtimeDependencyVersions(desktop)
	assert.deepEqual(Object.keys(versions), RUNTIME_DEPENDENCIES)
	for (const [name, version] of Object.entries(versions)) {
		assert.equal(version, desktop.dependencies[name])
		assert.match(version, /^\d/, 'npm can install it: a pinned version, not a workspace range')
	}
	assert.throws(() => runtimeDependencyVersions({ dependencies: {} }), /electron-updater is not a dependency/)
})
