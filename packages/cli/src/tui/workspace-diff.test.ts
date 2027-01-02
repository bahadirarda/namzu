import { execFileSync } from 'node:child_process'
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	statSync,
	utimesSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../__fixtures__/temp-dir.js'
import {
	type ChangeSet,
	REFUSED_NOTICE,
	mergeRepositoryChanges,
	parsePatch,
	renderChanges,
	sessionRepositories,
	workspaceDiff,
} from './workspace-diff.js'

/**
 * `/diff` answers "what is uncommitted here", and the thing it must never do is
 * answer a different question quietly.
 *
 * Two failures it is written against. A directory that is not a repository
 * produces an empty diff from every naive implementation, and an empty diff
 * reads as "nothing changed" — the opposite of "I cannot tell". And `git diff`
 * shows no untracked file at all, so a session whose entire output is new files
 * would report that it changed nothing.
 *
 * Run against real repositories rather than a mocked git: what is under test is
 * an agreement with a program, and a mock is an agreement with my belief about
 * it.
 */

const dirs: string[] = []

afterEach(() => {
	vi.unstubAllEnvs()
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

function git(dir: string, ...args: string[]): void {
	execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
}

function repo({ commit = true, globalConfig = '', objectFormat = 'sha1' } = {}): string {
	const home = mkdtempSync(join(tmpdir(), 'namzu-diff-'))
	dirs.push(home)
	const config = join(home, 'gitconfig')
	writeFileSync(config, globalConfig)
	vi.stubEnv('HOME', home)
	vi.stubEnv('GIT_CONFIG_GLOBAL', config)
	vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
	const dir = join(home, 'repo')
	mkdirSync(dir)
	git(dir, 'init', '-q', `--object-format=${objectFormat}`)
	git(dir, 'config', 'user.email', 'test@example.invalid')
	git(dir, 'config', 'user.name', 'test')
	if (commit) {
		writeFileSync(join(dir, 'kept.txt'), 'original\n')
		git(dir, 'add', '.')
		git(dir, 'commit', '-qm', 'first')
	}
	return dir
}

/** The answer of a folder git can read. */
async function changes(dir: string): Promise<Extract<ChangeSet, { kind: 'changes' }>> {
	const set = await workspaceDiff(dir)
	if (set.kind !== 'changes') throw new Error(set.reason)
	return set
}

/** A set as git would answer it, for what no real repository makes on demand. */
function changeSet(files: Extract<ChangeSet, { kind: 'changes' }>['files']): ChangeSet {
	return { kind: 'changes', files, problems: [], notes: [], empty: 'clean' }
}

describe('workspaceDiff', () => {
	it('says it is unavailable outside a repository, so the caller can say "cannot tell"', async () => {
		// The load-bearing one. An empty result here would render as "working
		// tree clean", which is a claim about a repository that does not exist.
		const plain = mkdtempSync(join(tmpdir(), 'namzu-not-a-repo-'))
		dirs.push(plain)
		expect(await workspaceDiff(plain)).toMatchObject({ kind: 'unavailable' })
	})

	it('reports a modified tracked file', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'kept.txt'), 'changed\n')

		const diff = await changes(dir)
		expect(diff.files).toMatchObject([
			{ path: 'kept.txt', hunks: [{ lines: ['-original', '+changed'] }] },
		])
	})

	it('names a file the rules refuse and keeps none of its lines', async () => {
		const dir = repo()
		for (const name of ['kept.env', 'moved.env']) {
			writeFileSync(join(dir, name), `old secret of ${name}\n`.repeat(20))
		}
		git(dir, 'add', '.')
		git(dir, 'commit', '-qm', 'secrets')
		writeFileSync(join(dir, 'kept.env'), 'a new secret\n')
		git(dir, 'mv', 'moved.env', 'moved.txt')
		writeFileSync(join(dir, 'moved.txt'), `${'old secret of moved.env\n'.repeat(20)}one more\n`)
		git(dir, 'add', 'moved.txt')
		writeFileSync(join(dir, 'new.env'), 'an untracked secret\n')
		writeFileSync(join(dir, 'kept.txt'), 'changed\n')

		const set = await workspaceDiff(dir, {
			mayRead: (path) => (path.endsWith('.env') ? 'refused' : null),
		})
		if (set.kind !== 'changes') throw new Error(set.reason)
		expect(JSON.stringify(set)).not.toContain('secret')
		expect(set.files.map(({ path, notice, hunks }) => [path, notice, hunks.length])).toEqual([
			['kept.env', REFUSED_NOTICE, 0],
			['kept.txt', undefined, 1],
			['moved.txt', REFUSED_NOTICE, 0],
			['new.env', REFUSED_NOTICE, 0],
		])
	})

	it('leaves the index alone when files were only touched, and names none of them', async () => {
		const dir = repo()
		for (const name of ['touched.bin', 'changed.bin', 'moved.bin', 'gone.bin']) {
			writeFileSync(join(dir, name), `${name}\0`.repeat(20))
		}
		git(dir, 'add', '.')
		git(dir, 'commit', '-qm', 'pictures')
		writeFileSync(join(dir, 'changed.bin'), 'other\0bytes')
		git(dir, 'mv', 'moved.bin', 'renamed.bin')
		git(dir, 'rm', '-q', 'gone.bin')
		const earlier = new Date(Date.now() - 60_000)
		for (const name of ['kept.txt', 'touched.bin']) utimesSync(join(dir, name), earlier, earlier)
		const index = join(dir, '.git', 'index')
		const before = { file: statSync(index).ino, bytes: readFileSync(index) }

		const paths = ['changed.bin', 'gone.bin', 'renamed.bin']
		expect((await changes(dir)).files.map(({ path }) => path)).toEqual(paths)
		const named = await workspaceDiff(dir, { bodies: false })
		expect(named).toMatchObject({ files: paths.map((path) => ({ path, hunks: [] })) })
		expect(named).not.toHaveProperty('partial')
		expect(statSync(index).ino).toBe(before.file)
		expect(readFileSync(index).equals(before.bytes)).toBe(true)
	})

	it('leaves the keyboard its turn after each file the rules are asked about', async () => {
		const dir = repo()
		for (const name of ['a.env', 'b.env']) writeFileSync(join(dir, name), 'x\n')
		git(dir, 'add', '.')
		git(dir, 'commit', '-qm', 'more')
		for (const name of ['a.env', 'b.env', 'c.env', 'd.env']) {
			writeFileSync(join(dir, name), 'changed\n')
		}
		let turn = 0
		let going = true
		const count = () => {
			turn += 1
			if (going) setImmediate(count)
		}
		count()
		const asked: number[] = []
		await workspaceDiff(dir, {
			mayRead: () => {
				asked.push(turn)
				return 'refused'
			},
		})
		going = false
		expect(asked).toHaveLength(4)
		expect(new Set(asked).size).toBe(4)
	})

	it('starts no git once nobody waits for the answer', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'kept.txt'), 'changed\n')
		const stop = new AbortController()
		const stopped = workspaceDiff(dir, { signal: stop.signal })
		stop.abort()
		expect(await stopped).toMatchObject({ kind: 'unavailable' })
		expect(await workspaceDiff(dir, { signal: stop.signal })).toMatchObject({
			kind: 'unavailable',
			reason: expect.stringContaining('stopped'),
		})
	})

	it('lists an untracked file, which no diff would show', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'brand-new.txt'), 'hello\n')

		const diff = await changes(dir)
		expect(diff.files).toMatchObject([
			{ path: 'brand-new.txt', untracked: true, hunks: [{ lines: ['+hello'] }] },
		])
	})

	it('renders non-ASCII names and keeps their hunks separate', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'çalışma notları.md'), 'eski satır\n')
		git(dir, 'add', '.')
		git(dir, 'commit', '-qm', 'add notes')

		writeFileSync(join(dir, 'kept.txt'), 'changed\n')
		writeFileSync(join(dir, 'çalışma notları.md'), 'yeni satır\nikinci yeni\n')
		writeFileSync(join(dir, 'görev listesi.txt'), 'untracked\n')

		const { summary, diff } = renderChanges(await workspaceDiff(dir))
		expect(diff?.files?.map((file) => file.heading)).toEqual([
			'kept.txt +1 −1',
			'çalışma notları.md +2 −1',
			'görev listesi.txt +1 · new, not tracked',
		])
		expect(summary).toContain('çalışma notları.md')
		expect(summary).toContain('görev listesi.txt')
	})

	it.each([
		['diff.noprefix', '[diff]\nnoprefix = true\n'],
		['diff.mnemonicPrefix', '[diff]\nmnemonicPrefix = true\n'],
		['color.ui=always', '[color]\nui = always\n'],
	])('keeps the patch with %s', async (_setting, globalConfig) => {
		const dir = repo({ globalConfig })
		writeFileSync(join(dir, 'kept.txt'), 'changed\n')
		const { detail } = renderChanges(await workspaceDiff(dir))
		expect(detail).toEqual(['kept.txt +1 −1', ' 1 -original', ' 1 +changed'])
	})

	it.each(['sha1', 'sha256'])(
		'includes working-tree edits before the first %s commit',
		async (objectFormat) => {
			const dir = repo({ commit: false, objectFormat })
			writeFileSync(join(dir, 'a.txt'), 'staged\n')
			git(dir, 'add', 'a.txt')
			writeFileSync(join(dir, 'a.txt'), 'edited after staging\n')
			writeFileSync(join(dir, 'b.txt'), 'untracked\n')

			const diff = await changes(dir)
			expect(diff.files).toMatchObject([
				{ path: 'a.txt', added: 1, hunks: [{ newStart: 1, lines: ['+edited after staging'] }] },
				{ path: 'b.txt', untracked: true },
			])
		},
	)

	it.each(['', '[diff]\nrelative = true\n'])(
		'lists repository-wide paths from a subfolder (global config %j)',
		async (globalConfig) => {
			const dir = repo({ globalConfig })
			const sub = join(dir, 'sub')
			mkdirSync(sub)
			writeFileSync(join(dir, 'kept.txt'), 'changed\n')
			writeFileSync(join(dir, 'new-at-root.txt'), 'new\n')
			writeFileSync(join(sub, 'görev listesi.txt'), 'new\n')

			const diff = await changes(sub)
			expect(diff.files.map((file) => file.path)).toEqual([
				'kept.txt',
				'new-at-root.txt',
				'sub/görev listesi.txt',
			])
		},
	)

	it('has no file and no problem for a clean tree', async () => {
		const diff = await changes(repo())
		expect(diff.files).toEqual([])
		expect(diff.problems).toEqual([])
	})
})

