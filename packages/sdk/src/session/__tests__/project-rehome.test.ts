import { mkdir, mkdtemp, readFile, readdir, realpath, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDirs } from '../../__fixtures__/temp-dir.js'
import { ensureProject, slugForCwd } from '../paths.js'
import { ProjectRehomeError, rehomeProject } from '../project-rehome.js'

const made: string[] = []
async function scratch(label: string): Promise<string> {
	const dir = await realpath(await mkdtemp(join(tmpdir(), `namzu-rehome-${label}-`)))
	made.push(dir)
	return dir
}
afterEach(async () => {
	await removeTempDirs(made.splice(0))
})

async function setup() {
	const root = await scratch('root')
	const home = join(root, 'home')
	const oldFolder = join(root, 'New project')
	const newFolder = join(root, 'Copenhagen Trip')
	await mkdir(oldFolder, { recursive: true })
	await mkdir(home, { recursive: true })
	const project = await ensureProject({ home, cwd: oldFolder })
	await writeFile(join(project.projectDir, 'abc.jsonl'), '{"line":1}\n')
	await mkdir(join(project.projectDir, 'memory'), { recursive: true })
	await writeFile(join(project.projectDir, 'memory', 'note.md'), 'kept')
	return { root, home, oldFolder, newFolder, project }
}

const noIndex = async () => {}

