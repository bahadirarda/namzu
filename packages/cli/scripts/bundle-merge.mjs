// Join chunks that are always read together into one file.
//
// esbuild cuts a chunk for every different set of entries that reach a module, and nearly every
// `import()` in the program is such an entry. The start arrives as a couple of hundred files, and
// Node resolves, reads and links each one. Chunks that the same commands read are one file here:
// a command reads the same code as before, in fewer pieces.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, relative, resolve } from 'node:path'
import { build } from 'esbuild'
import { parseSync } from 'oxc-parser'
import { applyEdits } from './bundle-edits.mjs'

/** Where a joined file's hash goes, until `nameByContent` knows it. */
const UNNAMED = '00000000'
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const NO_MAP = '{"version":3,"sources":[],"names":[],"mappings":""}'

/** The outputs that reading `roots` reads, in the order they are met. */
function closure(outputs, roots) {
	const found = new Set()
	const read = (path) => {
		if (found.has(path)) return
		found.add(path)
		for (const { kind, external, path: next } of outputs[path].imports)
			if (kind === 'import-statement' && !external) read(next)
	}
	for (const root of roots) read(root)
	return found
}

/**
 * The most that joining may add to what one command reads, in bytes of code. A command reaches only
 * what it imports (bundle-barrels.mjs), a few megabytes, so most of this is still less than it read
 * when every one of them reached the whole SDK. Much less of it leaves the starts over their limits.
 */
const EXTRA_PER_COMMAND = 1_600_000

/**
 * Which chunks become one file. Only chunks the terminal app's start reads are joined here, and only
 * ones the same step of the start reads first. Within the last step, chunks the same commands read
 * go together, and after that any two whose joining adds little to what each command reads.
 * What `apart` reads is joined only with itself, so it never shares a file with anything else.
 *
 * The engine the desktop app runs starts with `engine`. What only it reads is joined by the same
 * rules, never with what the terminal app's start reads, so that start grows by nothing.
 */
export function startGroups(outputs, { before, apart, steps, engine, commands }) {
	const own = closure(outputs, apart)
	const taken = closure(outputs, before)
	// A command also reads what its own files `import()`: the part of a command that runs later.
	const shared = closure(outputs, [...before, ...steps.slice(0, -1).flat()])
	const later = commands.flatMap((command) =>
		[...closure(outputs, [command])]
			.filter((path) => !shared.has(path))
			.flatMap((path) => outputs[path].imports)
			.filter((i) => i.kind === 'dynamic-import' && !i.external)
			.map((i) => i.path),
	)
	const readers = [...new Set([...commands, ...later])].map((entry) => closure(outputs, [entry]))
	const engineReads = closure(outputs, engine)
	const earlier = []
	const last = new Map()
	const sort = (path) => {
		const key = [own, taken, engineReads, ...readers]
			.map((read) => (read.has(path) ? '1' : '0'))
			.join('')
		if (!last.has(key)) last.set(key, [])
		last.get(key).push(path)
	}
	for (const [step, roots] of steps.entries()) {
		const first = [...closure(outputs, roots)].filter((path) => !taken.has(path))
		for (const path of first) taken.add(path)
		// Every command reads what the earlier steps read before it does anything else.
		if (step < steps.length - 1)
			earlier.push(
				first.filter((path) => own.has(path)),
				first.filter((path) => !own.has(path)),
			)
		else for (const path of first) sort(path)
	}
	// The roots themselves are asked for with `import()`, and so by their own address.
	for (const path of engineReads) if (!taken.has(path) && !engine.includes(path)) sort(path)
	return [
		...earlier,
		...joinCheap(outputs, [...last.values()], readers, [own, taken], engineReads),
	].filter((files) => files.length > 1)
}

/**
 * Join the cheapest pair of groups, again and again, within what each command may read extra: first
 * the pairs that `first` reads both of, while there is room, then the rest. Every group is wholly
 * inside or wholly outside each of `never`, and no pair joins across one.
 */
