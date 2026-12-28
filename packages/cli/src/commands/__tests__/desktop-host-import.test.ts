import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	IMPORT_APPLY_METHOD,
	IMPORT_DETECT_METHOD,
	createDesktopImportMethods,
} from '../desktop-host-import.js'

/** Desktop asks what there is to bring over: a folder is read only when the person trusts it. */

let root: string
let project: string
beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-host-import-')))
	project = join(root, 'project')
	mkdirSync(join(project, '.git'), { recursive: true })
	mkdirSync(join(root, 'home'))
	mkdirSync(join(root, 'state'))
	writeFileSync(join(project, 'CLAUDE.md'), 'Use pnpm.\n')
	vi.stubEnv('HOME', join(root, 'home'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
	vi.stubEnv('CLAUDE_CONFIG_DIR', '')
	vi.stubEnv('CODEX_HOME', '')
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

const methods = (over: { pal?: unknown; trusted?: (folder: string) => boolean } = {}) =>
	createDesktopImportMethods({
		pal: () => over.pal,
		isTrusted: over.trusted ?? ((folder) => folder === project),
	})

it('offers a trusted folder’s setup and writes what was ticked', async () => {
	const host = methods()
	const asked = { project, projectOnly: true }
	expect(await host[IMPORT_DETECT_METHOD](asked)).toMatchObject({
		items: [{ id: 'claude:project:instructions', names: ['CLAUDE.md'] }],
	})
	expect(
		await host[IMPORT_APPLY_METHOD]({
			...asked,
			choices: [{ id: 'claude:project:instructions', names: ['CLAUDE.md'] }],
		}),
	).toMatchObject({ failed: [] })
	expect(await host[IMPORT_DETECT_METHOD](asked)).toEqual({ items: [] })
})

it('neither reads nor writes a folder that is not trusted, by any path to it', async () => {
	const host = methods({ trusted: () => false })
	const link = join(root, 'linked')
	symlinkSync(project, link)
	for (const folder of [project, link]) {
		await expect(host[IMPORT_DETECT_METHOD]({ project: folder })).rejects.toThrow('Trust')
		await expect(host[IMPORT_APPLY_METHOD]({ project: folder, choices: [] })).rejects.toThrow(
			'Trust',
		)
	}
})

it('is not for a Pal, which does not read the host’s settings', async () => {
	const host = methods({ pal: { id: 'pal' } })
	await expect(host[IMPORT_DETECT_METHOD]({})).rejects.toThrow('Pals')
	await expect(host[IMPORT_APPLY_METHOD]({ choices: [] })).rejects.toThrow('Pals')
})

it.each([
	['a relative folder', { project: 'project' }],
	['an unknown field', { folder: '/' }],
	['choices that are no list', { choices: 'all' }],
	['a choice with no names', { choices: [{ id: 'codex:personal:mcp' }] }],
])('refuses %s', async (_name, params) => {
	await expect(methods()[IMPORT_APPLY_METHOD](params)).rejects.toThrow('Invalid import request')
})
