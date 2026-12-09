/**
 * The Microsoft 365 Copilot sign-in window.
 *
 * Microsoft's sign-in ends on a "native client" address that exists only for an app that owns the
 * window: a normal browser bounces it one hop further and the code is gone. So Namzu owns the
 * window. It watches for that address at the network layer, cancels the request so the bounce
 * page never loads, and hands the finished address to the engine (the same call a paste makes).
 * The code travels main process to engine and never reaches a page or the renderer.
 *
 * Everything here talks to small structural interfaces instead of Electron, so the matcher, the
 * hand-off, the navigation rules and the cancel-on-close can be tested without a window.
 *
 * The window is not a general browser. Federated sign-in sends it to a company's own identity
 * provider on any https host, so the host cannot be allow-listed; instead the title always shows
 * where the window is, a Cancel is one click away, pop-ups never open, and no permission is given.
 */

/** The registered redirect of Microsoft's own web client for this chat service. */
export const MICROSOFT_REDIRECT_URI = 'https://login.microsoftonline.com/common/oauth2/nativeclient'

/**
 * The redirect a test names through `NAMZU_M365_TEST_ENDPOINTS` (the same variable the engine
 * reads), when it points at this computer over http. Anything else is ignored, so the variable
 * can never make the window accept a redirect on a host that is not Microsoft's.
 */
export function microsoftRedirectFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
	const raw = env.NAMZU_M365_TEST_ENDPOINTS
	if (!raw) return undefined
	try {
		const parsed = JSON.parse(raw) as { login?: unknown }
		if (typeof parsed.login !== 'string') return undefined
		const url = new URL(parsed.login)
		return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
			? `${url.origin}/common/oauth2/nativeclient`
			: undefined
	} catch {
		return undefined
	}
}

/** How long the window may stay open: the engine's own attempt lifetime. */
export const MICROSOFT_WINDOW_LIFETIME_MS = 5 * 60_000

/** Whether `value` is the redirect itself (origin and path), with any query. Look-alikes are not. */
export function isMicrosoftRedirect(value: string, redirectUri: string): boolean {
	try {
		const url = new URL(value)
		const expected = new URL(redirectUri)
		return (
			url.origin === expected.origin &&
			url.pathname.replace(/\/+$/, '') === expected.pathname.replace(/\/+$/, '')
		)
	} catch {
		return false
	}
}

/** The sign-in may start only on the redirect's own origin (Microsoft's, or a test server on this computer). */
export function mayStartAt(url: string, redirectUri: string): boolean {
	try {
		return new URL(url).origin === new URL(redirectUri).origin
	} catch {
		return false
	}
}

function hostOf(value: string): string {
	try {
		return new URL(value).host
	} catch {
		return ''
	}
}

function secure(value: string, redirectUri: string): boolean {
	try {
		const url = new URL(value)
		return url.protocol === 'https:' || url.origin === new URL(redirectUri).origin
	} catch {
		return false
	}
}

interface NavigationEvent {
	preventDefault(): void
	url: string
}

export interface SignInSession {
	webRequest: {
		onBeforeRequest(
			filter: { urls: string[] },
			listener: (
				details: { url: string },
				callback: (response: { cancel: boolean }) => void,
			) => void,
		): void
	}
	setPermissionRequestHandler(
		handler: (contents: unknown, permission: string, callback: (granted: boolean) => void) => void,
	): void
	setPermissionCheckHandler(handler: () => boolean): void
	clearStorageData(): Promise<void>
}

export interface SignInContents {
	session: SignInSession
	on(event: 'will-navigate' | 'will-redirect', listener: (event: NavigationEvent) => void): void
	on(event: 'did-navigate', listener: (event: unknown, url: string) => void): void
	setWindowOpenHandler(handler: (details: { url: string }) => { action: 'deny' }): void
	loadURL(url: string): Promise<void>
}

export interface SignInWindow {
	webContents: SignInContents
	on(event: 'closed', listener: () => void): void
	setTitle(title: string): void
	isDestroyed(): boolean
	close(): void
}

export interface MicrosoftSignInOptions {
	/** The address to sign in at; refused unless it is on the redirect's own origin. */
	url: string
	redirectUri?: string
	createWindow(): SignInWindow
	/** The finished address. Called once. */
	onAddress(address: string): void
	/** The window ended (closed by the person, or timed out) before an address came. Called once. */
	onClosed(): void
	lifetimeMs?: number
}

/** Open the window and start watching. Throws when the address is not Microsoft's. */
export function openMicrosoftSignIn(options: MicrosoftSignInOptions): { close(): void } {
	const redirectUri = options.redirectUri ?? microsoftRedirectFromEnv() ?? MICROSOFT_REDIRECT_URI
	if (!mayStartAt(options.url, redirectUri)) {
		throw new Error('The sign-in address is not Microsoft’s.')
	}
	const window = options.createWindow()
	const contents = window.webContents
	let finished = false
	const close = () => {
		if (!window.isDestroyed()) window.close()
	}
	const deliver = (address: string) => {
		if (finished) return
		finished = true
		clearTimeout(timer)
		options.onAddress(address)
		close()
	}
	const timer = setTimeout(() => {
		if (!finished) close()
	}, options.lifetimeMs ?? MICROSOFT_WINDOW_LIFETIME_MS)
	window.on('closed', () => {
		clearTimeout(timer)
		if (finished) return
		finished = true
		options.onClosed()
	})

	// The redirect exists as a request even though its page would bounce: take it there.
	contents.session.webRequest.onBeforeRequest(
		{ urls: [`${new URL(redirectUri).origin}${new URL(redirectUri).pathname}*`] },
		(details, callback) => {
			if (isMicrosoftRedirect(details.url, redirectUri)) {
				callback({ cancel: true })
				deliver(details.url)
				return
			}
			callback({ cancel: false })
		},
	)
	const guard = (event: NavigationEvent) => {
		if (isMicrosoftRedirect(event.url, redirectUri)) {
			event.preventDefault()
			deliver(event.url)
		} else if (!secure(event.url, redirectUri)) {
			event.preventDefault()
		}
	}
	contents.on('will-navigate', guard)
	contents.on('will-redirect', guard)
	contents.on('did-navigate', (_event, url) => {
		const host = hostOf(url)
		if (host && !window.isDestroyed()) window.setTitle(`Sign in to Microsoft 365 Copilot (${host})`)
	})
	// A link that wants a new window opens in this one, over https only.
	contents.setWindowOpenHandler((details) => {
		if (!finished && secure(details.url, redirectUri))
			void contents.loadURL(details.url).catch(() => {})
		return { action: 'deny' }
	})
	contents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
		callback(false),
	)
	contents.session.setPermissionCheckHandler(() => false)
	void contents.loadURL(options.url).catch(() => {
		// A navigation cancelled by the capture above reports as a failed load. Nothing to do.
	})
	return { close }
}