describe('renderChanges', () => {
	it('says it cannot tell, rather than showing an empty diff', async () => {
		const plain = mkdtempSync(join(tmpdir(), 'namzu-not-a-repo-'))
		dirs.push(plain)
		const { summary } = renderChanges(await workspaceDiff(plain))
		expect(summary).toMatch(/Cannot read a diff/)
		expect(summary).not.toMatch(/clean/)
	})

	it('says the tree is clean when it is', async () => {
		const { summary, detail } = renderChanges(await workspaceDiff(repo()))
		expect(summary).toMatch(/clean/)
		expect(detail).toEqual([])
	})

	it('states that the answer covers the whole tree, not only the agent', async () => {
		// Printed on every non-empty answer. Without it an operator reads their
		// own uncommitted work as the agent's, which is the one misreading this
		// command can cause and cannot detect.
		const dir = repo()
		writeFileSync(join(dir, 'kept.txt'), 'changed\n')
		const { summary } = renderChanges(await workspaceDiff(dir))
		expect(summary).toMatch(/not only what the agent changed/)
	})

	it('puts the patch in the collapsible body, not the summary line', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'kept.txt'), 'changed\n')
		const { summary, detail } = renderChanges(await workspaceDiff(dir))
		expect(detail.join('\n')).toContain('+changed')
		expect(summary).not.toContain('+ changed')
	})

	it('names untracked files in the summary, where they cannot be missed', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'brand-new.txt'), 'hello\n')
		const { summary } = renderChanges(await workspaceDiff(dir))
		expect(summary).toContain('brand-new.txt')
		expect(summary).toMatch(/not tracked/)
	})

	it('says when not all of the change is printed rather than ending mid-hunk', () => {
		const { detail } = renderChanges(
			changeSet([
				{
					path: 'f',
					added: 1,
					removed: 0,
					tags: [],
					hunks: [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, lines: ['+a'] }],
					notice: 'More lines of this file are not shown here.',
				},
			]),
		)
		expect(detail.join('\n')).toMatch(/not all of the change/)
	})
})

