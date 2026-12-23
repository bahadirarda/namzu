import { codexCredentialIsDue, ensureFreshStoredCodexCredential } from '../providers/codex-oauth.js'
import { type DetectedProvider, automaticKind, discoverProviders } from '../providers/discover.js'
import { codexPlanType } from '../providers/harness-credentials.js'
import { isAnthropicOAuthToken } from '../providers/keychain.js'
import {
	CredentialRefreshRejectedError,
	CredentialWithdrawnError,
	ensureFreshAnthropicCredential,
	readSubscriptionCredential,
} from '../providers/oauth.js'

/**
 * Asking a signed-in subscription how much of its allowance is used. Two read-only requests, one per
 * vendor, made with the sign-in already stored; no message is ever sent to measure. The answers are
 * held in memory by the caller and never logged, and nothing here writes a credential or a reading.
 */

export const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
export const CODEX_USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'

/** Environment overrides for the two origins; a test or a proxy points them elsewhere. */
export const CLAUDE_USAGE_URL_ENV = 'NAMZU_USAGE_CLAUDE_URL'
export const CODEX_USAGE_URL_ENV = 'NAMZU_USAGE_CODEX_URL'

const REQUEST_TIMEOUT_MS = 8_000
const MAX_BODY_CHARS = 256 * 1024

export type UsageUnavailableReason = 'expired' | 'offline' | 'unsupported' | 'failed'

export interface ProbedWindow {
	readonly label: string
	readonly usedFraction: number
	readonly resetsAt?: number
}

export interface ProbedAccount {
	readonly provider: string
	readonly label: string
	readonly kind: 'sign-in' | 'key' | 'local'
	readonly plan?: string
	readonly windows?: readonly ProbedWindow[]
	readonly unavailable?: { readonly reason: UsageUnavailableReason }
	readonly asOf: number
}

const record = (value: unknown): Record<string, unknown> | undefined =>
	value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined

const finite = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value)

/** Seconds, milliseconds or an ISO date, as a vendor may give a reset moment; milliseconds out. */
function momentOf(value: unknown): number | undefined {
	if (finite(value)) return value < 1e11 ? value * 1000 : value
	if (typeof value === 'string' && value.trim() !== '') {
		const parsed = Date.parse(value)
		return Number.isFinite(parsed) ? parsed : undefined
	}
	return undefined
}

/** A percent as the vendor gave it (0 to 100) as a fraction, clamped. */
function fractionOf(value: unknown): number | undefined {
	if (!finite(value)) return undefined
	return Math.min(1, Math.max(0, value / 100))
}

function windowOf(label: string, value: unknown): ProbedWindow | undefined {
	const body = record(value)
	if (!body) return undefined
	const used = fractionOf(body.utilization ?? body.used_percent)
	if (used === undefined) return undefined
	const resetsAt = momentOf(body.resets_at ?? body.reset_at)
	return { label, usedFraction: used, ...(resetsAt === undefined ? {} : { resetsAt }) }
}

/** The windows an Anthropic subscription's usage answer names: session, week, and the per-model weeks. */
export function parseClaudeUsage(body: unknown): readonly ProbedWindow[] {
	const root = record(body)
	if (!root) return []
	const windows = [
		windowOf('Current session', root.five_hour),
		windowOf('Current week (all models)', root.seven_day),
		windowOf('Current week (Sonnet only)', root.seven_day_sonnet),
		windowOf('Current week (Opus only)', root.seven_day_opus),
	]
	if (Array.isArray(root.limits)) {
		for (const entry of root.limits.slice(0, 8)) {
			const item = record(entry)
			const model = typeof item?.model === 'string' ? item.model.replace(/\s+/g, ' ').trim() : ''
			if (!item || model === '') continue
			const label = `Current week (${model.slice(0, 40)})`
			if (windows.some((known) => known?.label === label)) continue
			windows.push(windowOf(label, item))
		}
	}
	return windows.filter((window): window is ProbedWindow => window !== undefined)
}

function codexWindowLabel(seconds: unknown, fallback: string): string {
	if (!finite(seconds) || seconds <= 0) return fallback
	const hours = seconds / 3600
	if (Math.abs(hours - 5) < 0.1) return 'Current session'
	if (Math.abs(hours - 168) < 1) return 'Current week (all models)'
	if (hours < 48) return `${Number(hours.toFixed(1))}-hour limit`
	return `${Math.round(hours / 24)}-day limit`
}

