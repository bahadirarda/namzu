import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { builtinModules } from 'node:module'
import { fileURLToPath } from 'node:url'
import { specifiers } from '../check-packed.mjs'
import {
	RUNTIME_DEPENDENCIES,
	checkStagedSiblings,
	packSibling,
	runtimeDependencyVersions,
} from '../stage-installer.mjs'

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '../..')
const desktop = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'))

// Test folders are not the program, and `__fixtures__` is left out of the packed app
// (electron-builder.yml, held there by packed-files.test.mjs).
const NOT_PACKED = new Set(['__tests__', '__fixtures__', 'fixtures'])

function* sourceFiles(dir) {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name)
		if (entry.isDirectory()) {
			if (!NOT_PACKED.has(entry.name)) yield* sourceFiles(path)
		} else if (/\.tsx?$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name)) yield path
	}
}

// tsc erases `import type ...`, `export type ... from` and a clause whose names are all `type X`;
// everything else survives as a bare import. check-packed's own specifier reader then does the rest.
function eraseTypeOnly(text) {
	return text
		.replace(/\b(?:import|export)\s+type\s[^'"]*?from\s*['"][^'"]+['"]/g, '')
		.replace(/\b(?:import|export)\s*\{([^}]*)\}\s*from\s*['"][^'"]+['"]/g, (whole, names) =>
			names.split(',').map((n) => n.trim()).filter(Boolean).every((n) => n.startsWith('type ')) ? '' : whole,
		)
}

function packageOf(spec) {
	const parts = spec.split('/')
	return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

function bareValueImports(text) {
	const found = new Set()
	for (const { spec } of specifiers(eraseTypeOnly(text))) {
		// A union of string literals (`'import' | 'start'`) reads as a specifier with spaces in it.
		if (!/^(@[\w.-]+\/)?[\w.-]+(\/[\w./-]*)?$/.test(spec)) continue
		if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('#')) continue
		if (spec === 'electron' || spec.startsWith('electron/') || spec.startsWith('node:')) continue
		if (builtinModules.includes(spec)) continue
		found.add(packageOf(spec))
	}
	return found
}

function neededPackages() {
	const needed = new Map()
	for (const dir of ['src/main', 'src/shared'])
		for (const file of sourceFiles(join(pkgRoot, dir)))
			for (const name of bareValueImports(readFileSync(file, 'utf8'))) needed.set(name, needed.get(name) ?? file)
	return needed
}

test('the scan reads value imports and skips type-only ones, built-ins and relative paths', () => {
	const seen = bareValueImports(`
		import type { A } from 'type-only'
		import { type B } from 'type-only-too'
		import { type C, d } from 'mixed'
		import { readFileSync } from 'node:fs'
		import { join } from 'path'
		import { app } from 'electron'
		import local from './local.js'
		import X from 'jszip'
		const y = await import('@scope/pkg/sub')
		// import nothing from 'in-a-comment'
	`)
	assert.deepEqual([...seen].sort(), ['@scope/pkg', 'jszip', 'mixed'])
})

test('every package the main process imports as a value is a runtime dependency', () => {
	const needed = neededPackages()
	assert.ok(needed.has('@namzu/computer-use'), 'the scan must see the computer-use import')
	assert.ok(needed.has('jszip'), 'the scan must see the export feature\'s zip import')
	for (const [name, file] of needed) {
		assert.ok(RUNTIME_DEPENDENCIES.includes(name), `${name} is imported by ${file} but not in RUNTIME_DEPENDENCIES`)
		assert.ok(desktop.dependencies[name], `${name} must be under dependencies, not devDependencies`)
		assert.equal(desktop.devDependencies?.[name], undefined)
	}
})

test('workspace ranges become what the sibling step names, an archive packed from this workspace', () => {
	const sibling = {
		'@namzu/computer-use': 'file:siblings/namzu-computer-use-9.8.7.tgz',
		'@namzu/sdk': 'file:siblings/namzu-sdk-70.1.0.tgz',
	}
	const versions = runtimeDependencyVersions(desktop, (name) => sibling[name])
	assert.equal(versions['@namzu/computer-use'], sibling['@namzu/computer-use'])
	assert.equal(versions['@namzu/sdk'], sibling['@namzu/sdk'])
	for (const version of Object.values(versions)) assert.doesNotMatch(version, /workspace:/)
	assert.throws(() => runtimeDependencyVersions(desktop, () => undefined), /no version/)
})

test('a sibling is packed from the workspace, so a version not yet on the registry still stages', () => {
	const dest = mkdtempSync(join(tmpdir(), 'siblings-'))
	writeFileSync(join(dest, 'older.tgz'), '')
	const name = packSibling('/workspace/packages/sdk', dest, (folder, into) => {
		assert.equal(folder, '/workspace/packages/sdk')
		writeFileSync(join(into, 'namzu-sdk-99.0.0.tgz'), '')
	})
	assert.equal(name, 'namzu-sdk-99.0.0.tgz')
	assert.throws(() => packSibling('/workspace/packages/sdk', dest, () => {}), /made 0 archives/)
})

test('the staged app must carry the entry file of each sibling package it imports', () => {
	const out = mkdtempSync(join(tmpdir(), 'staged-'))
	assert.throws(() => checkStagedSiblings(out), /computer-use\/dist\/index\.js/)
	mkdirSync(join(out, 'node_modules/@namzu/computer-use/dist'), { recursive: true })
	writeFileSync(join(out, 'node_modules/@namzu/computer-use/dist/index.js'), '')
	assert.throws(() => checkStagedSiblings(out), /sdk\/dist\/index\.js/)
	mkdirSync(join(out, 'node_modules/@namzu/sdk/dist'), { recursive: true })
	writeFileSync(join(out, 'node_modules/@namzu/sdk/dist/index.js'), '')
	checkStagedSiblings(out)
	assert.ok(existsSync(out))
})

// The built output is what runs: any bare @namzu/* specifier tsc left in dist/main must be staged.
// Needs `pnpm build` first, so it is skipped on a tree that has not been built.
const builtMain = join(pkgRoot, 'dist/main')
test(
	'every @namzu/* specifier left in the built main process is a runtime dependency',
	{ skip: !existsSync(builtMain) && 'dist/main is not built' },
	() => {
		const found = new Set()
		for (const entry of readdirSync(builtMain, { recursive: true })) {
			if (!/\.js$/.test(entry) || /\.test\.js$/.test(entry)) continue
			const text = readFileSync(join(builtMain, entry), 'utf8')
			for (const m of text.matchAll(/(?:from\s*|import\s*\(\s*|require\(\s*|import\s*)['"](@namzu\/[^/'"]+)/g))
				found.add(m[1])
		}
		for (const name of found) {
			assert.ok(RUNTIME_DEPENDENCIES.includes(name), `${name} is in dist/main but not in RUNTIME_DEPENDENCIES`)
			// The sdk reaches the staged app as computer-use's peer dependency, which it loads at run time.
			assert.ok(desktop.dependencies[name], `${name} must be under dependencies`)
		}
	},
)
