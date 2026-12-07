import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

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
	it('is absent by default, which means off', () => {
		expect(load().coordinator).toBeUndefined()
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

	it('has a row in Settings named for what it does, off by default', () => {
		const row = findSetting('coordinator.enabled')
		expect(row?.label).toBe('Project overview and threads')
		expect(row?.default).toBe(false)
	})
})
