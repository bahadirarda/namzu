import { mkdir, mkdtemp, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDirs } from '../../__fixtures__/temp-dir.js'
import type { ToolContext } from '../../types/tool/index.js'
import { GlobTool } from '../builtins/glob.js'
import { GrepTool } from '../builtins/grep.js'
import { lookupRipgrep } from '../builtins/ripgrep.js'

// The bundled binary is a dependency of this package; a machine installed without its optional
// package (a supported state) has nothing to compare, and the fallback tests below cover it.
const bundled = lookupRipgrep({ env: {} })
const withBinary = describe.skipIf(!bundled.found)

const dirs: string[] = []
beforeEach(async () => {
	const home = await realpath(await mkdtemp(join(tmpdir(), 'namzu-rg-home-')))
	dirs.push(home)
	vi.stubEnv('HOME', home)
	vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'))
})
afterEach(async () => {
	vi.unstubAllEnvs()
	await removeTempDirs(dirs)
	dirs.length = 0
})

const context = (workingDirectory: string, readDenied?: (path: string) => boolean) =>
	({
		workingDirectory,
		abortSignal: new AbortController().signal,
		...(readDenied ? { readDenied } : {}),
	}) as ToolContext

async function put(root: string, name: string, text = 'needle\n'): Promise<void> {
	const target = join(root, name)
	await mkdir(dirname(target), { recursive: true })
	await writeFile(target, text)
}

/** A folder with every rule a search has to agree on. */
async function fixture(): Promise<string> {
	const root = await realpath(await mkdtemp(join(tmpdir(), 'namzu-rg-agree-')))
	dirs.push(root)
	await put(root, '.git/HEAD', 'ref: refs/heads/main\n')
	await put(root, '.git/objects/.fixture', '')
	await put(root, '.git/refs/.fixture', '')
	await put(root, '.gitignore', 'dist/\n*.log\n/secret.txt\n!keep.log\n')
	await put(root, '.ignore', 'scratch/\n')
	await put(root, 'src/a.ts', 'needle in a\n')
	await put(root, 'src/deep/b.ts', 'Needle in b\n')
	await put(root, 'src/deep/c.tsx', 'needle in c\n')
	await put(root, 'src/nope.ts', 'nothing here\n')
	await put(root, 'lib/d.js', 'needle in d\n')
	await put(root, 'README.md', 'a needle\n')
	await put(root, 'top.ts', 'needle top\n')
	await put(root, '.hidden/e.ts', 'needle hidden dir\n')
	await put(root, '.dotfile', 'needle dotfile\n')
	await put(root, 'dist/out.ts', 'needle ignored\n')
	await put(root, 'debug.log', 'needle log\n')
	await put(root, 'keep.log', 'needle kept\n')
	await put(root, 'secret.txt', 'needle secret\n')
	await put(root, 'scratch/s.ts', 'needle scratch\n')
	await put(root, 'bin.dat', 'needle\0binary\n')
	await put(root, 'crlf.txt', 'needle\r\nsecond\r\n')
	await put(root, 'ünï/çöde.ts', 'needle unicode\n')
	await put(root, 'multi.txt', 'first line\nsecond line\n')
	await put(root, 'src/.git', 'gitdir: elsewhere needle\n')
	await symlink(join(root, 'src/a.ts'), join(root, 'linked.ts'))
	await symlink(join(root, 'lib'), join(root, 'linkdir'))
	return root
}

const body = (output: string): string[] =>
	output
		.split('\n')
		.filter(
			(line) =>
				line !== '' && !line.startsWith('Found') && !line.startsWith('(') && !line.startsWith('['),
		)

type Run = (root: string) => Promise<{ output: string; data?: unknown; success: boolean }>

/** Runs a search with the bundled binary and again in process; returns both. */
async function both(root: string, run: Run) {
	const viaRipgrep = await run(root)
	vi.stubEnv('NAMZU_NO_BUNDLED_RG', '1')
	const inProcess = await run(root)
	vi.stubEnv('NAMZU_NO_BUNDLED_RG', '')
	return { viaRipgrep, inProcess }
}

const grep =
	(extra: Record<string, unknown>) => (root: string, readDenied?: (path: string) => boolean) =>
		GrepTool.execute(
			{
				pattern: 'needle',
				case_sensitive: true,
				context_lines: 0,
				output_mode: 'files_with_matches',
				offset: 0,
				...extra,
			} as never,
			context(root, readDenied),
		)
const glob =
	(pattern: string, extra: Record<string, unknown> = {}) =>
	(root: string) =>
		GlobTool.execute({ pattern, ...extra } as never, context(root))

