import { mkdirSync, mkdtempSync, realpathSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ToolContext } from '../../../types/tool/index.js'
import { GrepTool } from '../grep.js'
import { RIPGREP_DISABLE_ENV, resetBundledRipgrep } from '../ripgrep.js'

/**
 * grep never answers "No matches" for a file it did not read, names the size limit it
 * really uses, and reads a leading `!` in `include` as ripgrep does.
 */

const MB = 1024 * 1024
/** The two limits as the description states them; every case below is built from these. */
const LIMITS = /files over (\d+) MB \((\d+) MB in a sandbox, or in folders without ripgrep\)/.exec(
	GrepTool.description,
)
const LARGE = Number(LIMITS?.[1])
const SMALL = Number(LIMITS?.[2])

const made: string[] = []
afterEach(() => {
	for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
	vi.unstubAllEnvs()
	resetBundledRipgrep()
})

function tree(files: Record<string, string>): string {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-grep-unread-'))
	made.push(dir)
	// A repository, so that .gitignore rules apply to it.
	mkdirSync(join(dir, '.git'))
	for (const [name, body] of Object.entries(files)) {
		mkdirSync(join(dir, name, '..'), { recursive: true })
		writeFileSync(join(dir, name), body)
	}
	return dir
}

/** A file that starts with a match and is one byte over the given size. */
function oversize(dir: string, name: string, megabytes: number): void {
	writeFileSync(join(dir, name), 'needle\n')
	truncateSync(join(dir, name), megabytes * MB + 1)
}

/** A match on a line after `megabytes` of text. */
const afterText = (megabytes: number) => `${'x'.repeat(megabytes * MB)}\nneedle\n`

async function grep(dir: string, input: Record<string, unknown> = {}, extra = {}) {
	const context = { workingDirectory: dir, env: {}, ...extra } as unknown as ToolContext
	const parsed = GrepTool.inputSchema.parse({ pattern: 'needle', ...input })
	return (await GrepTool.execute(parsed, context)).output
}

const withoutRipgrep = () => {
	vi.stubEnv(RIPGREP_DISABLE_ENV, '1')
	resetBundledRipgrep()
}

describe('the size limit grep names', () => {
	it('is stated for both kinds of search', () => {
		expect(LARGE).toBeGreaterThan(SMALL)
		expect(SMALL).toBeGreaterThan(0)
	})

	it('reads a named file up to the larger limit', async () => {
		const dir = tree({ 'big.log': afterText(SMALL) })
		expect(await grep(dir, { path: 'big.log' })).toContain('big.log')
		expect(await grep(dir, { path: 'big.log' })).not.toContain('No matches')
	})

	it('says a named file over it was not searched, and never that it has no match', async () => {
		const dir = tree({})
		oversize(dir, 'huge.log', LARGE)
		const output = await grep(dir, { path: 'huge.log' })
		expect(output).toBe(`(Not searched, over ${LARGE} MB: huge.log.)`)
	})

	it('names the matching files a folder search skipped, without blaming ignore rules', async () => {
		const dir = tree({ '.gitignore': 'out/\n' })
		for (const name of ['a.log', 'b.log', 'c.log', 'd.log']) oversize(dir, name, LARGE)
		const output = await grep(dir)
		expect(output).toContain('No matches found in the files searched')
		expect(output).toContain(`(Not searched, over ${LARGE} MB: `)
		expect(output).toContain(' and 1 more.)')
		expect(output).not.toContain('include_ignored')
	})

	it('applies the smaller limit where ripgrep cannot run, and says so', async () => {
		withoutRipgrep()
		const dir = tree({ 'big.log': afterText(SMALL), 'small.txt': 'hay\n' })
		const output = await grep(dir)
		expect(output).toContain(`(Not searched, over ${SMALL} MB: big.log.)`)
		expect(output).toContain('No matches found in the files searched')
		// A named file keeps the larger limit: it is the one file asked about.
		expect(await grep(dir, { path: 'big.log' })).toContain('big.log')
	})

	it('does not name a file the read rules deny', async () => {
		withoutRipgrep()
		const dir = tree({ 'secret.log': afterText(SMALL) })
		const output = await grep(dir, {}, { readDenied: (path: string) => path.endsWith('.log') })
		expect(output).not.toContain('secret.log')
	})
})

