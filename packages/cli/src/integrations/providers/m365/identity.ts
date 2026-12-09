/**
 * The identity namzu presents when it signs a person in to Microsoft 365 Copilot, and the
 * addresses that identity is valid against.
 *
 * ## Whose identity this is, written where the value is
 *
 * `M365_CLIENT_ID` was **not registered by namzu**. It is the public client identifier of
 * Microsoft's own Office web Copilot app, and it is the only client the Copilot chat service
 * issues tokens to. Microsoft offers no open registration for that service, so the choice was
 * between presenting this identity and not offering the capability. The owner decided it should
 * exist. The consequences, stated rather than discovered later:
 *
 *  - The sign-in service cannot tell namzu apart from that web app. A credential obtained here
 *    is, at Microsoft, a credential obtained there.
 *  - The person's own account and licence govern it. namzu mediates a sign-in the person
 *    completes on Microsoft's own page; no namzu service sees the credential, and the tokens
 *    go from Microsoft to this machine.
 *  - Microsoft can change or revoke this identity, or an administrator can forbid it for a
 *    tenant. Then every sign-in below stops working. That is a dependency namzu accepted
 *    knowingly, not a bug to work around when it happens.
 *  - It is not a secret and is not treated as one. A public client identifier is public by
 *    definition, which is why PKCE exists. It stays legible.
 *
 * ## Why the redirect is the "native client" page
 *
 * Only that redirect is registered for this client. A loopback listener is refused by the
 * sign-in page before any account is asked for (`AADSTS50011`), and the device-code grant is
 * refused because the client is confidential for it (`AADSTS7000218`). So the one door is the
 * native client page: the browser (or the Desktop sign-in window) ends there, and the address
 * it ends on carries the code.
 *
 * ## Work or school accounts only
 *
 * A personal Microsoft account is turned away by the sign-in page itself. namzu additionally
 * refuses a token issued by the consumer tenant, so the answer is a sentence and not a failed
 * chat later.
 */

export const M365_CLIENT_ID = 'c0ab8ce9-e9a0-42e7-b064-33d422df41f1'

/** The sign-in authority every address below hangs from. */
export const M365_LOGIN_ORIGIN = 'https://login.microsoftonline.com'

/** The tenant of personal Microsoft accounts. A token from here is refused. */
export const M365_CONSUMER_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad'

/** The two permissions the chat service asks for. */
export const M365_CHAT_SCOPES: readonly string[] = [
	'https://substrate.office.com/sydney/M365Chat.Read',
	'https://substrate.office.com/sydney/sydney.readwrite',
]

/** `offline_access` is what makes the token endpoint return a refresh token. */
export const M365_REQUEST_SCOPES: readonly string[] = [
	...M365_CHAT_SCOPES,
	'openid',
	'profile',
	'offline_access',
]

/** How long a sign-in attempt waits for the person, in milliseconds. */
export const M365_LOGIN_LIFETIME_MS = 5 * 60_000

export interface M365Endpoints {
	/** `https://login.microsoftonline.com` unless a test names a loopback server. */
	readonly origin: string
	readonly authorizeUrl: string
	/** The code exchange. */
	readonly tokenUrl: string
	readonly redirectUri: string
	/** The refresh endpoint once the tenant is known. */
	tokenUrlFor(tenantId: string): string
}

/**
 * The addresses for an origin. Only the production origin or a loopback one (a test's fake sign-in
 * server) is accepted; anything else throws, so a setting or a test can never aim the sign-in at
 * a host that is not Microsoft's.
 */
export function m365Endpoints(origin: string = testEndpointsFromEnv().login): M365Endpoints {
	let base: URL
	try {
		base = new URL(origin)
	} catch {
		throw new Error('The sign-in address is not a valid address.')
	}
	const production = base.origin === M365_LOGIN_ORIGIN
	const loopback =
		base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)
	if (!production && !loopback)
		throw new Error(
			'The Microsoft sign-in only talks to Microsoft, or to a test server on this computer.',
		)
	const root = base.origin
	return {
		origin: root,
		authorizeUrl: `${root}/common/oauth2/v2.0/authorize`,
		tokenUrl: `${root}/common/oauth2/v2.0/token`,
		redirectUri: `${root}/common/oauth2/nativeclient`,
		// Only a directory id (or a domain name) names a tenant; anything else, `..` included, asks the common endpoint.
		tokenUrlFor: (tenantId) =>
			/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(tenantId)
				? `${root}/${tenantId}/oauth2/v2.0/token`
				: `${root}/common/oauth2/v2.0/token`,
	}
}

/** The production addresses. */
export const M365_ENDPOINTS: M365Endpoints = m365Endpoints(M365_LOGIN_ORIGIN)

/** The path the sign-in ends on; the Desktop window watches for it. */
export const M365_REDIRECT_URI = M365_ENDPOINTS.redirectUri

/** Where the chat service is, in production. */
export const M365_HUB_ORIGIN = 'wss://substrate.office.com'

/** The one environment variable the end-to-end tests use to aim both services at loopback fakes. */
export const M365_TEST_ENDPOINTS_ENV = 'NAMZU_M365_TEST_ENDPOINTS'

function isLoopbackHost(hostname: string): boolean {
	return ['127.0.0.1', 'localhost', '[::1]'].includes(hostname)
}

/**
 * The chat service origin. Production, or a `ws://` loopback address a test names. Anything else
 * throws, for the same reason the sign-in origin does: no setting may aim a real token at a host
 * that is not Microsoft's.
 */
export function m365HubOrigin(origin: string = testEndpointsFromEnv().hub): string {
	let base: URL
	try {
		base = new URL(origin)
	} catch {
		throw new Error('The chat address is not a valid address.')
	}
	if (base.origin === M365_HUB_ORIGIN) return base.origin
	if (base.protocol === 'ws:' && isLoopbackHost(base.hostname)) return base.origin
	throw new Error(
		'Microsoft 365 Copilot chat only talks to Microsoft, or to a test server on this computer.',
	)
}

/**
 * Loopback addresses named by `NAMZU_M365_TEST_ENDPOINTS` (`{"login":"http://127.0.0.1:1","hub":"ws://127.0.0.1:2"}`).
 * A value that is not both loopback is ignored whole, so the variable can never redirect a real
 * sign-in. Not a documented setting.
 */
export function testEndpointsFromEnv(env: NodeJS.ProcessEnv = process.env): {
	login: string
	hub: string
} {
	const none = { login: M365_LOGIN_ORIGIN, hub: M365_HUB_ORIGIN }
	const raw = env[M365_TEST_ENDPOINTS_ENV]
	if (!raw) return none
	try {
		const parsed = JSON.parse(raw) as { login?: unknown; hub?: unknown }
		const login = typeof parsed.login === 'string' ? new URL(parsed.login) : null
		const hub = typeof parsed.hub === 'string' ? new URL(parsed.hub) : null
		if (
			login &&
			hub &&
			login.protocol === 'http:' &&
			hub.protocol === 'ws:' &&
			isLoopbackHost(login.hostname) &&
			isLoopbackHost(hub.hostname)
		)
			return { login: login.origin, hub: hub.origin }
	} catch {
		// ignored whole
	}
	return none
}
