import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SCAN_LIMITS } from '../shared/first-run-protocol.js'
import {
	type ScanEnvironment,
	excluded,
	normalizeHistoryPath,
	originAddress,
	remoteName,
	scanProjects,
	workingFolderOf,
} from './project-scan.js'

const MARKER = 'MESSAGE-TEXT-MARKER-4f1c'
const SECRET = 'hunter2-credential'

describe('normalizeHistoryPath', () => {
	it('keeps a POSIX path on Linux and maps a drive path to /mnt', () => {
		expect(normalizeHistoryPath('/home/a/work/../app', 'linux')).toBe('/home/a/app')
		expect(normalizeHistoryPath('C:\\Users\\a\\app', 'linux')).toBe('/mnt/c/Users/a/app')
		expect(normalizeHistoryPath('d:/code/x', 'linux')).toBe('/mnt/d/code/x')
	})
	it('keeps a drive path on Windows and maps /mnt/<drive> back', () => {
		expect(normalizeHistoryPath('c:\\Users\\a\\app', 'win32')).toBe('C:\\Users\\a\\app')
		expect(normalizeHistoryPath('/mnt/c/Users/a/app', 'win32')).toBe('C:\\Users\\a\\app')
		expect(normalizeHistoryPath('\\\\wsl.localhost\\Ubuntu\\home\\a\\app', 'win32')).toBe(
			'\\\\wsl.localhost\\Ubuntu\\home\\a\\app',
		)
	})
	it('never reaches for another machine or a device on Windows', () => {
		// A history file can name any path; looking at a network share would send this person's
		// sign-in to whatever server the file names.
		expect(normalizeHistoryPath('\\\\attacker.example\\share\\app', 'win32')).toBeUndefined()
		expect(normalizeHistoryPath('\\\\10.0.0.9\\c$', 'win32')).toBeUndefined()
		expect(normalizeHistoryPath('\\\\?\\UNC\\attacker.example\\share', 'win32')).toBeUndefined()
		expect(normalizeHistoryPath('\\\\.\\pipe\\x', 'win32')).toBeUndefined()
		expect(normalizeHistoryPath('//attacker.example/share/app', 'win32')).toBeUndefined()
	})
	it('drops what cannot be a folder here', () => {
		expect(normalizeHistoryPath('relative/dir', 'linux')).toBeUndefined()
		expect(normalizeHistoryPath('/home/a/\u0000x', 'linux')).toBeUndefined()
		expect(normalizeHistoryPath('/home/a/x', 'win32')).toBeUndefined()
		expect(normalizeHistoryPath('', 'linux')).toBeUndefined()
		expect(normalizeHistoryPath(`/${'a'.repeat(SCAN_LIMITS.pathChars)}`, 'linux')).toBeUndefined()
	})
})

describe('remoteName', () => {
	it('reads owner and name from the common address forms', () => {
		expect(remoteName('git@github.com:acme/atlas-api.git')).toBe('acme/atlas-api')
		expect(remoteName('https://github.com/acme/atlas-web')).toBe('acme/atlas-web')
		expect(remoteName('ssh://git@host.example:2222/team/sub/repo.git')).toBe('sub/repo')
	})
	it('never lets a credential through', () => {
		const result = remoteName(`https://user:${SECRET}@example.com/acme/repo.git`)
		expect(result).toBe('acme/repo')
		expect(result).not.toContain(SECRET)
		expect(remoteName(`https://${SECRET}@example.com/acme/repo`)).toBe('acme/repo')
	})
	it('returns nothing for text that is not an address', () => {
		expect(remoteName('')).toBeUndefined()
		expect(remoteName('not a remote')).toBeUndefined()
		expect(remoteName('https://example.com/only')).toBeUndefined()
		expect(remoteName(`https://example.com/${'a'.repeat(5000)}/b`)).toBeUndefined()
	})
})

describe('originAddress', () => {
	it('reads the origin url and ignores other remotes', () => {
		const config = [
			'[core]',
			'\tbare = false',
			'[remote "upstream"]',
			'\turl = https://example.com/other/one.git',
			'[remote "origin"]',
			'\turl = git@example.com:acme/app.git',
			'\tfetch = +refs/heads/*:refs/remotes/origin/*',
		].join('\n')
		expect(originAddress(config)).toBe('git@example.com:acme/app.git')
		expect(originAddress('[core]\n\tbare = false')).toBeUndefined()
	})
})

