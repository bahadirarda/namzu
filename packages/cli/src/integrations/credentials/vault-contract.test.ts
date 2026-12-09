/**
 * One contract, run against every backend that keeps entries: the owner-only files, memory and the
 * Windows data protection files (through a fake helper).
 * A backend is what a caller can swap, so what a caller relies on (a put replaces, a swap loses to a
 * newer value, a remove of nothing is quiet) is asserted once and held by both.
 */

import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { fakeHelper } from '../../__fixtures__/fake-dpapi.js'
import { createFakeOsDriver } from '../../__fixtures__/os-fake-driver.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { CredentialStoreError, credentialsPath } from '../providers/credential-store.js'
import type { StoredM365Credential } from '../providers/m365/credential.js'
import { createDpapiFileVault } from './dpapi-file-backend.js'
import { createFileVault } from './file-backend.js'
import { createMemoryVault } from './memory-backend.js'
import { createNoStorageVault } from './none-backend.js'
import { createOsVault } from './os-backend.js'
import type { CredentialVault } from './vault.js'

const claude = (token: string) => ({
	accessToken: token,
	refreshToken: `${token}-refresh`,
	expiresAt: 9_000,
	scopes: ['user:inference'],
})
const chatgpt = (token: string) => ({ ...claude(token), accountId: 'acct-1' })
const m365 = (token: string): StoredM365Credential => ({
	accessToken: token,
	refreshToken: `${token}-refresh`,
	expiresAt: 9_000,
	tenantId: 'tenant-1',
	account: 'Ada Lovelace (ada@contoso.example)',
	scopes: ['a'],
	signedInAt: 1_000,
})

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-vault-'))
})
afterEach(() => removeTempDir(home))

const backends: ReadonlyArray<readonly [string, () => CredentialVault]> = [
	['file', () => createFileVault(home)],
	['memory', () => createMemoryVault()],
	['dpapi', () => createDpapiFileVault(home, { helper: fakeHelper() })],
	// The OS backend over a fake store: once keeping everything inline, once so small that every
	// document goes to the encrypted file. Both are held to the same contract.
	[
		'os (inline)',
		() => createOsVault({ driver: createFakeOsDriver(), mcp: createMemoryVault(), home }),
	],
	[
		'os (encrypted file)',
		() =>
			createOsVault({
				driver: createFakeOsDriver({ refuseDocuments: true }),
				mcp: createMemoryVault(),
				home,
			}),
	],
]

