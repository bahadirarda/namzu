import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { BackgroundJobRegistry } from '../../../runtime/jobs/registry.js'
import type { ToolContext } from '../../../types/tool/index.js'
import type { CommandShell } from '../../command-shell.js'
import { BashTool } from '../bash.js'
import { FAST_GREP_NOTE, fastGrepFunction, withFastGrep } from '../fast-grep.js'
import { lookupRipgrep } from '../ripgrep.js'

const posix = process.platform !== 'win32'
const bundled = lookupRipgrep({ env: {} })
const BASH: CommandShell = { path: '/bin/bash', dialect: 'bash', source: 'bash' }
/** A locale each machine has. */
const UTF8 = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8'
const SHELLS = ['/bin/bash', '/bin/dash'].filter((path) => existsSync(path))

/** A `rg` that only says it ran, for a test about which program was asked. */
let markedRg = ''
let root = ''

const FILES: Readonly<Record<string, string | Buffer>> = {
	'a/one.ts': 'foo\nfoo bar\nfoobar\nFOO baz\nfoo_bar\nx.y\nxzy\n$store.get\nobj.$store\na^b\n',
	'a/b/two.js': 'a+b\naab\na|b\n(foo)\nfoo(bar)\n{x}\na{2}\naa\n[x]\n]\nend foo\n',
	'a/b/five.tsx': 'const X = 1;\nimport { a } from "b";\n  return foo;\nfoo; foo\n* star\n*foo\n',
	'c/three.md': 'nothing\n\ncafé foo\n12 34\nab12\n/api/users\nfoo-bar\n--flag\n',
	'c/sp ace.ts': 'foo spaced\n',
	'c/words.txt': 'İstanbul\nfooş bar\nx\u00a0y\nşfoo\n\u0663 d\n',
	'.hid/h.ts': 'foo hidden\n',
}

function put(base: string, files: Readonly<Record<string, string | Buffer>>): void {
	for (const [name, content] of Object.entries(files)) {
		mkdirSync(dirname(join(base, name)), { recursive: true })
		writeFileSync(join(base, name), content)
	}
}

beforeAll(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-fast-grep-'))
	put(join(root, 'tree'), FILES)
	mkdirSync(join(root, 'fake'))
	markedRg = join(root, 'fake', 'rg')
	writeFileSync(markedRg, '#!/bin/sh\necho the-fast-one\n')
	chmodSync(markedRg, 0o755)
})
afterAll(() => rmSync(root, { recursive: true, force: true }))
afterEach(() => vi.unstubAllEnvs())

interface Answer {
	readonly lines: readonly string[]
	readonly code: number | null
	readonly errors: string
}

function answer(
	shell: string,
	script: string,
	args: readonly string[],
	cwd: string,
	locale = UTF8,
): Answer {
	const run = spawnSync(shell, ['-c', script, 'sh', ...args], {
		cwd,
		encoding: 'utf8',
		env: { ...process.env, LC_ALL: locale },
		stdio: ['ignore', 'pipe', 'pipe'],
	})
	// The order of the files is not promised by either program.
	return { lines: run.stdout.split('\n').sort(), code: run.status, errors: run.stderr }
}

const call = (rg: string) => `${fastGrepFunction(rg, process.platform)}\ngrep "$@"`

