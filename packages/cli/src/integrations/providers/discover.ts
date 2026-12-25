/**
 * Discover usable credential sources and reachable local servers.
 *
 * Claude/Codex device sessions precede Namzu-owned sign-ins and their optional
 * API environment alternatives. Gemini prefers environment API keys, then a
 * Namzu-owned saved key, then its installed CLI Google session. Zen/Go use
 * direct API environment variables, then exact API entries in OpenCode's owner
 * store. Nothing is offered without a credential or a running local server.
 * Local servers require a successful bounded probe. Discovery never writes
 * borrowed credentials.
 */

import { EnvCredentialProvider } from '@namzu/sdk'

import { join } from 'node:path'
import type { CustomEndpoint } from '../../config/custom-endpoints.js'
import { startupNow, startupSpan, startupTime } from '../../startup-record.js'
import {
	locateStoredCodexCredential,
	locateStoredSubscriptionCredential,
	readStoredApiKeys,
	readStoredCodexCredential,
	readStoredGeminiApiKey,
	readStoredM365Credential,
	readStoredSubscriptionCredential,
} from '../credentials/index.js'
import { hasApiCredential } from './access.js'
import type { ApiKeyHelper } from './api-key-helper.js'
import { type ClaudeSessionReason, rankClaudeSessions } from './claude-session-pick.js'
import { apiKeysPath, credentialsPath, googleApiKeyPath } from './credential-store.js'
import {
	detectCustomEndpoint,
	endpointCredentialId,
	readEndpointSettings,
} from './custom-endpoints.js'
import { readGeminiFileCredentialCandidates } from './gemini-credentials.js'
import {
	preferFresherCredential,
	readClaudeFileCredentialCandidates,
	readCodexFileCredentialCandidates,
	readOpenCodeApiCredentialCandidates,
} from './harness-credentials.js'
import {
	type AgentOAuthCredential,
	KEYCHAIN_SERVICE,
	readAgentKeychainCredential,
} from './keychain.js'
import { M365_KEY_ENV, type ProxyResolution, proxyAnswers, resolveProxy } from './m365-proxy.js'
import { m365CredentialPath } from './m365/credential.js'
import type { CredentialOrigin } from './oauth.js'
import {
	PROVIDER_REGISTRY,
	type ProviderId,
	type ProviderRegistryEntry,
	replaceCustomProviderEntries,
} from './registry.js'
import { isDeadGrant } from './sign-in-renewal.js'
import { windowsHomeForDiscovery } from './windows-home.js'
import { type WslLookup, noteWslPath, sharedWslHomes } from './wsl-credentials.js'

export type DetectionSource =
	| { readonly kind: 'env'; readonly envName: string }
	/** A read-only API key owned by OpenCode, kept on its original billing route. */
	| { readonly kind: 'opencode-file'; readonly path: string }
	| { readonly kind: 'probe'; readonly url: string }
	| { readonly kind: 'keychain'; readonly service: string }
	/** A read-only Claude Code OAuth envelope owned by the Claude CLI. */
	| { readonly kind: 'claude-file'; readonly path: string }
	/** A read-only ChatGPT/Codex OAuth envelope owned by the Codex CLI. */
	| { readonly kind: 'codex-file'; readonly path: string }
	/** A Google account session owned by Gemini CLI. */
	| { readonly kind: 'gemini-file'; readonly path: string; readonly expired?: true }
	/** A Gemini API key Namzu stored after the operator pasted it. */
	| { readonly kind: 'stored-gemini-key'; readonly path: string }
	/** An API key a person pasted for this provider and Namzu saved privately. */
	| { readonly kind: 'stored-api-key'; readonly path: string }
	/** A command from the person's own config (`apiKeyHelper`) that prints the key. Never a path or the key. */
	| { readonly kind: 'helper' }
	/**
	 * namzu's own credential store — a subscription the operator signed in to
	 * from inside namzu. Carries the path because "where did this come from"
	 * is the first question asked of a credential nobody typed.
	 *
	 * `shared: 'desktop'` marks a sign-in read in place from Namzu Desktop's store on the
	 * paired Windows side (see `desktop-sign-in.ts`); `path` is that file.
	 */
	| { readonly kind: 'stored'; readonly path: string; readonly shared?: 'desktop' }
	/**
	 * Typed into a running namzu and held in memory for this session.
	 *
	 * Never produced by `discoverProviders` — discovery reads the machine, and
	 * this one came from a person. It is in the union so a credential the
	 * operator typed flows through every path that handles a discovered one,
	 * differing only where a surface says where it came from.
	 */
	| { readonly kind: 'session' }

