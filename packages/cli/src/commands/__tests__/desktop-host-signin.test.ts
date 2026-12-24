import { afterEach, expect, it, vi } from 'vitest'
import {
	MICROSOFT_SIGN_IN_CAPABILITY,
	PROVIDER_SIGN_IN_CAPABILITIES,
	createProviderSignInMethods,
} from '../desktop-host-signin.js'
import { providerSignInDrivers } from '../login.js'

const secret = 'private-test-credential'
function fixture() {
	type Outcome = { ok: true; credential: string; storedAt: string }
	let finish: (outcome: Outcome) => void = () => {}
	const waiting = new Promise<Outcome>((resolve) => {
		finish = resolve
	})
	const wait = { promise: waiting, resolve: finish }
	const start = vi.fn(async (signal: AbortSignal) => {
		// Keep the signal for cancellation and expiration assertions.
		void signal
		return {
			kind: 'device-code' as const,
			url: 'https://example.test/device',
			code: 'ABCD',
			wait: () => wait.promise,
		}
	})
	const complete = vi.fn(async (_code: string) => ({
		ok: true as const,
		credential: secret,
		storedAt: '/private',
	}))
	const host = createProviderSignInMethods({
		device: start,
		browser: async () => ({ kind: 'url', url: 'https://example.test/browser', complete }),
	})
	return { host, start, complete, wait }
}

afterEach(() => vi.useRealTimers())

it('refuses unknown fields, unsupported providers and foreign attempts with stable errors', async () => {
	const { host } = fixture()
	expect(host['namzu/providers/signin/available']({})).toEqual(['device', 'browser'])
	await expect(
		host['namzu/providers/signin/start']({ providerId: 'device', key: secret }),
	).rejects.toMatchObject({ data: { code: 'invalid-signin-params' } })
	await expect(
		host['namzu/providers/signin/start']({ providerId: 'toString' }),
	).rejects.toMatchObject({ data: { code: 'unsupported-provider-signin' } })
	const reply = await host['namzu/providers/signin/start']({ providerId: 'device' })
	const foreign = fixture().host
	for (const method of ['status', 'cancel', 'complete'] as const)
		expect(() =>
			foreign[`namzu/providers/signin/${method}`]({
				attemptId: reply.attemptId,
				...(method === 'complete' ? { code: 'example' } : {}),
			}),
		).toThrow(expect.objectContaining({ data: { code: 'unknown-signin-attempt' } }))
	expect(() =>
		host['namzu/providers/signin/status']({ attemptId: reply.attemptId, extra: true }),
	).toThrow('Invalid sign-in request.')
	expect(host['namzu/providers/signin/cancel']({ attemptId: reply.attemptId }).state).toBe(
		'cancelled',
	)
})

it('projects only public results from device and browser flows', async () => {
	const { host, complete, wait } = fixture()
	const replies = []
	const device = await host['namzu/providers/signin/start']({ providerId: 'device' })
	replies.push(device)
	wait.resolve({ ok: true, credential: secret, storedAt: '/private' })
	await wait.promise
	replies.push(host['namzu/providers/signin/status']({ attemptId: device.attemptId }))
	const browser = await host['namzu/providers/signin/start']({ providerId: 'browser' })
	replies.push(
		browser,
		host['namzu/providers/signin/complete']({ attemptId: browser.attemptId, code: 'browser-code' }),
	)
	expect(complete).toHaveBeenCalledWith('browser-code')
	await complete.mock.results[0]?.value
	replies.push(host['namzu/providers/signin/status']({ attemptId: browser.attemptId }))
	expect(replies[1]).toEqual({ state: 'connected' })
	expect(replies.at(-1)).toEqual({ state: 'connected' })
	expect(JSON.stringify(replies)).not.toMatch(/private|browser-code/)
})

it('cancels and expires the host driver, ignores late completion, and allows retry', async () => {
	vi.useFakeTimers()
	const { host, start, wait } = fixture()
	const first = await host['namzu/providers/signin/start']({ providerId: 'device' })
	await expect(
		host['namzu/providers/signin/start']({ providerId: 'device' }),
	).rejects.toMatchObject({ data: { code: 'signin-in-progress' } })
	host['namzu/providers/signin/cancel']({ attemptId: first.attemptId })
	expect(start.mock.calls[0]?.[0].aborted).toBe(true)
	const second = await host['namzu/providers/signin/start']({ providerId: 'device' })
	expect(second.attemptId).not.toBe(first.attemptId)
	await vi.advanceTimersByTimeAsync(5 * 60_000)
	expect(start.mock.calls[1]?.[0].aborted).toBe(true)
	wait.resolve({ ok: true, credential: secret, storedAt: '/private' })
	await wait.promise
	expect(host['namzu/providers/signin/status']({ attemptId: second.attemptId }).state).toBe(
		'expired',
	)
	expect(vi.getTimerCount()).toBe(0)
})