/** The windows and plan a ChatGPT subscription's rate-limit snapshot names. */
export function parseCodexUsage(
	body: unknown,
	now: number = Date.now(),
): {
	windows: readonly ProbedWindow[]
	plan?: string
} {
	const root = record(body)
	const limit = record(root?.rate_limit)
	const out: ProbedWindow[] = []
	for (const [key, fallback] of [
		['primary_window', 'Current session'],
		['secondary_window', 'Current week (all models)'],
	] as const) {
		const raw = record(limit?.[key])
		if (!raw) continue
		const used = fractionOf(raw.used_percent)
		if (used === undefined) continue
		const after = finite(raw.reset_after_seconds) ? raw.reset_after_seconds : undefined
		const resetsAt =
			momentOf(raw.reset_at) ?? (after === undefined ? undefined : now + after * 1000)
		out.push({
			label: codexWindowLabel(raw.limit_window_seconds, fallback),
			usedFraction: used,
			...(resetsAt === undefined ? {} : { resetsAt }),
		})
	}
	const plan = typeof root?.plan_type === 'string' ? root.plan_type : undefined
	return { windows: out, ...(plan ? { plan } : {}) }
}

/** Names a service writes as two words and sends as one. */
const PLAN_NAMES: ReadonlyMap<string, string> = new Map([
	['promax', 'Pro Max'],
	['prolite', 'Pro Lite'],
])

/** `pro` to `Pro`, `promax` to `Pro Max`: how a plan reads on the page. */
export function planName(plan: string): string {
	const clean = plan.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30)
	if (clean === '') return ''
	const known = PLAN_NAMES.get(clean.replaceAll(' ', '').toLowerCase())
	return known ?? clean.charAt(0).toUpperCase() + clean.slice(1)
}

class Refused extends Error {
	constructor(readonly status: number) {
		super('refused')
	}
}

async function getJson(
	url: string,
	headers: Record<string, string>,
	fetchImpl: typeof fetch,
	signal: AbortSignal | undefined,
): Promise<unknown> {
	const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
	const response = await fetchImpl(url, {
		method: 'GET',
		headers: { accept: 'application/json', ...headers },
		signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
	})
	if (!response.ok) throw new Refused(response.status)
	const text = (await response.text()).slice(0, MAX_BODY_CHARS)
	return JSON.parse(text) as unknown
}

/** What went wrong, in the three words a person can act on. Nothing of the error text is kept. */
function reasonOf(error: unknown): UsageUnavailableReason {
	if (error instanceof CredentialWithdrawnError || error instanceof CredentialRefreshRejectedError)
		return 'expired'
	if (error instanceof Refused) {
		if (error.status === 401 || error.status === 403) return 'expired'
		if (error.status === 404 || error.status === 405) return 'unsupported'
		return 'failed'
	}
	if (error instanceof TypeError || (error as { name?: string })?.name === 'TimeoutError')
		return 'offline'
	return 'failed'
}

export interface ProbeDeps {
	readonly fetch?: typeof fetch
	readonly env?: NodeJS.ProcessEnv
	readonly now?: () => number
	/** The providers this machine holds a credential for; defaults to discovery without network probes. */
	readonly detect?: () => Promise<readonly DetectedProvider[]>
	readonly signal?: AbortSignal
	/** Asks about this provider alone; no other sign-in is read, renewed or asked. */
	readonly provider?: string
	/** Subscriptions whose answer is already known or on its way: they are not asked. */
	readonly skip?: readonly string[]
	/** Told each subscription's answer as it arrives, before the slower ones. */
	readonly onAccount?: (account: ProbedAccount) => void
}

/** What a question to the subscriptions may leave out, and hear early. */
export type ProbeAsk = Pick<ProbeDeps, 'skip' | 'onAccount'>

