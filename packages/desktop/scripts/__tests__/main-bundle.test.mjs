// The main process as it is built: a few files that hold every module once and reach nothing that is
// not beside them. Read from the build output, so it is skipped on a tree that has not been built.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkVfs, folderVfs } from '../check-packed.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const desktop = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const entry = join(root, desktop.main)
const folder = dirname(entry)
const options = { skip: !existsSync(folder) && 'the app is not built' }
const names = () => readdirSync(folder).filter((name) => /\.m?js$/.test(name))
const read = (name) => readFileSync(join(folder, name), 'utf8')
const modules = (name) => [...read(name).matchAll(/^\/\/#region (.+)$/gm)].map((m) => m[1])
const staticImports = (name) =>
	[...read(name).matchAll(/^(?:import|export)\b[^'"\n]*?(?:from )?["']([^"'\n]+)["'];$/gm)].map((m) => m[1])

test('the app starts from a few files, and none of them needs a package', options, () => {
	assert.equal(basename(folder), 'main-app')
	assert.ok(names().length <= 20, `${names().length} files`)
	for (const name of names())
		for (const spec of staticImports(name))
			assert.ok(
				spec === 'electron' || spec.startsWith('node:') || builtinModules.includes(spec) || (spec.startsWith('./') && existsSync(join(folder, spec))),
				`${name} imports ${spec}`,
			)
	const result = checkVfs(folderVfs(join(root, 'dist')), { entries: () => names().map((name) => `/main-app/${name}`) })
	assert.deepEqual(result.failing, [])
})

test('the app is loaded only after the entry has turned on what it keeps of compiled code', options, () => {
	const text = read(basename(entry))
	const turnedOn = text.indexOf('keepCompiledCode({')
	assert.ok(turnedOn !== -1 && text.indexOf('import("./index.js")') > turnedOn)
	assert.deepEqual(staticImports(basename(entry)).filter((spec) => spec === './index.js'), [])
	// A file that waited for the entry, which waits for the app, would never be done.
	for (const name of names()) assert.ok(!staticImports(name).includes(`./${basename(entry)}`), `${name} imports the entry`)
})

test('no module is in two of the files, where it would keep two states', options, () => {
	const seen = new Map()
	for (const name of names())
		for (const module of modules(name).filter((path) => !path.includes('rolldown/runtime'))) {
			assert.equal(seen.get(module), undefined, `${module} is in ${seen.get(module)} and ${name}`)
			seen.set(module, name)
		}
	assert.ok(seen.has('src/main/index.ts') && seen.has('src/main/operator.ts'), 'the marks of the modules are there')
})

test('the files they name beside themselves are there', options, () => {
	const text = names().map(read).join('\n')
	const preloads = new Set([...text.matchAll(/["']\.\.\/([\w-]*preload\.cjs)["']/g)].map((m) => m[1]))
	const sources = readdirSync(join(root, 'src')).filter((name) => name.endsWith('preload.cts'))
	assert.deepEqual([...preloads].sort(), sources.map((name) => name.replace('.cts', '.cjs')).sort())
	for (const name of preloads) assert.ok(existsSync(join(folder, '..', name)), name)
	assert.ok(existsSync(join(folder, 'local-listening-worker.mjs')))
	// The Mac helper is told from another build by its source, so the bytes are the package's own.
	for (const name of ['main.swift', 'ComputerUse.icns'])
		assert.deepEqual(readFileSync(join(folder, 'helper-macos', name)), readFileSync(join(root, '../computer-use/helper-macos', name)))
	assert.doesNotMatch(text, /\.\.\/helper-macos/)
})

test('every package drawn into them is named in the notices, with its version', options, () => {
	const notices = readFileSync(join(root, 'THIRD-PARTY-NOTICES.txt'), 'utf8')
	const packages = new Set()
	for (const name of names()) {
		const map = JSON.parse(readFileSync(join(folder, `${name}.map`), 'utf8'))
		for (const source of map.sources) {
			const found = /^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(source)
			if (found) packages.add(join(folder, found[1]))
		}
	}
	assert.ok(packages.size > 0)
	for (const dir of packages) {
		const { name, version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
		assert.match(notices, new RegExp(`(?:^|[\\s,])${name}[@ ]${version.replaceAll('.', '\\.')}\\b`, 'im'), `${name} ${version}`)
	}
})
