import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import { type FakeLoginServer, startFakeLoginServer } from '../__tests__/m365-fake-login-server.js'
import {
	clearStoredM365Credential,
	m365CredentialPath,
	readStoredM365Credential,
	writeStoredM365Credential,
} from './credential.js'
import { M365_EXPIRED_TEXT } from './errors.js'
import { m365Endpoints } from './identity.js'
import { beginM365Login } from './login.js'
import { M365SignInError } from './oauth.js'
import { ensureFreshM365Credential } from './refresh.js'

let home: string
let authority: FakeLoginServer
const DAY = 24 * 60 * 60_000

beforeEach(async () => {
	home = mkdtempSync(join(tmpdir(), 'namzu-m365-refresh-'))
	authority = await startFakeLoginServer()
})
afterEach(async () => {
	await authority.close()
	removeTempDir(home)
})

async function signIn(): Promise<void> {
	const login = beginM365Login({ home, origin: authority.origin })
	const outcome = await login.completeWithAddress(await authority.browse(login.url))
	expect(outcome.ok).toBe(true)
}

const options = () => ({
	home,
	endpoints: m365Endpoints(authority.origin),
	now: () => Date.now() + DAY,
})

describe('keeping the sign-in fresh', () => {
	it('asks nothing while the token has time left', async () => {
		await signIn()
		const before = authority.tokenCalls.length
		const result = await ensureFreshM365Credential({
			home,
			endpoints: m365Endpoints(authority.origin),
		})
		expect(result.accessToken).toBe(authority.issuedAccessTokens[0])
		expect(authority.tokenCalls).toHaveLength(before)
	})

	it('renews a due token at the tenant endpoint and keeps the rotated refresh token', async () => {
		await signIn()
		const first = readStoredM365Credential(home)
		const renewed = await ensureFreshM365Credential(options())
		const call = authority.tokenCalls.at(-1)
		expect(call?.path).toBe(`/${authority.switches.tenant}/oauth2/v2.0/token`)
		expect(call?.form.grant_type).toBe('refresh_token')
		expect(call?.form.refresh_token).toBe(first?.refreshToken)
		expect(renewed.refreshToken).not.toBe(first?.refreshToken)
		expect(readStoredM365Credential(home)).toEqual(renewed)
		expect(renewed.account).toBe(first?.account)
		expect(renewed.signedInAt).toBe(first?.signedInAt)
	})

	it('renews once for callers that ask together', async () => {
		await signIn()
		const before = authority.tokenCalls.length
		const [a, b, c] = await Promise.all([
			ensureFreshM365Credential(options()),
			ensureFreshM365Credential(options()),
			ensureFreshM365Credential(options()),
		])
		expect(authority.tokenCalls).toHaveLength(before + 1)
		expect(a).toEqual(b)
		expect(b).toEqual(c)
	})

	it('takes what another process stored instead of spending the old token twice', async () => {
		await signIn()
		const stored = readStoredM365Credential(home)
		if (!stored) throw new Error('not signed in')
		const rival = {
			...stored,
			accessToken: 'rival-access',
			refreshToken: 'rival-refresh',
			expiresAt: stored.expiresAt + 1,
		}
		const real = globalThis.fetch
		const racing = (async (url: string | URL | Request, init?: RequestInit) => {
			const answer = await real(url, init)
			// Another process finished its own refresh while ours was in flight.
			writeStoredM365Credential(rival, home)
			return answer
		}) as typeof fetch
		const result = await ensureFreshM365Credential({ ...options(), fetch: racing })
		expect(result.refreshToken).toBe('rival-refresh')
		expect(readStoredM365Credential(home)?.refreshToken).toBe('rival-refresh')
	})

	it('falls back to the common endpoint when the tenant is not found', async () => {
		await signIn()
		authority.switches.tenantNotFoundOnce = true
		await ensureFreshM365Credential(options())
		expect(authority.tokenCalls.at(-1)?.path).toBe('/common/oauth2/v2.0/token')
	})

	it('keeps a sign-in Microsoft will no longer renew, and says to sign in again', async () => {
		await signIn()
		authority.switches.refreshFailure = {
			status: 400,
			body: { error: 'invalid_grant', error_codes: [700082] },
		}
		const before = readStoredM365Credential(home)
		const failure = await ensureFreshM365Credential(options()).catch((error) => error)
		expect(failure).toBeInstanceOf(M365SignInError)
		expect((failure as M365SignInError).kind).toBe('expired')
		expect((failure as M365SignInError).message).toBe(M365_EXPIRED_TEXT)
		expect(readStoredM365Credential(home)).toEqual(before)
	})

	it('does not call a service outage or a lost connection a withdrawn sign-in', async () => {
		await signIn()
		const before = readStoredM365Credential(home)
		authority.switches.refreshFailure = { status: 503, body: {} }
		const down = await ensureFreshM365Credential(options()).catch((error) => error)
		expect((down as M365SignInError).kind).toBe('transient')
		const gone = await ensureFreshM365Credential({
			...options(),
			fetch: (async () => {
				throw new Error('ECONNRESET')
			}) as unknown as typeof fetch,
		}).catch((error) => error)
		expect((gone as M365SignInError).kind).toBe('transient')
		expect(readStoredM365Credential(home)).toEqual(before)
	})

	it('has nothing to renew when nobody is signed in', async () => {
		const failure = await ensureFreshM365Credential(options()).catch((error) => error)
		expect((failure as M365SignInError).kind).toBe('expired')
	})
})

describe('signing out', () => {
	it('removes the stored sign-in, and says so only once', async () => {
		await signIn()
		expect(existsSync(m365CredentialPath(home))).toBe(true)
		expect(clearStoredM365Credential(home)).toBe(true)
		expect(existsSync(m365CredentialPath(home))).toBe(false)
		expect(readStoredM365Credential(home)).toBeNull()
		expect(clearStoredM365Credential(home)).toBe(false)
	})
})
