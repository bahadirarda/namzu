/**
 * The OS backend's own behaviour, over a fake store: every error shape a real store gives, the
 * encrypted overflow file, and the read-back check. The shared contract is in vault-contract.test.ts.
 */

import { createDecipheriv } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { type FakeOsDriver, createFakeOsDriver } from '../../__fixtures__/os-fake-driver.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { CredentialStoreError } from '../providers/credential-store.js'
import { createMemoryVault } from './memory-backend.js'
import { OS_VAULT_ACCOUNT, createOsVault, osVaultFilePath, osVaultService } from './os-backend.js'
import { openOsVault, osDriverFor } from './os-select.js'
import type { OsStoreProblem } from './os-store.js'
import { storedInSentence } from './vault.js'

const claude = (token: string) => ({
	accessToken: token,
	refreshToken: `${token}-refresh`,
	expiresAt: 9_000,
	scopes: ['user:inference'],
})

let home: string
let driver: FakeOsDriver
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-os-vault-'))
	driver = createFakeOsDriver()
})
afterEach(() => removeTempDir(home))

const open = (d: FakeOsDriver = driver, mcp = createMemoryVault()) =>
	createOsVault({ driver: d, mcp, home })
const itemText = () => driver.items.get(`${osVaultService(home)}/${OS_VAULT_ACCOUNT}`)
const file = () => osVaultFilePath(home)

describe('what is kept in the store', () => {
	it('keeps a small document inline as one item and writes no file', () => {
		open().put('claude-sign-in', claude('small'))
		expect(driver.items.size).toBe(1)
		expect(itemText()).toContain('small')
		expect(existsSync(file())).toBe(false)
	})

	it('makes the item text printable ASCII, so a store never gets raw non-ASCII bytes', () => {
		open().put('api-key', 'k-çığ', 'pö')
		expect(itemText()).toMatch(/^[\x20-\x7e]*$/u)
		expect(open().get('api-key', 'pö')).toBe('k-çığ')
	})

	it('keeps an apart item for another home', () => {
		expect(osVaultService(home)).not.toBe('namzu-credentials')
	})
})

