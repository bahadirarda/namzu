/** A write the system takes only part of, and one it refuses, against the scheduler's own files. */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const disk = vi.hoisted(() => ({ full: false }))

vi.mock('node:fs', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:fs')>()
	return {
		...actual,
		// As a nearly full disk answers: some of it goes, and the call says how much.
		writeSync: (fd: number, text: string) => actual.writeSync(fd, text.slice(0, 5)),
		writeFileSync: (...args: Parameters<typeof actual.writeFileSync>) => {
			if (disk.full) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
			actual.writeFileSync(...args)
		},
	}
})

const { writeJsonAtomic } = await import('../atomic.js')

const folders: string[] = []
const folder = (): string => {
	const made = mkdtempSync(join(tmpdir(), 'nz-atomic-'))
	folders.push(made)
	return made
}
afterEach(() => {
	disk.full = false
	for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true })
})

describe('writing one of the scheduler’s files', () => {
	it('writes all of it, whatever one write takes', () => {
		const path = join(folder(), 'job.json')

		writeJsonAtomic(path, { name: 'a job with a name' })

		expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ name: 'a job with a name' })
	})

	it('leaves nothing behind when it cannot', () => {
		const at = folder()
		disk.full = true

		expect(() => writeJsonAtomic(join(at, 'job.json'), {})).toThrow('no space left')

		expect(readdirSync(at)).toEqual([])
	})
})
