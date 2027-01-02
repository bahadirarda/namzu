#!/usr/bin/env node
// Bundle the CLI into a code-split ES module tree under dist/.
//
// `tsc --build` emits only the declarations (tsconfig: emitDeclarationOnly). This script
// writes every runtime file: `dist/bin.js` (the published bin), `dist/index.js` (the package
// export), and the shared chunks. Static imports are merged;
// every `import()` stays its own chunk, so the lazy command graph still loads lazily.
//
// What stays external (optional, native, or found by name or path at run time) is listed in
// scripts/externals.mjs, which the Desktop installer's staging also reads.
import {
	copyFileSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { directImports } from './bundle-barrels.mjs'
import { filesRead, mergeChunks, nameByContent, startGroups } from './bundle-merge.mjs'
import { applyEdits, asciiRegexEdits } from './bundle-edits.mjs'
import { originalModulePath, productionDefine } from './bundle-options.mjs'
import { zodInEnglishOnly } from './bundle-zod.mjs'
import { external } from './externals.mjs'

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = join(pkgDir, 'src')
const outDir = join(pkgDir, 'dist')
const ROOT_TOKEN = '__NAMZU_DIST_ROOT__'

const entries = {
	bin: join(srcDir, 'bin.ts'),
	index: join(srcDir, 'index.ts'),
	// The SDK this bundle carries, as a module the optional packages are pointed at (sdk-peer-hook.ts).
	'sdk-peer': join(srcDir, 'sdk-peer.ts'),
	// The process that parses for the code index. It is forked by path, so it is an
	// entry of its own rather than a chunk.
	'analysis-host': join(srcDir, 'integrations/analysis/host-entry.ts'),
	// The process that holds a kept conversation's terminal. It is started by path (keep/launch.ts).
	'keep-holder': join(srcDir, 'keep/holder-entry.ts'),
}

/**
 * `import.meta.url` in this package's own sources names the file's place in the old one-file-per-
 * module layout (`../package.json`, `../../skills/`, `bin.js` next to it). A merged chunk sits
 * somewhere else, so each use is rewritten to that original path under the dist root, which is
 * located at run time from the file the code actually landed in.
 *
 * In these sources and in the other Namzu packages, a name imported through an index file is taken
 * from the file that declares it: see bundle-barrels.mjs.
 */
const sources = {
	name: 'sources',
	setup(b) {
		// The SDK reads its own package.json for VERSION; next to a chunk that is this package's.
		b.onLoad({ filter: /sdk[\\/]dist[\\/]version\.js$/ }, (args) => {
			const manifest = JSON.parse(readFileSync(join(dirname(args.path), '..', 'package.json'), 'utf8'))
			return {
				contents: `export const VERSION = ${JSON.stringify(manifest.version)}\n`,
				loader: 'js',
			}
		})
		b.onLoad({ filter: /\.(tsx?|js)$/ }, async (args) => {
			const own = args.path.startsWith(srcDir + sep) && !args.path.endsWith('.test.ts')
			// Other people's modules are left as they are.
			if (!own && args.path.includes(`${sep}node_modules${sep}`)) return undefined
			const text = readFileSync(args.path, 'utf8')
			let contents = await directImports(args.path, text, async (specifier) => {
				const found = await b.resolve(specifier, {
					kind: 'import-statement',
					resolveDir: dirname(args.path),
				})
				return found.errors.length > 0 || found.external ? undefined : found.path
			})
			if (own && text.includes('import.meta.url')) {
				const original = originalModulePath(srcDir, args.path)
				contents = (contents ?? text).replaceAll(
					'import.meta.url',
					`(${ROOT_TOKEN} + ${JSON.stringify(original)})`,
				)
			}
			if (contents === undefined) return undefined
			const loader = args.path.endsWith('x') ? 'tsx' : args.path.endsWith('ts') ? 'ts' : 'js'
			return { contents, loader }
		})
	},
}

/**
 * The characters `src/display-width.ts` knows to be one column wide, as the inside of a character
 * class. The list is TypeScript and Node 22 does not read that, so it is built on the way in.
 */
async function oneColumnClass() {
	const { outputFiles } = await build({
		stdin: {
			contents: "export { ONE_COLUMN_RANGES } from './src/display-width.ts'",
			resolveDir: pkgDir,
		},
		bundle: true,
		write: false,
		format: 'esm',
		platform: 'node',
		logLevel: 'warning',
	})
	const code = Buffer.from(outputFiles[0].contents).toString('base64')
	const { ONE_COLUMN_RANGES } = await import(`data:text/javascript;base64,${code}`)
	const escape = (point) => {
		if (point > 0xffff) throw new Error('A one-column range beyond U+FFFF needs another escape.')
		return `\\u${point.toString(16).padStart(4, '0')}`
	}
	return ONE_COLUMN_RANGES.map(([from, to]) => `${escape(from)}-${escape(to)}`).join('')
}

/**
 * Changes to third-party modules that the start pays for. Each replaces one exact text; a new
 * version of the package that no longer has it stops the build, so a change cannot go missing
 * without anyone seeing it.
 */
const thirdPartyEdits = [
	{
		// On top of patches/string-width@8.2.1.patch, which builds the emoji tables on first use and
		// skips them for ASCII. The box lines, dots and arrows of the first screen are not ASCII, so
		// the tables were still built before it. An ambiguous character is one column only while
		// `ambiguousIsNarrow` says so; without it only ASCII is known.
		what: 'string-width: the width of plain one-column text is its length',
		file: /[\\/]string-width[\\/]index\.js$/,
		from: String.raw`if (/^[\u0020-\u007E]*$/.test(string)) {`,
		to: `if ((ambiguousIsNarrow ? /^[${await oneColumnClass()}]*$/ : /^[\\u0020-\\u007E]*$/).test(string)) {`,
	},
	{
		// The layout engine carries its WebAssembly as a base64 text and reads it with `fetch()` of a
		// `data:` address, which loads Node's whole HTTP client for bytes already here: 25 ms in a
		// process that has no other use for it, 2 to 3 ms in a start that loads it later anyway.
		what: 'yoga-layout: decode the embedded WebAssembly without fetch()',
		file: /[\\/]yoga-layout[\\/]dist[\\/]binaries[\\/]yoga-wasm-base64-esm\.js$/,
		from: `function ya(){return w||"function"!=typeof fetch?Promise.resolve().then(function(){return wa()}):fetch(H,{credentials:"same-origin"}).then(function(a){if(!a.ok)throw"failed to load wasm binary file at '"+H+"'";return a.arrayBuffer()}).catch(function(){return wa()})}`,
		to: `function ya(){return Promise.resolve().then(function(){return w?wa():Buffer.from(H.slice(H.indexOf(",")+1),"base64")})}`,
	},
]

const thirdParty = {
	name: 'third-party-edits',
	setup(b) {
		const applied = new Set()
		for (const edit of thirdPartyEdits) {
			b.onLoad({ filter: edit.file }, (args) => {
				const parts = readFileSync(args.path, 'utf8').split(edit.from)
				if (parts.length !== 2)
					throw new Error(
						`${edit.what}: the text to replace is in ${args.path} ${parts.length - 1} times, not once.`,
					)
				applied.add(edit)
				return { contents: parts.join(edit.to), loader: 'js' }
			})
		}
		b.onEnd(() => ({
			errors: thirdPartyEdits
				.filter((edit) => !applied.has(edit))
				.map((edit) => ({ text: `${edit.what}: no module matched ${edit.file}.` })),
		}))
	},
}

/**
 * The JavaScript parser the SDK reads a plugin's hook module with: 150 KB that only a plugin with
 * such a module has a use for, in a call that cannot wait for an `import()`. It is shipped as its own
 * file, with its licence, and required when the first module is read.
 */
const parserOnFirstUse = {
	name: 'parser-on-first-use',
	setup(b) {
		let replaced = false
		b.onResolve({ filter: /^acorn$/ }, (args) => {
			if (!/sdk[\\/]dist[\\/]plugin[\\/]hook-module[\\/]scan\.js$/.test(args.importer))
				return undefined
			const from = createRequire(args.importer).resolve('acorn')
			mkdirSync(join(outDir, 'vendor'), { recursive: true })
			copyFileSync(from, join(outDir, 'vendor', 'acorn.cjs'))
			copyFileSync(join(dirname(from), '..', 'LICENSE'), join(outDir, 'vendor', 'acorn.LICENSE'))
			replaced = true
			return { path: 'acorn', namespace: 'on-first-use' }
		})
		b.onLoad({ filter: /^acorn$/, namespace: 'on-first-use' }, () => ({
			contents: [
				"import { createRequire } from 'node:module'",
				'let parser',
				'export function parse(text, options) {',
				`	parser ??= createRequire(${ROOT_TOKEN})('./vendor/acorn.cjs')`,
				'	return parser.parse(text, options)',
				'}',
			].join('\n'),
			loader: 'js',
		}))
		b.onEnd(() => ({
			errors: replaced ? [] : [{ text: 'The SDK no longer imports acorn where it was.' }],
		}))
	},
}

function* walk(dir) {
	for (const name of readdirSync(dir)) {
		const path = join(dir, name)
		if (statSync(path).isDirectory()) yield* walk(path)
		else yield path
	}
}

// Previous bundle output only: declarations (.d.ts, .d.ts.map) are tsc's and stay.
for (const path of [...walk(outDir)]) {
	if (/\.js(\.map)?$/.test(path) && !/\.d\.ts/.test(path)) rmSync(path)
}

const result = await build({
	entryPoints: entries,
	outdir: outDir,
	bundle: true,
	splitting: true,
	format: 'esm',
	platform: 'node',
	target: 'node22',
	sourcemap: true,
	sourcesContent: false,
	keepNames: true,
	external,
	chunkNames: 'chunks/[name]-[hash]',
	logLevel: 'warning',
	metafile: true,
	absWorkingDir: pkgDir,
	banner: {
		js: "import { createRequire as __namzuCreateRequire } from 'node:module';\nconst require = __namzuCreateRequire(import.meta.url);",
	},
	plugins: [thirdParty, sources, parserOnFirstUse, zodInEnglishOnly()],
	jsx: 'automatic',
	define: productionDefine,
	tsconfig: join(pkgDir, 'tsconfig.json'),
	treeShaking: true,
	// Every start reads and compiles this text, so it carries no indentation and no spare syntax.
	// Names stay, for the stack of a crash report, and so do licence comments. Lines are ended after
	// a while: Node prints the whole source line of an error nobody caught.
	minifyWhitespace: true,
	minifySyntax: true,
	lineLimit: 200,
})

// Resolve each file's dist root now that its place is known, and take the last characters beyond
// ASCII out of its code.
let rewritten = 0
for (const path of Object.keys(result.metafile.outputs)) {
	if (!path.endsWith('.js')) continue
	const file = resolve(pkgDir, path)
	const text = readFileSync(file, 'utf8')
	const depth = relative(outDir, dirname(file)).split(sep).filter(Boolean).length
	const rel = depth === 0 ? './' : '../'.repeat(depth)
	const roots = [...text.matchAll(new RegExp(ROOT_TOKEN, 'g'))].map(({ index }) => ({
		start: index,
		end: index + ROOT_TOKEN.length,
		text: `new URL(${JSON.stringify(rel)},import.meta.url).href`,
	}))
	const edits = [...roots, ...asciiRegexEdits(path, text)]
	if (edits.length === 0) continue
	const edited = applyEdits(text, JSON.parse(readFileSync(`${file}.map`, 'utf8')), edits)
	writeFileSync(file, edited.text)
	writeFileSync(`${file}.map`, JSON.stringify(edited.map))
	if (roots.length > 0) rewritten++
}

// What the interactive start reads before it draws: these modules and everything they import
// statically. Facts about that text are held here, because no clock would notice them go: it fits
// in one byte a character (Node keeps a file at two bytes a character for a single one above
// U+00FF), it does not grow without anyone deciding so, and it holds none of what is loaded on
// first use.
const START_MODULES = [
	'src/bin.ts',
	'src/bin-main.ts',
	'src/cli-runtime.ts',
	'src/config/session-options.ts',
	'src/tui/index.tsx',
]
const START_MAX_BYTES = 11_950_000
// The same start, counted in files once the chunks read together are joined.
const START_MAX_FILES = 50
// What the engine the desktop app runs (`acp --desktop`) reads before the app can use it, held the
// same way. A virus scanner looks at every file the first time it is opened, one after another, so
// the number counts here as much as the size.
const ENGINE_MODULES = [
	'src/bin.ts',
	'src/bin-main.ts',
	'src/cli-runtime.ts',
	'src/config/session-options.ts',
	'src/commands/acp.ts',
	'src/integrations/dev-servers/leftovers.ts',
	// Read as the first conversation is opened.
	'src/commands/desktop-host-schedule-tool.ts',
	'src/tui/schedule/source-deliveries.ts',
	// The one engine that runs the schedules.
	'src/commands/desktop-scheduler.ts',
]
const ENGINE_MAX_BYTES = 11_550_000
const ENGINE_MAX_FILES = 50
// Bundled code that neither start has a use for: the library each is in, and who loads it.
const NOT_BUNDLED_IN_START = [
	[/node_modules\/undici\//, 'undici is loaded by the first socket or proxy that needs it'],
	[/node_modules\/acorn\//, 'the hook module parser is required by the first module it reads'],
	[
		/sdk\/dist\/tools\/builtins\/computer-use\.js$/,
		'the computer_use tool is loaded when a session builds it (integrations/computer-use/tool.ts)',
	],
	[/node_modules\/@modelcontextprotocol\/client\//, 'the MCP OAuth library is loaded by a saved sign-in'],
	// Zen's model list and catalogue are read at start; its client is a driver like the others.
	[
		/\/providers\/(?!zen\/dist\/(?:models\.js|catalogue\/))[^/]+\/dist\//,
		'a provider driver is loaded when its provider is used',
	],
]
// The same for imports the bundle leaves to Node.
const NOT_IMPORTED_BY_START = new Map([
	['@namzu/computer-use', 'the computer use package is loaded on first use'],
	['node:http', 'importing it loads the HTTP client: use `require`, or `nodeHttp()` in the SDK'],
	['http', 'importing it loads the HTTP client: use `require`, or `nodeHttp()` in the SDK'],
])
const startBytes = checkStart(result.metafile.outputs, 'The interactive start', START_MODULES, START_MAX_BYTES)
const engineBytes = checkStart(result.metafile.outputs, 'The desktop engine', ENGINE_MODULES, ENGINE_MAX_BYTES)

// Then the many chunks of both starts are joined into fewer files.
const outputOf = (module) => {
	const found = Object.keys(result.metafile.outputs).find(
		(path) => result.metafile.outputs[path].entryPoint === module,
	)
	if (found === undefined) throw new Error(`${module} is not loaded on its own any more.`)
	return found
}
// The crash report is what tells of a start that failed, so it must not be read from a file that
// also holds what can fail: its files are joined only with each other.
const crashReport = outputOf('src/crash-report.ts')
checkCrashReport(result.metafile.outputs, crashReport)
const groups = startGroups(result.metafile.outputs, {
	before: [outputOf('src/bin.ts')],
	apart: [crashReport],
	steps: [
		[outputOf('src/bin-main.ts')],
		[outputOf('src/cli-runtime.ts')],
		[outputOf('src/config/session-options.ts')],
		[outputOf('src/tui/index.tsx')],
	],
	engine: ENGINE_MODULES.map(outputOf),
	commands: Object.entries(result.metafile.outputs)
		.filter(([, output]) =>
			/^src\/(commands|schedule\/commands|integrations\/auto-update)\//.test(output.entryPoint ?? ''),
		)
		.map(([path]) => path),
})
await mergeChunks({ pkgDir, outDir, outputs: result.metafile.outputs, groups })
const renamed = nameByContent(outDir)
const startFiles = checkFiles('The interactive start', ['src/bin.ts', ...START_MODULES], START_MAX_FILES)
const engineFiles = checkFiles('The desktop engine', ENGINE_MODULES, ENGINE_MAX_FILES)

function checkFiles(who, modules, most) {
	const { size } = filesRead(modules.map((module) => renamed(resolve(pkgDir, outputOf(module)))))
	if (size > most)
		throw new Error(
			`${who} reads ${size} files; the limit is ${most}. Node resolves and links each one: see startGroups in bundle-merge.mjs, or raise the limit on purpose.`,
		)
	return size
}

function checkCrashReport(outputs, root) {
	const files = new Set([root])
	for (const path of files) {
		const screen = Object.keys(outputs[path].inputs).find((input) =>
			/node_modules\/(ink|react|react-reconciler|yoga-layout)\//.test(input),
		)
		if (screen)
			throw new Error(`The crash report reads ${screen}, so a screen that fails to load takes it along.`)
		for (const { kind, external: outside, path: next } of outputs[path].imports)
			if (kind === 'import-statement' && !outside) files.add(next)
	}
}

function checkStart(outputs, who, modules, most) {
	const files = new Set()
	const read = (path) => {
		if (files.has(path)) return
		files.add(path)
		for (const { kind, external: outside, path: next } of outputs[path].imports) {
			if (kind !== 'import-statement') continue
			if (!outside) read(next)
			else if (NOT_IMPORTED_BY_START.has(next))
				throw new Error(
					`${who} imports ${next} through ${Object.keys(outputs[path].inputs).join(', ')}: ${NOT_IMPORTED_BY_START.get(next)}.`,
				)
		}
	}
	for (const module of modules) {
		const path = Object.keys(outputs).find((p) => outputs[p].entryPoint === module)
		if (path === undefined)
			throw new Error(`${module} is not loaded on its own any more; correct the list it is in.`)
		read(path)
	}
	let bytes = 0
	const from = new Map()
	for (const path of files) {
		const text = readFileSync(resolve(pkgDir, path))
		bytes += text.length
		const wide = /.{0,40}[^\x00-\xff].{0,40}/.exec(text.toString('utf8'))
		if (wide)
			throw new Error(
				`${path} is read at a start and has a character above U+00FF, so Node keeps all of it at two bytes a character: ${wide[0]}`,
			)
		for (const [input, { bytesInOutput }] of Object.entries(outputs[path].inputs)) {
			const name = /.*(?:node_modules|\.\.)\/((?:@[^/]+\/)?[^/]+)/.exec(input)?.[1] ?? 'this package'
			from.set(name, (from.get(name) ?? 0) + bytesInOutput)
			const unwanted = bytesInOutput > 0 && NOT_BUNDLED_IN_START.find(([at]) => at.test(input))
			if (unwanted) throw new Error(`${who} reads ${input}: ${unwanted[1]}.`)
		}
	}
	if (bytes > most) {
		const largest = [...from].sort(([, a], [, b]) => b - a).slice(0, 12)
		throw new Error(
			`${who} reads ${bytes} bytes of code; the limit is ${most}. Load what it does not need at once on first use, or raise the limit on purpose. Largest parts: ${largest.map(([name, size]) => `${name} ${size}`).join(', ')}.`,
		)
	}
	return bytes
}

// The document helpers the `document` skill runs by path (`node dist/office/word.mjs ...`): three
// self-contained files, one per format, so a machine with no extra installs can make a Word,
// spreadsheet or slide file with the Node the engine already runs on. Their libraries are bundled
// in; nothing here is resolved from node_modules at run time.
const officeResult = await build({
	entryPoints: {
		word: join(srcDir, 'office/entry-word.ts'),
		sheet: join(srcDir, 'office/entry-sheet.ts'),
		slides: join(srcDir, 'office/entry-slides.ts'),
	},
	outdir: join(outDir, 'office'),
	outExtension: { '.js': '.mjs' },
	bundle: true,
	format: 'esm',
	platform: 'node',
	target: 'node22',
	minify: true,
	metafile: true,
	logLevel: 'warning',
	absWorkingDir: pkgDir,
	banner: {
		js: "import { createRequire as __namzuCreateRequire } from 'node:module';\nconst require = __namzuCreateRequire(import.meta.url);",
	},
	tsconfig: join(pkgDir, 'tsconfig.json'),
})
// The helpers carry other people's code inside them, so their licence texts travel with them.
{
	const packages = new Map()
	for (const input of Object.keys(officeResult.metafile.inputs)) {
		const at = input.lastIndexOf('node_modules/')
		if (at < 0) continue
		const rest = input.slice(at + 'node_modules/'.length).split('/')
		const name = rest[0]?.startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]
		if (!name || packages.has(name)) continue
		packages.set(name, join(pkgDir, input.slice(0, at), 'node_modules', name))
	}
	let notices = 'Third-party code bundled into the document helpers (word.mjs, sheet.mjs, slides.mjs).\n'
	for (const [name, dir] of [...packages].sort(([a], [b]) => a.localeCompare(b))) {
		let info = {}
		try {
			info = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
		} catch {}
		const licenseFile = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f))
		const text = licenseFile ? readFileSync(join(dir, licenseFile), 'utf8').trim() : ''
		notices += `\n----\n${name}@${info.version ?? '?'} (${typeof info.license === 'string' ? info.license : 'see package'})\n${text}\n`
	}
	writeFileSync(join(outDir, 'office', 'THIRD-PARTY-NOTICES.txt'), notices)
}
mkdirSync(outDir, { recursive: true })
const files = Object.keys(result.metafile.outputs).filter((p) => p.endsWith('.js')).length
process.stdout.write(
	`bundled ${files} files (${rewritten} resolve their dist root; the start reads ${startBytes} bytes in ${startFiles} files, the desktop engine ${engineBytes} in ${engineFiles})\n`,
)