describe('the encrypted file for a value the store will not take', () => {
	it('round-trips a large document, with the key in the store and the ciphertext in the file', () => {
		const small = createFakeOsDriver({ maxValueBytes: 200 })
		const vault = open(small)
		const secret = 'S3cr3t-'.repeat(60)
		vault.put('api-key', secret, 'openai')
		expect(vault.get('api-key', 'openai')).toBe(secret)

		const item = small.items.get(`${osVaultService(home)}/${OS_VAULT_ACCOUNT}`) as string
		const pointer = JSON.parse(item) as { overflow: { key: string } }
		expect(item).not.toContain('S3cr3t')
		const key = Buffer.from(pointer.overflow.key, 'base64')
		expect(key).toHaveLength(32)

		const body = readFileSync(file(), 'utf8')
		expect(body).not.toContain('S3cr3t')
		const parsed = JSON.parse(body) as { alg: string; iv: string; tag: string; data: string }
		expect(parsed.alg).toBe('aes-256-gcm')
		expect(Buffer.from(parsed.iv, 'base64')).toHaveLength(12)
		expect(Buffer.from(parsed.tag, 'base64')).toHaveLength(16)
		// The key in the store really opens the file.
		const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'))
		decipher.setAAD(Buffer.from('namzu-credential-vault-v1', 'utf8'))
		decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'))
		const plain = Buffer.concat([
			decipher.update(Buffer.from(parsed.data, 'base64')),
			decipher.final(),
		]).toString('utf8')
		expect(plain).toContain(secret)
	})

	it('uses a fresh IV for every write and keeps one key', () => {
		const small = createFakeOsDriver({ refuseDocuments: true })
		const vault = open(small)
		vault.put('api-key', 'one', 'a')
		const first = readFileSync(file(), 'utf8')
		const key1 = (
			JSON.parse(small.items.values().next().value as string) as { overflow: { key: string } }
		).overflow.key
		vault.put('api-key', 'two', 'b')
		const second = readFileSync(file(), 'utf8')
		const key2 = (
			JSON.parse(small.items.values().next().value as string) as { overflow: { key: string } }
		).overflow.key
		expect((JSON.parse(first) as { iv: string }).iv).not.toBe(
			(JSON.parse(second) as { iv: string }).iv,
		)
		expect(key2).toBe(key1)
	})

	it('writes the file atomically: no temporary file or lock is left behind', () => {
		const small = createFakeOsDriver({ refuseDocuments: true })
		const vault = open(small)
		for (const name of ['a', 'b', 'c']) vault.put('api-key', name, name)
		const leftovers = readdirSync(dirname(file())).filter((n) => /\.(tmp|lock)/u.test(n))
		expect(leftovers).toEqual([])
	})

	it('moves to the file when the store says "too large" even though the size looked fine', () => {
		// The store says it takes 100 000 bytes but refuses this write.
		const picky = createFakeOsDriver({ refuseAbove: 150 })
		const vault = open(picky)
		vault.put('claude-sign-in', claude('big'))
		expect(existsSync(file())).toBe(true)
		expect(vault.get('claude-sign-in')?.accessToken).toBe('big')
	})

	it('goes back inline when the document shrinks, and removes the file and the key', () => {
		const mid = createFakeOsDriver({ maxValueBytes: 300 })
		const vault = open(mid)
		vault.put('api-key', 'x'.repeat(400), 'big')
		expect(existsSync(file())).toBe(true)
		vault.remove('api-key', 'big')
		vault.put('api-key', 'tiny', 'a')
		expect(existsSync(file())).toBe(false)
		expect([...mid.items.values()].join('')).not.toContain('overflow')
		expect(vault.get('api-key', 'a')).toBe('tiny')
	})

	it('removing the last entry removes the item and the file', () => {
		const small = createFakeOsDriver({ refuseDocuments: true })
		const vault = open(small)
		vault.put('gemini-api-key', 'gem')
		vault.remove('gemini-api-key')
		expect(small.items.size).toBe(0)
		expect(existsSync(file())).toBe(false)
	})

	it('reports the file as where the large part lives, and says so in words', () => {
		const small = createFakeOsDriver({ refuseDocuments: true })
		const vault = open(small)
		vault.put('gemini-api-key', 'gem')
		const where = vault.where('gemini-api-key')
		expect(where?.path).toBe(file())
		expect(storedInSentence(where as NonNullable<typeof where>)).toMatch(
			/^macOS Keychain, with the larger part encrypted in .*os-vault\.enc and its key in the macOS Keychain$/u,
		)
		const inline = open()
		inline.put('gemini-api-key', 'gem')
		expect(
			storedInSentence(
				inline.where('gemini-api-key') as NonNullable<ReturnType<typeof inline.where>>,
			),
		).toBe('macOS Keychain')
	})

	it('does not open a file whose tag does not match, and does not overwrite what it cannot read', () => {
		const small = createFakeOsDriver({ refuseDocuments: true })
		const vault = open(small)
		vault.put('gemini-api-key', 'gem')
		const body = JSON.parse(readFileSync(file(), 'utf8')) as { data: string }
		writeFileSync(
			file(),
			JSON.stringify({ ...body, data: Buffer.from('tampered').toString('base64') }),
		)
		expect(vault.get('gemini-api-key')).toBeNull()
		expect(vault.inspect('gemini-api-key')).toBe('unreadable')
		expect(() => vault.put('gemini-api-key', 'new')).toThrow(/could not be read/u)
	})

	it('reads nothing, and says "unreadable", when the file the item points at is gone', () => {
		const small = createFakeOsDriver({ refuseDocuments: true })
		const vault = open(small)
		vault.put('gemini-api-key', 'gem')
		writeFileSync(file(), 'not json')
		expect(vault.get('gemini-api-key')).toBeNull()
		expect(vault.inspect('gemini-api-key')).toBe('unreadable')
	})
})

