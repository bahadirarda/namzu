/**
 * The Windows proof for the Microsoft 365 Copilot sign-in, with the machine behind it faked (the
 * same two seams as `credential-store-parent-privacy.test.ts`): the privacy proof runs on the small
 * `secrets` folder, never on the Namzu home; the cause of a refusal is a fixed reason code; a file
 * an earlier build left in the home is moved. What this cannot show is how long Windows really
 * takes to propagate an access list; that needs a Windows run.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const acl = vi.hoisted(() => ({
	secured: [] as string[],
	/** A path suffix whose icacls change "does not finish": the helper is killed by its timeout. */
	timeoutOn: null as string | null,
	/** A path suffix whose saved list also grants Everyone. */
	foreignOn: null as string | null,
}))

vi.mock('node:os', async (importOriginal) => ({
	...(await importOriginal<typeof import('node:os')>()),
	platform: () => 'win32' as const,
}))

vi.mock('node:child_process', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:child_process')>()
	const { writeFileSync: write } = await import('node:fs')
	return {
		...actual,
		execFileSync: (file: string, args: readonly string[]) => {
			if (file.endsWith('whoami.exe')) return '"runner","S-1-5-21-123"\r\n'
			if (!file.endsWith('icacls.exe')) throw new Error(`unexpected executable: ${file}`)
			const target = String(args[0] ?? '')
			if (args[1] === '/save') {
				const extra = acl.foreignOn && target.endsWith(acl.foreignOn) ? '(A;;FA;;;WD)' : ''
				write(String(args[2]), `D:P(A;;FA;;;S-1-5-21-123)${extra}`, 'utf16le')
				return ''
			}
			if (acl.timeoutOn && target.endsWith(acl.timeoutOn)) {
				throw Object.assign(new Error('spawnSync icacls.exe ETIMEDOUT'), { code: 'ETIMEDOUT' })
			}
			acl.secured.push(target)
			return ''
		},
	}
})

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import { CredentialStoreError } from '../credential-store.js'
import {
	type StoredM365Credential,
	clearStoredM365Credential,
	legacyM365CredentialPath,
	m365CredentialFolder,
	m365CredentialPath,
	readStoredM365Credential,
	writeStoredM365Credential,
} from './credential.js'

const credential: StoredM365Credential = {
	accessToken: 'access-1',
	refreshToken: 'refresh-1',
	expiresAt: 5_000,
	tenantId: 'tenant-1',
	account: 'Ada',
	scopes: ['a'],
	signedInAt: 1_000,
}

let home: string
/** The Namzu home itself (`<home>/.namzu`): the folder that must never be proved for a sign-in. */
let namzuHome: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-m365-win-'))
	namzuHome = dirname(m365CredentialFolder(home))
	mkdirSync(namzuHome, { recursive: true })
})
afterEach(() => {
	acl.secured.length = 0
	acl.timeoutOn = null
	acl.foreignOn = null
	removeTempDir(home)
})

function reasonOf(operation: () => unknown): string {
	try {
		operation()
	} catch (error) {
		expect(error).toBeInstanceOf(CredentialStoreError)
		return (error as CredentialStoreError).reason
	}
	throw new Error('expected a refusal')
}

describe('the sign-in folder on Windows', () => {
	it('lives in a folder of its own, not in the home', () => {
		expect(m365CredentialFolder(home)).toBe(join(namzuHome, 'secrets'))
		expect(m365CredentialPath(home)).toBe(join(namzuHome, 'secrets', 'm365-credential.json'))
		expect(legacyM365CredentialPath(home)).toBe(join(namzuHome, 'm365-credential.json'))
	})

	it('proves the small folder and the file, and never changes the access list of the home', () => {
		writeStoredM365Credential(credential, home)
		expect(readStoredM365Credential(home)).toEqual(credential)
		expect(acl.secured).toContain(m365CredentialFolder(home))
		expect(acl.secured).not.toContain(namzuHome)
		for (const target of acl.secured)
			expect(target.startsWith(m365CredentialFolder(home))).toBe(true)
	})

	it('names a helper that did not finish in time as acl-timeout, and keeps nothing', () => {
		acl.timeoutOn = m365CredentialFolder(home)
		expect(reasonOf(() => writeStoredM365Credential(credential, home))).toBe('acl-timeout')
		expect(existsSync(m365CredentialPath(home))).toBe(false)
	})

	it('names another account on the folder as foreign-grant, and keeps nothing', () => {
		acl.foreignOn = m365CredentialFolder(home)
		expect(reasonOf(() => writeStoredM365Credential(credential, home))).toBe('foreign-grant')
		expect(existsSync(m365CredentialPath(home))).toBe(false)
	})

	it('names a lock another writer holds as lock-held', () => {
		mkdirSync(m365CredentialFolder(home), { recursive: true })
		writeFileSync(`${m365CredentialPath(home)}.lock`, 'someone-else')
		expect(reasonOf(() => writeStoredM365Credential(credential, home))).toBe('lock-held')
	})

	it('moves a file an earlier build left in the home, proving only that file, then removes it', () => {
		const legacy = legacyM365CredentialPath(home)
		writeFileSync(legacy, `${JSON.stringify({ version: 1, ...credential })}\n`)
		expect(readStoredM365Credential(home)).toEqual(credential)
		expect(existsSync(legacy)).toBe(false)
		expect(JSON.parse(readFileSync(m365CredentialPath(home), 'utf8')).refreshToken).toBe(
			'refresh-1',
		)
		expect(acl.secured).not.toContain(namzuHome)
	})

	it('still answers from the old file when the folder cannot be proved now, and leaves it for later', () => {
		const legacy = legacyM365CredentialPath(home)
		writeFileSync(legacy, `${JSON.stringify({ version: 1, ...credential })}\n`)
		acl.timeoutOn = m365CredentialFolder(home)
		expect(readStoredM365Credential(home)).toEqual(credential)
		expect(existsSync(legacy)).toBe(true)
		expect(existsSync(m365CredentialPath(home))).toBe(false)
	})

	it('prefers the file in the folder and drops a stale old one', () => {
		writeStoredM365Credential(credential, home)
		writeFileSync(
			legacyM365CredentialPath(home),
			JSON.stringify({ version: 1, ...credential, refreshToken: 'stale' }),
		)
		expect(readStoredM365Credential(home)?.refreshToken).toBe('refresh-1')
		expect(existsSync(legacyM365CredentialPath(home))).toBe(false)
	})

	it('signing out removes an old file too', () => {
		writeFileSync(legacyM365CredentialPath(home), JSON.stringify({ version: 1, ...credential }))
		expect(clearStoredM365Credential(home)).toBe(true)
		expect(existsSync(legacyM365CredentialPath(home))).toBe(false)
		expect(readStoredM365Credential(home)).toBeNull()
	})
})