function joinCheap(outputs, start, readers, never, first) {
	const groups = start.map((files) => ({
		files,
		bytes: files.reduce((sum, path) => sum + outputs[path].bytes, 0),
		first: first.has(files[0]),
		never: never.map((set) => set.has(files[0])).join(),
	}))
	const of = new Map(start.flatMap((files, i) => files.map((path) => [path, i])))
	const touched = (paths) => new Set([...paths].filter((path) => of.has(path)).map((path) => of.get(path)))
	// What each group needs, itself included, and what each command reads. Both grow with every join:
	// whoever needs one half needs from then on what the other half needs.
	const needs = start.map((files, i) => touched(closure(outputs, files)).add(i))
	const reads = readers.map((read) => touched(read))
	const extra = readers.map(() => 0)
	// Two files must not come to need each other: one of them would run before what it uses.
	const around = (from, to) => [...needs[from]].some((c) => c !== from && c !== to && needs[c].has(to))
	const left = new Set(groups.keys())
	for (;;) {
		const pairs = []
		for (const a of left)
			for (const b of left) {
				if (b <= a || groups[a].never !== groups[b].never) continue
				let cost = 0
				for (const seen of reads)
					if (seen.has(a) !== seen.has(b)) cost += groups[seen.has(a) ? b : a].bytes
				pairs.push([groups[a].first && groups[b].first ? 0 : 1, cost, a, b])
			}
		pairs.sort((x, y) => x[0] - y[0] || x[1] - y[1])
		const found = pairs.find(([, , a, b]) => {
			if (around(a, b) || around(b, a)) return false
			const both = new Set([...needs[a], ...needs[b]])
			const added = reads.map((seen) => {
				let bytes = 0
				if (seen.has(a) || seen.has(b))
					for (const i of both) if (!seen.has(i)) bytes += groups[i].bytes
				return bytes
			})
			if (added.some((bytes, i) => bytes > 0 && extra[i] + bytes > EXTRA_PER_COMMAND)) return false
			for (const [i, bytes] of added.entries()) extra[i] += bytes
			return true
		})
		if (!found) return [...left].map((i) => groups[i].files)
		const [, , a, b] = found
		const both = new Set([...needs[a], ...needs[b]])
		both.delete(b)
		for (const seen of [...needs, ...reads]) {
			if (!seen.has(a) && !seen.has(b)) continue
			for (const i of both) seen.add(i)
			seen.delete(b)
		}
		groups[a].files = [...groups[a].files, ...groups[b].files]
		groups[a].bytes += groups[b].bytes
		groups[a].first &&= groups[b].first
		left.delete(b)
	}
}

/** The files of the bundle that reading `files` reads, following static imports on disk. */
export function filesRead(files) {
	const found = new Set()
	const read = (file) => {
		if (found.has(file)) return
		found.add(file)
		const text = readFileSync(file, 'utf8')
		const { program } = parseSync(file, text, { lang: 'js', sourceType: 'module' })
		for (const node of program.body)
			if (node.source?.value.startsWith('.')) read(resolve(dirname(file), node.source.value))
	}
	for (const file of files) read(file)
	return found
}

export async function mergeChunks({ pkgDir, outDir, outputs, groups }) {
	const chunkDir = resolve(outDir, 'chunks')
	// Where each joined chunk goes, and each name it passes on under one no other chunk uses.
	const joined = new Map()
	for (const [index, files] of groups.entries()) {
		let count = 0
		for (const path of files) {
			joined.set(resolve(pkgDir, path), {
				index,
				to: resolve(chunkDir, `start-${index + 1}-${UNNAMED}.js`),
				names: new Map(outputs[path].exports.map((name) => [name, `${name}$${count++}`])),
			})
		}
	}
	const specifier = (from, to) => {
		const at = relative(dirname(from), to).replaceAll('\\', '/')
		return at.startsWith('.') ? at : `./${at}`
	}

	// Point every import of a joined chunk, from outside its file, at that file.
	for (const path of Object.keys(outputs)) {
		if (!path.endsWith('.js')) continue
		const file = resolve(pkgDir, path)
		if (!outputs[path].imports.some((i) => !i.external && i.kind === 'import-statement')) continue
		const text = readFileSync(file, 'utf8')
		const { program, errors } = parseSync(file, text, { lang: 'js', sourceType: 'module' })
		if (errors.length > 0) throw new Error(`${path} does not parse: ${errors[0].message}`)
		const edits = []
		for (const node of program.body) {
			if (node.type !== 'ImportDeclaration' && node.type !== 'ExportNamedDeclaration') continue
			if (!node.source?.value.startsWith('.')) continue
			const target = joined.get(resolve(dirname(file), node.source.value))
			if (!target || target.index === joined.get(file)?.index) continue
			const isImport = node.type === 'ImportDeclaration'
			// A whole namespace keeps the old address, which still passes on the same names.
			if (isImport && node.specifiers.some((s) => s.type !== 'ImportSpecifier')) continue
			for (const s of node.specifiers) {
				const wanted = isImport ? s.imported : s.local
				const as = isImport ? s.local : s.exported
				const alias = target.names.get(wanted.name)
				if (alias === undefined)
					throw new Error(`${path} imports ${wanted.name}, which ${node.source.value} lacks.`)
				const renamed = as.start === wanted.start ? `${alias} as ${as.name}` : alias
				edits.push({ start: wanted.start, end: wanted.end, text: renamed })
			}
			edits.push({
				start: node.source.start,
				end: node.source.end,
				text: JSON.stringify(specifier(file, target.to)),
			})
		}
		if (edits.length === 0) continue
		const edited = applyEdits(text, JSON.parse(readFileSync(`${file}.map`, 'utf8')), edits)
		writeFileSync(file, edited.text)
		writeFileSync(`${file}.map`, JSON.stringify(edited.map))
	}

	for (const [index, files] of groups.entries()) {
		const members = new Set(files.map((path) => resolve(pkgDir, path)))
		const entry = [...members]
			.map((file) => {
				const from = JSON.stringify(specifier(resolve(chunkDir, 'entry'), file))
				const names = [...joined.get(file).names].map(([name, alias]) => `${name} as ${alias}`)
				return `import ${from};${names.length > 0 ? `export{${names}}from ${from};` : ''}`
			})
			.join('\n')
		const result = await build({
			stdin: { contents: entry, resolveDir: chunkDir, sourcefile: 'entry.js' },
			outfile: resolve(chunkDir, `start-${index + 1}-${UNNAMED}.js`),
			bundle: true,
			format: 'esm',
			platform: 'node',
			target: 'node22',
			sourcemap: true,
			sourcesContent: false,
			logLevel: 'warning',
			write: false,
			absWorkingDir: pkgDir,
			treeShaking: false,
			minifyWhitespace: true,
			minifySyntax: true,
			lineLimit: 200,
			plugins: [
				{
					name: 'one-file',
					setup(b) {
						b.onResolve({ filter: /./ }, ({ path, kind, resolveDir }) => {
							if (!path.startsWith('.')) return { path, external: true }
							const file = resolve(resolveDir, path)
							if (kind === 'import-statement' && members.has(file)) return undefined
							// Everything else keeps its own file, at the same address from the same folder.
							return { path: specifier(resolve(chunkDir, basename(file)), file), external: true }
						})
					},
				},
			],
		})
		for (const file of result.outputFiles) writeFileSync(file.path, file.contents)
	}

	// The old addresses, which `import()` still asks for, pass on what is now in the joined file.
	for (const [file, { to, names }] of joined) {
		const at = JSON.stringify(specifier(file, to))
		const list = [...names].map(([name, alias]) => `${alias} as ${name}`)
		writeFileSync(file, list.length > 0 ? `export{${list}}from${at};\n` : `import${at};\n`)
		writeFileSync(`${file}.map`, NO_MAP)
	}
}