async function probeClaude(
	found: DetectedProvider,
	deps: Required<Pick<ProbeDeps, 'fetch' | 'env' | 'now'>> & { signal?: AbortSignal },
	label: string,
): Promise<ProbedAccount> {
	const base = { provider: 'anthropic', label, kind: 'sign-in' as const, asOf: deps.now() }
	let token = found.apiKey ?? ''
	try {
		const origin = found.oauth?.origin ?? 'keychain'
		if (found.oauth) {
			const stored = readSubscriptionCredential(origin, found.oauth.sourcePath)
			if (!stored) return { ...base, unavailable: { reason: 'expired' } }
			let current = stored
			if (origin === 'stored') {
				// Only the sign-in Namzu keeps itself is renewed here, through the locked renewal a turn uses.
				current = await ensureFreshAnthropicCredential(
					stored.accessToken,
					{ ...found.oauth, ...stored, origin },
					deps.signal,
				)
			}
			// Another product's sign-in is never renewed by a usage read: its refresh token is not ours to spend.
			if (current.expiresAt !== undefined && current.expiresAt <= deps.now()) {
				return { ...base, unavailable: { reason: 'expired' } }
			}
			token = current.accessToken
		}
	} catch (error) {
		return { ...base, unavailable: { reason: reasonOf(error) } }
	}
	if (token === '' || !isAnthropicOAuthToken(token)) {
		return { ...base, unavailable: { reason: 'unsupported' } }
	}
	try {
		const body = await getJson(
			deps.env[CLAUDE_USAGE_URL_ENV]?.trim() || CLAUDE_USAGE_URL,
			{ authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20' },
			deps.fetch,
			deps.signal,
		)
		const windows = parseClaudeUsage(body)
		return windows.length > 0
			? { ...base, windows }
			: { ...base, unavailable: { reason: 'unsupported' } }
	} catch (error) {
		return { ...base, unavailable: { reason: reasonOf(error) } }
	}
}

async function probeCodex(
	found: DetectedProvider,
	deps: Required<Pick<ProbeDeps, 'fetch' | 'env' | 'now'>> & { signal?: AbortSignal },
	label: string,
): Promise<ProbedAccount> {
	const base = { provider: 'codex', label, kind: 'sign-in' as const, asOf: deps.now() }
	let token = found.apiKey ?? ''
	let accountId = found.codex?.accountId ?? ''
	try {
		if (
			found.codex?.origin === 'stored' &&
			codexCredentialIsDue({ accessToken: token, expiresAt: found.codex.expiresAt }, deps.now())
		) {
			const fresh = await ensureFreshStoredCodexCredential(deps.signal)
			token = fresh.accessToken
			accountId = fresh.accountId
		}
	} catch (error) {
		return { ...base, unavailable: { reason: reasonOf(error) } }
	}
	if (token === '' || accountId === '') return { ...base, unavailable: { reason: 'expired' } }
	try {
		const body = await getJson(
			deps.env[CODEX_USAGE_URL_ENV]?.trim() || CODEX_USAGE_URL,
			{ authorization: `Bearer ${token}`, 'chatgpt-account-id': accountId },
			deps.fetch,
			deps.signal,
		)
		const read = parseCodexUsage(body, deps.now())
		const plan = read.plan ?? codexPlanType(token)
		const named = plan ? planName(plan) : ''
		return read.windows.length > 0
			? { ...base, ...(named ? { plan: named } : {}), windows: read.windows }
			: { ...base, ...(named ? { plan: named } : {}), unavailable: { reason: 'unsupported' } }
	} catch (error) {
		return { ...base, unavailable: { reason: reasonOf(error) } }
	}
}

/** An account other than the usual sign-in, as the registry resolves it. */
export interface BoundCredential {
	readonly provider: string
	readonly label: string
	readonly accessToken: string
	/** ChatGPT accounts name the account beside the token. */
	readonly accountId?: string
}

/**
 * Asks about one account a conversation is bound to; undefined for a key, which has no
 * subscription limits. The registry has already renewed the token, so nothing is renewed here.
 */
export async function probeBoundAccount(
	account: BoundCredential,
	deps: ProbeDeps = {},
): Promise<ProbedAccount | undefined> {
	const resolved = {
		fetch: deps.fetch ?? fetch,
		env: deps.env ?? process.env,
		now: deps.now ?? (() => Date.now()),
		...(deps.signal ? { signal: deps.signal } : {}),
	}
	const found = { apiKey: account.accessToken } as DetectedProvider
	if (account.provider === 'anthropic' && isAnthropicOAuthToken(account.accessToken))
		return probeClaude(found, resolved, account.label)
	if (account.provider !== 'codex') return undefined
	return probeCodex(
		{
			...found,
			codex: { accountId: account.accountId ?? '', origin: 'codex-file' },
		},
		resolved,
		account.label,
	)
}

export interface ProbedAccounts {
	/** One entry per subscription signed in on this machine; one that cannot be read carries the reason. */
	readonly subscriptions: readonly ProbedAccount[]
	/** The API-key accounts found, for a spend line when no reply has built a provider yet. */
	readonly keys: readonly { readonly provider: string; readonly label: string }[]
}

/** Asks every signed-in subscription how much is used. Never throws: a failure is a reason on its entry. */
export async function probeAccounts(deps: ProbeDeps = {}): Promise<ProbedAccounts> {
	const resolved = {
		fetch: deps.fetch ?? fetch,
		env: deps.env ?? process.env,
		now: deps.now ?? (() => Date.now()),
		...(deps.signal ? { signal: deps.signal } : {}),
	}
	let detected: readonly DetectedProvider[]
	try {
		detected = await (deps.detect?.() ??
			discoverProviders({
				skipProbes: true,
				...(deps.provider === undefined ? {} : { only: deps.provider }),
			}))
	} catch {
		return { subscriptions: [], keys: [] }
	}
	const jobs: Promise<ProbedAccount>[] = []
	const keys: { provider: string; label: string }[] = []
	for (const found of detected) {
		if (found.customEndpoint) continue
		if (deps.provider !== undefined && found.entry.id !== deps.provider) continue
		const kind = automaticKind(found)
		if (kind === 'key') keys.push({ provider: found.entry.id, label: found.entry.label })
		if (kind !== 'sign-in' || deps.skip?.includes(found.entry.id)) continue
		const job =
			found.entry.id === 'anthropic'
				? probeClaude(found, resolved, found.entry.label)
				: found.entry.id === 'codex'
					? probeCodex(found, resolved, found.entry.label)
					: undefined
		if (!job) continue
		jobs.push(
			job.then((account) => {
				deps.onAccount?.(account)
				return account
			}),
		)
	}
	return { subscriptions: await Promise.all(jobs), keys }
}