export interface DetectedProvider {
	readonly entry: ProviderRegistryEntry
	readonly customEndpoint?: CustomEndpoint
	/** The account a session is bound to, when it is not the usual sign-in. */
	readonly account?: string
	/** First positive source (used by default). */
	readonly source: DetectionSource
	/** Resolved API key, if the source carried one. */
	readonly apiKey?: string
	/** Resolved base URL (overrides the registry default if set). */
	readonly baseUrl?: string
	/** Present when `apiKey` came from the person's `apiKeyHelper`: asked again for a fresh key. */
	readonly keyHelper?: ApiKeyHelper
	/**
	 * OAuth refresh metadata, present only when `apiKey` is an OAuth access
	 * token carrying a refresh token + expiry (namzu's own store, or the
	 * Keychain). Lets the session layer renew a lapsed token instead of
	 * failing with a 401.
	 *
	 * `origin` travels with it because the refresh has to be written BACK, and
	 * the two sources are not interchangeable: one is namzu's file and the
	 * other is a co-installed tool's Keychain entry.
	 */
	readonly oauth?: {
		readonly refreshToken?: string
		readonly expiresAt?: number
		readonly origin?: CredentialOrigin
		/** Exact Claude owner file admitted by discovery. */
		readonly sourcePath?: string
	}
	/**
	 * Anthropic only: every Claude Code session found, best first, and why the first was chosen.
	 * Tokens stay in memory; only labels (paths) are ever shown.
	 */
	readonly sessionPick?: {
		readonly reason: ClaudeSessionReason
		readonly chosen: string
		readonly sessions: readonly {
			readonly label: string
			readonly credential: AgentOAuthCredential
		}[]
	}
	/** Account-routed OAuth metadata for the Codex Responses backend. */
	readonly codex?: {
		readonly accountId: string
		readonly expiresAt?: number
		readonly origin: 'codex-file' | 'stored'
		/** Set for an `/auth` account: its current token, from its own folder. */
		readonly reread?: (
			signal: AbortSignal,
		) => Promise<{ readonly accessToken: string; readonly accountId?: string }>
	}
	/** Exact owner file and optional Google Cloud billing project, never a Namzu project ID. */
	readonly gemini?: {
		readonly sourcePath: string
		readonly projectId?: string
	}
	/** Microsoft 365 Copilot only: which way in was found. */
	readonly m365?: {
		readonly mode: 'sign-in' | 'proxy'
		readonly account?: string
		readonly expiresAt?: number
	}
	/** Other sources that also satisfy this provider — informational. */
	readonly alternatives: readonly DetectionSource[]
}

