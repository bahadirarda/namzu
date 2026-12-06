import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectRenameJournal, recoverProjectRename } from './project-rename-journal.js'

const dirs: string[] = []
function journal(): ProjectRenameJournal {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-journal-'))
	dirs.push(dir)
	return new ProjectRenameJournal(join(dir, 'pending.json'))
}
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function deps(j: ProjectRenameJournal, present: string[]) {
	return {
		journal: j,
		exists: async (path: string) => present.includes(path),
		rehome: vi.fn(async () => {}),
		followFolder: vi.fn(),
		failed: vi.fn(),
	}
}

describe('project rename journal', () => {
	it('reads none when nothing is pending or the file is damaged', () => {
		const j = journal()
		expect(j.pending()).toBeNull()
		j.begin({ from: '/a', to: '/b', name: 'B' })
		expect(j.pending()).toEqual({ from: '/a', to: '/b', name: 'B' })
		j.end()
		expect(j.pending()).toBeNull()
	})

	it('finishes forward when the folder moved and the records may not have', async () => {
		const j = journal()
		j.begin({ from: '/a', to: '/b', name: 'B' })
		const d = deps(j, ['/b'])
		expect(await recoverProjectRename(d)).toBe('forward')
		expect(d.rehome).toHaveBeenCalledWith('/a', '/b')
		expect(d.followFolder).toHaveBeenCalledWith('/a', '/b', 'B')
		expect(j.pending()).toBeNull()
	})

	it('puts the records back when the folder never moved', async () => {
		const j = journal()
		j.begin({ from: '/a', to: '/b', name: 'B' })
		const d = deps(j, ['/a'])
		expect(await recoverProjectRename(d)).toBe('back')
		expect(d.rehome).toHaveBeenCalledWith('/b', '/a')
		expect(d.followFolder).not.toHaveBeenCalled()
		expect(j.pending()).toBeNull()
	})

	it('only clears the note when both or neither folder exist', async () => {
		const j = journal()
		j.begin({ from: '/a', to: '/b', name: 'B' })
		const d = deps(j, ['/a', '/b'])
		expect(await recoverProjectRename(d)).toBe('cleared')
		expect(d.rehome).not.toHaveBeenCalled()
		expect(j.pending()).toBeNull()
	})

	it('keeps the note when finishing fails, so the next start tries again', async () => {
		const j = journal()
		j.begin({ from: '/a', to: '/b', name: 'B' })
		const d = deps(j, ['/b'])
		d.rehome.mockRejectedValueOnce(new Error('locked'))
		expect(await recoverProjectRename(d)).toBe('none')
		expect(d.failed).toHaveBeenCalled()
		expect(j.pending()).not.toBeNull()
	})
})