const EQUAL: readonly (readonly string[])[] = [
	['-rn', 'foo', '.'],
	['-rIl', '--exclude-dir=node_modules', '--exclude-dir=.git', '-w', 'foo', 'a', 'c'],
	['-rl', 'foo', 'a', 'nope'],
	['-rq', 'foo', 'a'],
	['-rn', 'no such words', '.'],
	['-rni', 'foo', 'a/'],
	['-rnw', 'foo', '.'],
	['-rx', 'foo', '.'],
	['-rc', 'foo', '.'],
	['-rh', 'foo', '.'],
	['-rnv', 'foo', 'a'],
	['-rm1', 'foo', '.'],
	['-rn', '-A1', '-B', '2', 'xzy', '.'],
	['-rn', '-2', 'xzy', '.'],
	['-rn', '-C1', 'foo', 'a', 'c/three.md'],
	['-rohE', 'foo_[a-z]+', '.'],
	['-rn', '-e', 'xzy', '-e', 'flag', '.'],
	['-rn', '--', '--flag', '.'],
	['-rn', '--include=*.ts', '--include', '*.tsx', 'foo', '.'],
	['-rn', '--include=*.ts*', '--exclude=five*', 'foo', '.'],
	['-rn', 'foo', '.', '--exclude-dir=b'],
	['-rnF', 'a+b', '.'],
	['-rn', 'a+b', '.'],
	['-rn', 'foo(bar)', '.'],
	['-rn', '{x}', '.'],
	['-rn', 'x\\|zz\\|star', '.'],
	['-rn', '\\(foo\\) bar', '.'],
	['-rn', 'a\\{2\\}', '.'],
	['-rn', 'obj.$store', '.'],
	['-rn', 'a^b', '.'],
	['-rn', '^foo$', '.'],
	['-rn', '[]x]', '.'],
	['-rn', '[^a-z ]foo', '.'],
	['-rn', 'café', '.'],
	['-rnE', 'foo(bar|_)', '.'],
	['-rnE', '\\b(foo|bar)\\b', '.'],
	['-rnE', '^(foo|x)', '.'],
	['-rnE', 'a{1,2}b', '.'],
	['-rnE', '\\(foo\\)|\\{x\\}', '.'],
	['-rnE', '[0-9]+ [0-9]+', '.'],
]

const HANDED_OVER: readonly (readonly string[])[] = [
	['foo', 'a/one.ts'],
	['-n', 'foo', 'a/one.ts'],
	['-rn', 'foo', 'a/one.ts'],
	['-rL', 'foo', 'a'],
	['-rlv', 'foo', 'a'],
	['-rn', '--unknown-option', 'foo', 'a'],
	['-rZl', 'foo', 'a'],
	['-rn', '\\(a\\)\\1', 'a'],
	['-rnE', 'a+?', 'a'],
	['-rnE', 'foo|', 'a'],
	['-rn', '\\d', 'a'],
	['-rn', '[a', 'a'],
	['-roE', 'foo|foobar', 'a'],
	['-ro', 'x*', 'a'],
	['-rn', '--include=*.{ts,js}', 'foo', 'a'],
	['-rn', '--exclude=*.js', '--include=*.ts', 'foo', 'a'],
	['-rni', 'É', 'c'],
	['-rn', 'foo', 'a', '--exclude-dir=a'],
	['-rn', '', 'a'],
	// Whether the missing path is reported depends on which path is read first.
	['-rq', 'foo', 'a', 'nope'],
	['-rn', '[z-a]', 'a'],
	// What such a class holds is the machine's to say, letters outside ASCII included.
	['-rn', '[[:space:]]foo', 'a'],
	['-rn', '[[:upper:]]stan', 'c'],
	['-rn', 'x[[:space:]]y', 'c'],
	['-rn', '[[:digit:]] d', 'c'],
]

/** Forms whose answer depends on what one letter is, which a locale without UTF-8 says otherwise. */
const COUNTS_LETTERS: readonly (readonly string[])[] = [
	['-rnw', 'foo', 'c'],
	['-rn', '^.\\{4\\}$', 'c'],
	['-rn', 'x\\sy', 'c'],
	['-rn', 'foo\\b', 'c'],
	['-rn', '\\wfoo', 'c'],
	['-rn', 'x[^a]y', 'c'],
	['-rnE', 'fooş?', 'c'],
]

