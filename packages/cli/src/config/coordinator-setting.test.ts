import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { coordinatorOn } from '../integrations/threads/overview.js'
import { ConfigValueError, loadConfig } from './load.js'
import { findSetting } from './setting-cli.js'

function load(user?: string, project?: string) {
	const home = mkdtempSync(join(tmpdir(), 'namzu-home-'))
	mkdirSync(join(home, '.namzu'), { recursive: true })
	if (user !== undefined) writeFileSync(join(home, '.namzu', 'config.yaml'), user)
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-cwd-'))
	if (project !== undefined) {
		mkdirSync(join(cwd, '.namzu'), { recursive: true })
		writeFileSync(join(cwd, '.namzu', 'config.yaml'), project)
	}
	return loadConfig({ home, cwd, env: {}, managedPath: join(cwd, 'managed.json') })
}

describe('the coordinator setting', () => {
	it('is absent by default, which means on', () => {
		expect(load().coordinator).toBeUndefined()
		expect(coordinatorOn(load())).toBe(true)
	})

	it('an explicit false in the config stays false', () => {
		expect(coordinatorOn(load('coordinator:\n  enabled: false\n'))).toBe(false)
		expect(coordinatorOn(load('coordinator:\n  enabled: "false"\n'))).toBe(false)
		expect(coordinatorOn(load('coordinator:\n  enabled: true\n'))).toBe(true)
		expect(coordinatorOn(load('coordinator:\n  firstTurn: false\n'))).toBe(true)
	})

	it('the first turn is its own switch, read as written', () => {
		expect(load('coordinator:\n  firstTurn: false\n').coordinator).toEqual({ firstTurn: false })
		expect(load('coordinator:\n  firstTurn: "true"\n').coordinator).toEqual({ firstTurn: true })
		expect(() => load('coordinator:\n  firstTurn: later\n')).toThrow(ConfigValueError)
	})

	it('reads as written, and "true" from the Settings screen reads as the boolean', () => {
		expect(load('coordinator:\n  enabled: true\n').coordinator).toEqual({ enabled: true })
		expect(load('coordinator:\n  enabled: "true"\n').coordinator).toEqual({ enabled: true })
		expect(load('coordinator:\n  enabled: false\n').coordinator).toEqual({ enabled: false })
	})

	it('refuses values that are not true or false, and unknown keys', () => {
		for (const bad of [
			'coordinator:\n  enabled: sometimes\n',
			'coordinator:\n  maxThreads: 3\n',
			'coordinator: yes\n',
		])
			expect(() => load(bad), bad).toThrow(ConfigValueError)
	})

	it('is your own: a repository cannot start threads that spend your limit', () => {
		expect(load(undefined, 'coordinator:\n  enabled: true\n').coordinator).toBeUndefined()
	})

	it('has a row in Settings named for what it does, on by default, and no longer called experimental', () => {
		const row = findSetting('coordinator.enabled')
		expect(row?.label).toBe('Project overview and threads')
		expect(row?.default).toBe(true)
		expect(row?.description).not.toMatch(/experimental|off by default/iu)
		expect(row?.description).toMatch(/per piece of work on your limit/u)
	})

	it('has a row for the first turn, on by default, shown while the Overview is on', () => {
		const row = findSetting('coordinator.firstTurn')
		expect(row?.default).toBe(true)
		expect(row?.shownWhen).toEqual({ path: 'coordinator.enabled', is: 'true' })
	})
})