describe('a binary file', () => {
	it('is said to be unsearched when it is the path given', async () => {
		const dir = tree({ 'data.bin': 'a\0needle\n' })
		expect(await grep(dir, { path: 'data.bin' })).toBe('(Not searched: it is a binary file.)')
	})

	it('does not send a folder search to the ignore rules', async () => {
		const dir = tree({ 'data.bin': 'a\0needle\n' })
		const output = await grep(dir)
		expect(output).toContain('No matches found')
		expect(output).not.toContain('include_ignored')
	})

	it('leaves the ignore hint for a readable file the rules did hide', async () => {
		const dir = tree({ '.gitignore': 'out/\n', 'out/a.js': 'needle\n' })
		expect(await grep(dir)).toContain('include_ignored')
	})
})

describe.each([
	['with ripgrep', () => {}],
	['with the walk', withoutRipgrep],
])('a leading ! in include, %s', (_name, arrange) => {
	const files = {
		'node_modules/p/a.js': 'needle\n',
		'src/node_modules/b.js': 'needle\n',
		'src/c.ts': 'needle\n',
		'src/c.test.ts': 'needle\n',
		'dist/d.js': 'needle\n',
		'lib/dist': 'needle\n',
	}
	const found = async (include: string) => {
		arrange()
		const output = await grep(tree(files), { include })
		return output.split('\n').slice(1).sort()
	}

	it.each([
		['!**/node_modules/**', ['dist/d.js', 'lib/dist', 'src/c.test.ts', 'src/c.ts']],
		['!node_modules', ['dist/d.js', 'lib/dist', 'src/c.test.ts', 'src/c.ts']],
		[
			'!*.test.ts',
			['dist/d.js', 'lib/dist', 'node_modules/p/a.js', 'src/c.ts', 'src/node_modules/b.js'],
		],
		// A final slash names folders only, so the file called dist stays.
		[
			'!dist/',
			['lib/dist', 'node_modules/p/a.js', 'src/c.test.ts', 'src/c.ts', 'src/node_modules/b.js'],
		],
		['!{src,dist,node_modules}/**', ['lib/dist']],
		// A leading slash names the top of the search, so only the folder there is left out.
		[
			'!/node_modules',
			['dist/d.js', 'lib/dist', 'src/c.test.ts', 'src/c.ts', 'src/node_modules/b.js'],
		],
		['!/src/', ['dist/d.js', 'lib/dist', 'node_modules/p/a.js']],
	])('leaves out what %s names', async (include, expected) => {
		expect(await found(include)).toEqual(expected)
	})

	it('takes a path under the search root as that path', async () => {
		arrange()
		const dir = tree(files)
		const output = await grep(dir, { include: `!${realpathSync(dir)}/src/**` })
		expect(output.split('\n').slice(1).sort()).toEqual([
			'dist/d.js',
			'lib/dist',
			'node_modules/p/a.js',
		])
	})
})

describe('the include examples in the parameter text', () => {
	const described = (
		GrepTool.inputSchema as unknown as { shape: { include: { description?: string } } }
	).shape.include.description
	const examples = [...(described ?? '').matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? '')

	it.each(examples)('%s selects files', async (include) => {
		const dir = tree({ 'src/a.ts': 'needle\n', 'lib/b.ts': 'needle\n', 'dist/c.js': 'needle\n' })
		const output = await grep(dir, { include })
		expect(output).toContain('src/a.ts')
		if (include.startsWith('!')) expect(output).not.toContain('dist/c.js')
	})

	it('give a form that leaves files out and one that names two folders', () => {
		expect(examples.some((example) => example.startsWith('!'))).toBe(true)
		expect(examples.some((example) => /^\{\w+,\w+\}\/\*\*/.test(example))).toBe(true)
	})
})

describe.each([
	['with ripgrep', () => {}],
	['with the walk', withoutRipgrep],
])('the count of files searched, %s', (_name, arrange) => {
	it.each([
		['a leading ! in include', { include: '!**/node_modules/**' }],
		['type', { type: 'ts' }],
	])('has no file that %s left out', async (_what, input) => {
		arrange()
		const dir = tree({
			'node_modules/p/a.js': 'needle\n',
			'node_modules/p/b.js': 'needle\n',
			'src/c.ts': 'needle\n',
		})
		expect(await grep(dir, { ...input, output_mode: 'count' })).toContain('1 files searched')
	})
})
