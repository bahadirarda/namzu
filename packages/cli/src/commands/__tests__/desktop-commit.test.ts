import { execFile, execFileSync } from 'node:child_process'
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	COMMIT_DIFF_CAP,
	type CommitFile,
	cleanCommitMessage,
	createProjectCommit,
	isLocalSettingsPath,
	normalizeCommitPaths,
	parseStatus,
	plainCommitMessage,
} from '../desktop-commit.js'

const dirs: string[] = []
afterEach(() => {
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

/** A throwaway repository with its own identity: the person's own git settings are never read or written. */
function repo(): string {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-commit-'))
	dirs.push(dir)
	const git = (...args: string[]) =>
		execFileSync('git', args, {
			cwd: dir,
			stdio: 'pipe',
			env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
		})
	git('init', '-q', '-b', 'trunk')
	git('config', 'user.name', 'Fixture')
	git('config', 'user.email', 'fixture@example.invalid')
	git('config', 'commit.gpgsign', 'false')
	writeFileSync(join(dir, 'a.txt'), 'one\n')
	writeFileSync(join(dir, 'b.txt'), 'one\n')
	git('add', '.')
	git('commit', '-q', '-m', 'Start')
	return dir
}
const git = (dir: string, ...args: string[]) =>
	execFileSync('git', args, {
		cwd: dir,
		encoding: 'utf8',
		env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
	})

const trusted = () => true

/** What the window sends back with a commit: each listed file as it was shown. */
const fingerprintsOf = (files: readonly CommitFile[]) =>
	Object.fromEntries(files.map((file) => [file.path, file.fingerprint]))

describe('which paths the window may name', () => {
	const cwd = '/work/demo'
	it('keeps paths inside the folder, as project-relative POSIX paths, once each', () => {
		expect(
			normalizeCommitPaths(cwd, ['a.txt', '/work/demo/src/b.ts', './a.txt', 'src//c.ts']),
		).toEqual(['a.txt', 'src/b.ts', 'src/c.ts'])
	})
	it('drops what leads out, what starts with a dash, git’s own folder and what is not a path', () => {
		expect(
			normalizeCommitPaths(cwd, [
				'../x',
				'a/../../x',
				'/etc/passwd',
				'/work/demo/../other/x',
				'-rf',
				'--amend',
				'.git/config',
				'.git',
				'',
				'a\0b',
				7,
				null,
			]),
		).toEqual([])
	})
})

describe('reading git’s status', () => {
	it('reads each change, and keeps the old name of a rename with the new one', () => {
		const out = ' M a.txt\0A  new.txt\0?? loose.txt\0 D gone.txt\0R  to.txt\0from.txt\0'
		expect(parseStatus(out)).toEqual([
			{ path: 'a.txt', state: 'modified', untracked: false },
			{ path: 'new.txt', state: 'added', untracked: false },
			{ path: 'loose.txt', state: 'added', untracked: true },
			{ path: 'gone.txt', state: 'deleted', untracked: false },
			{ path: 'to.txt', state: 'renamed', untracked: false, oldPath: 'from.txt' },
		])
	})
})

describe('the message', () => {
	it('is plain and deterministic when no model answers', () => {
		const file = (path: string, state: CommitFile['state'] = 'modified') => ({ path, state })
		expect(plainCommitMessage([])).toBe('Update files')
		expect(plainCommitMessage([file('src/a.ts')])).toBe('Update a.ts')
		expect(plainCommitMessage([file('a.ts', 'added'), file('b.ts', 'added')])).toBe(
			'Add a.ts, b.ts',
		)
		expect(plainCommitMessage([file('a.ts', 'deleted')])).toBe('Remove a.ts')
		expect(plainCommitMessage(['a', 'b', 'c', 'd'].map((n) => file(n)))).toBe('Update 4 files')
	})
	it('cleans a model’s reply', () => {
		expect(cleanCommitMessage(undefined)).toBeUndefined()
		expect(cleanCommitMessage('   ')).toBeUndefined()
		expect(cleanCommitMessage('```\nFix the parser\n```')).toBe('Fix the parser')
		expect(cleanCommitMessage('"Fix the parser"\u0007')).toBe('Fix the parser')
		expect(cleanCommitMessage('x'.repeat(9000))?.length).toBe(4000)
	})
})

describe('the preview', () => {
	it('lists only the files the conversation changed that git still sees changed, and counts the rest', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n')
		writeFileSync(join(dir, 'b.txt'), 'by hand\n')
		writeFileSync(join(dir, 'new.txt'), 'fresh\n')
		const commit = createProjectCommit({ isTrusted: trusted })
		const preview = await commit.preview(dir, [
			'a.txt',
			'new.txt',
			'clean-but-named.txt',
			'../escape',
		])
		expect(preview.files.map((f) => `${f.state}:${f.path}`).sort()).toEqual([
			'added:new.txt',
			'modified:a.txt',
		])
		expect(preview.otherDirty).toBe(1)
		expect(preview.branch).toBe('trunk')
		expect(preview.detached).toBe(false)
		expect(preview.blocker).toBeUndefined()
		expect(preview.suggestedMessage).toBe('Update a.txt, new.txt')
		expect(preview.messageSource).toBe('plain')
	})

	it('leaves files that look like secrets out of the list and out of the message request', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n')
		writeFileSync(join(dir, '.env'), 'TOKEN=hunter2\n')
		writeFileSync(join(dir, 'server.pem'), 'PRIVATE\n')
		const suggest = vi.fn(
			async (_request: unknown, _signal?: AbortSignal, _session?: string) => 'Add two lines',
		)
		const commit = createProjectCommit({ isTrusted: trusted, suggest })
		const preview = await commit.preview(dir, ['a.txt', '.env', 'server.pem'], 's1', {
			others: true,
		})
		expect(preview.files.map((f) => f.path)).toEqual(['a.txt'])
		expect(preview.skippedSecrets).toBe(2)
		// The preview asks no model: a blank message is written by the commit.
		expect(suggest).not.toHaveBeenCalled()
		expect(preview.suggestedMessage).toBe('Update a.txt')
		expect(preview.messageSource).toBe('plain')
		const result = await commit.commit(dir, {
			paths: ['a.txt'],
			message: '  ',
			fingerprints: fingerprintsOf(preview.files),
			sessionId: 's1',
		})
		expect(result.subject).toBe('Add two lines')
		const sent = JSON.stringify(suggest.mock.calls[0]?.[0])
		expect(sent).toContain('a.txt')
		expect(sent).not.toContain('hunter2')
		expect(sent).not.toContain('PRIVATE')
		expect(sent).not.toContain('.env')
		expect(suggest.mock.calls[0]?.[2]).toBe('s1')
	})

	it('leaves Namzu’s settings for this computer out of the list, the message request and the commit', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n')
		mkdirSync(join(dir, '.namzu'))
		writeFileSync(join(dir, '.namzu', 'settings.local.json'), '{"permissions":{"bash":"allow"}}\n')
		writeFileSync(join(dir, 'namzu.config.local.json'), '{"quiet":true}\n')
		const suggest = vi.fn(async (_request: unknown) => 'Add a line')
		const commit = createProjectCommit({ isTrusted: trusted, suggest })
		const preview = await commit.preview(
			dir,
			['a.txt', '.namzu/settings.local.json', 'namzu.config.local.json'],
			undefined,
			{ others: true },
		)
		expect(preview.files.map((f) => f.path)).toEqual(['a.txt'])
		expect(preview.skippedLocalSettings).toBe(2)
		expect(preview.skippedSecrets).toBe(0)
		await expect(
			commit.commit(dir, {
				paths: ['a.txt', '.namzu/settings.local.json'],
				message: 'Add a line',
				fingerprints: {},
			}),
		).rejects.toThrow(/never committed from here/)
		expect(suggest).not.toHaveBeenCalled()
		await commit.commit(dir, {
			paths: ['a.txt'],
			message: '',
			fingerprints: fingerprintsOf(preview.files),
		})
		expect(suggest).toHaveBeenCalledOnce()
		expect(JSON.stringify(suggest.mock.calls[0]?.[0])).not.toContain('permissions')
		expect(git(dir, 'show', '--name-only', '--format=', 'HEAD').trim()).toBe('a.txt')
		expect(isLocalSettingsPath('sub/.namzu/settings.local.json.lock')).toBe(true)
		expect(isLocalSettingsPath('namzu.config.local.json.1234.tmp')).toBe(true)
		expect(isLocalSettingsPath('.namzu/settings.json')).toBe(false)
		expect(isLocalSettingsPath('docs/namzu.config.local.json.md')).toBe(false)
	})

	it('caps what the model is shown', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'a.txt'), `${'line\n'.repeat(5000)}`)
		const suggest = vi.fn(async (_request: { diff: string }) => 'Grow a')
		const commit = createProjectCommit({ isTrusted: trusted, suggest })
		const preview = await commit.preview(dir, ['a.txt'], undefined, { others: true })
		await commit.commit(dir, {
			paths: ['a.txt'],
			message: '',
			fingerprints: fingerprintsOf(preview.files),
		})
		expect(suggest.mock.calls[0]?.[0].diff.length).toBeLessThanOrEqual(COMMIT_DIFF_CAP)
	})

	it('falls back to the plain message when the model fails, answers nothing or is slow to fail', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n')
		for (const suggest of [
			async () => {
				throw new Error('offline')
			},
			async () => undefined,
			async () => '   ',
		]) {
			writeFileSync(join(dir, 'a.txt'), `${readFileSync(join(dir, 'a.txt'), 'utf8')}more\n`)
			const commit = createProjectCommit({ isTrusted: trusted, suggest })
			const preview = await commit.preview(dir, ['a.txt'])
			const result = await commit.commit(dir, {
				paths: ['a.txt'],
				message: '',
				fingerprints: fingerprintsOf(preview.files),
			})
			expect(result.subject).toBe('Update a.txt')
		}
	})

	it('asks the model only when there is something to commit', async () => {
		const dir = repo()
		const suggest = vi.fn(async () => 'x')
		const commit = createProjectCommit({ isTrusted: trusted, suggest })
		const preview = await commit.preview(dir, ['a.txt'])
		expect(preview.blocker).toBe('Nothing to commit from this conversation.')
		await expect(
			commit.commit(dir, { paths: ['a.txt'], message: '', fingerprints: {} }),
		).rejects.toThrow(/no longer has changes/)
		expect(suggest).not.toHaveBeenCalled()
	})

	it('refuses an untrusted folder without running git, and says a folder that is no repository is none', async () => {
		const run = vi.fn()
		const untrusted = await createProjectCommit({ isTrusted: () => false, git: run }).preview(
			'/x',
			['a'],
		)
		expect(untrusted.blocker).toBe('Trust this folder to commit in it.')
		expect(run).not.toHaveBeenCalled()
		const plain = mkdtempSync(join(tmpdir(), 'namzu-nogit-'))
		dirs.push(plain)
		const none = await createProjectCommit({ isTrusted: trusted }).preview(plain, ['a'])
		expect(none.blocker).toBe('Commit needs a Git repository.')
	})

	it('names a merge in progress as the reason, and a detached head as such', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n')
		writeFileSync(join(dir, '.git', 'MERGE_HEAD'), `${git(dir, 'rev-parse', 'HEAD')}`)
		const merging = await createProjectCommit({ isTrusted: trusted }).preview(dir, ['a.txt'])
		expect(merging.blocker).toMatch(/merge, rebase, cherry-pick or revert is in progress/)
		execFileSync('rm', [join(dir, '.git', 'MERGE_HEAD')])
		git(dir, 'checkout', '-q', '--detach')
		const detached = await createProjectCommit({ isTrusted: trusted }).preview(dir, ['a.txt'])
		expect(detached).toMatchObject({ detached: true, branch: null })
	})
})

