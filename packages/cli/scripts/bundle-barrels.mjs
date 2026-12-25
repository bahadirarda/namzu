// Point each named import of an index file at the file that declares the name.
//
// esbuild decides which chunk a file goes in from who can reach it, and it reaches through every
// line of an index file, whatever the importer took from it. It decides what is kept from all the
// entries together. The two add up: one `import { x } from '@namzu/sdk'` makes the whole SDK
// reachable from the start, so whatever any command, or `sdk-peer`, uses from it lands in a file
// the start reads. With each name taken from where it is declared, a start reaches only what it
// imports.
//
// Only packages that declare `sideEffects` are treated so: they promise that a file nothing was
// taken from need not run. The files such a package lists as having effects stay imported.
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { parseSync } from 'oxc-parser'

const parsed = new Map()
const packages = new Map()
const orders = new Map()

function nameOf(node) {
	return node.type === 'Identifier' ? node.name : node.value
}

function parse(file, text = readFileSync(file, 'utf8')) {
	const lang = file.endsWith('.tsx') ? 'tsx' : file.endsWith('.ts') ? 'ts' : 'js'
	const { program, errors } = parseSync(file, text, { lang, sourceType: 'module' })
	if (errors.length > 0) throw new Error(`${file} does not parse: ${errors[0].message}`)
	return program.body
}

/** What a built module of a package exports, and from where. */
function moduleOf(file) {
	let found = parsed.get(file)
	if (found) return found
	found = { local: new Set(), from: new Map(), stars: [], sources: [] }
	parsed.set(file, found)
	const imported = new Map()
	const passedOn = []
	const at = (source) => {
		if (!source.value.startsWith('.')) return undefined
		return resolve(dirname(file), source.value)
	}
	for (const node of parse(file)) {
		const target = node.source ? at(node.source) : undefined
		if (target) found.sources.push(target)
		if (node.type === 'ImportDeclaration') {
			for (const s of node.specifiers)
				if (target && s.type === 'ImportSpecifier')
					imported.set(s.local.name, { file: target, name: nameOf(s.imported) })
		} else if (node.type === 'ExportAllDeclaration') {
			if (node.exported) found.local.add(nameOf(node.exported))
			else if (target) found.stars.push(target)
		} else if (node.type === 'ExportDefaultDeclaration') {
			found.local.add('default')
		} else if (node.type === 'ExportNamedDeclaration') {
			const declared = node.declaration
			if (declared?.id) found.local.add(declared.id.name)
			// A pattern such as `export const { a, b } = x` is left where it is imported from.
			for (const d of declared?.declarations ?? [])
				if (d.id.type === 'Identifier') found.local.add(d.id.name)
			for (const s of node.specifiers) {
				const exported = nameOf(s.exported)
				if (target) found.from.set(exported, { file: target, name: nameOf(s.local) })
				else if (node.source) found.local.add(exported)
				else passedOn.push([exported, nameOf(s.local)])
			}
		}
	}
	for (const [exported, local] of passedOn) {
		const source = imported.get(local)
		if (source) found.from.set(exported, source)
		else found.local.add(exported)
	}
	return found
}

/** The file that declares `name`, as `file` exports it, and the name it has there. */
function declaredAt(file, name, seen = new Set()) {
	const key = `${file}\0${name}`
	if (seen.has(key)) return undefined
	seen.add(key)
	const module = moduleOf(file)
	if (module.local.has(name)) return { file, name }
	const from = module.from.get(name)
	if (from) return declaredAt(from.file, from.name, seen)
	for (const star of module.stars) {
		const found = declaredAt(star, name, seen)
		if (found) return found
	}
	return undefined
}

