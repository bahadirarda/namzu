import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { type Plugin, build } from 'esbuild'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * The bundle carries zod's error texts in English and in no other language
 * (scripts/bundle-zod.mjs), says the same about a wrong input as zod does unbundled, and stops the
 * build when zod no longer keeps its languages where the plugin looks.
 */
const here = dirname(fileURLToPath(import.meta.url))
const { zodInEnglishOnly } = (await import(
	pathToFileURL(join(here, '../scripts/bundle-zod.mjs')).href
)) as { zodInEnglishOnly: () => Plugin }

// zod is the SDK's dependency, so it is resolved from where the SDK is.
const sdkDir = realpathSync(join(here, '../node_modules/@namzu/sdk'))

const PROGRAM = `
import { z } from 'zod'
const schema = z.object({
	name: z.string().min(3).max(5),
	count: z.number().int().positive(),
	mail: z.email(),
	kind: z.enum(['a', 'b']),
	either: z.union([z.string(), z.number()]),
	list: z.array(z.boolean()).nonempty(),
	one: z.discriminatedUnion('type', [z.object({ type: z.literal('x') })]),
	at: z.iso.date(),
}).strict()
const wrong = [
	undefined,
	5,
	{},
	{ name: 'a', count: -1.5, mail: 'no', kind: 'c', either: true, list: [], one: { type: 'y' }, at: 'then', more: 1 },
	{ name: 'toolongname', count: 'x', list: [1] },
]
export const said = wrong.map((input) => {
	const result = schema.safeParse(input)
	return result.success ? 'accepted' : result.error.message
})
export const languages = Object.keys(z.locales)
`

interface Said {
	readonly said: string[]
	readonly languages: string[]
}

describe('zod in the bundle', () => {
	it('says a wrong input in the same words, with English as the only language', async () => {
		const result = await build({
			stdin: { contents: PROGRAM, resolveDir: sdkDir },
			bundle: true,
			write: false,
			format: 'esm',
			platform: 'node',
			logLevel: 'silent',
			plugins: [zodInEnglishOnly()],
			metafile: true,
		})
		const code = Buffer.from(result.outputFiles[0]?.contents ?? []).toString('base64')
		const bundled = (await import(`data:text/javascript;base64,${code}`)) as Said
		const { z } = createRequire(join(sdkDir, 'package.json'))('zod') as { z: unknown }
		const plain = PROGRAM.replace("import { z } from 'zod'", '').replaceAll(
			'export const ',
			'const ',
		)
		const unbundled = new Function('z', `${plain}\nreturn { said, languages }`)(z) as Said

		expect(unbundled.said).not.toContain('accepted')
		expect(bundled.said).toEqual(unbundled.said)
		expect(unbundled.languages.length).toBeGreaterThan(40)
		expect(bundled.languages).toEqual(['en'])
		const languageFiles = Object.keys(result.metafile.inputs).filter((path) =>
			/node_modules\/zod\/.*locales\//.test(path),
		)
		expect(languageFiles.map((path) => path.replace(/.*node_modules\/zod\//, '')).sort()).toEqual([
			'v4/locales/en.js',
			'v4/locales/index.js',
		])
	})
})

describe('a zod that moved its language files', () => {
	let dir = ''
	beforeAll(() => {
		dir = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-zod-')))
	})
	afterAll(() => rmSync(dir, { recursive: true, force: true }))

	/** Bundle an entry that imports a made-up zod with these files. */
	async function bundle(name: string, files: Record<string, string>): Promise<string> {
		const zod = join(dir, name, 'node_modules', 'zod')
		for (const [path, text] of Object.entries(files)) {
			mkdirSync(dirname(join(zod, path)), { recursive: true })
			writeFileSync(join(zod, path), text)
		}
		return build({
			stdin: { contents: "import 'zod/entry.js'", resolveDir: join(dir, name) },
			bundle: true,
			write: false,
			format: 'esm',
			platform: 'node',
			logLevel: 'silent',
			plugins: [zodInEnglishOnly()],
		}).then(
			() => 'built',
			(error: Error) => error.message,
		)
	}
	const english = 'export { default as en } from "./en.js";\n'
	const language = 'export default function () { return {} }\n'

	it('builds while the index is where it was', async () => {
		expect(
			await bundle('same', {
				'entry.js': "export * as locales from './v4/locales/index.js'\n",
				'v4/locales/index.js': `export { default as de } from "./de.js";\n${english}`,
				'v4/locales/en.js': language,
				'v4/locales/de.js': language,
			}),
		).toBe('built')
	})

	it('stops when the index is somewhere else', async () => {
		expect(
			await bundle('moved', {
				'entry.js': "export * as locales from './v5/locales/index.js'\n",
				'v5/locales/index.js': english,
				'v5/locales/en.js': language,
			}),
		).toContain('its language files moved')
	})

	it('stops when the index no longer exports English as it did', async () => {
		expect(
			await bundle('renamed', {
				'entry.js': "export * as locales from './v4/locales/index.js'\n",
				'v4/locales/index.js': 'export { english as en } from "./en.js";\n',
				'v4/locales/en.js': 'export const english = 1\n',
			}),
		).toContain('no longer exports English')
	})

	it('stops when a language comes in past the index', async () => {
		expect(
			await bundle('past', {
				'entry.js':
					"export * as locales from './v4/locales/index.js'\nexport * from './v4/locales/de.js'\n",
				'v4/locales/index.js': english,
				'v4/locales/en.js': language,
				'v4/locales/de.js': 'export const de = 1\n',
			}),
		).toContain('files of other languages are bundled again')
	})
})