export interface DiscoverOptions {
	/** Override `process.env` for tests. */
	readonly env?: NodeJS.ProcessEnv
	/** Override `homedir()` for tests. */
	readonly home?: string
	/** Override the fetch impl for probe URLs (tests inject a mock). */
	readonly fetch?: typeof fetch
	/** Probe deadline in ms (default 300). */
	readonly probeTimeoutMs?: number
	/** Skip network probes entirely (tests, offline mode). */
	readonly skipProbes?: boolean
	/** A question about this provider alone: no other provider's sign-in is opened. */
	readonly only?: string
	/** Skip the macOS Keychain read (tests, non-darwin runs). */
	readonly skipKeychain?: boolean
	/** Skip Namzu-owned credential stores (test and embedding option). */
	readonly skipStored?: boolean
	/** Explicit paired Windows home for a WSL credential fixture. */
	readonly windowsHome?: string | null
	/**
	 * Windows only: the WSL distributions to look in when the Windows account has no usable Claude
	 * Code or Codex sign-in. Default: the registry and `wsl.exe`; a test passes a fixture.
	 */
	readonly wslLookup?: () => Promise<WslLookup>
	/**
	 * The person's `apiKeyHelper` commands by provider id. Only a session that will use the key
	 * passes them: listing and status screens leave them out, so they never run a command.
	 */
	readonly apiKeyHelpers?: Readonly<Partial<Record<string, ApiKeyHelper>>>
	/** Told, with text that holds no secret, why a helper gave no key. */
	readonly onApiKeyHelperError?: (providerId: string, message: string) => void
}

/**
 * Providers backed by a subscription session that is already usable now.
 *
 * This is intentionally narrower than "detected providers". An API key, a
 * custom endpoint, and a local model are all valid optional choices, but none
 * means the operator has already signed in to Claude or Codex. First-run
 * routing uses this distinction to avoid asking for a second credential when
 * the device already owns one.
 *
 * `CLAUDE_CODE_OAUTH_TOKEN` is included because it is the environment form of
 * the same Claude device session. Generic Anthropic token/key variables are
 * not: they are explicit API credentials and remain ordinary picker choices.
 */
export function signedInSubscriptionProviders(
	detected: readonly DetectedProvider[],
): readonly DetectedProvider[] {
	return detected.filter((provider) => {
		if (provider.entry.id === 'google')
			return provider.source.kind === 'gemini-file' && !provider.source.expired
		if (provider.entry.subscriptionLogin === undefined) return false
		return [provider.source, ...provider.alternatives].some(
			(source) =>
				source.kind === 'claude-file' ||
				source.kind === 'codex-file' ||
				source.kind === 'keychain' ||
				source.kind === 'stored' ||
				(source.kind === 'env' && source.envName === 'CLAUDE_CODE_OAUTH_TOKEN'),
		)
	})
}

const DEFAULT_PROBE_TIMEOUT_MS = 300

/**
 * Whether a sign-in Namzu stored can still be used: it has not ended, or it can be renewed with a
 * grant the service has not refused.
 */
function canStillSignIn(
	kind: 'claude' | 'chatgpt',
	credential: { readonly expiresAt?: number; readonly refreshToken?: string } | null,
	home: string | undefined,
): boolean {
	return (
		credential !== null &&
		(credential.expiresAt === undefined ||
			credential.expiresAt - Date.now() > 60_000 ||
			(credential.refreshToken !== undefined && !isDeadGrant(kind, credential.refreshToken, home)))
	)
}

function storedSource(
	location: ReturnType<typeof locateStoredSubscriptionCredential>,
	home: string | undefined,
): Extract<DetectionSource, { kind: 'stored' }> {
	if (location?.shared) return { kind: 'stored', path: location.path, shared: location.shared }
	return {
		kind: 'stored',
		path: location?.path ?? credentialsPath(...(home === undefined ? [] : [home])),
	}
}

