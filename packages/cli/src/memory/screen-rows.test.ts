import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { removeTempDir } from '../__fixtures__/temp-dir.js'
import { deleteUserConfigValue, setUserConfigValue } from '../config/user-config.js'
import { trustDir } from '../integrations/trust/store.js'
import {
	dropUnusedFile,
	ensureMemoryFile,
	memoryHeadRows,
	memoryRow,
	memorySwitch,
} from './screen-rows.js'

let project: string
beforeEach(() => {
	project = mkdtempSync(join(tmpdir(), 'namzu-memory-rows-'))
	writeFileSync(join(project, 'AGENTS.md'), '# rules\n')
	mkdirSync(join(project, 'sub'))
	execFileSync('git', ['init', '-q'], { cwd: project })
})
afterEach(() => {
	deleteUserConfigValue(['memory', 'recall'])
	removeTempDir(project)
})

it('puts the two switches first, as they stand, then the files a person writes', () => {
	setUserConfigValue(['memory', 'recall'], false)
	const { values, options } = memoryHeadRows(join(project, 'sub'))
	expect(options.slice(0, 2).map((option) => option.label)).toEqual([
		'[ ] Use saved memory',
		'[x] Generate memory from conversations',
	])
	expect(memoryRow(values[0] as string)).toEqual({ kind: 'switch', key: 'memory.recall' })
	const files = options.slice(2)
	expect(files.map((option) => option.label)).toEqual([
		'Your instructions',
		'Project instructions',
		'Your memory notes',
		'Project memory notes',
	])
	// The project's own file is found above the folder Namzu runs in; a file not there says so.
	expect(files[1]?.description).toContain('AGENTS.md')
	expect(files[1]?.description).not.toContain('new ·')
	expect(files[0]?.description).toMatch(/^new · /)
	expect(memoryRow(values[3] as string)).toEqual({
		kind: 'file',
		path: expect.stringContaining('AGENTS.md'),
	})
})

it('creates a missing file, never over one that is there, and takes back an unused one', async () => {
	const fresh = join(project, '.namzu', 'MEMORY.md')
	expect(await ensureMemoryFile(fresh)).toBe(true)
	await dropUnusedFile(fresh)
	expect(existsSync(fresh)).toBe(false)

	const written = join(project, 'AGENTS.md')
	expect(await ensureMemoryFile(written)).toBe(false)
	await dropUnusedFile(written)
	expect(readFileSync(written, 'utf8')).toBe('# rules\n')
})

it('shows what overrules a switch, and counts a project file only in a trusted folder', () => {
	writeFileSync(join(project, 'namzu.config.json'), '{"memory":{"recall":false}}')
	expect(memorySwitch('memory.recall', project)).toEqual({ on: true })
	trustDir(project)
	const trusted = memorySwitch('memory.recall', project)
	expect(trusted.on).toBe(false)
	expect(trusted.note).toContain('Set by this project')
})

it('lists every instruction file in force, from the folder up to the project', () => {
	writeFileSync(join(project, 'sub', 'AGENTS.md'), '# sub\n')
	const { options } = memoryHeadRows(join(project, 'sub'))
	const found = options.filter((option) => option.label === 'Project instructions')
	expect(found.map((option) => option.description.endsWith('sub/AGENTS.md'))).toEqual([true, false])
})
