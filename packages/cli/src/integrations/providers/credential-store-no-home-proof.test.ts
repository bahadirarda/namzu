/**
 * The credential stores never prove the Namzu home on Windows (the proof is an access-list change
 * that Windows pushes through everything below the folder, which outlasts the time it is given on a
 * large home). The lock and the temporary file live in the small `secrets` folder; the finished file
 * is renamed to its old path in the home and proved there on its own. The machine is faked with the
 * same two seams as `credential-store-parent-privacy.test.ts`. What this cannot show is how long
 * Windows really takes and whether a rename keeps the file's own list; that needs a Windows run.
 */

import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const machine = vi.hoisted(() => ({
	/** Every path an icacls change was asked for, with whether it existed at that moment. */
	secured: [] as { readonly path: string; readonly existed: boolean }[],
	opened: [] as string[],
	/** A path suffix whose saved list also grants Everyone. */
	foreignOn: null as string | null,
}))

vi.mock('node:os', async (importOriginal) => ({
	...(await importOriginal<typeof import('node:os')>()),
	platform: () => 'win32' as const,
}))

vi.mock('node:child_process', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:child_process')>()
	const fs = await import('node:fs')
	return {
		...actual,
		execFileSync: (file: string, args: readonly string[]) => {
			if (file.endsWith('whoami.exe')) return '"runner","S-1-5-21-123"\r\n'
			if (!file.endsWith('icacls.exe')) throw new Error(`unexpected executable: ${file}`)
			const target = String(args[0] ?? '')
			if (args[1] === '/save') {
				const extra = machine.foreignOn && target.endsWith(machine.foreignOn) ? '(A;;FA;;;WD)' : ''
				fs.writeFileSync(String(args[2]), `D:P(A;;FA;;;S-1-5-21-123)${extra}`, 'utf16le')
				return ''
			}
			machine.secured.push({ path: target, existed: fs.existsSync(target) })
			return ''
		},
	}
})

vi.mock('node:fs', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:fs')>()
	return {
		...actual,
		openSync: (
			path: Parameters<typeof actual.openSync>[0],
			flags: Parameters<typeof actual.openSync>[1],
			mode?: number,
		) => {
			machine.opened.push(String(path))
			return actual.openSync(path, flags, mode)
		},
	}
})

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { publishPrivateJsonIfAbsent } from '../state/immutable-json.js'
import {
	CredentialStoreError,
	apiKeysPath,
	credentialsPath,
	forgetProvenCredentialFiles,
	googleApiKeyPath,
	readStoredApiKeys,
	readStoredSubscriptionCredential,
	writeStoredApiKey,
	writeStoredCodexCredential,
	writeStoredGeminiApiKey,
	writeStoredSubscriptionCredential,
} from './credential-store.js'

const claude = { accessToken: 'claude-access', refreshToken: 'claude-refresh', expiresAt: 9_000 }
const chatgpt = { ...claude, accessToken: 'chatgpt-access', accountId: 'acct-1' }

let home: string
let namzuHome: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-no-home-proof-'))
	namzuHome = dirname(credentialsPath(home))
	mkdirSync(namzuHome, { recursive: true })
})
afterEach(() => {
	machine.secured.length = 0
	machine.opened.length = 0
	machine.foreignOn = null
	forgetProvenCredentialFiles()
	removeTempDir(home)
})

const securedPaths = () => machine.secured.map((entry) => entry.path)

