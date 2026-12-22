import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import { __resetCliLoggerForTests, installCliLogging } from '../../../logging.js'
import {
	CONSUMER_TENANT,
	FAKE_CLIENT_ID,
	type FakeLoginServer,
	fakeJwt,
	startFakeLoginServer,
} from '../__tests__/m365-fake-login-server.js'
import { pendingLoginPath } from '../pending-login.js'
import { m365CredentialFolder, m365CredentialPath, readStoredM365Credential } from './credential.js'
import { M365_CANCELLED_TEXT, M365_NO_LICENCE_TEXT, M365_PERSONAL_ACCOUNT_TEXT } from './errors.js'
import { m365Endpoints } from './identity.js'
import { beginM365Login, completePendingM365Login, storeFailureSentence } from './login.js'

let home: string
let authority: FakeLoginServer

beforeEach(async () => {
	home = mkdtempSync(join(tmpdir(), 'namzu-m365-login-'))
	authority = await startFakeLoginServer()
})
afterEach(async () => {
	await authority.close()
	removeTempDir(home)
})

const open = (extra: Record<string, unknown> = {}) =>
	beginM365Login({ home, origin: authority.origin, ...extra })

/** No leak: a reason is a fixed sentence, never a token, code or address. */
function expectNoSecrets(text: string) {
	for (const secret of [...authority.issuedAccessTokens, ...authority.issuedRefreshTokens]) {
		expect(text).not.toContain(secret)
	}
	expect(text).not.toMatch(/code=|access_token|refresh_token/)
}

describe('the sign-in address', () => {
	it('carries exactly the parameters the authority checks', () => {
		const login = open()
		const url = new URL(login.url)
		expect(url.origin + url.pathname).toBe(`${authority.origin}/common/oauth2/v2.0/authorize`)
		const q = url.searchParams
		expect(q.get('client_id')).toBe(FAKE_CLIENT_ID)
		expect(q.get('response_type')).toBe('code')
		expect(q.get('response_mode')).toBe('query')
		expect(q.get('code_challenge_method')).toBe('S256')
		expect(q.get('redirect_uri')).toBe(login.redirectUri)
		expect(q.get('scope')?.split(' ')).toEqual(
			expect.arrayContaining([
				'https://substrate.office.com/sydney/M365Chat.Read',
				'https://substrate.office.com/sydney/sydney.readwrite',
				'openid',
				'profile',
				'offline_access',
			]),
		)
		expect(q.get('client-request-id')).toMatch(/^[0-9a-f-]{36}$/)
	})

	it('keeps the state independent of the verifier, and the verifier out of the address', () => {
		const login = open()
		const pending = JSON.parse(readFileSync(login.savePending(), 'utf8')) as {
			verifier: string
			state: string
		}
		const q = new URL(login.url).searchParams
		expect(q.get('state')).toBe(pending.state)
		expect(pending.state).not.toBe(pending.verifier)
		expect(login.url).not.toContain(pending.verifier)
		expect(q.get('code_challenge')).toBe(
			createHash('sha256').update(pending.verifier).digest('base64url'),
		)
		expect(open().url).not.toBe(login.url)
	})

	it('refuses an authority that is neither Microsoft nor this computer', () => {
		expect(() => beginM365Login({ home, origin: 'https://login.example.com' })).toThrow()
		expect(() => beginM365Login({ home, origin: 'http://login.microsoftonline.com' })).toThrow()
		expect(m365Endpoints().authorizeUrl).toBe(
			'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
		)
	})
})