describe('workingFolderOf', () => {
	it('finds the folder in a top-level or nested field and ignores message text', () => {
		const message = JSON.stringify({ type: 'user', message: { content: MARKER } })
		expect(workingFolderOf([message, JSON.stringify({ cwd: '/a/b', text: MARKER })])).toBe('/a/b')
		expect(workingFolderOf([JSON.stringify({ payload: { cwd: '/c/d' } })])).toBe('/c/d')
		expect(workingFolderOf([message])).toBeUndefined()
	})
	it('skips damaged records and stops after the record limit', () => {
		expect(workingFolderOf(['{"cwd": ', JSON.stringify({ cwd: '/ok' })])).toBe('/ok')
		const many = Array.from({ length: SCAN_LIMITS.fileRecords }, () => '{"type":"x"}')
		expect(workingFolderOf([...many, JSON.stringify({ cwd: '/late' })])).toBeUndefined()
	})
})

describe('scanProjects', () => {
	let root: string
	let home: string
	let env: ScanEnvironment
	const folder = (...parts: string[]) => {
		const path = join(root, 'work', ...parts)
		mkdirSync(path, { recursive: true })
		return path
	}
	const perFolder = (slug: string, cwd: string, daysAgo: number, extra = '') => {
		const dir = join(home, '.claude', 'projects', slug)
		mkdirSync(dir, { recursive: true })
		const file = join(dir, `${slug}-${daysAgo}.jsonl`)
		writeFileSync(
			file,
			`${JSON.stringify({ type: 'summary', text: MARKER })}\n${JSON.stringify({ cwd, text: MARKER })}\n${extra}`,
		)
		const when = new Date(Date.now() - daysAgo * 86_400_000)
		utimesSync(file, when, when)
	}
	const perDay = (day: string, name: string, cwd: string) => {
		const dir = join(home, '.codex', 'sessions', '2026', '12', day)
		mkdirSync(dir, { recursive: true })
		writeFileSync(
			join(dir, name),
			`${JSON.stringify({ type: 'session_meta', payload: { cwd, note: MARKER } })}\n`,
		)
	}
	const git = (dir: string, url: string) => {
		mkdirSync(join(dir, '.git'), { recursive: true })
		writeFileSync(join(dir, '.git', 'config'), `[remote "origin"]\n\turl = ${url}\n`)
	}
	beforeAll(() => {
		root = mkdtempSync(join(tmpdir(), 'namzu-scan-'))
		home = join(root, 'home')
		mkdirSync(home, { recursive: true })
		env = {
			platform: process.platform,
			home,
			env: {},
			own: [join(root, 'userdata')],
			tmp: ['/definitely/not/here'],
			now: () => Date.now(),
		}
	})
	afterAll(() => rmSync(root, { recursive: true, force: true }))

	it('lists folders from both sources, newest first, with remotes and no message text', async () => {
		const atlas = folder('atlas')
		git(atlas, `https://user:${SECRET}@example.com/acme/atlas.git`)
		const recipe = folder('recipe')
		const gone = join(root, 'work', 'vanished')
		perFolder('atlas', atlas, 2)
		perFolder('atlas', atlas, 4)
		perFolder('recipe', recipe, 9)
		perFolder('vanished', gone, 1)
		perDay('05', 'a.jsonl', atlas)
		const result = await scanProjects(env)
		const paths = result.folders.map((item) => item.path)
		expect(paths).toContain(atlas)
		expect(paths).toContain(recipe)
		expect(paths).not.toContain(gone)
		const first = result.folders.find((item) => item.path === atlas)
		expect(first?.remote).toBe('acme/atlas')
		expect(first?.count).toBe(3)
		expect(first?.display.startsWith('~')).toBe(false)
		expect(result.folders[0]?.lastUsedAt).toBeGreaterThanOrEqual(
			result.folders.at(-1)?.lastUsedAt ?? 0,
		)
		const text = JSON.stringify(result)
		expect(text).not.toContain(MARKER)
		expect(text).not.toContain(SECRET)
		expect(Object.keys(first ?? {}).sort()).toEqual(
			['count', 'display', 'lastUsedAt', 'name', 'path', 'remote'].sort(),
		)
	})

	it('merges a linked worktree into its main checkout', async () => {
		const main = folder('mono')
		git(main, 'git@example.com:acme/mono.git')
		const tree = folder('mono-feature')
		mkdirSync(join(main, '.git', 'worktrees', 'feature'), { recursive: true })
		writeFileSync(join(tree, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'feature')}\n`)
		perFolder('mono-tree', tree, 1)
		perFolder('mono-main', main, 3)
		const result = await scanProjects(env)
		expect(result.folders.filter((item) => item.name === 'mono-feature')).toHaveLength(0)
		const merged = result.folders.find((item) => item.path === main)
		expect(merged?.remote).toBe('acme/mono')
		expect(merged?.count).toBe(2)
	})

	it('does not let a crafted pointer file stand in another folder', async () => {
		const other = folder('someone-elses')
		git(other, 'git@example.com:acme/private.git')
		const tree = folder('crafted')
		// Not a linked worktree: a folder outside any `.git/worktrees` that only claims to be one.
		const decoy = join(home, 'decoy-git-dir')
		mkdirSync(decoy, { recursive: true })
		writeFileSync(join(decoy, 'commondir'), join(other, '.git'))
		writeFileSync(join(tree, '.git'), `gitdir: ${decoy}\n`)
		perFolder('crafted', tree, 1)
		const result = await scanProjects(env)
		const found = result.folders.find((item) => item.path === tree)
		expect(found).toBeDefined()
		expect(found?.remote).toBeUndefined()
		expect(result.folders.find((item) => item.path === other)).toBeUndefined()
	})

	it('survives a huge file, a binary file, a folder that is a file and a link out', async () => {
		const dir = join(home, '.claude', 'projects', 'junk')
		mkdirSync(dir, { recursive: true })
		writeFileSync(
			join(dir, 'huge.jsonl'),
			`${'x'.repeat(SCAN_LIMITS.fileBytes + 10)}\n{"cwd":"/never"}\n`,
		)
		writeFileSync(join(dir, 'binary.jsonl'), Buffer.from([0, 255, 1, 2, 3, 10, 0, 0]))
		writeFileSync(join(home, '.claude', 'projects', 'a-file'), 'not a folder')
		const outside = folder('outside')
		const target = join(root, 'elsewhere')
		mkdirSync(target, { recursive: true })
		writeFileSync(join(target, 'one.jsonl'), `${JSON.stringify({ cwd: outside })}\n`)
		symlinkSync(target, join(home, '.claude', 'projects', 'linked'), 'dir')
		symlinkSync(join(target, 'one.jsonl'), join(dir, 'linked.jsonl'))
		const result = await scanProjects(env)
		expect(result.folders.map((item) => item.path)).not.toContain('/never')
		expect(result.folders.map((item) => item.path)).not.toContain(outside)
	})

	it('never offers the home folder, a root, Downloads or a folder of Namzu', async () => {
		const downloads = join(home, 'Downloads', 'stuff')
		mkdirSync(downloads, { recursive: true })
		const own = join(root, 'userdata', 'scratch')
		mkdirSync(own, { recursive: true })
		perFolder('home', home, 1)
		perFolder('root', '/', 1)
		perFolder('downloads', downloads, 1)
		perFolder('own', own, 1)
		const paths = (await scanProjects(env)).folders.map((item) => item.path)
		for (const bad of [home, '/', downloads, own]) expect(paths).not.toContain(bad)
	})

	it('stops when its time is up and says so', async () => {
		let tick = 0
		const slow = {
			...env,
			now: () => {
				tick += 4000
				return tick
			},
			budgetMs: 5000,
		}
		const result = await scanProjects(slow)
		expect(result.truncated).toBe(true)
	})

	it('finds nothing in a profile with no history', async () => {
		const empty = mkdtempSync(join(root, 'empty-'))
		const result = await scanProjects({ ...env, home: empty })
		expect(result).toEqual({ folders: [], truncated: false })
	})
})

describe('excluded', () => {
	const base: ScanEnvironment = {
		platform: 'linux',
		home: '/home/a',
		env: {},
		own: ['/home/a/.config/app'],
		tmp: ['/tmp'],
		now: () => 0,
	}
	it('excludes temp folders unless the home folder is inside one', () => {
		expect(excluded('/tmp/x', base)).toBe(true)
		expect(excluded('/tmp/home/work/x', { ...base, home: '/tmp/home' })).toBe(false)
		expect(excluded('/tmp/home', { ...base, home: '/tmp/home' })).toBe(true)
	})
	it('excludes a drive root of a mounted Windows drive', () => {
		expect(excluded('/mnt/c', base)).toBe(true)
		expect(excluded('/mnt/c/Users/a/app', base)).toBe(false)
	})
	it('compares Windows paths without regard to case', () => {
		const win: ScanEnvironment = {
			...base,
			platform: 'win32',
			home: 'C:\\Users\\A',
			tmp: [],
			own: [],
		}
		expect(excluded('c:\\users\\a', win)).toBe(true)
		expect(excluded('C:\\', win)).toBe(true)
		expect(excluded('C:\\Users\\A\\Downloads\\x', win)).toBe(true)
		expect(excluded('C:\\Users\\A\\code\\app', win)).toBe(false)
	})
})
