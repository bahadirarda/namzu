/**
 * `NAMZU_CREDENTIAL_STORE=os`, through the names every caller uses. Off Windows there is no store in
 * this build, so a write says so and nothing is written (never a plain file). On Windows the choice
 * selects Windows data protection, and with no helper it says the helper is missing. `auto` stays the
 * plain file. The auth status row names the protection and drops the plain-file note.
 */

import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { renderAuthStatus } from '../../commands/auth-status.js'
import { McpOAuthStoreError, mcpOAuthPath, writeMcpOAuthRecord } from '../mcp/oauth-store.js'
import { CredentialStoreError, credentialsPath } from '../providers/credential-store.js'
import { reportStoreFailure } from '../providers/store-failure.js'
import {
	CREDENTIAL_STORE_ENV,
	configureCredentialStore,
	openCredentialVault,
	readStoredSubscriptionCredential,
	writeStoredSubscriptionCredential,
} from './index.js'

const credential = { accessToken: 'a', refreshToken: 'r', expiresAt: 9_000, scopes: ['x'] }

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-os-choice-'))
})
afterEach(() => {
	vi.unstubAllEnvs()
	configureCredentialStore(undefined)
	removeTempDir(home)
})

const onPlatform = (name: NodeJS.Platform): (() => void) => {
	const original = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
	Object.defineProperty(process, 'platform', { value: name })
	return () => Object.defineProperty(process, 'platform', original)
}

describe('the os choice', () => {
	it('off Windows says there is no store, writes nothing, and never a plain file', () => {
		vi.stubEnv(CREDENTIAL_STORE_ENV, 'os')
		const restore = onPlatform('linux')
		try {
			expect(() => writeStoredSubscriptionCredential(credential, home)).toThrow(
				CredentialStoreError,
			)
			try {
				writeStoredSubscriptionCredential(credential, home)
			} catch (error) {
				expect((error as CredentialStoreError).reason).toBe('os-store-unavailable')
				expect((error as Error).message).toMatch(/not available on this platform/)
			}
			expect(readStoredSubscriptionCredential(home)).toBeNull()
		} finally {
			restore()
		}
		expect(existsSync(credentialsPath(home))).toBe(false)
		expect(existsSync(home) ? readdirSync(home) : []).toEqual([])
	})

	it('on Windows selects Windows data protection; with no helper it stores nothing and says so', () => {
		vi.stubEnv(CREDENTIAL_STORE_ENV, 'os')
		vi.stubEnv('NAMZU_NATIVE_HELPER', '')
		vi.stubEnv('NAMZU_WIN_HELPER', '')
		const restore = onPlatform('win32')
		try {
			expect(openCredentialVault(home).backend).toBe('dpapi')
			expect(() => writeStoredSubscriptionCredential(credential, home)).toThrow(
				/Windows helper \(namzu-native\.exe\) that protects sign-ins is missing/,
			)
			expect(readStoredSubscriptionCredential(home)).toBeNull()
		} finally {
			restore()
		}
		expect(existsSync(credentialsPath(home))).toBe(false)
	})

	it('automatic stays the plain file', () => {
		vi.stubEnv(CREDENTIAL_STORE_ENV, 'auto')
		const restore = onPlatform('win32')
		try {
			expect(openCredentialVault(home).backend).toBe('file')
		} finally {
			restore()
		}
	})

	it('tells a person, in a sentence without a secret, that nothing was kept and no file was written', () => {
		const sentence = reportStoreFailure(
			new CredentialStoreError('x', { reason: 'os-store-unavailable' }),
			{ sign: 'claude', folder: home },
		)
		expect(sentence).toMatch(/Nothing was kept and no plain file was written/)
		expect(sentence).toMatch(/NAMZU_CREDENTIAL_STORE=file/)
	})
})

describe('auth status', () => {
	const row = (storedIn: string) => ({
		provider: 'claude',
		label: 'Claude',
		account: 'signed in with Namzu',
		kind: 'subscription' as const,
		state: 'usable' as const,
		storedIn,
	})

	it('names Windows credential protection and leaves out the plain-file note', () => {
		const text = renderAuthStatus(
			[
				row(
					'Windows credential protection (DPAPI), file C:\\Users\\a\\.namzu\\secrets\\dpapi-claude-sign-in.json',
				),
			],
			120,
		)
		expect(text).toContain('stored in: Windows credential protection (DPAPI)')
		expect(text).not.toContain('not encrypted')
	})

	it('still shows the plain-file note for a plain file', () => {
		expect(
			renderAuthStatus([row('plain file, owner-only (/home/a/.namzu/credentials.json)')], 120),
		).toContain('not encrypted')
	})
})

describe('the os choice and MCP sign-ins', () => {
	it('refuses to write an MCP sign-in rather than leave a plain file', () => {
		vi.stubEnv(CREDENTIAL_STORE_ENV, 'os')
		const endpoint = 'https://mcp.example.test/mcp'
		expect(() => writeMcpOAuthRecord(endpoint, { version: 1, endpoint }, home)).toThrow(
			McpOAuthStoreError,
		)
		expect(existsSync(mcpOAuthPath(endpoint, home))).toBe(false)
	})
})
