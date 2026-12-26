/**
 * How much of a subscription's allowance is used, as the terminal says it: `/usage`, the rows of
 * `/status`, the `rate_limits` a status line command reads, and the line that says by itself that a
 * window is close to its limit.
 *
 * The readings come from the same feed the app's Usage page uses, so both say one thing. They are
 * held in memory only, for the account the conversation is bound to. Asking a vendor happens when the person asks (`/usage`, `/status`), and for a
 * status line command whose provider reports nothing with its replies, rarely.
 */

import { CredentialWithdrawnError, type ProviderLimits } from '@namzu/sdk'
import {
	type LimitsFeed,
	type LimitsNotification,
	type LimitsProviderNotice,
	type LimitsWindowNotice,
	PASSIVE_PROVIDERS,
	createLimitsFeed,
} from '../commands/desktop-limits-feed.js'
import { configuredTimeZone, promptSettings } from '../context/prompt-settings.js'
import { isDefaultAccountId } from '../integrations/accounts/binding.js'
import { openCliAccounts } from '../integrations/accounts/open.js'
import { limitsSignInKey, limitsSources } from '../integrations/limits/sources.js'
import {
	type ProbeAsk,
	type ProbedAccount,
	type ProbedAccounts,
	type UsageUnavailableReason,
	probeAccounts,
	probeBoundAccount,
} from '../integrations/limits/usage-probe.js'
import { doneClock } from './agent-transcript-rows.js'
import { timeLeft } from './background-view.js'

/** A reading this young is shown as it is; an older one is read again first. */
const FRESH_MS = 60_000

/** How often a status line may have a vendor asked, when replies carry no reading. */
const STATUS_LINE_ASK_MS = 5 * 60_000

export interface TerminalLimits {
	/** Whose readings these are: a different value means another account or sign-in. */
	owner(): string
	/** Reads again, asking the signed-in subscriptions: every one, or only the named provider's. */
	refresh(providerId?: string): Promise<LimitsNotification>
	/** What is known now, asking nobody. */
	peek(): Promise<LimitsNotification>
	/** The last answer about one provider, when it was asked less than a minute ago. */
	recent(providerId: string): LimitsProviderNotice | undefined
	/** Whether this provider is used through a subscription sign-in, as far as this process knows. */
	signedIn(providerId: string | undefined): boolean
	/** The one provider's reading for a status line; may start a rare question in the background. */
	forStatusLine(providerId: string, replied: boolean): Promise<LimitsProviderNotice | undefined>
	/**
	 * The lines to say after a reply, for the windows its vendor warns about: each once per window
	 * and threshold, and again once the window has reset. Asks nobody.
	 */
	warnings(): Promise<readonly string[]>
}

/** The account a conversation runs on, when it is not the usual sign-in. */
export interface LimitsAccount {
	readonly id: string
	readonly label: string
	readonly provider: string
}

/** What the bound account's own sign-in says, with its token renewed as a turn renews it. */
async function probeOwn(account: LimitsAccount): Promise<ProbedAccount | undefined> {
	const label = `${account.provider === 'codex' ? 'ChatGPT' : 'Claude'} · ${account.label}`
	try {
		const signal = AbortSignal.timeout(30_000)
		const credential = await openCliAccounts().registry.resolve(account.id, signal)
		return await probeBoundAccount({
			provider: account.provider,
			label,
			accessToken: credential.accessToken,
			...(credential.accountId === undefined ? {} : { accountId: credential.accountId }),
		})
	} catch (error) {
		const withdrawn = error instanceof CredentialWithdrawnError
		return {
			provider: account.provider,
			label,
			kind: 'sign-in',
			asOf: Date.now(),
			unavailable: { reason: withdrawn ? 'expired' : 'failed' },
		}
	}
}

/**
 * Every signed-in subscription. For a bound account the provider's entry is that account's, and the
 * usual sign-in of the same provider is listed apart under a name of its own.
 *
 * Asked about one provider, only the account the conversation runs on is asked for it.
 */