describe('finishing a sign-in', () => {
	it('stores the account after the authority has verified PKCE, state and redirect', async () => {
		const login = open()
		const address = await authority.browse(login.url)
		const outcome = await login.completeWithAddress(address)
		expect(outcome.ok).toBe(true)
		if (!outcome.ok) return
		expect(outcome.credential.account).toBe('Ada Lovelace (ada@contoso.example)')
		const stored = readStoredM365Credential(home)
		expect(stored?.tenantId).toBe(authority.switches.tenant)
		expect(stored?.refreshToken).toBe(authority.issuedRefreshTokens[0])
		const call = authority.tokenCalls[0]
		expect(call?.path).toBe('/common/oauth2/v2.0/token')
		expect(call?.form.grant_type).toBe('authorization_code')
		expect(call?.form.redirect_uri).toBe(login.redirectUri)
		expect(call?.headers.origin).toBeUndefined()
		if (process.platform !== 'win32') {
			expect(statSync(m365CredentialPath(home)).mode & 0o777).toBe(0o600)
		}
	})

	it('accepts the code in each form a person can hand back', async () => {
		for (const form of ['address', 'query', 'pair', 'bare'] as const) {
			const login = open()
			const address = new URL(await authority.browse(login.url))
			const code = address.searchParams.get('code') as string
			const state = address.searchParams.get('state') as string
			const given = {
				address: address.href,
				query: address.search,
				pair: `${code}#${state}`,
				bare: code,
			}[form]
			expect((await login.completeWithAddress(given)).ok, form).toBe(true)
		}
	})

	it('refuses a state that is not this attempt, before anything is sent', async () => {
		const login = open()
		const address = new URL(await authority.browse(login.url))
		address.searchParams.set('state', 'not-the-state-this-attempt-sent-0000000000')
		const outcome = await login.completeWithAddress(address.href)
		expect(outcome.ok).toBe(false)
		expect(authority.tokenCalls).toHaveLength(0)
		expect(existsSync(m365CredentialPath(home))).toBe(false)
	})

	it('refuses an address from another page, and one that is not an address at all', async () => {
		const login = open()
		for (const input of [
			'https://login.microsoftonline.com.evil.example/common/oauth2/nativeclient?code=abc',
			`${authority.origin}/somewhere/else?code=abc`,
			'two words',
			'',
		]) {
			const outcome = await login.completeWithAddress(input)
			expect(outcome.ok).toBe(false)
		}
		expect(authority.tokenCalls).toHaveLength(0)
	})

	it('uses a code once', async () => {
		const login = open()
		const address = await authority.browse(login.url)
		expect((await login.completeWithAddress(address)).ok).toBe(true)
		const again = await login.completeWithAddress(address)
		expect(again.ok).toBe(false)
		expect(authority.tokenCalls).toHaveLength(1)
	})

	it('says the person cancelled when the redirect carries access_denied', async () => {
		authority.switches.authorizeError = {
			error: 'access_denied',
			description: 'AADSTS65004: The user declined to consent.',
		}
		const login = open()
		const outcome = await login.completeWithAddress(await authority.browse(login.url))
		expect(outcome).toEqual({ ok: false, reason: M365_CANCELLED_TEXT })
		expect(authority.tokenCalls).toHaveLength(0)
		expect(existsSync(m365CredentialPath(home))).toBe(false)
	})

	it('withdraws the attempt when it is cancelled before the exchange', async () => {
		const login = open()
		const address = await authority.browse(login.url)
		login.cancel()
		const outcome = await login.completeWithAddress(address)
		expect(outcome.ok).toBe(false)
		expect(existsSync(m365CredentialPath(home))).toBe(false)
	})
})

describe('what is refused, in plain words, with nothing stored', () => {
	async function run(mutate: () => void) {
		mutate()
		const login = open()
		const outcome = await login.completeWithAddress(await authority.browse(login.url))
		expect(outcome.ok).toBe(false)
		expect(existsSync(m365CredentialPath(home))).toBe(false)
		const reason = outcome.ok ? '' : outcome.reason
		expectNoSecrets(reason)
		return reason
	}

	it('a personal Microsoft account', async () => {
		expect(
			await run(() => {
				authority.switches.tenant = CONSUMER_TENANT
			}),
		).toBe(M365_PERSONAL_ACCOUNT_TEXT)
	})

	it('an account whose token carries no chat permission (no licence)', async () => {
		expect(
			await run(() => {
				authority.switches.grantedScope = 'openid profile'
			}),
		).toBe(M365_NO_LICENCE_TEXT)
	})

	it('a sign-in that gives no refresh token', async () => {
		expect(
			await run(() => {
				authority.switches.omitRefreshToken = true
			}),
		).toMatch(/stay signed in/)
	})

	it('a tenant that has no Copilot web app', async () => {
		const reason = await run(() => {
			authority.switches.exchangeFailure = {
				status: 400,
				body: {
					error: 'invalid_resource',
					error_description: 'AADSTS500011: resource principal not found for user@contoso',
				},
			}
		})
		expect(reason).toMatch(/web app available/)
		expect(reason).not.toMatch(/user@contoso|AADSTS/)
	})

	it('a policy block', async () => {
		expect(
			await run(() => {
				authority.switches.exchangeFailure = {
					status: 400,
					body: { error: 'interaction_required', error_codes: [53003] },
				}
			}),
		).toMatch(/Ask your administrator/)
	})

	it('a service that is down', async () => {
		expect(
			await run(() => {
				authority.switches.exchangeFailure = {
					status: 503,
					body: { error: 'temporarily_unavailable' },
				}
			}),
		).toMatch(/try again/i)
	})

	it('something that is not a token', async () => {
		const bad = fakeJwt({ aud: 'https://graph.microsoft.com', oid: 'x', tid: 'y', exp: 1 })
		expect(bad).toBeTruthy()
		// A token for another audience is turned away.
		const login = open({
			fetch: (async () =>
				new Response(JSON.stringify({ access_token: bad, refresh_token: 'r', expires_in: 60 }), {
					status: 200,
				})) as unknown as typeof fetch,
		})
		const outcome = await login.completeWithAddress(await authority.browse(login.url))
		expect(outcome.ok).toBe(false)
		expect(existsSync(m365CredentialPath(home))).toBe(false)
	})

	it('an authority that cannot be reached', async () => {
		const login = open({
			fetch: (async () => {
				throw new Error('connect ECONNREFUSED 127.0.0.1:1 token=SECRET')
			}) as unknown as typeof fetch,
		})
		const outcome = await login.completeWithAddress(await authority.browse(login.url))
		expect(outcome.ok).toBe(false)
		expect(JSON.stringify(outcome)).not.toContain('SECRET')
		expect(existsSync(m365CredentialPath(home))).toBe(false)
	})
})