describe('the commit', () => {
	it('commits only the confirmed files with the message as written, leaving other changes dirty', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n')
		writeFileSync(join(dir, 'b.txt'), 'by hand\n')
		writeFileSync(join(dir, 'new.txt'), 'fresh\n')
		const commit = createProjectCommit({ isTrusted: trusted })
		const preview = await commit.preview(dir, ['a.txt', 'new.txt'])
		const before = git(dir, 'config', '--list', '--local')
		const result = await commit.commit(dir, {
			paths: ['a.txt', 'new.txt'],
			message: '  Add the second line  ',
			fingerprints: Object.fromEntries(preview.files.map((f) => [f.path, f.fingerprint])),
		})
		expect(result.subject).toBe('Add the second line')
		expect(git(dir, 'log', '-1', '--format=%s').trim()).toBe('Add the second line')
		expect(
			git(dir, 'show', '--name-only', '--format=', 'HEAD').split('\n').filter(Boolean).sort(),
		).toEqual(['a.txt', 'new.txt'])
		expect(git(dir, 'status', '--porcelain').trim()).toBe('M b.txt')
		// Nothing about the repository's settings changed, and there is nowhere it could have pushed to.
		expect(git(dir, 'config', '--list', '--local')).toBe(before)
		expect(git(dir, 'remote')).toBe('')
	})

	it('lets the repository’s own hooks run, shows what a failing one said, and commits nothing', async () => {
		const dir = repo()
		const hook = join(dir, '.git', 'hooks', 'pre-commit')
		mkdirSync(join(dir, '.git', 'hooks'), { recursive: true })
		writeFileSync(hook, '#!/bin/sh\necho "hook says no" >&2\nexit 1\n')
		chmodSync(hook, 0o755)
		writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n')
		const commit = createProjectCommit({ isTrusted: trusted })
		const preview = await commit.preview(dir, ['a.txt'])
		await expect(
			commit.commit(dir, {
				paths: ['a.txt'],
				message: 'Try',
				fingerprints: { 'a.txt': preview.files[0]?.fingerprint },
			}),
		).rejects.toThrow(/hook says no/)
		expect(git(dir, 'log', '--format=%s').trim()).toBe('Start')
	})

	it('takes nothing out of a folder that now stands where a committed file was removed', async () => {
		const dir = repo()
		writeFileSync(join(dir, '.gitignore'), '*.log\n')
		git(dir, 'add', '.gitignore')
		git(dir, 'commit', '-q', '-m', 'Ignore logs')
		// A rename of only the case goes through an index of its own, which adds ignored names too.
		git(dir, 'config', 'status.renames', 'true')
		git(dir, 'config', 'diff.renames', 'true')
		git(dir, 'mv', 'a.txt', 'A.txt')
		unlinkSync(join(dir, 'b.txt'))
		mkdirSync(join(dir, 'b.txt'))
		writeFileSync(join(dir, 'b.txt', 'run.log'), 'private\n')
		const commit = createProjectCommit({ isTrusted: trusted })
		const preview = await commit.preview(dir, ['A.txt', 'b.txt'])
		expect(preview.files).toContainEqual(
			expect.objectContaining({ path: 'A.txt', oldPath: 'a.txt' }),
		)
		await commit.commit(dir, {
			paths: ['A.txt', 'b.txt'],
			message: 'Rename one, remove one',
			fingerprints: fingerprintsOf(preview.files),
		})
		const named = (...args: string[]) =>
			git(dir, ...args)
				.split('\n')
				.filter(Boolean)
				.sort()
		// What was committed, and then what the person's own index holds afterwards.
		expect(named('ls-tree', '-r', '--name-only', 'HEAD')).toEqual(['.gitignore', 'A.txt'])
		expect(named('ls-files')).toEqual(['.gitignore', 'A.txt'])
	})

	it('refuses a file that changed after the preview, and one with no changes left', async () => {
		const dir = repo()
		writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n')
		const commit = createProjectCommit({ isTrusted: trusted })
		const preview = await commit.preview(dir, ['a.txt'])
		const fingerprints = { 'a.txt': preview.files[0]?.fingerprint }
		writeFileSync(join(dir, 'a.txt'), 'one\ntwo\nthree\n')
		await expect(
			commit.commit(dir, { paths: ['a.txt'], message: 'x', fingerprints }),
		).rejects.toThrow(/changed since you looked/)
		await expect(
			commit.commit(dir, { paths: ['b.txt'], message: 'x', fingerprints: {} }),
		).rejects.toThrow(/no longer has changes/)
		expect(git(dir, 'log', '--format=%s').trim()).toBe('Start')
	})

	it('refuses an empty message, no files, a secret file, a path that leads out, and an untrusted folder', async () => {
		const dir = repo()
		writeFileSync(join(dir, '.env'), 'T=1\n')
		const commit = createProjectCommit({ isTrusted: trusted })
		// A blank message is written for the person; something that is no text is refused.
		await expect(
			commit.commit(dir, { paths: ['a.txt'], message: undefined, fingerprints: {} }),
		).rejects.toThrow(/Write a commit message/)
		await expect(commit.commit(dir, { paths: [], message: 'x', fingerprints: {} })).rejects.toThrow(
			/at least one file/,
		)
		await expect(
			commit.commit(dir, { paths: ['../x'], message: 'x', fingerprints: {} }),
		).rejects.toThrow(/at least one file/)
		await expect(
			commit.commit(dir, { paths: ['.env'], message: 'x', fingerprints: {} }),
		).rejects.toThrow(/secret/)
		await expect(
			createProjectCommit({ isTrusted: () => false }).commit(dir, {
				paths: ['a.txt'],
				message: 'x',
				fingerprints: {},
			}),
		).rejects.toThrow(/Trust this folder/)
	})

	it('shows git’s own words when there is no identity, and never sets one', async () => {
		const dir = repo()
		git(dir, 'config', '--unset', 'user.name')
		git(dir, 'config', '--unset', 'user.email')
		writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n')
		const env = {
			...process.env,
			GIT_CONFIG_GLOBAL: '/dev/null',
			GIT_CONFIG_NOSYSTEM: '1',
			GIT_AUTHOR_NAME: '',
			GIT_COMMITTER_NAME: '',
			EMAIL: '',
		}
		const exec = (args: readonly string[], cwd: string) =>
			new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
				try {
					const stdout = execFileSync('git', [...args], {
						cwd,
						env,
						encoding: 'utf8',
						stdio: 'pipe',
					})
					resolve({ stdout, stderr: '' })
				} catch (error) {
					const failure = new Error('git failed') as Error & { output?: string }
					failure.output = String((error as { stderr?: Buffer }).stderr ?? '')
					reject(failure)
				}
			})
		const commit = createProjectCommit({ isTrusted: trusted, git: exec })
		const preview = await commit.preview(dir, ['a.txt'])
		await expect(
			commit.commit(dir, {
				paths: ['a.txt'],
				message: 'x',
				fingerprints: { 'a.txt': preview.files[0]?.fingerprint },
			}),
		).rejects.toThrow(/identity|tell me who you are|empty ident|Author identity unknown/i)
		expect(() => git(dir, 'config', 'user.name')).toThrow()
	})

	it('never runs the dangerous forms: the source has no add -A, no --no-verify and no push', () => {
		const source = readFileSync(new URL('../desktop-commit.ts', import.meta.url), 'utf8')
		for (const forbidden of [
			/'-A'/,
			/'--all'/,
			/--no-verify/,
			/'push'/,
			/'--amend'/,
			/'checkout'/,
			/user\.(name|email)/,
		])
			expect(source).not.toMatch(forbidden)
		// Each reset names its paths and only touches their index entries: after a commit of a rename
		// that changed nothing but the case of a name, and to take new files out of the index again
		// when the commit is refused. No branch and no file is moved by either.
		expect(source.match(/'reset'[^\]]*/g)).toEqual([
			"'reset', '-q', '--', ...all.map(literal)",
			"'reset', '-q', '--', ...fresh",
		])
	})
})