async function probeFor(
	account: LimitsAccount | undefined,
	provider?: string,
	ask: ProbeAsk = {},
): Promise<ProbedAccounts> {
	if (provider !== undefined) {
		if (account?.provider !== provider) return probeAccounts({ ...ask, provider })
		const own = await probeOwn(account)
		return { subscriptions: own ? [own] : [], keys: [] }
	}
	if (!account) return probeAccounts(ask)
	const listedApart = (entry: ProbedAccount): ProbedAccount =>
		entry.provider === account.provider
			? {
					...entry,
					provider: `${entry.provider}:default`,
					label: `${entry.label} · default sign-in`,
				}
			: entry
	// Under the provider's own name the answer is the bound account's, so that is the one left out.
	const skipped = ask.skip?.includes(account.provider) === true
	const [usual, own] = await Promise.all([
		probeAccounts({
			skip: (ask.skip ?? []).filter((id) => id !== account.provider),
			onAccount: (entry) => ask.onAccount?.(listedApart(entry)),
		}),
		skipped
			? undefined
			: probeOwn(account).then((read) => {
					if (read) ask.onAccount?.(read)
					return read
				}),
	])
	return {
		subscriptions: [...usual.subscriptions.map(listedApart), ...(own ? [own] : [])],
		keys: usual.keys.filter((key) => key.provider !== account.provider),
	}
}

export function createTerminalLimits(
	options: {
		/** The open conversation's account; undefined for the usual sign-in. Read at every use. */
		readonly account?: () => LimitsAccount | undefined
		/** A question a status line started has been answered. */
		readonly onRead?: () => void
		readonly feed?: (account: LimitsAccount | undefined) => Pick<LimitsFeed, 'refresh' | 'peek'>
		/** The providers built in this process, asked what their last replies carried. */
		readonly sources?: typeof limitsSources
	} = {},
): TerminalLimits {
	const makeFeed =
		options.feed ??
		((account: LimitsAccount | undefined) =>
			createLimitsFeed({
				sources: limitsSources,
				probe: (provider, ask) => probeFor(account, provider, ask),
				notify: () => {},
				now: () => Date.now(),
			}))
	interface Held {
		readonly key: string
		readonly feed: Pick<LimitsFeed, 'refresh' | 'peek'>
		/** The last answer, and when a question was last put, per provider; `''` is all of them. */
		readonly asked: Map<string, { readonly at: number; readonly view: LimitsNotification }>
		readonly askedAt: Map<string, number>
	}
	let held: Held | undefined
	/** The readings of the account in use; another account starts with none. */
	const current = (): Held => {
		const bound = options.account?.()
		const account = bound && !isDefaultAccountId(bound.id) ? bound : undefined
		// The usual sign-in has no id of its own, and can be another account than a minute ago.
		const key = `${account?.id ?? ''} ${limitsSignInKey()}`
		if (held?.key !== key)
			held = {
				key,
				feed: makeFeed(account),
				asked: new Map(),
				askedAt: new Map(),
			}
		return held
	}
	const find = (view: LimitsNotification, providerId: string) =>
		view.providers.find((entry) => entry.provider === providerId)
	const refresh = async (
		of: Held = current(),
		providerId?: string,
	): Promise<LimitsNotification> => {
		of.askedAt.set(providerId ?? '', Date.now())
		const view = await of.feed.refresh({
			force: true,
			...(providerId ? { provider: providerId } : {}),
		})
		of.asked.set(providerId ?? '', { at: Date.now(), view })
		return view
	}
	const signedIn = (providerId: string | undefined): boolean =>
		limitsSources().some((source) => source.id === providerId && source.kind === 'sign-in')
	/** The highest threshold last said for each window of each account, until that window resets. */
	const said = new Map<string, { readonly resetsAt?: number; readonly threshold: number }>()
	const warnings = async (): Promise<readonly string[]> => {
		const lines: string[] = []
		for (const source of (options.sources ?? limitsSources)()) {
			// Only readings that ride on the replies themselves: nothing is asked for this.
			if (!PASSIVE_PROVIDERS.has(source.id)) continue
			let newest: ProviderLimits | undefined
			for (const provider of source.providers) {
				const seen = await provider.readLimits?.().catch(() => undefined)
				if (seen && (!newest || seen.asOf > newest.asOf)) newest = seen
			}
			const now = Date.now()
			for (const window of newest?.windows ?? []) {
				const { label, resetsAt } = window
				const id = `${source.id} ${source.account ?? ''} ${label}`
				const before = said.get(id)
				if (!window.warning) {
					// With no reset moment to go by, a reading without the warning is the new window.
					if (before && before.resetsAt === undefined) said.delete(id)
					continue
				}
				if (resetsAt !== undefined && resetsAt <= now) continue
				const sameWindow =
					before !== undefined &&
					(before.resetsAt === undefined ||
						(before.resetsAt > now && (resetsAt === undefined || resetsAt === before.resetsAt)))
				const threshold = window.surpassedThreshold ?? 0
				const until = resetsAt ?? (sameWindow ? before.resetsAt : undefined)
				const known = until === undefined ? {} : { resetsAt: until }
				if (sameWindow && threshold <= before.threshold) {
					// A reset moment learned late is kept: it is what ends this window.
					said.set(id, { ...known, threshold: before.threshold })
					continue
				}
				said.set(id, { ...known, threshold })
				lines.push(
					`Close to a usage limit: ${label}, ${windowWords(window, now)}. /usage shows every limit.`,
				)
			}
		}
		return lines
	}
	return {
		warnings,
		owner: () => current().key,
		refresh: (providerId) => refresh(current(), providerId),
		peek: () => current().feed.peek(),
		recent(providerId) {
			const { asked } = current()
			const [newest] = [asked.get(providerId), asked.get('')]
				.filter((entry) => entry !== undefined)
				.sort((a, b) => b.at - a.at)
			return newest && Date.now() - newest.at < FRESH_MS ? find(newest.view, providerId) : undefined
		},
		signedIn,
		async forStatusLine(providerId, replied) {
			const of = current()
			const known = find(await of.feed.peek(), providerId)
			if (
				replied &&
				(!known?.windows || Date.now() - (known.asOf ?? 0) >= STATUS_LINE_ASK_MS) &&
				signedIn(providerId) &&
				Date.now() -
					Math.max(
						of.askedAt.get(providerId) ?? Number.NEGATIVE_INFINITY,
						of.askedAt.get('') ?? Number.NEGATIVE_INFINITY,
					) >=
					STATUS_LINE_ASK_MS
			) {
				// The line is drawn now with what is known, and again when the answer is in.
				void refresh(of, providerId).then(
					() => options.onRead?.(),
					() => {},
				)
			}
			return known
		},
	}
}