export async function discoverProviders(
	opts: DiscoverOptions = {},
): Promise<readonly DetectedProvider[]> {
	const env = opts.env ?? process.env
	// `anyKey`, because the registry's `envVars` are credential names BY
	// CONSTRUCTION — the seam's own name filter would be a second opinion on
	// a list that is already the answer, and a provider whose variable did
	// not look credential-shaped would silently stop being discovered.
	// The vocabulary agreement is asserted instead, where it can fail loudly.
	const credentials = new EnvCredentialProvider({ env, anyKey: true })
	const detected: DetectedProvider[] = []
	// Asked once for the four credential families below: on WSL each ask is a
	// blocking round trip into Windows.
	const windowsHome =
		opts.windowsHome !== undefined
			? opts.windowsHome
			: opts.home === undefined
				? await startupTime('discovery.windows_home', () => windowsHomeForDiscovery(env))
				: null
	const credentialReadsAt = startupNow()
	const reads = (...ids: readonly string[]): boolean =>
		opts.only === undefined || ids.includes(opts.only)
	const geminiCredentials = reads('google')
		? readGeminiFileCredentialCandidates(opts.home, env, windowsHome)
		: []

	// Read both credential sources once, up front, so the loop body stays
	// uniform. Only anthropic consumes either.
	//
	// ## Two lookups, one store per credential — do not "fix" this
	//
	// These are two SOURCES, not two stores, and the difference is the whole
	// design. A credential belongs to exactly one of them for its whole life:
	// the one namzu obtained lives in namzu's file, the one a co-installed tool
	// obtained lives in that tool's Keychain entry, and `origin` — set below and
	// carried on the detected provider — is what pairs every later READ with the
	// matching WRITE (see `oauth.ts`).
	//
	// So the two obvious tidy-ups are both defects:
	//
	//  - **Merging them into one lookup** would blend fields across sources —
	//    an access token from one with a refresh token from the other. The
	//    refresh would then be attempted with a token the endpoint never issued
	//    against that access token, and the failure surfaces as a 401 in a
	//    session the operator signed into successfully.
	//  - **Writing a refresh back to both** would put namzu's secret in another
	//    product's envelope, under their name, and give one credential two
	//    homes that drift the moment either side rotates.
	//
	// A second lookup is not a gap to be closed; it is the only way to reach a
	// credential namzu did not write. What must stay single is the store each
	// credential is read from and written to, and that is `origin`'s job.
	const storedCredential =
		opts.skipStored || !reads('anthropic')
			? null
			: readStoredSubscriptionCredential(...(opts.home === undefined ? [] : [opts.home]))
	const storedCodexCredential =
		opts.skipStored || !reads('codex')
			? null
			: readStoredCodexCredential(...(opts.home === undefined ? [] : [opts.home]))
	// A sign-in the person made in Namzu comes before one borrowed from Claude Code or Codex: it
	// is the newer choice. Two exceptions keep the borrowed one first: a stored sign-in that has
	// ended and cannot be renewed, and Namzu Desktop's sign-in on the Windows side, which this
	// terminal only reads and which nobody signed in to here.
	const storedClaudeAt = storedCredential ? locateStoredSubscriptionCredential(opts.home) : null
	const storedClaudeFirst =
		canStillSignIn('claude', storedCredential, opts.home) && !storedClaudeAt?.shared
	const storedCodexAt = storedCodexCredential ? locateStoredCodexCredential(opts.home) : null
	const storedCodexFirst =
		canStillSignIn('chatgpt', storedCodexCredential, opts.home) && !storedCodexAt?.shared
	// One read for every provider that accepts a typed key, not one per provider.
	const storedApiKeys: Readonly<Record<string, string>> = opts.skipStored
		? {}
		: readStoredApiKeys(...(opts.home === undefined ? [] : [opts.home]))
	const storedGeminiApiKey =
		opts.skipStored || !reads('google')
			? null
			: readStoredGeminiApiKey(...(opts.home === undefined ? [] : [opts.home]))
	// macOS-only: the OAuth credential a co-installed tool keeps in the login
	// Keychain.
	// A custom Claude profile has its own Keychain service. This reader only
	// knows the default service, so it must not supply a different account.
	const keychainCredential =
		opts.skipKeychain || env.CLAUDE_CONFIG_DIR || !reads('anthropic')
			? null
			: readAgentKeychainCredential()
	const windowsClaude = reads('anthropic')
		? readClaudeFileCredentialCandidates(opts.home, env, windowsHome)
		: []
	const windowsCodex = reads('codex')
		? readCodexFileCredentialCandidates(opts.home, env, windowsHome)
		: []
	// The Windows sign-in wins whenever it is usable; only a missing or blank one sends the search
	// into the running WSL distributions (never a stopped one).
	const wslHomes =
		((reads('anthropic') && windowsClaude.length === 0) ||
			(reads('codex') && windowsCodex.length === 0)) &&
		(opts.wslLookup || (opts.home === undefined && process.platform === 'win32'))
			? await startupTime('discovery.wsl_homes', async () => {
					try {
						return (await (opts.wslLookup ?? sharedWslHomes)()).homes
					} catch {
						return []
					}
				})
			: []
	for (const { distro, home } of wslHomes) {
		noteWslPath(join(home, '.claude', '.credentials.json'), distro)
		noteWslPath(join(home, '.codex', 'auth.json'), distro)
	}
	const wslHomePaths = wslHomes.map((entry) => entry.home)
	const claudeFileCredentials =
		windowsClaude.length > 0 || !reads('anthropic')
			? windowsClaude
			: readClaudeFileCredentialCandidates(opts.home, env, windowsHome, wslHomePaths)
	const openCodeCredentials = reads('zen', 'zen-go')
		? readOpenCodeApiCredentialCandidates(opts.home, env, windowsHome)
		: []
	const codexFileCredentials = (
		windowsCodex.length > 0 || !reads('codex')
			? windowsCodex
			: readCodexFileCredentialCandidates(opts.home, env, windowsHome, wslHomePaths)
	).filter(
		(candidate) =>
			candidate.credential.expiresAt === undefined ||
			candidate.credential.expiresAt - Date.now() > 60_000,
	)
	const usableCodexFileCredential = codexFileCredentials.reduce<
		(typeof codexFileCredentials)[number] | null
	>((current, candidate) => {
		if (!current) return candidate
		return preferFresherCredential(current.credential, candidate.credential) ===
			candidate.credential
			? candidate
			: current
	}, null)
	startupSpan('discovery.credential_reads', credentialReadsAt)

	// Local servers are asked at the same moment, so a machine with none costs one deadline
	// rather than one per server. Each answer is only read for a provider with no other source.
	// Read once, early: the proxy address in settings is needed beside the probes, and the
	// custom endpoints at the end of this function come from the same read.
	const { config } = readEndpointSettings({
		env,
		...(opts.home === undefined ? {} : { home: opts.home }),
	})
	const m365 = resolveProxy({
		env,
		...(config.providers?.m365copilot?.baseUrl === undefined
			? {}
			: { configBaseUrl: config.providers.m365copilot.baseUrl }),
		...(opts.fetch ? { fetch: opts.fetch } : {}),
		...(opts.probeTimeoutMs === undefined ? {} : { probeTimeoutMs: opts.probeTimeoutMs }),
		skipProbes: opts.skipProbes === true,
	}).then(async (found): Promise<ProxyResolution> => {
		// An address the person named is only found while something answers there.
		if (found.kind !== 'found' || found.via === 'probe' || opts.skipProbes) return found
		const alive = await proxyAnswers(found.baseUrl, {
			...(opts.fetch ? { fetch: opts.fetch } : {}),
			...(opts.probeTimeoutMs === undefined ? {} : { timeoutMs: opts.probeTimeoutMs }),
		})
		return alive ? found : { kind: 'none' }
	})
	const probes = new Map<ProviderId, Promise<boolean>>()
	if (!opts.skipProbes) {
		for (const probed of Object.values(PROVIDER_REGISTRY)) {
			if (probed.probeUrl) probes.set(probed.id, probe(probed.probeUrl, opts))
		}
	}

	for (const id of Object.keys(PROVIDER_REGISTRY) as readonly ProviderId[]) {
		if (!reads(id)) continue
		const entry = PROVIDER_REGISTRY[id]
		const sources: DetectionSource[] = []
		let apiKey: string | undefined
		let oauth: DetectedProvider['oauth']
		let codex: DetectedProvider['codex']
		let gemini: DetectedProvider['gemini']
		let keyHelper: ApiKeyHelper | undefined
		let sessionPick: DetectedProvider['sessionPick']

		if (id === 'anthropic') {
			const borrowedCandidates = [
				...claudeFileCredentials.map(({ credential, path }) => ({
					credential,
					source: { kind: 'claude-file', path } as const,
				})),
				...(keychainCredential
					? [
							{
								credential: keychainCredential,
								source: {
									kind: 'keychain',
									service: KEYCHAIN_SERVICE,
								} as const,
							},
						]
					: []),
			].filter(
				(candidate) =>
					candidate.credential.expiresAt === undefined ||
					candidate.credential.expiresAt - Date.now() > 60_000 ||
					(candidate.source.kind === 'claude-file' &&
						candidate.credential.refreshToken !== undefined),
			)
			const ranked = rankClaudeSessions(
				borrowedCandidates.map((candidate) => ({
					...candidate,
					label: candidate.source.kind === 'claude-file' ? candidate.source.path : 'keychain',
				})),
			)
			const borrowed = ranked?.ordered[0] ?? null
			const useStored = () => {
				if (!storedCredential || apiKey !== undefined) return
				apiKey = storedCredential.accessToken
				oauth = {
					refreshToken: storedCredential.refreshToken,
					expiresAt: storedCredential.expiresAt,
					origin: 'stored',
				}
			}
			const storedAt = storedCredential ? storedSource(storedClaudeAt, opts.home) : null
			if (storedClaudeFirst && storedAt) {
				useStored()
				sources.push(storedAt)
			}
			// The borrowed sessions replace each other after a refusal. With Namzu's own sign-in in
			// use they are only listed: a refusal of it must not move to another account unasked.
			if (!storedClaudeFirst && ranked && borrowed) {
				sessionPick = {
					reason: ranked.reason,
					chosen: borrowed.label,
					sessions: ranked.ordered.map(({ label, credential }) => ({ label, credential })),
				}
			}
			if (borrowed) {
				if (apiKey === undefined) {
					apiKey = borrowed.credential.accessToken
					oauth = {
						refreshToken: borrowed.credential.refreshToken,
						expiresAt: borrowed.credential.expiresAt,
						origin: borrowed.source.kind === 'claude-file' ? 'claude-file' : 'keychain',
						...(borrowed.source.kind === 'claude-file' ? { sourcePath: borrowed.source.path } : {}),
					}
				}
				sources.push(borrowed.source)
			}
			for (const candidate of ranked?.ordered ?? []) {
				if (candidate !== borrowed) sources.push(candidate.source)
			}
			if (!storedClaudeFirst && storedAt) {
				useStored()
				sources.push(storedAt)
			}
		}

		if (id === 'codex' && (storedCodexCredential || usableCodexFileCredential)) {
			const file = storedCodexFirst ? null : usableCodexFileCredential
			const credential = file?.credential ?? storedCodexCredential
			if (!credential) throw new Error('unreachable')
			apiKey = credential.accessToken
			codex = {
				accountId: credential.accountId,
				expiresAt: credential.expiresAt,
				origin: file ? 'codex-file' : 'stored',
			}
			sources.push(
				file ? { kind: 'codex-file', path: file.path } : storedSource(storedCodexAt, opts.home),
			)
			if (file && storedCodexCredential) sources.push(storedSource(storedCodexAt, opts.home))
			for (const candidate of codexFileCredentials) {
				if (candidate !== file) sources.push({ kind: 'codex-file', path: candidate.path })
			}
		}

		for (const envName of entry.envVars) {
			// Through the SDK's seam rather than a direct `env[envName]`. The
			// read is identical; what changes is that a host embedding the SDK
			// without this CLI can now answer the same question with its own
			// provider, and that the "is this a credential" vocabulary is the
			// one the host-bash scrub uses rather than a third table beside it.
			const resolved = await credentials.resolve(envName)
			if (resolved && hasApiCredential(entry, resolved.value)) {
				if (apiKey === undefined) apiKey = resolved.value
				sources.push({ kind: 'env', envName })
			}
		}
		// The person's own helper outranks a sign-in found on the machine and a saved key, and
		// yields to a key in the environment, which says what this shell wants.
		const helper = opts.apiKeyHelpers?.[id]
		if (helper && !sources.some((source) => source.kind === 'env')) {
			try {
				const key = await helper.get()
				if (hasApiCredential(entry, key)) {
					apiKey = key
					oauth = undefined
					codex = undefined
					gemini = undefined
					keyHelper = helper
					sources.unshift({ kind: 'helper' })
				}
			} catch (error) {
				opts.onApiKeyHelperError?.(
					id,
					error instanceof Error ? error.message : 'The API key helper failed.',
				)
			}
		}
		if (id === 'm365copilot') {
			// Which way in, first hit wins: an address the person named, then Namzu's own
			// Microsoft sign-in, then a proxy found by the port probe. Signing in never takes over
			// from a proxy somebody configured on purpose; it does win over one that was only found.
			const proxy = await m365
			const named = proxy.kind === 'found' && proxy.via !== 'probe'
			const signedIn = opts.skipStored ? null : readStoredM365Credential(opts.home)
			if (signedIn && !named) {
				detected.push({
					entry,
					source: { kind: 'stored', path: m365CredentialPath(opts.home) },
					apiKey: undefined,
					alternatives: [],
					m365: { mode: 'sign-in', account: signedIn.account, expiresAt: signedIn.expiresAt },
				})
			} else if (proxy.kind === 'found') {
				// The optional proxy key only rides along; on its own it finds nothing.
				const key =
					env[M365_KEY_ENV]?.trim() ||
					(!opts.skipStored && Object.hasOwn(storedApiKeys, id) ? storedApiKeys[id] : undefined)
				if (key) apiKey = key
				sources.push({ kind: 'probe', url: proxy.baseUrl })
				detected.push({
					entry,
					source: sources[0] as DetectionSource,
					apiKey,
					baseUrl: proxy.baseUrl,
					alternatives: [],
					m365: { mode: 'proxy' },
				})
			}
			continue
		}
		if (!opts.skipStored && id !== 'google' && entry.acceptsTypedCredential) {
			const saved = Object.hasOwn(storedApiKeys, id) ? (storedApiKeys[id] ?? null) : null
			if (saved && hasApiCredential(entry, saved)) {
				if (apiKey === undefined) apiKey = saved
				sources.push({ kind: 'stored-api-key', path: apiKeysPath(opts.home) })
			}
		}
		if (id === 'google') {
			if (storedGeminiApiKey && hasApiCredential(entry, storedGeminiApiKey)) {
				if (apiKey === undefined) apiKey = storedGeminiApiKey
				sources.push({
					kind: 'stored-gemini-key',
					path: googleApiKeyPath(...(opts.home === undefined ? [] : [opts.home])),
				})
			}
			const borrowed = geminiCredentials[0]
			if (borrowed) {
				if (apiKey === undefined) {
					apiKey = borrowed.credential.accessToken
					const projectId = env.GOOGLE_CLOUD_PROJECT?.trim() || env.GOOGLE_CLOUD_PROJECT_ID?.trim()
					gemini = {
						sourcePath: borrowed.path,
						...(projectId ? { projectId } : {}),
					}
				}
				sources.push({
					kind: 'gemini-file',
					path: borrowed.path,
					...(borrowed.expired ? { expired: true } : {}),
				})
			}
		}
		if (id === 'zen' || id === 'zen-go') {
			for (const candidate of openCodeCredentials) {
				if (candidate.provider !== id) continue
				if (apiKey === undefined) apiKey = candidate.apiKey
				sources.push(candidate.source)
			}
		}
		if (sources.length === 0 && entry.probeUrl && probes.has(id)) {
			const reachable = await probes.get(id)
			if (reachable) {
				sources.push({ kind: 'probe', url: entry.probeUrl })
			}
		}
		if (sources.length > 0) {
			detected.push({
				entry,
				source: sources[0] as DetectionSource,
				apiKey,
				baseUrl: entry.defaultBaseUrl,
				...(oauth ? { oauth } : {}),
				...(codex ? { codex } : {}),
				...(gemini ? { gemini } : {}),
				...(sessionPick ? { sessionPick } : {}),
				...(keyHelper ? { keyHelper } : {}),
				alternatives: sources.slice(1),
			})
		}
	}
	// With nothing saved the first entry is the default: a sign-in already on this computer, then
	// an API key, then a local server. The sort is stable, so the registry order still decides
	// between two of the same kind.
	const custom = (config.customEndpoints ?? []).map((endpoint) =>
		detectCustomEndpoint(endpoint, storedApiKeys[endpointCredentialId(endpoint)]),
	)
	replaceCustomProviderEntries(custom.map(({ entry }) => entry))
	return [...detected, ...custom].sort((left, right) => automaticRank(left) - automaticRank(right))
}

