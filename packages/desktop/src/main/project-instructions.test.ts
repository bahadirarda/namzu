import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PROJECT_INSTRUCTIONS_LIMIT, writeProjectInstructions } from './project-instructions.js'

let folder: string
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), 'namzu-instructions-'))
})
afterEach(async () => {
	await rm(folder, { recursive: true, force: true })
})

describe('writeProjectInstructions', () => {
	it('writes nothing for an empty text', async () => {
		expect(await writeProjectInstructions(folder, '  \n ')).toBe(false)
		await expect(readFile(join(folder, 'AGENTS.md'), 'utf8')).rejects.toThrow()
	})
	it('creates the file with the text', async () => {
		expect(await writeProjectInstructions(folder, ' Plan a trip. ')).toBe(true)
		expect(await readFile(join(folder, 'AGENTS.md'), 'utf8')).toBe('Plan a trip.\n')
	})
	it('never overwrites: an existing file keeps its text and the new text follows a blank line', async () => {
		await writeFile(join(folder, 'AGENTS.md'), 'Use tabs.\n')
		await writeProjectInstructions(folder, 'Plan a trip.')
		expect(await readFile(join(folder, 'AGENTS.md'), 'utf8')).toBe('Use tabs.\n\nPlan a trip.\n')
		await writeFile(join(folder, 'AGENTS.md'), 'No newline')
		await writeProjectInstructions(folder, 'More.')
		expect(await readFile(join(folder, 'AGENTS.md'), 'utf8')).toBe('No newline\n\nMore.\n')
	})
	it('refuses a link in the file’s place and writes nothing through it', async () => {
		const target = join(folder, 'elsewhere.txt')
		await writeFile(target, 'keep')
		await symlink(target, join(folder, 'AGENTS.md'))
		await expect(writeProjectInstructions(folder, 'x')).rejects.toThrow(/plain file/)
		expect(await readFile(target, 'utf8')).toBe('keep')
	})
	it('refuses a text over the limit', async () => {
		await expect(
			writeProjectInstructions(folder, 'x'.repeat(PROJECT_INSTRUCTIONS_LIMIT + 1)),
		).rejects.toThrow(/too long/)
	})
})