describe('the patch as rows', () => {
	it('decodes quoted Git paths and starts a new file at each header', () => {
		const patch = [
			'diff --git a/kept.txt b/kept.txt',
			'@@ -1 +1 @@',
			'-old',
			'+new',
			String.raw`diff --git "a/\303\247\t\".txt" "b/\303\247\t\".txt"`,
			'@@ -1 +1,2 @@',
			'-before',
			'+after',
			'+more',
		].join('\n')
		expect(parsePatch(patch)).toMatchObject([
			{ path: 'kept.txt', added: 1, removed: 1 },
			{ path: 'ç\t".txt', added: 2, removed: 1 },
		])
	})

	it('takes no lines from a file header it cannot parse', () => {
		// The file is still listed from git's own list, and says its lines were not read.
		const patch = 'diff --git file.txt file.txt\n@@ -1 +1 @@\n-old\n+new\n'
		expect(parsePatch(patch)).toEqual([])
	})

	it('groups the body per file under a plain header with its counts', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'kept.txt'), 'changed\nmore\n')
		const { detail, diff } = renderChanges(await workspaceDiff(dir))
		expect(detail).toEqual(['kept.txt +2 −1', ' 1 -original', ' 1 +changed', ' 2 +more'])
		expect(detail.join('\n')).not.toMatch(/diff --git|^@@|^---|^\+\+\+/mu)
		expect(diff).toMatchObject({ mode: 'hunks', preview: 40 })
		expect(diff?.files?.map((file) => file.heading)).toEqual(['kept.txt +2 −1'])
	})

	it('keeps files apart with a blank row and puts a gap between hunks', () => {
		const patch = [
			'diff --git a/a.txt b/a.txt',
			'index 1..2 100644',
			'--- a/a.txt',
			'+++ b/a.txt',
			'@@ -1,2 +1,2 @@',
			' keep',
			'-old',
			'+new',
			'@@ -40,2 +40,2 @@',
			' keep',
			'-old2',
			'+new2',
			'diff --git a/b.txt b/b.txt',
			'@@ -1 +1 @@',
			'-x',
			'+y',
			'diff --git a/b.png b/b.png',
			'Binary files a/b.png and b/b.png differ',
		].join('\n')
		const files = parsePatch(patch).map((file) => ({
			path: file.path,
			added: file.added,
			removed: file.removed,
			tags: file.binary ? ['binary'] : [],
			hunks: file.hunks,
		}))
		const { summary, detail } = renderChanges(changeSet(files))
		expect(detail).toEqual([
			'a.txt +2 −2',
			' 1  keep',
			' 2 -old',
			' 2 +new',
			'...',
			' 40  keep',
			' 41 -old2',
			' 41 +new2',
			'',
			'b.txt +1 −1',
			' 1 -x',
			' 1 +y',
		])
		// A file with no lines to draw is named in the summary.
		expect(summary).toContain('b.png · binary')
	})
})