describe('no credential store proves the Namzu home on Windows', () => {
	it('never secures the home, on any write or read of any store', () => {
		writeStoredSubscriptionCredential(claude, home)
		writeStoredCodexCredential(chatgpt, home)
		writeStoredApiKey('openai', 'sk-fixture', home)
		writeStoredGeminiApiKey('gemini-fixture', home)
		expect(readStoredSubscriptionCredential(home)).toMatchObject({ accessToken: 'claude-access' })
		expect(readStoredApiKeys(home)).toMatchObject({ openai: 'sk-fixture' })
		expect(securedPaths().length).toBeGreaterThan(0)
		expect(securedPaths()).not.toContain(namzuHome)
		expect(securedPaths()).toContain(join(namzuHome, 'secrets'))
	})

	it('puts the lock candidate and the temporary file in the secrets folder, not the home', () => {
		writeStoredSubscriptionCredential(claude, home)
		const secrets = join(namzuHome, 'secrets')
		const temps = machine.opened.filter((path) => path.includes('credentials.json.tmp.'))
		expect(temps).toHaveLength(1)
		expect(dirname(temps[0] as string)).toBe(secrets)
		// The new lock is in the secrets folder; the home sees only an older build's lock name.
		const candidates = machine.opened.filter((path) => path.includes('.lock.candidate.'))
		expect(candidates.map((path) => dirname(path)).sort()).toEqual([namzuHome, secrets].sort())
		expect(readdirSync(namzuHome).sort()).toEqual(['credentials.json', 'secrets'])
		expect(readdirSync(join(namzuHome, 'secrets'))).toEqual([])
	})

	it('proves the temp file in the folder, then the finished file at its old path after the rename', () => {
		writeStoredSubscriptionCredential(claude, home)
		const path = credentialsPath(home)
		const final = machine.secured.filter((entry) => entry.path === path)
		expect(final).toHaveLength(1)
		// The file existed at its old name when it was proved: the proof is after the rename.
		expect(final[0]?.existed).toBe(true)
		const temp = machine.secured.filter((entry) => entry.path.includes('credentials.json.tmp.'))
		expect(temp.length).toBeGreaterThanOrEqual(2)
		expect(machine.secured.indexOf(final[0] as never)).toBeGreaterThan(
			machine.secured.indexOf(temp[temp.length - 1] as never),
		)
		expect(readFileSync(path, 'utf8')).toContain('claude-access')
	})

	it('removes the file and says so when the finished file cannot be proved private', () => {
		const path = credentialsPath(home)
		machine.foreignOn = '/credentials.json'
		let error: unknown
		try {
			writeStoredSubscriptionCredential(claude, home)
		} catch (caught) {
			error = caught
		}
		expect(error).toBeInstanceOf(CredentialStoreError)
		expect((error as CredentialStoreError).reason).toBe('foreign-grant')
		expect((error as CredentialStoreError).message).toMatch(
			/new sign-in was not kept.*no earlier file existed/su,
		)
		expect(existsSync(path)).toBe(false)
		expect(readdirSync(join(namzuHome, 'secrets'))).toEqual([])
		expect(existsSync(`${path}.lock`)).toBe(false)
	})

	it('is blocked by the lock an older build holds in the home, and takes no lock of its own', () => {
		const path = credentialsPath(home)
		writeFileSync(`${path}.lock`, 'older-build-token')
		let error: unknown
		try {
			writeStoredSubscriptionCredential(claude, home)
		} catch (caught) {
			error = caught
		}
		expect((error as CredentialStoreError).reason).toBe('lock-held')
		expect(existsSync(path)).toBe(false)
		expect(readdirSync(join(namzuHome, 'secrets'))).toEqual([])
		// The older build's lock is still its own.
		expect(readFileSync(`${path}.lock`, 'utf8')).toBe('older-build-token')
	})

	it('lets go of the older name when the new lock is held, so an older build is not blocked after', () => {
		const path = credentialsPath(home)
		mkdirSync(join(namzuHome, 'secrets'), { recursive: true })
		writeFileSync(join(namzuHome, 'secrets', 'credentials.json.lock'), 'newer-build-token')
		expect(() => writeStoredSubscriptionCredential(claude, home)).toThrow(/lock/u)
		expect(existsSync(`${path}.lock`)).toBe(false)
	})

	it('tightens a file an older build wrote, in place, once, on read', () => {
		const path = credentialsPath(home)
		writeFileSync(path, JSON.stringify({ version: 1, subscription: claude }))
		expect(readStoredSubscriptionCredential(home)).toMatchObject({ accessToken: 'claude-access' })
		expect(securedPaths()).toContain(path)
		expect(securedPaths()).not.toContain(namzuHome)
		const proofs = machine.secured.length
		expect(readStoredSubscriptionCredential(home)).not.toBeNull()
		// The same file is not proved again.
		expect(machine.secured).toHaveLength(proofs)
	})

	it('reads nothing from a file whose own proof is refused', () => {
		const path = credentialsPath(home)
		writeFileSync(path, JSON.stringify({ version: 1, subscription: claude }))
		machine.foreignOn = '/credentials.json'
		expect(readStoredSubscriptionCredential(home)).toBeNull()
	})

	it('keeps api-keys.json and the Google key file at their old paths', () => {
		writeStoredApiKey('openai', 'sk-fixture', home)
		writeStoredGeminiApiKey('gemini-fixture', home)
		expect(existsSync(apiKeysPath(home))).toBe(true)
		expect(existsSync(googleApiKeyPath(home))).toBe(true)
	})

	it('never changes the access list behind a link standing at the credential path', () => {
		const path = credentialsPath(home)
		const elsewhere = join(home, 'elsewhere.json')
		writeFileSync(elsewhere, JSON.stringify({ version: 1, subscription: claude }))
		symlinkSync(elsewhere, path)
		expect(readStoredSubscriptionCredential(home)).toBeNull()
		expect(securedPaths()).not.toContain(path)
		expect(securedPaths()).not.toContain(elsewhere)
	})

	it('refuses a link standing where the secrets folder belongs, for the identity files too', () => {
		const elsewhere = join(home, 'elsewhere')
		mkdirSync(elsewhere)
		symlinkSync(elsewhere, join(namzuHome, 'secrets'), 'dir')
		expect(() => publishPrivateJsonIfAbsent(join(namzuHome, 'identity.json'), { id: 1 })).toThrow(
			/real directory/u,
		)
		expect(readdirSync(elsewhere)).toEqual([])
	})
})
