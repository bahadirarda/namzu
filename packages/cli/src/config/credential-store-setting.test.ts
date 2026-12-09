import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../__fixtures__/temp-dir.js'
import { ConfigValueError, loadConfig } from './load.js'

let root: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-store-setting-'))
})
afterEach(() => removeTempDir(root))

function setup(user?: unknown, env: Record<string, string> = {}) {
	const home = join(root, 'home')
	mkdirSync(join(home, '.namzu'), { recursive: true })
	if (user !== undefined) writeFileSync(join(home, '.namzu', 'config.yaml'), JSON.stringify(user))
	const cwd = join(root, 'cwd')
	mkdirSync(cwd, { recursive: true })
	return { home, cwd, env, managedPath: join(cwd, 'managed.json') }
}

describe('the credentialStore setting', () => {
	it('is absent by default, which means automatic', () => {
		expect(loadConfig(setup()).credentialStore).toBeUndefined()
	})

	it.each(['auto', 'file', 'os', 'none'])('reads %s from the user file', (value) => {
		expect(loadConfig(setup({ credentialStore: value })).credentialStore).toBe(value)
	})

	it('reads the variable, and the variable wins over the file', () => {
		const config = loadConfig(
			setup({ credentialStore: 'file' }, { NAMZU_CREDENTIAL_STORE: 'none' }),
		)
		expect(config.credentialStore).toBe('none')
	})

	it('refuses a value that is not one of the four words, in the file and in the variable', () => {
		expect(() => loadConfig(setup({ credentialStore: 'keychain' }))).toThrow(ConfigValueError)
		expect(() => loadConfig(setup({ credentialStore: true }))).toThrow(ConfigValueError)
		expect(() => loadConfig(setup(undefined, { NAMZU_CREDENTIAL_STORE: 'keychain' }))).toThrow(
			/must be one of "auto", "file", "os", or "none"/,
		)
	})

	it('treats an empty variable as not set', () => {
		expect(
			loadConfig(setup({ credentialStore: 'none' }, { NAMZU_CREDENTIAL_STORE: ' ' }))
				.credentialStore,
		).toBe('none')
	})
})