/** The package `file` is in, when it declares `sideEffects`. */
function packageOf(file) {
	let dir = dirname(file)
	const visited = []
	while (!packages.has(dir)) {
		visited.push(dir)
		const manifest = join(dir, 'package.json')
		if (existsSync(manifest)) {
			const { name, sideEffects } = JSON.parse(readFileSync(manifest, 'utf8'))
			const declared = sideEffects === false || Array.isArray(sideEffects)
			const effects = Array.isArray(sideEffects) ? sideEffects : []
			if (effects.some((path) => path.includes('*')))
				throw new Error(`${name}: a pattern in sideEffects is not read by bundle-barrels.mjs.`)
			packages.set(
				dir,
				name?.startsWith('@namzu/') && declared
					? { dir, effects: new Set(effects.map((path) => resolve(dir, path))) }
					: null,
			)
			break
		}
		if (dirname(dir) === dir) {
			packages.set(dir, null)
			break
		}
		dir = dirname(dir)
	}
	const found = packages.get(dir)
	for (const path of visited) packages.set(path, found)
	return found
}

/** The files behind `file` in the order a runtime would run them. */
function runOrder(file, owner) {
	let order = orders.get(file)
	if (order) return order
	order = new Map()
	const seen = new Set()
	const visit = (path) => {
		if (seen.has(path) || !path.startsWith(owner.dir + sep)) return
		seen.add(path)
		for (const next of moduleOf(path).sources) visit(next)
		order.set(path, order.size)
	}
	visit(file)
	orders.set(file, order)
	return order
}

/**
 * The text of the module `path` with its named imports pointed at the declaring files, or
 * `undefined` when nothing changes. The line count stays, so the source map still fits.
 * `resolveImport` answers the file a specifier names, as the bundler resolves it.
 */
export async function directImports(path, text, resolveImport) {
	const edits = []
	for (const node of parse(path, text)) {
		const isImport = node.type === 'ImportDeclaration'
		if (!isImport && node.type !== 'ExportNamedDeclaration') continue
		if (!node.source || node.importKind === 'type' || node.exportKind === 'type') continue
		const specifier = node.source.value
		if (!specifier.startsWith('.') && !specifier.startsWith('@namzu/')) continue
		if (isImport && node.specifiers.some((s) => s.type !== 'ImportSpecifier')) continue
		const resolved = await resolveImport(specifier)
		if (!resolved) continue
		const target = realpathSync(resolved)
		const owner = packageOf(target)
		if (!owner) continue

		const moved = new Map()
		const kept = []
		for (const s of node.specifiers) {
			if (s.importKind === 'type' || s.exportKind === 'type') continue
			const wanted = nameOf(isImport ? s.imported : s.local)
			const as = nameOf(isImport ? s.local : s.exported)
			const found = declaredAt(target, wanted)
			if (!found || found.file === target) {
				kept.push(`${wanted} as ${as}`)
				continue
			}
			if (!moved.has(found.file)) moved.set(found.file, [])
			moved.get(found.file).push(`${found.name} as ${as}`)
		}
		if (moved.size === 0) continue

		const order = runOrder(target, owner)
		const files = new Set(moved.keys())
		for (const effect of owner.effects) if (order.has(effect)) files.add(effect)
		const keyword = isImport ? 'import' : 'export'
		const statements = [...files]
			.sort((a, b) => (order.get(a) ?? order.size) - (order.get(b) ?? order.size))
			.map((file) =>
				moved.has(file)
					? `${keyword}{${moved.get(file)}}from${JSON.stringify(file)};`
					: `import${JSON.stringify(file)};`,
			)
		if (kept.length > 0) statements.push(`${keyword}{${kept}}from${JSON.stringify(specifier)};`)
		const lines = text.slice(node.start, node.end).split('\n').length - 1
		edits.push({
			start: node.start,
			end: node.end,
			text: statements.join('') + '\n'.repeat(lines),
		})
	}
	if (edits.length === 0) return undefined
	let result = text
	for (const edit of edits.reverse())
		result = result.slice(0, edit.start) + edit.text + result.slice(edit.end)
	return result
}