/** The two windows every subscription has, under each name a reading gives them. */
const SESSION_WINDOW = new Set(['Current session', '5-hour limit'])
const WEEK_WINDOW = new Set(['Current week (all models)', 'Weekly · all models'])

const UNREAD: Readonly<Record<UsageUnavailableReason, string>> = {
	expired: 'The sign-in has expired. /login signs in again.',
	offline: 'The provider could not be reached. Try /usage again.',
	unsupported: 'This account reports no usage limits.',
	failed: 'The usage could not be read. Try /usage again.',
}

const NO_LIMITS =
	'No subscription sign-in here reports usage limits. /login adds a Claude or ChatGPT one; /cost shows tokens and spend.'

/** `3:45 PM` today, `Mon, Dec 28, 9:00 AM` on another day, in the person's clock and zone. */
export function moment(at: number, now: number): string {
	const timeZone = configuredTimeZone(promptSettings())
	const day = (value: number) =>
		new Date(value).toLocaleDateString('en-US', {
			weekday: 'short',
			month: 'short',
			day: 'numeric',
			...(timeZone ? { timeZone } : {}),
		})
	const clock = doneClock(new Date(at))
	return day(at) === day(now) ? clock : `${day(at)}, ${clock}`
}

/** A weekly window that counts one model only, as the usage reading labels it. */
const ONE_MODEL_WINDOW = /^Current week \((?!all models\))/

/**
 * When every window that is full has reset; `undefined` when the reading does not say. A window
 * for one model, which may not be this reply's, counts only when no shared one is full.
 */
export function spentResetAt(
	entry: LimitsProviderNotice | undefined,
	now: number,
): number | undefined {
	const full = (entry?.windows ?? []).filter(
		(window) => window.rejected || window.usedFraction >= 1,
	)
	const shared = full.filter((window) => !ONE_MODEL_WINDOW.test(window.label))
	const times = (shared.length > 0 ? shared : full)
		.map((window) => window.resetsAt)
		.filter((at): at is number => at !== undefined && at > now)
	return times.length > 0 ? Math.max(...times) : undefined
}

/** `35% used · resets 5:00 PM (in 2h 10m)`. A window that has reset since it was read says so. */
function windowWords(window: LimitsWindowNotice, now: number): string {
	const resetsAt = window.resetsAt
	if (resetsAt !== undefined && resetsAt <= now)
		return `reset ${moment(resetsAt, now)}; the new use is not read yet`
	const percent = Math.round(window.usedFraction * 100)
	const used = window.rejected ? `${percent}% used, limit reached` : `${percent}% used`
	return resetsAt === undefined
		? used
		: `${used} · resets ${moment(resetsAt, now)} (in ${timeLeft(new Date(resetsAt).toISOString(), now)})`
}