describe('a store that is not there, locked, or refuses', () => {
	const cases: ReadonlyArray<readonly [OsStoreProblem, RegExp]> = [
		['no-bus', /No Secret Service is running/u],
		['not-installed', /not found|not installed/u],
		['locked', /is locked/u],
		['denied', /did not allow Namzu/u],
		['timeout', /did not answer in time/u],
	]
	it.each(cases)(
		'a write that meets "%s" keeps nothing and does not fall back to a file',
		(problem, sentence) => {
			driver.failWith('write', problem)
			driver.failWith('read', null)
			const vault = open()
			try {
				vault.put('claude-sign-in', claude('x'))
				expect.unreachable()
			} catch (error) {
				expect(error).toBeInstanceOf(CredentialStoreError)
				expect((error as CredentialStoreError).reason).toBe('os-store-unavailable')
				expect((error as Error).message).toMatch(sentence)
				expect((error as Error).message).toMatch(/did not fall back to a plain file/u)
			}
			// No plain credential file, no encrypted file, nothing in the store.
			expect(driver.items.size).toBe(0)
			expect(existsSync(file())).toBe(false)
			expect(readdirSync(dirname(dirname(file()))).filter((n) => n.endsWith('.json'))).toEqual([])
		},
	)

	it.each(cases)('a read that meets "%s" finds nothing and remembers why', (problem, sentence) => {
		const vault = open()
		driver.failWith('read', problem)
		expect(vault.get('claude-sign-in')).toBeNull()
		expect(vault.inspect('claude-sign-in')).toBe('unreadable')
		expect(vault.list('api-key')).toEqual([])
		expect(vault.problem()).toMatch(sentence)
		driver.failWith('read', null)
		vault.get('claude-sign-in')
		expect(vault.problem()).toBeNull()
	})

	it('a locked store refuses a swap and a remove too, and changes nothing', () => {
		const vault = open()
		vault.put('claude-sign-in', claude('old'))
		driver.failWith('read', 'locked')
		expect(() => vault.replaceIf('claude-sign-in', claude('old'), claude('new'))).toThrow(
			CredentialStoreError,
		)
		expect(() => vault.remove('claude-sign-in')).toThrow(CredentialStoreError)
		driver.failWith('read', null)
		expect(vault.get('claude-sign-in')?.accessToken).toBe('old')
	})

	it('an erase refused by the store is reported, not hidden', () => {
		const vault = open()
		vault.put('claude-sign-in', claude('old'))
		driver.failWith('erase', 'denied')
		expect(() => vault.remove('claude-sign-in')).toThrow(/did not allow Namzu/u)
	})
})

describe('read-back', () => {
	it('refuses a store that accepts a write and keeps nothing', () => {
		driver.dropWrites = true
		expect(() => open().put('claude-sign-in', claude('x'))).toThrow(
			/did not return what was written/u,
		)
	})

	it('refuses a store that keeps something other than what was written', () => {
		driver.corruptWrites = true
		expect(() => open().put('claude-sign-in', claude('x'))).toThrow(CredentialStoreError)
	})

	it('also checks the pointer when the document went to the file', () => {
		const small = createFakeOsDriver({ refuseDocuments: true })
		small.dropWrites = true
		expect(() => open(small).put('claude-sign-in', claude('x'))).toThrow(
			/did not return what was written/u,
		)
	})
})

describe('locking', () => {
	it('refuses a write while another owner holds the lock, and changes nothing', () => {
		const vault = open()
		vault.put('claude-sign-in', claude('kept'))
		writeFileSync(`${file()}.lock`, `${process.pid}:${Date.now()}:held-by-test`, { mode: 0o600 })
		expect(() => vault.put('claude-sign-in', claude('refused'))).toThrow(CredentialStoreError)
		expect(() => vault.replaceIf('claude-sign-in', claude('kept'), claude('x'))).toThrow(
			CredentialStoreError,
		)
		expect(vault.get('claude-sign-in')?.accessToken).toBe('kept')
	})
})

describe('MCP sign-ins', () => {
	it('keep their own store, so the OS store never holds them', () => {
		const mcp = createMemoryVault()
		const vault = open(driver, mcp)
		const endpoint = 'https://mcp.example.test/mcp'
		vault.put('mcp-oauth', { version: 1, endpoint }, endpoint)
		expect(mcp.get('mcp-oauth', endpoint)?.endpoint).toBe(endpoint)
		expect(vault.list('mcp-oauth')).toEqual([endpoint])
		expect(driver.calls).toEqual([])
		expect(vault.where('mcp-oauth', endpoint)?.backend).toBe('memory')
	})
})

describe('a platform with no OS store in this build', () => {
	it('has no driver for Windows', () => {
		expect(osDriverFor('win32')).toBeNull()
		expect(osDriverFor('darwin')?.id).toBe('macos-keychain')
		expect(osDriverFor('linux')?.id).toBe('secret-service')
	})

	it('says so plainly, finds nothing and keeps nothing', () => {
		const vault = openOsVault(home, 'freebsd') as ReturnType<typeof open>
		expect(vault.get('claude-sign-in')).toBeNull()
		expect(vault.problem()).toMatch(/not available on this platform \(freebsd\)/u)
		expect(() => vault.put('claude-sign-in', claude('x'))).toThrow(
			/no plain file|Set NAMZU_CREDENTIAL_STORE=file/u,
		)
	})
})