it('does not relay a provider error that includes credential data', async () => {
	const host = createProviderSignInMethods({
		device: async () => ({
			kind: 'device-code',
			url: 'https://example.test',
			code: '1234',
			wait: async () => {
				throw new Error(secret)
			},
		}),
	})
	const { attemptId } = await host['namzu/providers/signin/start']({ providerId: 'device' })
	expect(host['namzu/providers/signin/status']({ attemptId })).toEqual({
		state: 'failed',
		reason: 'The provider could not complete sign-in. Try again.',
	})
})

it('shows a refusal in the provider’s own words only when its flow declares them safe', async () => {
	const refusal =
		'That is a personal Microsoft account. Microsoft 365 Copilot needs a work or school account.'
	const make = (plainReasons: boolean) =>
		createProviderSignInMethods({
			browser: async () => ({
				kind: 'url',
				url: 'https://example.test/browser',
				complete: async () => ({ ok: false, reason: refusal }),
				...(plainReasons ? { plainReasons: true as const } : {}),
			}),
		})
	for (const [plain, expected] of [
		[true, refusal],
		[false, 'The provider could not complete sign-in. Try again.'],
	] as const) {
		const host = make(plain)
		const { attemptId } = await host['namzu/providers/signin/start']({ providerId: 'browser' })
		host['namzu/providers/signin/complete']({ attemptId, code: 'x' })
		await Promise.resolve()
		await Promise.resolve()
		expect(host['namzu/providers/signin/status']({ attemptId })).toEqual({
			state: 'failed',
			reason: expected,
		})
	}
})

it('signs a provider out only where a sign-out exists', () => {
	const gone = vi.fn()
	const host = createProviderSignInMethods({}, { m365copilot: gone })
	expect(host['namzu/providers/signin/signout']({ providerId: 'm365copilot' })).toEqual({
		signedOut: true,
	})
	expect(gone).toHaveBeenCalledOnce()
	expect(() => host['namzu/providers/signin/signout']({ providerId: 'anthropic' })).toThrow(
		expect.objectContaining({ data: { code: 'unsupported-provider-signout' } }),
	)
	expect(() => host['namzu/providers/signin/signout']({ providerId: 'toString' })).toThrow(
		expect.objectContaining({ data: { code: 'unsupported-provider-signout' } }),
	)
	expect(() =>
		host['namzu/providers/signin/signout']({ providerId: 'm365copilot', extra: 1 }),
	).toThrow('Invalid sign-in request.')
})

it('offers the Microsoft 365 Copilot sign-in with the others', async () => {
	const { providerSignInDrivers, providerSignOutDrivers } = await import('../login.js')
	expect(Object.keys(providerSignInDrivers)).toEqual(
		expect.arrayContaining(['anthropic', 'codex', 'm365copilot']),
	)
	// Each of the three sign-ins Namzu keeps itself can also be taken back in the app.
	expect(Object.keys(providerSignOutDrivers).sort()).toEqual(['anthropic', 'codex', 'm365copilot'])
})

const microsoftDriver = async () => ({
	kind: 'url' as const,
	url: 'https://example.test/microsoft',
	complete: async () => ({ ok: true }),
})

it('offers the Microsoft 365 Copilot sign-in only to an app that owns the sign-in window', async () => {
	const drivers = { m365copilot: microsoftDriver, browser: microsoftDriver }
	const older = createProviderSignInMethods(drivers, {}, () => false)
	expect(older['namzu/providers/signin/available']({})).toEqual(['browser'])
	await expect(
		older['namzu/providers/signin/start']({ providerId: 'm365copilot' }),
	).rejects.toMatchObject({ data: { code: 'unsupported-provider-signin' } })
	// No attempt exists, so nothing was started for an app that could not finish it.
	expect(() => older['namzu/providers/signin/status']({ attemptId: 'none' })).toThrow(
		expect.objectContaining({ data: { code: 'unknown-signin-attempt' } }),
	)

	const named: string[] = []
	const current = createProviderSignInMethods(drivers, {}, (capability) => {
		named.push(capability)
		return capability === MICROSOFT_SIGN_IN_CAPABILITY
	})
	expect(current['namzu/providers/signin/available']({})).toEqual(['m365copilot', 'browser'])
	await expect(
		current['namzu/providers/signin/start']({ providerId: 'm365copilot' }),
	).resolves.toMatchObject({ kind: 'url' })
	expect(named).toContain(MICROSOFT_SIGN_IN_CAPABILITY)
})

it('an app that named nothing is offered no Microsoft sign-in, and the other subscriptions stay', () => {
	const methods = createProviderSignInMethods()
	expect(methods['namzu/providers/signin/available']({})).toEqual(['anthropic', 'codex'])
	expect(Object.keys(PROVIDER_SIGN_IN_CAPABILITIES)).toEqual(['m365copilot'])
	// Every shipped driver is either gated or part of what an app that named nothing is offered.
	expect(Object.keys(providerSignInDrivers).sort()).toEqual(['anthropic', 'codex', 'm365copilot'])
})