describe('the repositories of a session', () => {
	/** A folder that is not a repository, holding `names` as repositories. */
	function holding(...names: string[]): string {
		const root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-diff-repos-')))
		dirs.push(root)
		for (const name of names) {
			mkdirSync(join(root, name), { recursive: true })
			git(join(root, name), 'init', '-q')
		}
		return root
	}

	it('are those directly inside a start folder that is not one, then the added folders', async () => {
		const start = holding('web', 'api')
		mkdirSync(join(start, 'notes'))
		const other = holding('api')

		const found = await sessionRepositories(start, [join(other, 'api'), join(start, 'web')])

		expect(found.map((each) => each.root)).toEqual([
			join(start, 'api'),
			join(start, 'web'),
			join(other, 'api'),
		])
		const [first, second, third] = found.map((each) => each.name)
		expect(second).toBe('web')
		expect(first).not.toBe(third)
		expect(found.some((each) => each.holdsWorkingFolder)).toBe(false)
	})

	it('start with the one the working folder is in', async () => {
		const start = holding('app')
		const added = holding('lib')
		mkdirSync(join(start, 'app', 'src'))

		const found = await sessionRepositories(join(start, 'app', 'src'), [added])

		expect(found).toEqual([
			{ root: join(start, 'app'), name: 'app', holdsWorkingFolder: true },
			{ root: join(added, 'lib'), name: 'lib' },
		])
	})

	it('list their changes under their own names', () => {
		const set = changeSet([{ path: 'a.ts', added: 1, removed: 0 } as never])

		const merged = mergeRepositoryChanges([
			{ name: 'web', set },
			{ name: 'api', set: { kind: 'unavailable', reason: 'gone' } },
		])

		expect(merged).toMatchObject({
			kind: 'changes',
			files: [{ path: 'web/a.ts' }],
			problems: ['api: gone'],
		})
	})
})