describe('rehomeProject', () => {
	it('moves the records to the new folder slug and rewrites project.json', async () => {
		const { home, oldFolder, newFolder, project } = await setup()
		await rename(oldFolder, newFolder)
		const result = await rehomeProject({ home, from: oldFolder, to: newFolder, syncIndex: noIndex })
		expect(result).toMatchObject({
			status: 'moved',
			projectId: project.projectId,
			fromSlug: slugForCwd(oldFolder),
			toSlug: slugForCwd(newFolder),
			indexRefreshed: true,
		})
		expect(await readdir(join(home, 'projects'))).toEqual([slugForCwd(newFolder)])
		const dir = join(home, 'projects', slugForCwd(newFolder))
		expect(await readFile(join(dir, 'abc.jsonl'), 'utf8')).toBe('{"line":1}\n')
		expect(await readFile(join(dir, 'memory', 'note.md'), 'utf8')).toBe('kept')
		const doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8'))
		expect(doc).toMatchObject({
			cwd: newFolder,
			slug: slugForCwd(newFolder),
			projectId: project.projectId,
		})
		// ensureProject now finds the same project at the new folder.
		const again = await ensureProject({ home, cwd: newFolder })
		expect(again).toMatchObject({ created: false, projectId: project.projectId })
	})

	it('moving back with the paths swapped restores the original layout', async () => {
		const { home, oldFolder, newFolder, project } = await setup()
		await rename(oldFolder, newFolder)
		await rehomeProject({ home, from: oldFolder, to: newFolder, syncIndex: noIndex })
		await rehomeProject({ home, from: newFolder, to: oldFolder, syncIndex: noIndex })
		expect(await readdir(join(home, 'projects'))).toEqual([project.slug])
		const doc = JSON.parse(await readFile(join(project.projectDir, 'project.json'), 'utf8'))
		expect(doc.cwd).toBe(oldFolder)
	})

	it('reports none when Namzu has no records for the folder', async () => {
		const { home, newFolder } = await setup()
		const result = await rehomeProject({ home, from: join(newFolder, 'x'), to: newFolder })
		expect(result).toEqual({ status: 'none' })
	})

	it('rolls everything back when rewriting project.json fails after the directory moved', async () => {
		const { home, oldFolder, newFolder, project } = await setup()
		const before = await readFile(join(project.projectDir, 'project.json'), 'utf8')
		let calls = 0
		const flaky = async (from: string, to: string) => {
			calls += 1
			if (calls === 2) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
			await rename(from, to)
		}
		await expect(
			rehomeProject({ home, from: oldFolder, to: newFolder, rename: flaky, syncIndex: noIndex }),
		).rejects.toMatchObject({ name: 'ProjectRehomeError', reason: 'failed' })
		expect(await readdir(join(home, 'projects'))).toEqual([project.slug])
		expect(await readFile(join(project.projectDir, 'project.json'), 'utf8')).toBe(before)
		expect(await readFile(join(project.projectDir, 'abc.jsonl'), 'utf8')).toBe('{"line":1}\n')
		expect((await readdir(project.projectDir)).filter((n) => n.endsWith('.tmp'))).toEqual([])
	})

	it('leaves the records alone when the directory rename itself fails', async () => {
		const { home, oldFolder, newFolder, project } = await setup()
		const failing = async () => {
			throw new Error('busy')
		}
		await expect(
			rehomeProject({ home, from: oldFolder, to: newFolder, rename: failing, syncIndex: noIndex }),
		).rejects.toBeInstanceOf(ProjectRehomeError)
		expect(await readdir(join(home, 'projects'))).toEqual([project.slug])
	})

	it('refuses while a session holds a live lease, and allows an expired one', async () => {
		const { home, oldFolder, newFolder, project } = await setup()
		const session = join(project.projectDir, '0192f0d0-aaaa-7aaa-8aaa-aaaaaaaaaaaa')
		await mkdir(session, { recursive: true })
		const lease = (expiresAt: string) =>
			`${JSON.stringify({ v: 1, kind: 'lease', holder: 'h', fence: 1, expiresAt })}\n`
		await writeFile(join(session, 'lease.json'), lease('2030-01-01T00:00:00.000Z'))
		const now = () => new Date('2026-12-06T00:00:00.000Z')
		await expect(
			rehomeProject({ home, from: oldFolder, to: newFolder, now, syncIndex: noIndex }),
		).rejects.toMatchObject({ reason: 'busy' })
		expect(await readdir(join(home, 'projects'))).toEqual([project.slug])
		await writeFile(join(session, 'lease.json'), lease('2026-01-01T00:00:00.000Z'))
		const result = await rehomeProject({
			home,
			from: oldFolder,
			to: newFolder,
			now,
			syncIndex: noIndex,
		})
		expect(result.status).toBe('moved')
	})

	it('refuses when git worktrees live under the project', async () => {
		const { home, oldFolder, newFolder, project } = await setup()
		await mkdir(join(project.projectDir, 'worktrees', 'feature'), { recursive: true })
		await expect(
			rehomeProject({ home, from: oldFolder, to: newFolder, syncIndex: noIndex }),
		).rejects.toMatchObject({ reason: 'worktrees' })
	})

	it('refuses when the new folder already has records, and takes an empty directory', async () => {
		const { home, oldFolder, newFolder, project } = await setup()
		await mkdir(newFolder, { recursive: true })
		const other = await ensureProject({ home, cwd: newFolder })
		await expect(
			rehomeProject({ home, from: oldFolder, to: newFolder, syncIndex: noIndex }),
		).rejects.toMatchObject({ reason: 'occupied' })
		expect(await readdir(join(home, 'projects'))).toHaveLength(2)
		// An empty directory in the way is replaced, nothing else is removed.
		await rename(join(other.projectDir, 'project.json'), join(project.projectDir, 'moved-out.json'))
		const result = await rehomeProject({ home, from: oldFolder, to: newFolder, syncIndex: noIndex })
		expect(result.status).toBe('moved')
	})

	it('still succeeds when the index cannot be refreshed', async () => {
		const { home, oldFolder, newFolder } = await setup()
		const result = await rehomeProject({
			home,
			from: oldFolder,
			to: newFolder,
			syncIndex: async () => {
				throw new Error('locked')
			},
		})
		expect(result).toMatchObject({ status: 'moved', indexRefreshed: false })
	})

	it('finishes a move that stopped after the directory was renamed', async () => {
		const { home, oldFolder, newFolder, project } = await setup()
		await rename(oldFolder, newFolder)
		// The state a crash leaves: the records are under the new name, project.json still names the old folder.
		await rename(project.projectDir, join(home, 'projects', slugForCwd(newFolder)))
		const result = await rehomeProject({ home, from: oldFolder, to: newFolder, syncIndex: noIndex })
		expect(result).toMatchObject({ status: 'moved', projectId: project.projectId })
		const dir = join(home, 'projects', slugForCwd(newFolder))
		const doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8'))
		expect(doc).toMatchObject({ cwd: newFolder, slug: slugForCwd(newFolder) })
		expect(await readFile(join(dir, 'abc.jsonl'), 'utf8')).toBe('{"line":1}\n')
		// A second call has nothing left to do.
		expect(
			await rehomeProject({ home, from: oldFolder, to: newFolder, syncIndex: noIndex }),
		).toEqual({ status: 'none' })
	})

	it('rejects relative paths and an unmoved folder', async () => {
		const { home, oldFolder } = await setup()
		await expect(rehomeProject({ home, from: 'a', to: oldFolder })).rejects.toMatchObject({
			reason: 'invalid',
		})
		await expect(rehomeProject({ home, from: oldFolder, to: oldFolder })).rejects.toMatchObject({
			reason: 'invalid',
		})
	})
})