describe.skipIf(!posix)('a recursive grep in a shell command', () => {
	describe.skipIf(!bundled.found)('gives the answer of the plain program', () => {
		const rg = bundled.found ? bundled.path : ''
		it.each(SHELLS)('for every form it answers itself, under %s', (shell) => {
			for (const args of EQUAL) {
				const cwd = join(root, 'tree')
				const plain = answer(shell, 'grep "$@"', args, cwd)
				expect({ args, ...answer(shell, call(rg), args, cwd) }).toEqual({ args, ...plain })
				// And it was ripgrep that gave it.
				expect(answer(shell, call(markedRg), args, cwd).lines).toContain('the-fast-one')
			}
		})
	})

	it.skipIf(!bundled.found)('follows the locale of the line when it is not UTF-8', () => {
		const rg = bundled.found ? bundled.path : ''
		const cwd = join(root, 'tree')
		for (const args of [...EQUAL, ...COUNTS_LETTERS]) {
			const plain = answer('/bin/sh', 'grep "$@"', args, cwd, 'C')
			expect({ args, ...answer('/bin/sh', call(rg), args, cwd, 'C') }).toEqual({ args, ...plain })
		}
		const asked = `${fastGrepFunction(markedRg, process.platform)}\nLC_ALL=C grep "$@"`
		for (const args of COUNTS_LETTERS)
			expect(answer('/bin/sh', asked, args, cwd).lines).not.toContain('the-fast-one')
		// A pattern of plain letters is the same in every locale.
		expect(answer('/bin/sh', asked, ['-rn', 'foo', '.'], cwd).lines).toContain('the-fast-one')
	})

	it.each(SHELLS)(
		'goes to the plain program when it is given thousands of paths, under %s',
		(shell) => {
			const cwd = join(root, 'tree')
			const paths = Array.from({ length: 3000 }, () => 'a/one.ts')
			const one = answer(shell, call(markedRg), ['-rl', 'xzy', 'a', ...paths], cwd)
			expect(one.lines.filter((line) => line === 'a/one.ts')).toHaveLength(3001)
			expect(one.lines).not.toContain('the-fast-one')
		},
	)

	it.skipIf(!bundled.found || process.getuid?.() === 0)(
		'without a path on Linux says what it could not read, and nothing where it only found no file',
		() => {
			const script = `${fastGrepFunction(bundled.found ? bundled.path : '', 'linux')}\ngrep "$@"`
			const tree = join(root, 'closed')
			put(tree, { 'open.txt': 'needle\n', 'shut.txt': 'needle\n' })
			chmodSync(join(tree, 'shut.txt'), 0o000)
			const run = (...args: string[]) => answer('/bin/sh', script, args, tree)
			const closed = run('-rn', 'needle')
			expect(closed.lines.filter(Boolean)).toEqual(['open.txt:1:needle'])
			expect(closed.code).toBe(2)
			expect(closed.errors).toMatch(/shut\.txt.*Permission denied/)
			expect(run('-rn', '--include=*.py', 'needle')).toEqual({ lines: [''], code: 1, errors: '' })
		},
	)

	it.each(SHELLS)(
		'goes to the plain program when it cannot be answered equally, under %s',
		(shell) => {
			for (const args of HANDED_OVER) {
				const cwd = join(root, 'tree')
				const plain = answer(shell, 'grep "$@"', args, cwd)
				const ours = answer(shell, call(markedRg), args, cwd)
				// The shell names itself in front of nothing here: the messages are grep's own.
				expect({ args, ...ours }).toEqual({ args, ...plain })
			}
		},
	)

	it.skipIf(!bundled.found)(
		'leaves out what a .gitignore names, binary files and .git, and searches a path given by name',
		() => {
			const rg = bundled.found ? bundled.path : ''
			const tree = join(root, 'ignored')
			put(tree, {
				'.gitignore': 'build/\n*.log\n',
				'.ignore': 'kept.ts\n',
				'build/out.js': 'needle\n',
				'src/kept.ts': 'needle\n',
				'src/run.log': 'needle\n',
				'src/bin.dat': Buffer.from('needle\0bin\n'),
				'.git/config': 'needle\n',
				'.env': 'needle\n',
				'node_modules/d/i.js': 'needle\n',
			})
			const found = (...args: string[]) =>
				answer('/bin/sh', call(rg), ['-rl', 'needle', ...args], tree).lines.filter(Boolean)
			// `.ignore` is not a file grep or git reads, so what it names is searched.
			expect(found('.')).toEqual(['./.env', './node_modules/d/i.js', './src/kept.ts'])
			expect(found('build')).toEqual(['build/out.js'])
			expect(found('.git')).toEqual(['.git/config'])
			// Only a .gitignore inside the searched folder counts.
			expect(found('src')).toEqual(['src/kept.ts', 'src/run.log'])
		},
	)

	it('keeps the settings of the line around it', () => {
		const script = `${fastGrepFunction(markedRg, process.platform)}
set -eu; x=1; grep -rn foo a >/dev/null; IFS=:; set -x
grep -rq foo a; set +x; echo "$x $IFS $-"`
		const run = answer('/bin/bash', script, [], join(root, 'tree'))
		expect(run.code).toBe(0)
		expect(run.lines.join('')).toMatch(/^1 : \S*e\S*u/)
		expect(run.errors).not.toContain('_x=')
	})

	const bash = BashTool as unknown as {
		execute(
			input: { command: string; timeout: number },
			context: ToolContext,
		): Promise<{ output: string }>
	}
	const turn = (): ToolContext =>
		({
			workingDirectory: join(root, 'tree'),
			abortSignal: new AbortController().signal,
			env: { PATH: '/usr/bin:/bin' },
			log: () => {},
		}) as unknown as ToolContext

	it('is asked of the bundled program by the bash tool, in a pipe and beside other commands', async () => {
		vi.stubEnv('NAMZU_RG_PATH', markedRg)
		const run = async (command: string) =>
			(await bash.execute({ command, timeout: 20_000 }, turn())).output
		expect(await run('grep -rIl -w "foo" a c 2>/dev/null | head -20')).toBe('the-fast-one\n')
		expect(await run('cd a && grep -Rn foo . ; echo done')).toContain('done')
		// Without `-r` the line is not touched.
		expect(await run('grep -c foo a/one.ts')).toBe('4\n')
	})

	it('is asked of the plain program where the bundled one is switched off', async () => {
		vi.stubEnv('NAMZU_NO_BUNDLED_RG', '1')
		const { output } = await bash.execute({ command: 'grep -rl xzy a', timeout: 20_000 }, turn())
		expect(output).toBe('a/one.ts\n')
	})

	it('is answered the same way in a background job, whose command stays as it was typed', async () => {
		vi.stubEnv('NAMZU_RG_PATH', markedRg)
		const registry = new BackgroundJobRegistry()
		const job = registry.start({
			owner: 'o',
			command: 'grep -rl foo a',
			workingDirectory: join(root, 'tree'),
		})
		await registry.waitForExit(job.id)
		expect(registry.read(job.id, {}).chunk).toBe('the-fast-one\n')
		expect(job.command).toBe('grep -rl foo a')
	})

	it('tells the model what is left out, and only where that is so', () => {
		vi.stubEnv('NAMZU_RG_PATH', markedRg)
		expect(BashTool.description).toContain(FAST_GREP_NOTE)
		vi.stubEnv('NAMZU_NO_BUNDLED_RG', '1')
		expect(BashTool.description).not.toContain(FAST_GREP_NOTE)
	})

	it('is a function dash and bash can both read', () => {
		for (const shell of SHELLS) {
			for (const platform of ['darwin', 'linux'] as const) {
				execFileSync(shell, ['-n', '-c', fastGrepFunction("/it's here/rg", platform)])
			}
		}
	})
})

describe('a line that is left as it is', () => {
	const recursive = 'grep -rn foo .'
	it.each([
		['Git Bash on Windows', { ...BASH, windows: true as const }],
		['cmd', { path: undefined, dialect: 'cmd', source: 'platform' } as CommandShell],
		['a shell the function is not written for', { ...BASH, path: '/bin/zsh' }],
	])('under %s', (_, shell) => {
		expect(withFastGrep(recursive, { shell, ripgrep: '/rg' })).toBe(recursive)
	})

	it('without the bundled program', () => {
		expect(withFastGrep(recursive, { shell: BASH, ripgrep: undefined })).toBe(recursive)
	})

	it.each(['ls -r', 'grep foo a.ts', 'git log --grep=foo', 'echo grep'])('%s', (line) => {
		expect(withFastGrep(line, { shell: BASH, ripgrep: '/rg' })).toBe(line)
	})

	it('and otherwise ends with the line itself, on a line of its own', () => {
		const out = withFastGrep(recursive, { shell: BASH, ripgrep: '/rg', platform: 'linux' })
		expect(out.split('\n')).toHaveLength(2)
		expect(out.endsWith(`\n${recursive}`)).toBe(true)
	})
})