describe('a project folder whose own name is what protects its files', () => {
	/** A repository with a changed key file in `folder`, committed once before. */
	function withFile(folder: string, name: string) {
		const dir = repo()
		mkdirSync(join(dir, folder))
		writeFileSync(join(dir, folder, name), 'one\n')
		git(dir, 'add', '.')
		git(dir, 'commit', '-q', '-m', 'Folder')
		writeFileSync(join(dir, folder, name), 'two\n')
		return dir
	}

	it.each([
		['.aws', 'config'],
		['.namzu', 'settings.local.json'],
	])('lists, sends and commits nothing of %s opened as the project', async (folder, name) => {
		const dir = withFile(folder, name)
		const project = join(dir, folder)
		const suggest = vi.fn(async () => 'Change')
		const commit = createProjectCommit({ isTrusted: trusted, suggest })

		const preview = await commit.preview(project, [name])
		expect(preview.files).toEqual([])
		expect(suggest).not.toHaveBeenCalled()
		await expect(
			commit.commit(project, { paths: [name], message: 'x', fingerprints: {} }),
		).rejects.toThrow()

		git(dir, 'add', '.')
		const staged = await commit.preview(project, [], undefined, { others: true })
		expect(staged.staged?.blocker).toBeDefined()
		expect(git(dir, 'log', '-1', '--format=%s').trim()).toBe('Folder')
	})

	it('judges a folder reached through a link by the name it was opened under as well', async () => {
		const dir = withFile('plain', 'config')
		symlinkSync(join(dir, 'plain'), join(dir, '.aws'))
		const commit = createProjectCommit({ isTrusted: trusted })
		const preview = await commit.preview(join(dir, '.aws'), ['config'], undefined, { plain: true })
		expect(preview.files).toEqual([])
	})

	it('names a staged file outside the folder from the folder, so no two share a name', async () => {
		const dir = withFile('app', 'a.txt')
		writeFileSync(join(dir, 'a.txt'), 'two\n')
		git(dir, 'add', '.')
		git(dir, 'config', 'diff.relative', 'true')
		const commit = createProjectCommit({ isTrusted: trusted })
		const preview = await commit.preview(join(dir, 'app'), [], undefined, { others: true })
		expect(preview.staged?.files.map((file) => file.path).sort()).toEqual(['../a.txt', 'a.txt'])
		expect(preview.staged?.blocker).toBeDefined()
	})
})

