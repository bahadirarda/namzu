import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateSessionId } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { git } from '../../__fixtures__/git-repo.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { createDesktopHostExtensions } from '../desktop-host.js'

/**
 * A folder added to a project has its own Changes and its own Commit. A request names it by path,
 * and only a folder the person added is read or written: any other path is refused.
 */

let root: string
let cwd: string
let added: string
let stranger: string

function repository(name: string): string {
	const dir = join(root, name)
	mkdirSync(dir)
	git(dir, 'init', '-q', '-b', 'main')
	git(dir, 'config', 'user.name', 'Test')
	git(dir, 'config', 'user.email', 'test@example.invalid')
	writeFileSync(join(dir, `${name}.txt`), 'one\n')
	git(dir, 'add', '.')
	git(dir, 'commit', '-q', '-m', 'start')
	writeFileSync(join(dir, `${name}.txt`), 'two\n')
	return dir
}
const committed = (dir: string) =>
	execFileSync('git', ['log', '--format=%s'], { cwd: dir, encoding: 'utf8' }).trim().split('\n')

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-repositories-')))
	mkdirSync(join(root, 'state'))
	mkdirSync(join(root, 'home'))
	vi.stubEnv('HOME', join(root, 'home'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
	vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null')
	vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
	cwd = repository('project')
	added = repository('library')
	stranger = repository('stranger')
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

type Method = (params: Record<string, unknown>) => Promise<unknown>

async function hosted() {
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (sessionId: string) => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
	)
	const host = createDesktopHostExtensions(runtime, cwd) as unknown as Record<string, Method>
	await host['namzu/project/trust']?.({ confirmed: true, cwd })
	await host['namzu/project/folders']?.({ cwd, folders: [added] })
	const ask = async (method: string, params: Record<string, unknown> = {}) => {
		const run = host[`namzu/project/${method}`]
		if (!run) throw new Error(`No method ${method}`)
		return run(params)
	}
	return { ask, close: () => runtime.close() }
}

it('lists the project and the added folder, and compares each by itself', async () => {
	const { ask, close } = await hosted()
	expect(await ask('repositories')).toEqual({
		repositories: [
			{ name: 'project', branch: 'main' },
			{ folder: added, name: 'library', branch: 'main' },
		],
	})
	const paths = async (params: Record<string, unknown>) =>
		((await ask('changes', params)) as { files: { path: string }[] }).files.map((file) => file.path)
	expect(await paths({})).toEqual(['project.txt'])
	expect(await paths({ folder: added })).toEqual(['library.txt'])
	expect(JSON.stringify(await ask('diff', { folder: added, path: 'library.txt' }))).toContain('two')
	expect(JSON.stringify(await ask('blame', { folder: added, path: 'library.txt' }))).toContain(
		'library.txt',
	)
	await close()
})

it('commits in the folder that was named, and nowhere else', async () => {
	const { ask, close } = await hosted()
	const sessionId = generateSessionId()
	const preview = (await ask('commit-preview', {
		folder: added,
		sessionId,
		paths: ['library.txt'],
	})) as { head: string; files: { path: string; fingerprint: string }[] }
	expect(preview.files.map((file) => file.path)).toEqual(['library.txt'])
	const made = await ask('commit', {
		folder: added,
		sessionId,
		paths: ['library.txt'],
		message: 'change the library',
		fingerprints: { 'library.txt': preview.files[0]?.fingerprint },
		head: preview.head,
	})
	expect(made).toMatchObject({ ok: true })
	expect(committed(added)).toEqual(['change the library', 'start'])
	expect(committed(cwd)).toEqual(['start'])
	await close()
})

it('refuses a folder the person did not add, whatever the request', async () => {
	const { ask, close } = await hosted()
	const link = join(root, 'link-to-stranger')
	symlinkSync(stranger, link)
	const sessionId = generateSessionId()
	for (const folder of [stranger, link, root, `${added}/..`, '', 7]) {
		for (const [method, params] of [
			['changes', {}],
			['diff', { path: 'stranger.txt' }],
			['blame', { path: 'stranger.txt' }],
			['index-changes', { scope: 'unstaged' }],
			['index-diff', { scope: 'unstaged', path: 'stranger.txt' }],
			['change', { action: 'stage', path: 'stranger.txt', fingerprint: 'x' }],
			['commit-preview', { sessionId, paths: [] }],
			['commit', { paths: ['stranger.txt'], message: 'm', fingerprints: {} }],
			['push', { from: 'main', remote: 'origin', branch: 'main' }],
		] as const) {
			const outcome = await ask(method, { ...params, folder }).then(
				(answer) => JSON.stringify(answer),
				(error: Error) => error.message,
			)
			expect({ method, folder, outcome }).toMatchObject({
				outcome: expect.stringContaining('not one of the folders'),
			})
		}
	}
	expect(committed(stranger)).toEqual(['start'])
	expect(execFileSync('git', ['diff', '--cached'], { cwd: stranger, encoding: 'utf8' })).toBe('')
	await close()
})

it('takes a folder away with the list that no longer names it', async () => {
	const { ask, close } = await hosted()
	await ask('folders', { cwd, folders: [] })
	await expect(ask('changes', { folder: added })).rejects.toThrow('not one of the folders')
	await close()
})
