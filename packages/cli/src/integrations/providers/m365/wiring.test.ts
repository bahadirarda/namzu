import { afterEach, describe, expect, it } from 'vitest'

import { makeTempDir } from '../../../__fixtures__/temp-dir.js'
import { type FakeProxy, startFakeProxy } from '../__tests__/m365-fake-server.js'
import { connectionsFrom } from '../connections.js'
import { discoverProviders, findDetected } from '../discover.js'
import { isRegistered, resolveChainCapabilities } from '../register.js'
import { type StoredM365Credential, writeStoredM365Credential } from './credential.js'

const signedIn: StoredM365Credential = {
	accessToken: 'a.b.c',
	refreshToken: 'r',
	expiresAt: Date.now() + 3_600_000,
	tenantId: 'tid',
	account: 'Test User (test@example.invalid)',
	scopes: [],
	signedInAt: 1,
}

const open: FakeProxy[] = []
afterEach(async () => {
	await Promise.all(open.splice(0).map((p) => p.close()))
})

async function detect(home: string, extra: { env?: Record<string, string>; probe?: boolean } = {}) {
	const list = await discoverProviders({
		skipKeychain: true,
		skipProbes: extra.probe !== true,
		home,
		env: extra.env ?? {},
		// Only the first documented proxy port answers; every other server is silent.
		...(extra.probe
			? {
					fetch: (async (url: string | URL | Request) =>
						new Response('', {
							status: String(url).startsWith('http://127.0.0.1:4141/health') ? 200 : 503,
						})) as typeof fetch,
				}
			: {}),
	})
	return { list, found: findDetected(list, 'm365copilot') }
}

describe('which way in Microsoft 365 Copilot is found', () => {
	it('is not connected with no sign-in and no proxy', async () => {
		const { found } = await detect(makeTempDir('namzu-m365-'))
		expect(found).toBeNull()
	})

	it('is connected through Namzu’s own sign-in, with the account and no key', async () => {
		const home = makeTempDir('namzu-m365-')
		writeStoredM365Credential(signedIn, home)
		const { list, found } = await detect(home)
		expect(found).toMatchObject({
			source: { kind: 'stored' },
			m365: { mode: 'sign-in', account: 'Test User (test@example.invalid)' },
		})
		expect(found?.apiKey).toBeUndefined()
		const row = connectionsFrom(list, home).find((r) => r.id === 'm365copilot')
		expect(row).toMatchObject({
			state: 'connected',
			how: 'namzu-sign-in',
			account: 'Test User (test@example.invalid)',
		})
	})

	it('keeps a proxy the person named, even when signed in', async () => {
		const proxy = await startFakeProxy({})
		open.push(proxy)
		const home = makeTempDir('namzu-m365-')
		writeStoredM365Credential(signedIn, home)
		const { found } = await detect(home, { env: { NAMZU_M365_PROXY_URL: proxy.origin } })
		expect(found?.m365?.mode).toBe('proxy')
		expect(found?.baseUrl).toContain('127.0.0.1')
	})

	it('moves to the sign-in when the proxy was only found by probing', async () => {
		const home = makeTempDir('namzu-m365-')
		const before = await detect(home, { probe: true })
		expect(before.found?.m365?.mode).toBe('proxy')
		writeStoredM365Credential(signedIn, home)
		const after = await detect(home, { probe: true })
		expect(after.found?.m365?.mode).toBe('sign-in')
	})
})

describe('the driver registration', () => {
	it('answers capability questions for the row under the shared driver’s declaration', async () => {
		const [member] = await resolveChainCapabilities([{ id: 'm365copilot' } as never])
		expect(member?.kind).toBe('known')
		expect(isRegistered('m365copilot')).toBe(true)
	})
})