describe.each(backends)('the %s backend', (_name, open) => {
	it('puts, gets, replaces and removes a subscription sign-in', () => {
		const vault = open()
		expect(vault.get('claude-sign-in')).toBeNull()
		expect(vault.inspect('claude-sign-in')).toBe('absent')
		vault.put('claude-sign-in', claude('a1'))
		expect(vault.get('claude-sign-in')?.accessToken).toBe('a1')
		expect(vault.inspect('claude-sign-in')).toBe('usable')
		vault.put('claude-sign-in', claude('a2'))
		expect(vault.get('claude-sign-in')?.accessToken).toBe('a2')
		vault.remove('claude-sign-in')
		expect(vault.get('claude-sign-in')).toBeNull()
		// Removing what is not there is quiet.
		expect(() => vault.remove('claude-sign-in')).not.toThrow()
	})

	it('keeps the two subscription sign-ins apart, and removeAll clears both', () => {
		const vault = open()
		vault.put('claude-sign-in', claude('c1'))
		vault.put('chatgpt-sign-in', chatgpt('g1'))
		vault.remove('claude-sign-in')
		expect(vault.get('chatgpt-sign-in')?.accessToken).toBe('g1')
		vault.put('claude-sign-in', claude('c2'))
		vault.removeAll('sign-ins')
		expect(vault.get('claude-sign-in')).toBeNull()
		expect(vault.get('chatgpt-sign-in')).toBeNull()
	})

	it('swaps a refreshed token only while the entry still holds the old one', () => {
		const vault = open()
		vault.put('claude-sign-in', claude('old'))
		const won = vault.replaceIf('claude-sign-in', claude('old'), claude('new'))
		expect(won).toMatchObject({ replaced: true })
		expect(vault.get('claude-sign-in')?.accessToken).toBe('new')
		// A second refresher that started from the old token loses and is handed the winner's.
		const lost = vault.replaceIf('claude-sign-in', claude('old'), claude('other'))
		expect(lost.replaced).toBe(false)
		expect(lost.current?.accessToken).toBe('new')
		expect(vault.get('claude-sign-in')?.accessToken).toBe('new')
	})

	it('swaps the ChatGPT and Microsoft 365 sign-ins the same way', () => {
		const vault = open()
		vault.put('chatgpt-sign-in', chatgpt('old'))
		expect(vault.replaceIf('chatgpt-sign-in', chatgpt('old'), chatgpt('new')).replaced).toBe(true)
		expect(vault.replaceIf('chatgpt-sign-in', chatgpt('old'), chatgpt('x')).replaced).toBe(false)
		vault.put('m365-sign-in', m365('old'))
		expect(vault.replaceIf('m365-sign-in', m365('old'), m365('new')).replaced).toBe(true)
		const lost = vault.replaceIf('m365-sign-in', m365('old'), m365('x'))
		expect(lost.replaced).toBe(false)
		expect(lost.current?.accessToken).toBe('new')
	})

	it('a swap on an empty vault replaces nothing', () => {
		const vault = open()
		expect(vault.replaceIf('claude-sign-in', claude('old'), claude('new'))).toEqual({
			replaced: false,
			current: null,
		})
		expect(vault.get('claude-sign-in')).toBeNull()
	})

	it('keeps typed keys by provider, lists their names and reads them at once', () => {
		const vault = open()
		vault.put('api-key', 'key-openai', 'openai')
		vault.put('api-key', 'key-groq', 'groq')
		expect(vault.get('api-key', 'openai')).toBe('key-openai')
		expect(vault.list('api-key')).toEqual(['groq', 'openai'])
		expect({ ...vault.readAll('api-key') }).toEqual({ openai: 'key-openai', groq: 'key-groq' })
		expect(vault.removeIf('api-key', 'not-the-key', 'openai')).toBe(false)
		expect(vault.get('api-key', 'openai')).toBe('key-openai')
		expect(vault.removeIf('api-key', 'key-openai', 'openai')).toBe(true)
		expect(vault.list('api-key')).toEqual(['groq'])
		vault.removeAll('api-keys')
		expect(vault.list('api-key')).toEqual([])
	})

	it('keeps the Gemini key apart from typed keys', () => {
		const vault = open()
		vault.put('gemini-api-key', 'gem-1')
		vault.put('api-key', 'key-1', 'openai')
		vault.removeAll('api-keys')
		expect(vault.get('gemini-api-key')).toBe('gem-1')
		expect(vault.removeIf('gemini-api-key', 'gem-2')).toBe(false)
		expect(vault.removeIf('gemini-api-key', 'gem-1')).toBe(true)
		expect(vault.get('gemini-api-key')).toBeNull()
	})

	it('says where an entry lives, and nothing for an entry it does not hold', () => {
		const vault = open()
		expect(vault.where('api-key', 'openai')).toBeNull()
		vault.put('api-key', 'key-1', 'openai')
		const where = vault.where('api-key', 'openai')
		expect(where?.backend).toBe(vault.backend)
		if (vault.backend === 'file') {
			expect(where).toMatchObject({ protection: 'owner-only-file', shared: null })
			expect(where?.path).toContain('api-keys.json')
		} else if (vault.backend === 'dpapi') {
			expect(where).toMatchObject({ protection: 'windows-dpapi', shared: null })
			expect(where?.path).toContain('dpapi-api-key-')
		} else if (vault.backend === 'os') {
			expect(where).toMatchObject({ protection: 'os-keychain', shared: null })
		} else {
			expect(where).toMatchObject({ protection: 'process-memory', path: null })
		}
	})

	it('holds MCP sign-in records by server address', () => {
		const vault = open()
		const endpoint = 'https://mcp.example.test/mcp'
		expect(vault.get('mcp-oauth', endpoint)).toBeNull()
		vault.put('mcp-oauth', { version: 1, endpoint }, endpoint)
		expect(vault.get('mcp-oauth', endpoint)?.endpoint).toBe(endpoint)
		expect(vault.list('mcp-oauth')).toEqual([endpoint])
		vault.remove('mcp-oauth', endpoint)
		expect(vault.get('mcp-oauth', endpoint)).toBeNull()
	})

	it('hands out copies, so a caller cannot change a held entry in place', () => {
		const vault = open()
		vault.put('claude-sign-in', claude('a1'))
		const read = vault.get('claude-sign-in') as unknown as { accessToken: string; scopes: string[] }
		expect(read.accessToken).toBe('a1')
		read.scopes.push('tampered')
		expect(vault.get('claude-sign-in')?.scopes).toEqual(['user:inference'])
	})
})