describe('a preview that writes its own message', () => {
	/** A change the conversation made. */
	const changed = () => {
		const dir = repo()
		writeFileSync(join(dir, 'a.txt'), 'two\n')
		return dir
	}

	it('answers with the model’s, and with the plain one when no model answers', async () => {
		const dir = changed()
		const written = await createProjectCommit({
			isTrusted: trusted,
			suggest: async () => 'Say two',
		}).preview(dir, ['a.txt'])
		expect(written).toMatchObject({ suggestedMessage: 'Say two', messageSource: 'model' })

		const plain = await createProjectCommit({
			isTrusted: trusted,
			suggest: async () => undefined,
		}).preview(dir, ['a.txt'])
		expect(plain).toMatchObject({ suggestedMessage: 'Update a.txt', messageSource: 'plain' })
	})

	it.each([{ others: true }, { plain: true }])('asks no model with %o', async (ask) => {
		const suggest = vi.fn(async () => 'Say two')
		const commit = createProjectCommit({ isTrusted: trusted, suggest })
		const preview = await commit.preview(changed(), ['a.txt'], undefined, ask)
		expect(preview.messageSource).toBe('plain')
		expect(suggest).not.toHaveBeenCalled()
	})

	it('sends nothing of a file that changed while its diff was read', async () => {
		const dir = changed()
		const suggest = vi.fn(async () => 'Say two')
		const run = promisify(execFile)
		const commit = createProjectCommit({
			isTrusted: trusted,
			suggest,
			git: async (args, cwd, env) => {
				const out = await run('git', [...args], { cwd, env: { ...process.env, ...env } })
				if (args[0] === 'diff' && args[1] === 'HEAD')
					writeFileSync(join(dir, 'a.txt'), 'a token was pasted here\n')
				return out
			},
		})
		const preview = await commit.preview(dir, ['a.txt'])
		expect(preview.messageSource).toBe('plain')
		expect(suggest).not.toHaveBeenCalled()
	})
})