withBinary('a search with the bundled ripgrep finds what the in-process search finds', () => {
	it.each([
		['files, default scope', {}],
		['files, ignore case', { case_sensitive: false }],
		['files, include_ignored', { include_ignored: true }],
		['files, no hidden', { include_hidden: false }],
		['files, include *.ts', { include: '*.ts' }],
		['files, include src/**/*.ts', { include: 'src/**/*.ts' }],
		['files, include braces', { include: '**/*.{js,tsx}' }],
		['files, type ts', { type: 'ts' }],
		['files, a path', { path: 'src' }],
		['content with context', { output_mode: 'content', context_lines: 1 }],
		['count', { output_mode: 'count' }],
		['only matching', { output_mode: 'content', only_matching: true }],
		['multiline', { pattern: 'first line\\nsecond', multiline: true, output_mode: 'content' }],
		['look-ahead', { pattern: 'needle(?= in)', output_mode: 'content' }],
		['a back-reference', { pattern: '(nee)dle.*\\1?', output_mode: 'count' }],
		['an unmatched pattern', { pattern: 'absent-everywhere' }],
	])('%s', async (_name, extra) => {
		const root = await fixture()
		const { viaRipgrep, inProcess } = await both(root, (r) => grep(extra)(r))
		expect(viaRipgrep.success).toBe(true)
		expect(body(viaRipgrep.output).sort()).toEqual(body(inProcess.output).sort())
	})

	it('applies the same rules: ignore files, hidden files, links, version control, binary', async () => {
		const root = await fixture()
		const { viaRipgrep } = await both(root, (r) => grep({})(r))
		const files = body(viaRipgrep.output)
		expect(files).toEqual(
			expect.arrayContaining([
				'src/a.ts',
				'src/deep/c.tsx',
				'.hidden/e.ts',
				'.dotfile',
				'keep.log',
				'crlf.txt',
			]),
		)
		for (const absent of [
			'dist/out.ts',
			'debug.log',
			'secret.txt',
			'scratch/s.ts',
			'linked.ts',
			'linkdir/d.js',
			'.git/HEAD',
			'src/.git',
			'bin.dat',
		]) {
			expect(files).not.toContain(absent)
		}
	})

	it('lists the same files for a glob, and stays out of what .gitignore skips', async () => {
		const root = await fixture()
		for (const [pattern, extra] of [
			['**/*.ts', {}],
			['*.ts', {}],
			['src/*.ts', {}],
			['src/**', {}],
			['**/*', {}],
			['**/*', { include_hidden: false }],
			['**/*', { include_ignored: true }],
			['.*', {}],
			['.hidden/*.ts', { include_hidden: false }],
			['**/*.{js,tsx}', {}],
			['ünï/*', {}],
		] as const) {
			const { viaRipgrep, inProcess } = await both(root, glob(pattern, extra))
			expect(body(viaRipgrep.output).sort(), `${pattern} ${JSON.stringify(extra)}`).toEqual(
				body(inProcess.output).sort(),
			)
		}
	})

	it('finds a match in a file past the in-process size cap, which only ripgrep reaches', async () => {
		const root = await fixture()
		await put(
			root,
			'big/server.txt',
			`${`${'x'.repeat(1023)}\n`.repeat(6 * 1024)}needle at the end\n`,
		)
		const result = await grep({ output_mode: 'content', path: 'big' })(root)
		expect(result.success).toBe(true)
		expect(result.output).toContain('server.txt:6145:needle at the end')
		vi.stubEnv('NAMZU_NO_BUNDLED_RG', '1')
		const inProcess = await grep({ path: 'big' })(root)
		expect(inProcess.output).toContain('No matches found')
	})

	it('keeps a gitignored file out even when the pattern names it', async () => {
		const root = await fixture()
		const result = await glob('secret.txt')(root)
		expect(result.output).toContain('No files found matching')
		const asked = await glob('secret.txt', { include_ignored: true })(root)
		expect(body(asked.output)).toEqual(['secret.txt'])
	})

	it('honours the session read rules after ripgrep has listed', async () => {
		const root = await fixture()
		const denied = (path: string) => path.includes('/deep/')
		const result = await grep({})(root, denied)
		expect(body(result.output)).not.toContain('src/deep/b.ts')
		expect(body(result.output)).toContain('src/a.ts')
	})

	it('puts the files newest first, whichever order ripgrep returned them in', async () => {
		const root = await fixture()
		const { utimes } = await import('node:fs/promises')
		await utimes(join(root, 'README.md'), new Date(2030, 0, 1), new Date(2030, 0, 1))
		const result = await grep({})(root)
		expect(body(result.output)[0]).toBe('README.md')
	})

	it('a search under a file is the file itself', async () => {
		const root = await fixture()
		const { viaRipgrep, inProcess } = await both(root, (r) => grep({ path: 'src/a.ts' })(r))
		expect(body(viaRipgrep.output)).toEqual(body(inProcess.output))
	})

	it('says what the ignore rules hid when nothing is found', async () => {
		const root = await fixture()
		const result = await grep({ pattern: 'ignored' })(root)
		expect(result.output).toContain('No matches found')
		expect(result.output).toContain('include_ignored: true')
		const plain = await grep({ pattern: 'absent-everywhere' })(root)
		expect(plain.output).not.toContain('include_ignored')
	})
})

describe('a search without the bundled ripgrep', () => {
	it('searches in process, finds the same files, and says why', async () => {
		const root = await fixture()
		vi.stubEnv('NAMZU_RG_PATH', '/nowhere/rg')
		const missing = await grep({})(root)
		const grepNotice = missing.output
		expect(grepNotice).toContain('Searched in process')
		expect(grepNotice).toContain('NAMZU_RG_PATH')
		vi.stubEnv('NAMZU_RG_PATH', '')
		vi.stubEnv('NAMZU_NO_BUNDLED_RG', '1')
		const off = await grep({})(root)
		expect(body(missing.output).sort()).toEqual(body(off.output).sort())
		// Turned off on purpose: no notice.
		expect(off.output).not.toContain('Searched in process')
		vi.stubEnv('NAMZU_NO_BUNDLED_RG', '')
		vi.stubEnv('NAMZU_RG_PATH', '/nowhere/rg')
		const listed = await glob('**/*.ts')(root)
		expect(listed.output).toContain('Searched in process')
	})

	it('searches in process, without comment, a pattern ripgrep refuses', async () => {
		const root = await fixture()
		// A negated class that ripgrep reads differently from JavaScript fails to compile there.
		const result = await grep({ pattern: '[^]needle', output_mode: 'count' })(root)
		expect(result.output).not.toContain('Searched in process')
	})
})
