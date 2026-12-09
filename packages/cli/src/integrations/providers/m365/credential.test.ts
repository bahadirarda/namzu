import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import {
	clearAllStoredCredentials,
	credentialsPath,
	writeStoredSubscriptionCredential,
} from '../credential-store.js'
import {
	type StoredM365Credential,
	m365CredentialPath,
	readStoredM365Credential,
	replaceStoredM365Credential,
	writeStoredM365Credential,
} from './credential.js'

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-m365-store-'))
	mkdirSync(dirname(m365CredentialPath(home)), { recursive: true })
})
afterEach(() => removeTempDir(home))

const credential: StoredM365Credential = {
	accessToken: 'access-1',
	refreshToken: 'refresh-1',
	expiresAt: 5_000,
	tenantId: 'tenant-1',
	account: 'Ada Lovelace (ada@contoso.example)',
	scopes: ['a', 'b'],
	signedInAt: 1_000,
}

describe('the Microsoft sign-in file', () => {
	it('round-trips, and lives apart from credentials.json', () => {
		writeStoredM365Credential(credential, home)
		expect(readStoredM365Credential(home)).toEqual(credential)
		expect(m365CredentialPath(home)).not.toBe(credentialsPath(home))
	})

	it('is not touched by a writer or a wipe of credentials.json', () => {
		writeStoredM365Credential(credential, home)
		writeStoredSubscriptionCredential(
			{ accessToken: 'x', refreshToken: 'y', expiresAt: 1, scopes: [] },
			home,
		)
		clearAllStoredCredentials(home)
		expect(readStoredM365Credential(home)).toEqual(credential)
	})

	it('reads a damaged file as no sign-in, not as a crash', () => {
		writeFileSync(m365CredentialPath(home), '{"version":1,"accessToken":')
		expect(readStoredM365Credential(home)).toBeNull()
		writeFileSync(m365CredentialPath(home), JSON.stringify({ version: 2, ...credential }))
		expect(readStoredM365Credential(home)).toBeNull()
		writeFileSync(m365CredentialPath(home), JSON.stringify({ version: 1, accessToken: 'only' }))
		expect(readStoredM365Credential(home)).toBeNull()
	})

	it.skipIf(process.platform === 'win32')('never follows a link', () => {
		const elsewhere = join(home, 'elsewhere.json')
		writeFileSync(elsewhere, JSON.stringify({ version: 1, ...credential }))
		symlinkSync(elsewhere, m365CredentialPath(home))
		expect(readStoredM365Credential(home)).toBeNull()
	})

	it('replaces only the record the writer started from', () => {
		writeStoredM365Credential(credential, home)
		const next = { ...credential, accessToken: 'access-2', refreshToken: 'refresh-2' }
		expect(replaceStoredM365Credential(credential, next, home)).toEqual({
			replaced: true,
			current: next,
		})
		const stale = replaceStoredM365Credential(
			credential,
			{ ...credential, accessToken: 'late' },
			home,
		)
		expect(stale).toEqual({ replaced: false, current: next })
		expect(readStoredM365Credential(home)).toEqual(next)
	})
})
