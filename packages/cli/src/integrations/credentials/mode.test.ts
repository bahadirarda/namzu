import { afterEach, describe, expect, it } from 'vitest'

import {
	CREDENTIAL_STORE_ENV,
	configureCredentialStore,
	credentialBackendId,
	credentialStoreSelection,
	parseCredentialStoreChoice,
} from './mode.js'

afterEach(() => configureCredentialStore(undefined))

describe('credential storage choice', () => {
	it('is automatic when nothing says otherwise, and automatic is the file in this build', () => {
		expect(credentialStoreSelection({})).toEqual({ choice: 'auto', source: 'default' })
		expect(credentialBackendId({})).toBe('file')
	})

	it('reads the setting', () => {
		configureCredentialStore('none')
		expect(credentialStoreSelection({})).toEqual({ choice: 'none', source: 'setting' })
		expect(credentialBackendId({})).toBe('none')
		configureCredentialStore('file')
		expect(credentialBackendId({})).toBe('file')
	})

	it('lets the variable win over the setting, in both directions', () => {
		configureCredentialStore('file')
		expect(credentialBackendId({ [CREDENTIAL_STORE_ENV]: 'none' })).toBe('none')
		expect(credentialStoreSelection({ [CREDENTIAL_STORE_ENV]: 'none' }).source).toBe('environment')
		configureCredentialStore('none')
		expect(credentialBackendId({ [CREDENTIAL_STORE_ENV]: 'file' })).toBe('file')
		expect(credentialBackendId({ [CREDENTIAL_STORE_ENV]: 'auto' })).toBe('file')
	})

	it('chooses the operating system store, and never falls back from it', () => {
		expect(credentialBackendId({ [CREDENTIAL_STORE_ENV]: 'os' })).toBe('os')
		expect(credentialStoreSelection({ [CREDENTIAL_STORE_ENV]: ' OS ' })).toEqual({
			choice: 'os',
			source: 'environment',
		})
		configureCredentialStore('os')
		expect(credentialBackendId({})).toBe('os')
		configureCredentialStore('file')
		expect(credentialBackendId({ [CREDENTIAL_STORE_ENV]: 'os' })).toBe('os')
	})

	it('ignores a variable that is not one of the four words and falls back to the setting', () => {
		configureCredentialStore('none')
		expect(credentialBackendId({ [CREDENTIAL_STORE_ENV]: 'keychain' })).toBe('none')
		expect(credentialBackendId({ [CREDENTIAL_STORE_ENV]: '' })).toBe('none')
	})

	it('accepts case and surrounding spaces', () => {
		expect(parseCredentialStoreChoice(' NONE ')).toBe('none')
		expect(parseCredentialStoreChoice('Auto')).toBe('auto')
		expect(parseCredentialStoreChoice('dpapi')).toBeUndefined()
		expect(parseCredentialStoreChoice('OS')).toBe('os')
		expect(parseCredentialStoreChoice(undefined)).toBeUndefined()
	})
})
