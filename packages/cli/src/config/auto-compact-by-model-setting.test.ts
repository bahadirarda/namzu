import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { loadConfig, takeConfigWarnings } from './load.js'
import { fixedAutoCompactWindow } from './setting-layers.js'

function folders(user?: string, project?: string) {
	const home = mkdtempSync(join(tmpdir(), 'namzu-home-'))
	mkdirSync(join(home, '.namzu'), { recursive: true })
	if (user !== undefined) writeFileSync(join(home, '.namzu', 'config.yaml'), user)
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-cwd-'))
	if (project !== undefined) writeFileSync(join(cwd, 'namzu.config.json'), project)
	return { home, cwd, env: {}, managedPath: join(cwd, 'managed.json') }
}

const load = (user?: string, project?: string) => loadConfig(folders(user, project))

describe('autoCompactByModel', () => {
	it('reads sizes and auto from the user file, a size held to 100k..1m', () => {
		expect(
			load('autoCompactByModel:\n  anthropic/a: 400000\n  anthropic/b: auto\n  codex/c: 5000000\n')
				.autoCompactByModel,
		).toEqual({
			'anthropic/a': 400_000,
			'anthropic/b': 'auto',
			'codex/c': 1_000_000,
		})
	})

	it('says and leaves out an entry it cannot read', () => {
		takeConfigWarnings()
		const config = load('autoCompactByModel:\n  anthropic/a: lots\n  anthropic/b: 300000\n')
		expect(config.autoCompactByModel).toEqual({ 'anthropic/b': 300_000 })
		expect(takeConfigWarnings().join('\n')).toMatch(/anthropic\/a/u)
	})

	it('cannot be set by a project', () => {
		const project = JSON.stringify({
			autoCompactByModel: { 'anthropic/a': 300_000 },
		})
		expect(load(undefined, project).autoCompactByModel).toBeUndefined()
		expect(
			load('autoCompactByModel:\n  anthropic/a: 400000\n', project).autoCompactByModel,
		).toEqual({ 'anthropic/a': 400_000 })
	})
})

describe('the size nothing may change', () => {
	it('comes from the environment variable or the managed file', () => {
		const at = folders()
		expect(fixedAutoCompactWindow(at)).toBeUndefined()
		expect(
			fixedAutoCompactWindow({
				...at,
				env: { NAMZU_AUTO_COMPACT_WINDOW: '300k' },
			}),
		).toBe(300_000)
		writeFileSync(
			at.managedPath,
			JSON.stringify({ compaction: { autoCompactWindowTokens: 500_000 } }),
		)
		expect(fixedAutoCompactWindow(at)).toBe(500_000)
	})

	it("is not the person's or the project's own setting", () => {
		const at = folders(
			'compaction:\n  autoCompactWindowTokens: 400000\n',
			JSON.stringify({ compaction: { autoCompactWindowTokens: 300_000 } }),
		)
		expect(fixedAutoCompactWindow(at)).toBeUndefined()
	})
})
