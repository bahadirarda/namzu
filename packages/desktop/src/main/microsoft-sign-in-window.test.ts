import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	MICROSOFT_REDIRECT_URI,
	MICROSOFT_WINDOW_LIFETIME_MS,
	type SignInContents,
	type SignInWindow,
	isMicrosoftRedirect,
	mayStartAt,
	microsoftRedirectFromEnv,
	openMicrosoftSignIn,
} from './microsoft-sign-in-window.js'

const SIGN_IN = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=x'
const FINISHED = `${MICROSOFT_REDIRECT_URI}?code=the-code&state=the-state`

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** A window that is only the events the module listens for. */
function fake() {
	let beforeRequest:
		| ((details: { url: string }, callback: (answer: { cancel: boolean }) => void) => void)
		| undefined
	let filter: string[] = []
	const listeners = new Map<string, (...args: never[]) => void>()
	let closed: () => void = () => {}
	let openHandler: (details: { url: string }) => { action: 'deny' } = () => ({ action: 'deny' })
	let destroyed = false
	let permission: ((c: unknown, p: string, cb: (granted: boolean) => void) => void) | undefined
	let check: (() => boolean) | undefined
	const loaded: string[] = []
	const titles: string[] = []
	const contents: SignInContents = {
		session: {
			webRequest: {
				onBeforeRequest: (f, listener) => {
					filter = f.urls
					beforeRequest = listener
				},
			},
			setPermissionRequestHandler: (handler) => {
				permission = handler
			},
			setPermissionCheckHandler: (handler) => {
				check = handler
			},
			clearStorageData: async () => {},
		},
		on: ((event: string, listener: (...args: never[]) => void) => {
			listeners.set(event, listener)
		}) as SignInContents['on'],
		setWindowOpenHandler: (handler) => {
			openHandler = handler
		},
		loadURL: async (url) => {
			loaded.push(url)
		},
	}
	const window: SignInWindow = {
		webContents: contents,
		on: (_event, listener) => {
			closed = listener
		},
		setTitle: (title) => titles.push(title),
		isDestroyed: () => destroyed,
		close: () => {
			if (destroyed) return
			destroyed = true
			closed()
		},
	}
	const navigate = (event: 'will-navigate' | 'will-redirect', url: string) => {
		const prevented = { value: false }
		;(listeners.get(event) as (e: { url: string; preventDefault(): void }) => void)({
			url,
			preventDefault: () => {
				prevented.value = true
			},
		})
		return prevented.value
	}
	return {
		window,
		loaded,
		titles,
		get filter() {
			return filter
		},
		request: (url: string) => {
			let answer: { cancel: boolean } | undefined
			beforeRequest?.({ url }, (a) => {
				answer = a
			})
			return answer
		},
		navigate,
		opened: (url: string) => openHandler({ url }),
		didNavigate: (url: string) =>
			(listeners.get('did-navigate') as (e: unknown, u: string) => void)({}, url),
		permission: () => {
			let granted: boolean | undefined
			permission?.({}, 'media', (g) => {
				granted = g
			})
			return { asked: granted, checked: check?.() }
		},
		closeByPerson: () => window.close(),
		get destroyed() {
			return destroyed
		},
	}
}

function start(extra: { lifetimeMs?: number } = {}) {
	const page = fake()
	const onAddress = vi.fn()
	const onClosed = vi.fn()
	openMicrosoftSignIn({
		url: SIGN_IN,
		createWindow: () => page.window,
		onAddress,
		onClosed,
		...extra,
	})
	return { page, onAddress, onClosed }
}

describe('the redirect matcher', () => {
	it('fires on Microsoft’s native client page and on nothing that merely resembles it', () => {
		expect(isMicrosoftRedirect(FINISHED, MICROSOFT_REDIRECT_URI)).toBe(true)
		for (const other of [
			'https://login.microsoftonline.com/common/wrongplace?code=a',
			'https://login.microsoftonline.com.example.test/common/oauth2/nativeclient?code=a',
			'https://example.test/?next=https://login.microsoftonline.com/common/oauth2/nativeclient',
			'http://login.microsoftonline.com/common/oauth2/nativeclient?code=a',
		]) {
			expect(isMicrosoftRedirect(other, MICROSOFT_REDIRECT_URI), other).toBe(false)
		}
	})

	it('starts only on Microsoft’s own origin', () => {
		expect(mayStartAt(SIGN_IN, MICROSOFT_REDIRECT_URI)).toBe(true)
		expect(
			mayStartAt('https://example.test/common/oauth2/v2.0/authorize', MICROSOFT_REDIRECT_URI),
		).toBe(false)
		expect(() =>
			openMicrosoftSignIn({
				url: 'https://example.test/x',
				createWindow: () => fake().window,
				onAddress: vi.fn(),
				onClosed: vi.fn(),
			}),
		).toThrow('not Microsoft')
	})
})

