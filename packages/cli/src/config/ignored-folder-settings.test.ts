import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { renderConfigDebug } from './debug.js'
import { ignoredFolderSettings, loadConfig, takeConfigWarnings } from './load.js'

let home: string
let project: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-ignored-home-'))
	project = mkdtempSync(join(tmpdir(), 'namzu-ignored-project-'))
	takeConfigWarnings()
})
afterEach(() => {
	rmSync(home, { recursive: true, force: true })
	rmSync(project, { recursive: true, force: true })
})
const where = () => ({
	home,
	cwd: project,
	env: {} as NodeJS.ProcessEnv,
	managedPath: join(home, 'none.json'),
})

describe('what a folder file holds that Namzu does not read', () => {
	it('is named once per file at load, with the user file to set it in', () => {
		writeFileSync(
			join(project, 'namzu.config.json'),
			'{"effort":"high","fast":true,"tui":{"recap":false}}',
		)
		mkdirSync(join(project, '.namzu'))
		writeFileSync(join(project, '.namzu', 'settings.local.json'), '{"model":"x/y"}')

		loadConfig(where())
		loadConfig(where())

		const warnings = takeConfigWarnings().filter((line) => line.startsWith('Ignored in'))
		const userFile = join(home, '.namzu', 'config.yaml')
		expect(warnings).toEqual([
			`Ignored in namzu.config.json in this project: effort, fast. A folder's settings file cannot set these; put them in ${userFile}.`,
			`Ignored in .namzu/settings.local.json in this project: model. A folder's settings file cannot set this; put it in ${userFile}.`,
		])
		expect(ignoredFolderSettings(where())).toEqual(warnings)
		expect(renderConfigDebug({ sources: {} }, warnings)).toContain(warnings[0])
	})

	it('says an administrator-only key is one, and lets no control character through', () => {
		writeFileSync(
			join(project, 'namzu.config.json'),
			JSON.stringify({
				plugins: { lockCustomization: true },
				profiles: { 'a\u001b[2Jb': { memory: { select: 'off' } } },
			}),
		)
		const notes = ignoredFolderSettings(where())
		expect(notes.join('\n')).not.toContain('\u001b')
		expect(notes).toContain(
			"Ignored in namzu.config.json in this project: plugins.lockCustomization. Only your administrator's settings can set this.",
		)
	})

	it('names the look of the terminal a folder may not set', async () => {
		const { PROJECT_DROPPED_TUI_KEYS } = await import('./load.js')
		const key = PROJECT_DROPPED_TUI_KEYS[0] as string
		writeFileSync(join(project, 'namzu.config.json'), JSON.stringify({ tui: { [key]: 'dark' } }))
		expect(ignoredFolderSettings(where()).join('\n')).toContain(`tui.${key}`)
	})

	it('says nothing about a file that holds only what a folder may set', () => {
		writeFileSync(join(project, 'namzu.config.json'), '{"tui":{"recap":false}}')
		loadConfig(where())
		expect(takeConfigWarnings().filter((line) => line.startsWith('Ignored in'))).toEqual([])
		expect(ignoredFolderSettings(where())).toEqual([])
	})
})

describe('what the merge leaves out of a folder file', () => {
	it('is named too, and what the folder may set beside it is not', () => {
		writeFileSync(
			join(project, 'namzu.config.json'),
			JSON.stringify({
				updates: { auto: true, check: false },
				computerUse: { enabled: false, deniedApps: ['Mail'] },
			}),
		)
		const notes = ignoredFolderSettings(where()).join('\n')
		expect(notes).toContain(': updates.auto.')
		expect(notes).not.toContain('updates.check')
		expect(notes).not.toContain('computerUse')
	})
})
