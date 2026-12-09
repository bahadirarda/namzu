/** On POSIX the stores behave as before, except that the lock and the temporary file are made in the `secrets` folder. */

import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	credentialWorkFolder,
	credentialsPath,
	readStoredSubscriptionCredential,
	writeStoredSubscriptionCredential,
} from './credential-store.js'

const homes: string[] = []
afterEach(() => {
	for (const home of homes.splice(0)) removeTempDir(home)
})
const fresh = () => {
	const home = mkdtempSync(join(tmpdir(), 'namzu-posix-work-'))
	homes.push(home)
	return home
}
const credential = { accessToken: 'access', refreshToken: 'refresh', expiresAt: 9_000 }

describe.skipIf(process.platform === 'win32')('credential stores on POSIX', () => {
	it('keeps the file at its old path with mode 0600 and a private secrets folder, and leaves nothing behind', () => {
		const home = fresh()
		const path = credentialsPath(home)
		writeStoredSubscriptionCredential(credential, home)
		expect(statSync(path).mode & 0o777).toBe(0o600)
		const secrets = join(dirname(path), 'secrets')
		expect(statSync(secrets).mode & 0o777).toBe(0o700)
		expect(readdirSync(dirname(path)).sort()).toEqual(['credentials.json', 'secrets'])
		expect(readdirSync(secrets)).toEqual([])
		expect(readStoredSubscriptionCredential(home)).toMatchObject({ accessToken: 'access' })
	})

	it('refuses while an older build holds the lock in the home', () => {
		const home = fresh()
		const path = credentialsPath(home)
		writeStoredSubscriptionCredential(credential, home)
		writeFileSync(`${path}.lock`, 'older-build-token')
		expect(() => writeStoredSubscriptionCredential(credential, home)).toThrow(/lock/u)
		expect(readFileSync(`${path}.lock`, 'utf8')).toBe('older-build-token')
	})

	it('uses the file own folder when it is already the secrets folder', () => {
		expect(credentialWorkFolder('/h/.namzu/secrets/m365-credential.json')).toBe('/h/.namzu/secrets')
		expect(credentialWorkFolder('/h/.namzu/credentials.json')).toBe('/h/.namzu/secrets')
		expect(credentialWorkFolder('/mnt/c/Users/a/.namzu/credentials.json', true)).toBe(
			'/mnt/c/Users/a/.namzu',
		)
	})
})
