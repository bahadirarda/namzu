/**
 * `NAMZU_CREDENTIAL_STORE=none`, through the names every caller uses: reads find nothing even when a
 * file is on disk, nothing is written or removed, and a sign-in says it was not stored.
 */

import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	McpOAuthStoreError,
	createMcpOAuthProvider,
	writeMcpOAuthRecord,
} from '../mcp/oauth-store.js'
import { CredentialStoreError, credentialsPath } from '../providers/credential-store.js'
import { reportStoreFailure } from '../providers/store-failure.js'
import {
	clearAllStoredCredentials,
	clearStoredApiKey,
	clearStoredSubscriptionCredential,
	configureCredentialStore,
	credentialStorageIsOn,
	hasMcpOAuthTokens,
	listStoredApiKeyProviders,
	readStoredApiKey,
	readStoredApiKeys,
	readStoredCodexCredential,
	readStoredGeminiApiKey,
	readStoredM365Credential,
	readStoredSubscriptionCredential,
	replaceStoredSubscriptionCredential,
	writeStoredApiKey,
	writeStoredCodexCredential,
	writeStoredGeminiApiKey,
	writeStoredM365Credential,
	writeStoredSubscriptionCredential,
} from './index.js'

const cred = (token: string) => ({ accessToken: token, refreshToken: 'r', expiresAt: 9_000 })
let home: string

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-storage-off-'))
	// An empty variable reads as not set.
	vi.stubEnv('NAMZU_CREDENTIAL_STORE', '')
})
afterEach(() => {
	vi.unstubAllEnvs()
	configureCredentialStore(undefined)
	removeTempDir(home)
})

function turnOff(how: 'variable' | 'setting') {
	if (how === 'variable') vi.stubEnv('NAMZU_CREDENTIAL_STORE', 'none')
	else configureCredentialStore('none')
}

describe.each(['variable', 'setting'] as const)('storage off by the %s', (how) => {
	it('reads nothing even when a sign-in and keys are on disk', () => {
		writeStoredSubscriptionCredential(cred('on-disk'), home)
		writeStoredCodexCredential({ ...cred('codex'), accountId: 'a' }, home)
		writeStoredApiKey('openai', 'key-on-disk', home)
		writeStoredGeminiApiKey('gem-on-disk', home)
		writeFileSync(join(home, 'accounts.json'), '{}', { mode: 0o600 })
		expect(readStoredSubscriptionCredential(home)?.accessToken).toBe('on-disk')
		turnOff(how)
		expect(credentialStorageIsOn()).toBe(false)
		expect(readStoredSubscriptionCredential(home)).toBeNull()
		expect(readStoredCodexCredential(home)).toBeNull()
		expect(readStoredM365Credential(home)).toBeNull()
		expect(readStoredApiKey('openai', home)).toBeNull()
		expect(readStoredApiKeys(home)).toEqual({})
		expect(listStoredApiKeyProviders(home)).toEqual([])
		expect(readStoredGeminiApiKey(home)).toBeNull()
		expect(hasMcpOAuthTokens('https://mcp.example.test/mcp', home)).toBe(false)
	})

	it('writes nothing, and says the sign-in was not stored because storage is off', () => {
		turnOff(how)
		const writes: Array<() => unknown> = [
			() => writeStoredSubscriptionCredential(cred('a'), home),
			() => writeStoredCodexCredential({ ...cred('a'), accountId: 'x' }, home),
			() => writeStoredApiKey('openai', 'k', home),
			() => writeStoredGeminiApiKey('g', home),
			() =>
				writeStoredM365Credential(
					{
						accessToken: 'a',
						refreshToken: 'r',
						expiresAt: 1,
						tenantId: 't',
						account: 'x',
						scopes: [],
						signedInAt: 1,
					},
					home,
				),
		]
		for (const write of writes) {
			try {
				write()
				expect.unreachable()
			} catch (error) {
				expect(error).toBeInstanceOf(CredentialStoreError)
				expect((error as CredentialStoreError).reason).toBe('storage-off')
				const said = reportStoreFailure(error, { sign: 'claude', folder: home })
				expect(said).toMatch(/was not stored because credential storage is turned off/)
				expect(said).toContain('NAMZU_CREDENTIAL_STORE=none')
			}
		}
		expect(readdirSync(home)).toEqual([])
	})

	it('refreshes nothing and leaves files already on disk alone', () => {
		writeStoredSubscriptionCredential(cred('on-disk'), home)
		const before = readFileSync(credentialsPath(home), 'utf8')
		turnOff(how)
		expect(replaceStoredSubscriptionCredential(cred('on-disk'), cred('new'), home)).toEqual({
			replaced: false,
			current: null,
		})
		clearStoredSubscriptionCredential(home)
		clearAllStoredCredentials(home)
		clearStoredApiKey('openai', home)
		expect(existsSync(credentialsPath(home))).toBe(true)
		expect(readFileSync(credentialsPath(home), 'utf8')).toBe(before)
	})

	it('refuses an MCP sign-in write and creates no MCP folder', async () => {
		turnOff(how)
		const provider = createMcpOAuthProvider({
			endpoint: 'https://mcp.example.test/mcp',
			home,
			redirectUrl: 'http://127.0.0.1:43111/callback',
			onRedirect: () => undefined,
		})
		expect(await provider.tokens()).toBeUndefined()
		expect(() =>
			writeMcpOAuthRecord(
				'https://mcp.example.test/mcp',
				{ version: 1, endpoint: 'https://mcp.example.test/mcp' },
				home,
			),
		).toThrow(McpOAuthStoreError)
		expect(readdirSync(home)).toEqual([])
	})
})

describe('storage not turned off', () => {
	it('keeps working as before with the file, chosen or automatic', () => {
		for (const choice of [undefined, 'auto', 'file'] as const) {
			configureCredentialStore(choice)
			writeStoredSubscriptionCredential(cred(`via-${choice}`), home)
			expect(readStoredSubscriptionCredential(home)?.accessToken).toBe(`via-${choice}`)
			expect(credentialStorageIsOn()).toBe(true)
		}
	})
})