describe('a sign-in kept for a later address', () => {
	it('is finished by --code, once, from an owner-only file', async () => {
		const login = open()
		const kept = login.savePending()
		expect(kept).toBe(pendingLoginPath(home, 'm365copilot'))
		if (process.platform !== 'win32') expect(statSync(kept).mode & 0o777).toBe(0o600)
		const address = await authority.browse(login.url)
		const outcome = await completePendingM365Login(address, { home, origin: authority.origin })
		expect(outcome.ok).toBe(true)
		expect(existsSync(kept)).toBe(false)
		const second = await completePendingM365Login(address, { home, origin: authority.origin })
		expect(second.ok).toBe(false)
	})

	it('expires after ten minutes without touching the network', async () => {
		let clock = 1_000_000
		const login = open({ now: () => clock })
		const kept = login.savePending()
		clock += 11 * 60_000
		const outcome = await completePendingM365Login('abc', {
			home,
			origin: authority.origin,
			now: () => clock,
		})
		expect(outcome.ok).toBe(false)
		expect(existsSync(kept)).toBe(false)
		expect(authority.tokenCalls).toHaveLength(0)
	})

	it('does not mix with the Claude sign-in that waits beside it', () => {
		expect(pendingLoginPath(home, 'm365copilot')).not.toBe(pendingLoginPath(home))
		expect(pendingLoginPath(home)).toMatch(/anthropic\.json$/)
	})
})

describe('a sign-in that could not be stored says why, and logs the reason', () => {
	afterEach(() => __resetCliLoggerForTests())

	it('names the cause class to the person and writes the reason code to the engine log', async () => {
		const logged: { severity: string; body: string; attributes: string }[] = []
		installCliLogging(
			{
				emit: (record) =>
					logged.push({
						severity: record.severityText,
						body: record.body,
						attributes: JSON.stringify(record.attributes),
					}),
			},
			'warn',
		)
		// The folder becomes a link while the person is in the browser (one that is a link already is
		// refused before the sign-in starts): the store refuses it as "not a real folder" before a byte
		// is written.
		const elsewhere = mkdtempSync(join(tmpdir(), 'namzu-m365-elsewhere-'))
		try {
			const login = open()
			removeTempDir(m365CredentialFolder(home))
			mkdirSync(dirname(m365CredentialFolder(home)), { recursive: true })
			symlinkSync(elsewhere, m365CredentialFolder(home), 'dir')
			const address = await authority.browse(login.url)
			const outcome = await login.completeWithAddress(address)
			expect(outcome.ok).toBe(false)
			if (outcome.ok) return
			expect(outcome.reason).toMatch(/Signed in, but .* is not a plain folder\. Nothing was kept\./)
			expectNoSecrets(outcome.reason)
			const entry = logged.find((line) =>
				line.attributes.includes('"namzu.credential.store.reason":"not-a-directory"'),
			)
			expect(entry?.severity).toBe('warn')
			for (const line of logged) {
				expectNoSecrets(line.body)
				expectNoSecrets(line.attributes)
			}
		} finally {
			removeTempDir(elsewhere)
		}
	})

	it('has one plain sentence per cause class, each saying nothing was kept', () => {
		const sentences = (
			[
				'acl-timeout',
				'acl-failed',
				'acl-unreadable',
				'account-unknown',
				'foreign-grant',
				'inherits',
				'no-access',
				'lock-held',
				'lock-failed',
				'not-a-directory',
				'write-failed',
				'other',
			] as const
		).map((reason) => storeFailureSentence(reason, 'C:\\Users\\a\\.namzu\\secrets'))
		for (const sentence of sentences) expect(sentence).toMatch(/Nothing was kept\./)
		expect(storeFailureSentence('acl-timeout', 'F')).toMatch(/did not finish securing .* in time/)
		expect(storeFailureSentence('foreign-grant', 'F')).toMatch(/another account can open/)
		expect(storeFailureSentence('lock-held', 'F')).toMatch(/already being saved/)
	})
})