/** The date of a reading that is not from just now, such as one kept while offline. */
function readWhen(entry: LimitsProviderNotice, now: number): string | undefined {
	return entry.asOf !== undefined && (entry.unavailable || now - entry.asOf > 2 * FRESH_MS)
		? `Read ${moment(entry.asOf, now)}.`
		: undefined
}

function providerLines(entry: LimitsProviderNotice, now: number): string[] {
	const windows = entry.windows ?? []
	const width = Math.max(0, ...windows.map((window) => window.label.length))
	const lines = windows.map(
		(window) => `  ${window.label.padEnd(width)}  ${windowWords(window, now)}`,
	)
	const credit = entry.credit
	if (credit?.remaining !== undefined)
		lines.push(`  Remaining: ${credit.remaining} ${credit.currency}`)
	else if (credit?.used !== undefined)
		lines.push(
			`  Used: ${credit.used}${credit.limit === undefined ? '' : ` of ${credit.limit}`} ${credit.currency}`,
		)
	if (lines.length === 0) {
		if (entry.unavailable) lines.push(`  ${UNREAD[entry.unavailable.reason]}`)
		else if (entry.kind === 'sign-in') lines.push('  No usage limits are reported yet.')
		else if (entry.kind === 'key')
			lines.push('  No usage limits are reported for an API key. /cost shows the spend.')
		else lines.push('  Runs on this computer; there is no usage limit.')
	}
	if (windows.length > 0) {
		// Numbers kept from before a failed read say both: why, and how old they are.
		if (entry.unavailable) lines.push(`  ${UNREAD[entry.unavailable.reason]}`)
		const when = readWhen(entry, now)
		if (when) lines.push(`  ${when}`)
	}
	return lines
}

/** What `/usage` prints: every provider in use or signed in, this conversation's first. */
export function usageReport(
	view: LimitsNotification,
	providerId: string | undefined,
	now: number = Date.now(),
): string {
	const entries = [...view.providers].sort(
		(a, b) => Number(b.provider === providerId) - Number(a.provider === providerId),
	)
	if (entries.length === 0) return NO_LIMITS
	return [
		'Usage limits',
		...entries.flatMap((entry) => [
			'',
			[
				entry.label,
				...(entry.plan ? [`${entry.plan} plan`] : []),
				...(entry.provider === providerId ? ['this conversation'] : []),
			].join(' · '),
			...providerLines(entry, now),
		]),
	].join('\n')
}

/** The rows `/status` adds for the conversation's subscription. */
export function usageRows(
	entry: LimitsProviderNotice,
	now: number = Date.now(),
): [string, string][] {
	const rows = (entry.windows ?? []).map((window): [string, string] => {
		if (SESSION_WINDOW.has(window.label)) return ['5-hour limit', windowWords(window, now)]
		if (WEEK_WINDOW.has(window.label)) return ['Weekly limit', windowWords(window, now)]
		return ['Limit', `${window.label}: ${windowWords(window, now)}`]
	})
	if (rows.length > 0 && entry.unavailable) {
		const when = readWhen(entry, now)
		rows.push(['Limits', `${UNREAD[entry.unavailable.reason]}${when ? ` ${when}` : ''}`])
	}
	if (rows.length > 0) return rows
	return [
		[
			'Limits',
			entry.unavailable ? UNREAD[entry.unavailable.reason] : 'No usage limits are reported yet.',
		],
	]
}

/** The `rate_limits` of a status line: only windows that were read and have not reset since. */
export function statusLineRateLimits(
	entry: LimitsProviderNotice | undefined,
	now: number = Date.now(),
): { five_hour?: StatusLineWindow; seven_day?: StatusLineWindow } | undefined {
	const of = (names: ReadonlySet<string>): StatusLineWindow | undefined => {
		const window = entry?.windows?.find((candidate) => names.has(candidate.label))
		if (!window || (window.resetsAt !== undefined && window.resetsAt <= now)) return undefined
		return {
			used_percentage: Math.round(window.usedFraction * 100),
			...(window.resetsAt === undefined ? {} : { resets_at: Math.round(window.resetsAt / 1000) }),
		}
	}
	const five = of(SESSION_WINDOW)
	const seven = of(WEEK_WINDOW)
	return five || seven
		? { ...(five ? { five_hour: five } : {}), ...(seven ? { seven_day: seven } : {}) }
		: undefined
}

export interface StatusLineWindow {
	readonly used_percentage: number
	readonly resets_at?: number
}
