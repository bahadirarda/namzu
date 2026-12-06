import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { PROJECT_INSTRUCTIONS_LIMIT } from '../shared/project-settings-protocol.js'
import { readProjectInstructions, saveProjectInstructions } from './project-instructions-file.js'

let folder: string
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'namzu-instructions-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

it('reads a missing file as empty with the 16,000 limit', async () => {
	const view = await readProjectInstructions(folder)
	expect(view).toMatchObject({ text: '', limit: 16000, locked: false, revision: 'missing' })
})
it('saves, then refuses a stale revision', async () => {
	const first = await readProjectInstructions(folder)
	expect(await saveProjectInstructions(folder, 'be brief', first.revision)).toBe('saved')
	expect(readFileSync(join(folder, 'AGENTS.md'), 'utf8')).toBe('be brief\n')
	expect(await saveProjectInstructions(folder, 'other', first.revision)).toBe('changed')
	expect(readFileSync(join(folder, 'AGENTS.md'), 'utf8')).toBe('be brief\n')
})
it('refuses a text over the limit', async () => {
	await expect(
		saveProjectInstructions(folder, 'a'.repeat(PROJECT_INSTRUCTIONS_LIMIT + 1), 'missing'),
	).rejects.toThrow('longer than')
})
it('treats a link in the file place as locked and never writes through it', async () => {
	const target = join(folder, 'elsewhere.md')
	writeFileSync(target, 'keep')
	symlinkSync(target, join(folder, 'AGENTS.md'))
	expect((await readProjectInstructions(folder)).locked).toBe(true)
	await expect(saveProjectInstructions(folder, 'x', 'locked')).rejects.toThrow('not a plain file')
	expect(readFileSync(target, 'utf8')).toBe('keep')
})
