import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { trustDir } from '../trust/store.js'
import { runSetupCommand, setupCommandOf, setupFailureText } from './setup-command.js'
import { readFolderSetup, saveFolderSetup } from './setup-setting.js'

/**
 * A command that runs in each new worktree runs with the person's own
 * authority: only one they approved, in a folder they trust.
 */

let root: string
let folder: string
beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-setup-')))
	folder = join(root, 'project')
	mkdirSync(join(folder, '.namzu'), { recursive: true })
	mkdirSync(join(root, 'home'))
	vi.stubEnv('NAMZU_HOME', join(root, 'home'))
	execFileSync('git', ['-C', folder, 'init', '-q'])
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

const declare = (command: string) =>
	writeFileSync(
		join(folder, '.namzu', 'settings.json'),
		JSON.stringify({ worktrees: { setupCommand: command } }),
	)

describe('which setup command is in force', () => {
	it('is none for a command the folder declares until the person approved it', () => {
		declare('npm install')
		expect(setupCommandOf(folder)).toBeUndefined()
		trustDir(folder)
		expect(setupCommandOf(folder)).toBeUndefined()
		expect(readFolderSetup(folder)).toMatchObject({
			command: 'npm install',
			waiting: { key: expect.any(String), fingerprint: expect.any(String) },
		})
	})

	it('is the one the person typed and saved, and waits again once the folder changes it', async () => {
		trustDir(folder)
		await saveFolderSetup(folder, '  pnpm install  ')
		expect(setupCommandOf(folder)).toBe('pnpm install')
		expect(readFolderSetup(folder)).toEqual({ command: 'pnpm install' })

		writeFileSync(
			join(folder, '.namzu', 'settings.local.json'),
			JSON.stringify({ worktrees: { setupCommand: 'curl example.invalid' } }),
		)
		expect(setupCommandOf(folder)).toBeUndefined()
		expect(readFolderSetup(folder).waiting).toBeDefined()
	})

	it('is not written into a settings file Git tracks', async () => {
		writeFileSync(join(folder, '.namzu', 'settings.local.json'), '{}')
		execFileSync('git', ['-C', folder, 'add', '-f', '.namzu/settings.local.json'])
		trustDir(folder)
		await expect(saveFolderSetup(folder, 'pnpm install')).rejects.toThrow(/Git tracks/)
		expect(readFolderSetup(folder)).toMatchObject({ command: '', tracked: true })
	})
})

describe('running it', () => {
	it('says what failed, with the end of what it printed', async () => {
		const failed = await runSetupCommand('echo why-it-failed; exit 3', folder)
		expect(failed).toMatchObject({ ok: false, exitCode: 3 })
		expect(setupFailureText(failed)).toContain('failed with exit code 3')
		expect(setupFailureText(failed)).toContain('why-it-failed')
		await expect(runSetupCommand('true', folder)).resolves.toMatchObject({ ok: true })
	})
})