describe('the sign-in window', () => {
	it('opens the sign-in address and watches the redirect at the network layer', () => {
		const { page } = start()
		expect(page.loaded).toEqual([SIGN_IN])
		expect(page.filter).toEqual(['https://login.microsoftonline.com/common/oauth2/nativeclient*'])
	})

	it('takes the finished address from the request, cancels it, hands it over once and closes', () => {
		const { page, onAddress, onClosed } = start()
		expect(
			page.request('https://login.microsoftonline.com/common/oauth2/v2.0/authorize?x=1'),
		).toEqual({
			cancel: false,
		})
		expect(page.request(FINISHED)).toEqual({ cancel: true })
		expect(page.request(FINISHED)).toEqual({ cancel: true })
		expect(onAddress).toHaveBeenCalledExactlyOnceWith(FINISHED)
		expect(page.destroyed).toBe(true)
		expect(onClosed).not.toHaveBeenCalled()
	})

	it('also takes it from a navigation or redirect, and stops the page from loading', () => {
		for (const event of ['will-navigate', 'will-redirect'] as const) {
			const { page, onAddress } = start()
			expect(page.navigate(event, FINISHED)).toBe(true)
			expect(onAddress).toHaveBeenCalledExactlyOnceWith(FINISHED)
		}
	})

	it('refuses a navigation off https, and lets an https one through', () => {
		const { page, onAddress } = start()
		expect(page.navigate('will-navigate', 'file:///etc/passwd')).toBe(true)
		expect(page.navigate('will-navigate', 'http://example.test/')).toBe(true)
		expect(page.navigate('will-redirect', 'https://sso.company.example/signin')).toBe(false)
		expect(onAddress).not.toHaveBeenCalled()
	})

	it('opens no pop-up: an https link loads here, anything else is dropped', () => {
		const { page } = start()
		expect(page.opened('https://sso.company.example/next')).toEqual({ action: 'deny' })
		expect(page.opened('javascript:alert(1)')).toEqual({ action: 'deny' })
		expect(page.loaded).toEqual([SIGN_IN, 'https://sso.company.example/next'])
	})

	it('grants no permission', () => {
		const { page } = start()
		expect(page.permission()).toEqual({ asked: false, checked: false })
	})

	it('shows the host the window is on', () => {
		const { page } = start()
		page.didNavigate('https://sso.company.example/signin?x=1')
		expect(page.titles.at(-1)).toBe('Sign in to Microsoft 365 Copilot (sso.company.example)')
	})

	it('cancels the attempt when the person closes the window first', () => {
		const { page, onAddress, onClosed } = start()
		page.closeByPerson()
		expect(onClosed).toHaveBeenCalledOnce()
		expect(onAddress).not.toHaveBeenCalled()
		expect(page.request(FINISHED)).toEqual({ cancel: true })
		expect(onAddress).not.toHaveBeenCalled()
	})

	it('closes itself when the attempt runs out of time', async () => {
		const { page, onAddress, onClosed } = start()
		await vi.advanceTimersByTimeAsync(MICROSOFT_WINDOW_LIFETIME_MS - 1)
		expect(page.destroyed).toBe(false)
		await vi.advanceTimersByTimeAsync(1)
		expect(page.destroyed).toBe(true)
		expect(onClosed).toHaveBeenCalledOnce()
		expect(onAddress).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('leaves no timer behind after a finished sign-in', () => {
		const { page } = start()
		page.request(FINISHED)
		expect(vi.getTimerCount()).toBe(0)
	})
})

describe('the test redirect', () => {
	const named = (login: string) => ({
		NAMZU_M365_TEST_ENDPOINTS: JSON.stringify({ login, hub: 'ws://127.0.0.1:1' }),
	})

	it('is taken only when it names this computer over http', () => {
		expect(microsoftRedirectFromEnv(named('http://127.0.0.1:5000'))).toBe(
			'http://127.0.0.1:5000/common/oauth2/nativeclient',
		)
		expect(microsoftRedirectFromEnv(named('http://localhost:5000'))).toBe(
			'http://localhost:5000/common/oauth2/nativeclient',
		)
	})

	it('is ignored for any other host, scheme or shape', () => {
		expect(microsoftRedirectFromEnv(named('https://127.0.0.1:5000'))).toBeUndefined()
		expect(microsoftRedirectFromEnv(named('http://login.example.com'))).toBeUndefined()
		expect(microsoftRedirectFromEnv({ NAMZU_M365_TEST_ENDPOINTS: 'not json' })).toBeUndefined()
		expect(microsoftRedirectFromEnv({})).toBeUndefined()
	})
})