describe('the file backend, on disk', () => {
	it('replaces atomically: one valid file, no temporary file left behind', () => {
		const vault = createFileVault(home)
		for (const token of ['a', 'b', 'c']) vault.put('claude-sign-in', claude(token))
		expect(vault.get('claude-sign-in')?.accessToken).toBe('c')
		const folder = dirname(credentialsPath(home))
		const leftovers = [folder, join(folder, 'secrets')].flatMap((dir) =>
			readdirSync(dir).filter((name) => /\.(tmp|lock)|\.tmp\./u.test(name)),
		)
		expect(leftovers).toEqual([])
	})

	it('writes the same files older builds read', () => {
		const vault = createFileVault(home)
		vault.put('claude-sign-in', claude('a1'))
		vault.put('api-key', 'key-1', 'openai')
		vault.put('gemini-api-key', 'gem-1')
		vault.put('m365-sign-in', m365('m1'))
		const folder = dirname(credentialsPath(home))
		const names = readdirSync(folder).sort()
		expect(names).toEqual(
			expect.arrayContaining([
				'api-keys.json',
				'credentials.json',
				'gemini-api-key.json',
				'secrets',
			]),
		)
		expect(readdirSync(join(folder, 'secrets'))).toContain('m365-credential.json')
	})

	it('refuses a write while another owner holds the store lock, and changes nothing', () => {
		const vault = createFileVault(home)
		vault.put('claude-sign-in', claude('kept'))
		writeFileSync(`${credentialsPath(home)}.lock`, `${process.pid}:${Date.now()}:held-by-test`, {
			mode: 0o600,
		})
		expect(() => vault.put('claude-sign-in', claude('refused'))).toThrow(CredentialStoreError)
		expect(() => vault.replaceIf('claude-sign-in', claude('kept'), claude('refused'))).toThrow(
			CredentialStoreError,
		)
		expect(vault.get('claude-sign-in')?.accessToken).toBe('kept')
	})

	it('needs a name for a named kind', () => {
		mkdirSync(home, { recursive: true })
		expect(() => createFileVault(home).put('api-key', 'k')).toThrow(CredentialStoreError)
	})
})

describe('the no-storage backend', () => {
	it('finds nothing, and refuses a write in words that say storage is off', () => {
		const vault = createNoStorageVault()
		expect(vault.backend).toBe('none')
		expect(vault.get('claude-sign-in')).toBeNull()
		expect(vault.get('api-key', 'openai')).toBeNull()
		expect(vault.list('api-key')).toEqual([])
		expect(vault.where('claude-sign-in')).toBeNull()
		expect(vault.replaceIf('claude-sign-in', claude('a'), claude('b')).replaced).toBe(false)
		try {
			vault.put('claude-sign-in', claude('a'))
			expect.unreachable()
		} catch (error) {
			expect(error).toBeInstanceOf(CredentialStoreError)
			expect((error as CredentialStoreError).reason).toBe('storage-off')
			expect((error as Error).message).toMatch(/storage is turned off/)
		}
	})
})