/**
 * Give every chunk a name that follows from what it holds and what it imports, as esbuild's names
 * did before the files were edited. An update keeps the old files beside the new ones for the
 * windows still open (`carryChunks`), so two files of one name must be the same file.
 *
 * The new hash is as long as the old one, so no source map column moves.
 */
export function nameByContent(outDir) {
	const chunkDir = resolve(outDir, 'chunks')
	const names = readdirSync(chunkDir).filter((name) => /-[A-Z0-9]{8}\.js$/.test(name))
	const known = new Set(names)
	const reference = /[\w.]+(?:-[\w.]+)*-[A-Z0-9]{8}\.js/g
	const texts = new Map(names.map((name) => [name, readFileSync(resolve(chunkDir, name), 'utf8')]))
	const imports = new Map(
		names.map((name) => [
			name,
			[...new Set(texts.get(name).match(reference))].filter((n) => n !== name && known.has(n)),
		]),
	)
	const renamed = new Map()
	const swap = (text) => text.replace(reference, (name) => renamed.get(name) ?? name)
	// Chunks that import each other, however far round, are named together (Tarjan).
	const order = new Map()
	const low = new Map()
	const open = []
	const visit = (name) => {
		order.set(name, order.size)
		low.set(name, order.get(name))
		open.push(name)
		for (const next of imports.get(name)) {
			if (!order.has(next)) visit(next)
			if (open.includes(next)) low.set(name, Math.min(low.get(name), low.get(next)))
		}
		if (low.get(name) !== order.get(name)) return
		const together = open.splice(open.indexOf(name)).sort()
		// Their own old names are left out; what they import from elsewhere is already renamed.
		const own = new Set(together)
		const whole = createHash('sha256')
		for (const member of together)
			whole.update(
				texts.get(member).replace(reference, (n) => (own.has(n) ? '' : (renamed.get(n) ?? n))),
			)
		const shared = whole.digest()
		for (const member of together) {
			const digest = createHash('sha256').update(shared).update(texts.get(member)).digest()
			const hash = [...digest.subarray(0, 8)].map((byte) => BASE32[byte & 31]).join('')
			renamed.set(member, member.replace(/[A-Z0-9]{8}\.js$/, `${hash}.js`))
		}
	}
	for (const name of names) if (!order.has(name)) visit(name)

	for (const name of names) {
		const from = resolve(chunkDir, name)
		const to = resolve(chunkDir, renamed.get(name))
		writeFileSync(from, swap(texts.get(name)))
		renameSync(from, to)
		renameSync(`${from}.map`, `${to}.map`)
	}
	// The entries beside the folder keep their names and import by the new ones.
	for (const name of readdirSync(outDir).filter((name) => name.endsWith('.js'))) {
		const file = resolve(outDir, name)
		const text = readFileSync(file, 'utf8')
		if (swap(text) !== text) writeFileSync(file, swap(text))
	}
	return (path) => path.replace(basename(path), renamed.get(basename(path)) ?? basename(path))
}
