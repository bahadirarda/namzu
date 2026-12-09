/**
 * On Windows a plain secret file must be proved private by its access list and is refused when
 * another account has access. A file protected with Windows data protection opens only for this
 * account, so there the same finding is a logged warning and the write goes on. The machine is the
 * icacls fake from the other credential tests, answering that everyone has access.
 */

import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('node:os', async (importOriginal) => ({
	...(await importOriginal<typeof import('node:os')>()),
	platform: () => 'win32' as const,
}))

vi.mock('node:child_process', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:child_process')>()
	const { writeFileSync } = await import('node:fs')
	return {
		...actual,
		execFileSync: (file: string, args: readonly string[]) => {
			if (file.endsWith('whoami.exe')) return '"runner","S-1-5-21-123"\r\n'
			if (args[1] === '/save') {
				// Everyone has full control: the proof fails on every folder and file.
				writeFileSync(String(args[2]), 'D:P(A;;FA;;;S-1-5-21-123)(A;;FA;;;WD)', 'utf16le')
			}
			return ''
		},
	}
})

import { fakeHelper } from '../../__fixtures__/fake-dpapi.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { __resetCliLoggerForTests, installCliLogging } from '../../logging.js'
import { CredentialStoreError, writeStoredGeminiApiKey } from '../providers/credential-store.js'
import { createDpapiFileVault, dpapiFilePath } from './dpapi-file-backend.js'

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-dpapi-acl-'))
})
afterEach(() => {
	__resetCliLoggerForTests()
	removeTempDir(home)
})

it('refuses a plain file that another account can open, as it always did', () => {
	expect(() => writeStoredGeminiApiKey('gem-1', home)).toThrow(CredentialStoreError)
})

it('keeps a protected file anyway, and logs one warning for the folder and one for the file', () => {
	const records: Array<{ severity?: string; body?: string }> = []
	installCliLogging({ emit: (record) => records.push(record as never) }, 'debug')
	const vault = createDpapiFileVault(home, { helper: fakeHelper() })
	vault.put('claude-sign-in', { accessToken: 'a', refreshToken: 'r', expiresAt: 1, scopes: [] })
	vault.put('claude-sign-in', { accessToken: 'b', refreshToken: 'r', expiresAt: 1, scopes: [] })
	expect(existsSync(dpapiFilePath('claude-sign-in', undefined, home))).toBe(true)
	expect(vault.get('claude-sign-in')?.accessToken).toBe('b')
	const warnings = JSON.stringify(records)
	expect(warnings).toContain('could not be proved private by its access list')
	// Once per file and once for the folder, not once per write.
	expect(warnings.match(/The private folder for protected sign-ins/gu)?.length).toBe(1)
	expect(warnings).not.toContain('"a"')
})
