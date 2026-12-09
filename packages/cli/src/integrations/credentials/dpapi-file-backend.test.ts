/**
 * What is particular to the Windows data protection backend: the file holds a blob and no secret,
 * a missing helper stores nothing and says so, a blob another account made is not read, a failed
 * access-list proof is a logged warning (never a refusal, as it is for a plain file), and the helper
 * is not started again for a file that has not changed. The shared contract (put, get, replace,
 * remove, swap, lock) is `vault-contract.test.ts`. Windows is the fake in `__fixtures__/fake-dpapi.ts`.
 */

import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { fakeHelper } from '../../__fixtures__/fake-dpapi.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { __resetCliLoggerForTests, installCliLogging } from '../../logging.js'
import { CredentialStoreError } from '../providers/credential-store.js'
import { createDpapiFileVault, dpapiFilePath, dpapiFolder } from './dpapi-file-backend.js'
import { storedInForSource } from './stored-in.js'
import { storedInSentence } from './vault.js'

const claude = (token: string) => ({
	accessToken: token,
	refreshToken: `${token}-refresh`,
	expiresAt: 9_000,
	scopes: ['user:inference'],
})

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-dpapi-'))
})
afterEach(() => {
	__resetCliLoggerForTests()
	removeTempDir(home)
})

describe('the DPAPI file backend', () => {
	it('keeps a blob in the secrets folder and no readable secret', () => {
		const vault = createDpapiFileVault(home, { helper: fakeHelper() })
		vault.put('claude-sign-in', claude('visible-marker-token'))
		const path = dpapiFilePath('claude-sign-in', undefined, home)
		expect(path.startsWith(dpapiFolder(home))).toBe(true)
		const text = readFileSync(path, 'utf8')
		expect(text).not.toContain('visible-marker-token')
		expect(JSON.parse(text)).toMatchObject({ version: 1, store: 'dpapi', kind: 'claude-sign-in' })
		// The plain stores' files are not touched.
		expect(existsSync(join(home, 'credentials.json'))).toBe(false)
	})

	it('names a typed key by provider in the clear and the key itself only inside the blob', () => {
		const vault = createDpapiFileVault(home, { helper: fakeHelper() })
		vault.put('api-key', 'sk-visible-marker', 'openai')
		const files = readdirSync(dpapiFolder(home)).filter((n) => n.startsWith('dpapi-api-key-'))
		expect(files).toHaveLength(1)
		const text = readFileSync(join(dpapiFolder(home), files[0] as string), 'utf8')
		expect(text).not.toContain('sk-visible-marker')
		expect(JSON.parse(text).name).toBe('openai')
	})

	it('lists names without starting the helper', () => {
		const helper = fakeHelper()
		const vault = createDpapiFileVault(home, { helper })
		vault.put('api-key', 'k1', 'openai')
		vault.put('api-key', 'k2', 'groq')
		const before = { ...helper.calls }
		expect(vault.list('api-key')).toEqual(['groq', 'openai'])
		expect(helper.calls).toEqual(before)
	})

	it('says plainly that the helper is missing, and stores nothing', () => {
		const helper = fakeHelper()
		helper.missing = true
		const vault = createDpapiFileVault(home, { helper })
		let caught: unknown
		try {
			vault.put('claude-sign-in', claude('a'))
		} catch (error) {
			caught = error
		}
		expect(caught).toBeInstanceOf(CredentialStoreError)
		expect((caught as CredentialStoreError).reason).toBe('os-store-unavailable')
		expect((caught as Error).message).toMatch(/Windows helper/)
		expect(existsSync(dpapiFolder(home)) ? readdirSync(dpapiFolder(home)) : []).toEqual([])
		expect(() => vault.replaceIf('claude-sign-in', claude('a'), claude('b'))).toThrow(
			CredentialStoreError,
		)
		expect(vault.get('claude-sign-in')).toBeNull()
		expect(readdirSync(home).filter((n) => /\.json$/u.test(n))).toEqual([])
	})

	it('reads nothing the helper cannot open, and says the entry is unreadable, not absent', () => {
		const helper = fakeHelper('ada')
		const vault = createDpapiFileVault(home, { helper })
		vault.put('claude-sign-in', claude('a'))
		const records: Array<{ attributes?: Record<string, unknown> }> = []
		installCliLogging({ emit: (record) => records.push(record as never) }, 'debug')
		const other = createDpapiFileVault(home, { helper: fakeHelper('bob') })
		expect(other.get('claude-sign-in')).toBeNull()
		expect(other.inspect('claude-sign-in')).toBe('unreadable')
		expect(JSON.stringify(records)).toContain('unprotect-failed')
		// A damaged envelope is unreadable too, and nothing is thrown.
		writeFileSync(dpapiFilePath('claude-sign-in', undefined, home), '{ not json')
		expect(vault.inspect('claude-sign-in')).toBe('unreadable')
		expect(vault.get('claude-sign-in')).toBeNull()
		// And it can still be removed or replaced by a put.
		vault.put('claude-sign-in', claude('b'))
		expect(vault.get('claude-sign-in')?.accessToken).toBe('b')
	})

	it('does not start the helper again for a file that has not changed', () => {
		const helper = fakeHelper()
		const vault = createDpapiFileVault(home, { helper })
		vault.put('claude-sign-in', claude('a'))
		for (let i = 0; i < 3; i++) expect(vault.get('claude-sign-in')?.accessToken).toBe('a')
		expect(helper.calls.unprotect).toBe(1)
		vault.put('claude-sign-in', claude('b'))
		expect(vault.get('claude-sign-in')?.accessToken).toBe('b')
		expect(helper.calls.unprotect).toBe(2)
	})

	it('removes an entry without needing the helper', () => {
		const helper = fakeHelper()
		const vault = createDpapiFileVault(home, { helper })
		vault.put('claude-sign-in', claude('a'))
		helper.missing = true
		expect(vault.remove('claude-sign-in')).toBe(true)
		expect(vault.where('claude-sign-in')).toBeNull()
		expect(vault.remove('claude-sign-in')).toBe(false)
	})

	it('says where an entry lives in the words status uses, and recognises its file by name', () => {
		const vault = createDpapiFileVault(home, { helper: fakeHelper() })
		vault.put('m365-sign-in', {
			accessToken: 'a',
			refreshToken: 'r',
			expiresAt: 1,
			tenantId: 't',
			account: 'x',
			scopes: [],
			signedInAt: 1,
		})
		const where = vault.where('m365-sign-in')
		expect(where).toMatchObject({ backend: 'dpapi', protection: 'windows-dpapi', shared: null })
		const sentence = storedInSentence(where as NonNullable<typeof where>)
		expect(sentence).toBe(`Windows credential protection (DPAPI), file ${where?.path}`)
		expect(storedInForSource({ kind: 'stored', path: where?.path as string })).toBe(sentence)
		expect(storedInForSource({ kind: 'stored', path: join(home, 'credentials.json') })).toMatch(
			/^plain file/,
		)
	})
})