/** How a provider was found, in the order a first open prefers them. */
export type AutomaticKind = 'sign-in' | 'key' | 'local'

const AUTOMATIC_ORDER: readonly AutomaticKind[] = ['sign-in', 'key', 'local']

export function automaticKind(provider: DetectedProvider): AutomaticKind {
	if (signedInSubscriptionProviders([provider]).length > 0) return 'sign-in'
	if (provider.customEndpoint || provider.source?.kind === 'probe') return 'local'
	return 'key'
}

function automaticRank(provider: DetectedProvider): number {
	return provider.customEndpoint
		? AUTOMATIC_ORDER.length
		: AUTOMATIC_ORDER.indexOf(automaticKind(provider))
}

/**
 * What to start with when nothing is saved: the best thing found, never something that needs
 * setting up. Null only when nothing at all is available.
 */
export function automaticChoice(
	detected: readonly DetectedProvider[],
): { readonly provider: DetectedProvider; readonly kind: AutomaticKind } | null {
	const ranked = [...detected].sort((left, right) => automaticRank(left) - automaticRank(right))
	const provider = ranked[0]
	return provider ? { provider, kind: automaticKind(provider) } : null
}

/**
 * The sentence that says what was picked, in plain words: no ids, no variable names.
 * The person can change it from the model picker.
 */
export function describeAutomaticChoice(choice: {
	readonly provider: DetectedProvider
	readonly kind: AutomaticKind
}): string {
	const { provider, kind } = choice
	const product = provider.entry.label.replace(/\s*\(.*\)\s*$/, '').trim() || provider.entry.label
	switch (kind) {
		case 'sign-in': {
			const account =
				provider.entry.id === 'anthropic'
					? 'Claude'
					: provider.entry.id === 'codex'
						? 'ChatGPT or Codex'
						: product
			return `Using your ${account} sign-in, found on this computer.`
		}
		case 'key':
			return `Using your ${product} key, found on this computer.`
		case 'local':
			return `Using ${product} running on this computer.`
	}
}

async function probe(url: string, opts: DiscoverOptions): Promise<boolean> {
	const fetchFn = opts.fetch ?? globalThis.fetch
	const controller = new AbortController()
	const timer = setTimeout(
		() => controller.abort(),
		opts.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
	)
	try {
		const res = await fetchFn(url, {
			method: 'GET',
			signal: controller.signal,
		})
		return res.ok
	} catch {
		return false
	} finally {
		clearTimeout(timer)
	}
}

/** Resolve a single detected provider by id from the discovered list. */
export function findDetected(
	list: readonly DetectedProvider[],
	id: ProviderId,
): DetectedProvider | null {
	return list.find((d) => d.entry.id === id) ?? null
}
