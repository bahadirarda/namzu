import type { ProviderLimits } from '@namzu/sdk'
import type { LimitsKind, LimitsSource } from '../integrations/limits/sources.js'
import type {
	ProbeAsk,
	ProbedAccount,
	ProbedAccounts,
	UsageUnavailableReason,
} from '../integrations/limits/usage-probe.js'

/**
 * The desktop's view of what each provider in use says about the account behind it: usage windows,
 * credit, or an estimate of spend. A host-level notification, not a session one, and a request that
 * reads it again. Account data: it is held in memory, never logged with its values, never stored
 * and never put into a prompt. A field that is absent means "not reported", never zero.
 *
 * The desktop half is `packages/desktop/src/shared/limits-protocol.ts`.
 */
export const LIMITS_NOTIFICATION = 'namzu/limits'
export const LIMITS_REFRESH_METHOD = 'namzu/limits/refresh'

/** A Refresh the person asked for is answered from the last reading when it is younger than this. */
const FORCE_FLOOR_MS = 5_000

/** A provider that has to be asked is asked at most this often. */
export const LIMITS_MIN_REFRESH_MS = 60_000

/** Providers whose limits ride on responses already made: reading them costs no request. */
export const PASSIVE_PROVIDERS: ReadonlySet<string> = new Set(['anthropic'])

export interface LimitsWindowNotice {
	readonly label: string
	/** 0 to 1, as the vendor gave it. */
	readonly usedFraction: number
	/** Milliseconds since the epoch. */
	readonly resetsAt?: number
	readonly rejected?: boolean
}

export interface LimitsProviderNotice {
	readonly provider: string
	readonly label: string
	readonly kind: LimitsKind
	readonly plan?: string
	readonly windows?: readonly LimitsWindowNotice[]
	readonly credit?: {
		readonly currency: string
		readonly used?: number
		readonly limit?: number
		readonly remaining?: number
	}
	/** An estimate at list prices from the local record, for a key the vendor reports nothing about. */
	readonly spend?: { readonly usd: number; readonly days: number; readonly partial: boolean }
	readonly asOf?: number
	/** The account's usage could not be read; the reason is one word the page turns into a sentence. */
	readonly unavailable?: { readonly reason: UsageUnavailableReason }
}

export interface LimitsNotification {
	readonly providers: readonly LimitsProviderNotice[]
}

export interface LimitsFeedSource extends LimitsSource {
	readonly providers: readonly {
		readLimits?: (signal?: AbortSignal) => Promise<ProviderLimits | undefined>
	}[]
}

export interface LimitsFeedOptions {
	readonly sources: () => readonly LimitsFeedSource[]
	/** Estimated spend at list prices over the last `days`, for a provider id; undefined when unknown. */
	readonly spend?: (
		provider: string,
	) => Promise<{ usd: number; days: number; partial: boolean } | undefined>
	readonly notify: (method: string, params: Record<string, unknown>) => void
	/** Milliseconds on a clock; injected so tests never wait. */
	readonly now: () => number
	readonly minRefreshMs?: number
	/** Provider ids whose limits cost no request to read; defaults to {@link PASSIVE_PROVIDERS}. */
	readonly passive?: ReadonlySet<string>
	/**
	 * Asks each signed-in subscription for its current usage, or only the one `provider` names;
	 * absent where the host does not ask.
	 */
	readonly probe?: (provider?: string, ask?: ProbeAsk) => Promise<ProbedAccounts>
}

export interface LimitsFeed {
	/**
	 * Reads again and returns what is known. Subscriptions are asked at most once a minute, so opening
	 * the page again is instant; `force` (the Refresh button) asks again after a few seconds. With
	 * `provider`, that one alone is read and asked: for a view of one conversation.
	 */
	refresh(options?: {
		readonly force?: boolean
		readonly provider?: string
	}): Promise<LimitsNotification>
	/** After a turn: the readings that cost no request are re-read, and said if they changed. */
	noteTurnEnd(): Promise<void>
	/** What is known now, asking nobody: only the readings that cost no request are re-read. */
	peek(): Promise<LimitsNotification>
}

const finite = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value)

/** What of a vendor reading is allowed on the wire: known fields only, fractions clamped. */
export function noticeFromLimits(limits: ProviderLimits): Partial<LimitsProviderNotice> {
	const windows = (limits.windows ?? []).flatMap((window): LimitsWindowNotice[] =>
		window && typeof window.label === 'string' && finite(window.usedFraction)
			? [
					{
						label: window.label.slice(0, 80),
						usedFraction: Math.min(1, Math.max(0, window.usedFraction)),
						...(finite(window.resetsAt) ? { resetsAt: window.resetsAt } : {}),
						...(window.rejected === true ? { rejected: true } : {}),
					},
				]
			: [],
	)
	const credit = limits.credit
	const checkedCredit =
		credit && typeof credit.currency === 'string' && credit.currency !== ''
			? {
					currency: credit.currency.slice(0, 16),
					...(finite(credit.used) ? { used: credit.used } : {}),
					...(finite(credit.limit) ? { limit: credit.limit } : {}),
					...(finite(credit.remaining) ? { remaining: credit.remaining } : {}),
				}
			: undefined
	return {
		...(windows.length > 0 ? { windows } : {}),
		...(checkedCredit ? { credit: checkedCredit } : {}),
		...(typeof limits.plan === 'string' && limits.plan !== ''
			? { plan: limits.plan.slice(0, 40) }
			: {}),
		...(finite(limits.asOf) ? { asOf: limits.asOf } : {}),
	}
}

export function createLimitsFeed(options: LimitsFeedOptions): LimitsFeed {
	const minimum = options.minRefreshMs ?? LIMITS_MIN_REFRESH_MS
	const PASSIVE = options.passive ?? PASSIVE_PROVIDERS
	/** The last reading per provider id, and when a request for it was last made. */
	const readings = new Map<string, { notice: Partial<LimitsProviderNotice>; askedAt: number }>()
	let lastSent = ''

	const readOne = async (source: LimitsFeedSource, force: boolean): Promise<void> => {
		const passive = PASSIVE.has(source.id)
		const known = readings.get(source.id)
		if (!passive && known && !force && options.now() - known.askedAt < minimum) return
		let newest: ProviderLimits | undefined
		for (const provider of source.providers) {
			if (!provider.readLimits) continue
			try {
				const seen = await provider.readLimits()
				if (seen && (!newest || seen.asOf > newest.asOf)) newest = seen
			} catch {
				/* A failed read keeps the last one; the feed is a convenience. */
			}
		}
		// A request is counted even when it learned nothing, so a refusing vendor is not asked every second.
		readings.set(source.id, {
			notice: newest ? noticeFromLimits(newest) : (known?.notice ?? {}),
			askedAt: passive ? (known?.askedAt ?? 0) : options.now(),
		})
	}

	/** An answer as it is held: numbers kept through a failed ask also say when that ask was. */
	type Held = ProbedAccount & { readonly failedAt?: number }
	/** The last answers from asking the subscriptions. */
	let probed: (ProbedAccounts & { subscriptions: readonly Held[] }) | undefined
	/** When each subscription was last answered for; `''` is a question about all of them. */
	const probedAt = new Map<string, number>()
	/** The questions on their way, under the same names, so none is put twice. */
	const flights = new Map<string, Promise<void>>()
	/** Who waits for one subscription's answer out of a question about all of them. */
	const arrivals = new Map<string, Set<() => void>>()

	// An ask that could not reach the vendor keeps the account's last good reading, dated by its
	// own asOf, and says why it is not a newer one.
	const take = (account: ProbedAccount): void => {
		const before = probed?.subscriptions ?? []
		const reason = account.unavailable?.reason
		const old = before.find((item) => item.provider === account.provider)
		const held: Held =
			(reason === 'offline' || reason === 'failed') && old?.windows && old.windows.length > 0
				? { ...old, unavailable: { reason }, failedAt: account.asOf }
				: account
		probed = {
			subscriptions: old ? before.map((item) => (item === old ? held : item)) : [...before, held],
			keys: probed?.keys ?? [],
		}
		probedAt.set(account.provider, options.now())
		for (const arrived of arrivals.get(account.provider) ?? []) arrived()
	}

	const ask = async (provider: string, skip: readonly string[]): Promise<void> => {
		try {
			const result = await options.probe?.(provider || undefined, {
				onAccount: take,
				...(skip.length > 0 ? { skip } : {}),
			})
			if (!result) return
			for (const account of result.subscriptions) take(account)
			const named = result.subscriptions.map((account) => account.provider)
			const answered = new Set(named)
			// Listed in the order the answer names them, not the order they arrived in.
			const place = (item: Held): number =>
				answered.has(item.provider) ? named.indexOf(item.provider) : named.length
			// An answer about one says nothing about the others; one about all of them names every
			// sign-in it asked, so another it does not name is gone.
			const kept = (probed?.subscriptions ?? []).filter(
				(item) =>
					answered.has(item.provider) ||
					(provider ? item.provider !== provider : skip.includes(item.provider)),
			)
			probed = {
				subscriptions: provider ? kept : kept.sort((a, b) => place(a) - place(b)),
				keys: [
					...(provider ? (probed?.keys ?? []).filter((key) => key.provider !== provider) : []),
					...result.keys,
				],
			}
			probedAt.set(provider, options.now())
		} catch {
			/* A failed ask keeps the last answer; the page says nothing worse than before. */
		}
	}

	/** Waits for one subscription's answer, or for the whole question to end without it. */
	const arrivalOf = async (provider: string, whole: Promise<void>): Promise<void> => {
		const waiting = arrivals.get(provider) ?? new Set()
		arrivals.set(provider, waiting)
		let arrived = () => {}
		const one = new Promise<void>((resolve) => {
			arrived = resolve
			waiting.add(arrived)
		})
		await Promise.race([one, whole])
		waiting.delete(arrived)
	}

	const readProbe = async (force: boolean, provider = ''): Promise<void> => {
		if (!options.probe) return
		const floor = force ? FORCE_FLOOR_MS : minimum
		const fresh = (name: string): boolean =>
			options.now() -
				Math.max(
					probedAt.get('') ?? Number.NEGATIVE_INFINITY,
					probedAt.get(name) ?? Number.NEGATIVE_INFINITY,
				) <
			floor
		const running = flights.get(provider)
		if (running) return running
		if (fresh(provider)) return
		const all = flights.get('')
		if (provider && all) {
			await arrivalOf(provider, all)
			if (fresh(provider)) return
		}
		// A question about all of them leaves out the ones already answered or being asked.
		const others = provider ? [] : [...flights]
		const skip = provider
			? []
			: [
					...others.map(([name]) => name),
					...(probed?.subscriptions ?? []).map((item) => item.provider).filter(fresh),
				]
		const done = ask(provider, skip).finally(() => flights.delete(provider))
		flights.set(provider, done)
		await Promise.all([done, ...others.map(([, other]) => other)])
	}

	const build = async (): Promise<LimitsNotification> => {
		const entries: { source: LimitsSource; notice: Partial<LimitsProviderNotice> }[] = options
			.sources()
			.map((source) => ({ source, notice: { ...(readings.get(source.id)?.notice ?? {}) } }))
		for (const account of probed?.subscriptions ?? []) {
			let entry = entries.find((item) => item.source.id === account.provider)
			if (!entry) {
				entry = {
					source: { id: account.provider, label: account.label, kind: account.kind },
					notice: {},
				}
				entries.push(entry)
			}
			const newer =
				(entry.notice.windows?.length ?? 0) > 0 && (entry.notice.asOf ?? 0) > account.asOf
			// A reply that came after the question says more than the answer to it.
			if (newer) {
				// A later ask that failed is still said, until a reading newer than it arrives.
				const { failedAt, unavailable } = account
				if (failedAt !== undefined && unavailable && (entry.notice.asOf ?? 0) <= failedAt)
					entry.notice = { ...entry.notice, unavailable }
				continue
			}
			// What the vendor says now replaces what the earlier replies carried.
			const { unavailable: _cleared, ...kept } = entry.notice
			const windows = account.windows?.length ? account.windows : undefined
			const failed =
				account.unavailable?.reason === 'unsupported' && kept.windows
					? undefined
					: account.unavailable
			entry.notice = {
				...kept,
				...(windows
					? { windows: windows.map((window) => ({ ...window })), asOf: account.asOf }
					: {}),
				...(account.plan ? { plan: account.plan } : {}),
				...(failed ? { unavailable: failed } : {}),
			}
		}
		for (const account of probed?.keys ?? []) {
			if (entries.some((item) => item.source.id === account.provider)) continue
			entries.push({
				source: { id: account.provider, label: account.label, kind: 'key' },
				notice: {},
			})
		}
		const providers: LimitsProviderNotice[] = []
		for (const { source, notice } of entries) {
			let spend: LimitsProviderNotice['spend']
			if (source.kind === 'key' && !notice.credit && !notice.windows && options.spend) {
				try {
					spend = await options.spend(source.id)
				} catch {
					spend = undefined
				}
			}
			const { unavailable, ...rest } = notice
			providers.push({
				provider: source.id,
				label: source.label,
				kind: source.kind,
				...rest,
				...(unavailable ? { unavailable } : {}),
				...(spend && spend.usd > 0 ? { spend } : {}),
			})
		}
		return { providers }
	}

	return {
		async peek() {
			const sources = options.sources().filter((source) => PASSIVE.has(source.id))
			await Promise.all(sources.map((source) => readOne(source, false)))
			return build()
		},
		async refresh(request = {}) {
			const sources = options
				.sources()
				.filter((source) => !request.provider || source.id === request.provider)
			await Promise.all([
				...sources.map((source) => readOne(source, false)),
				readProbe(request.force === true, request.provider),
			])
			const view = await build()
			lastSent = JSON.stringify(view)
			return view
		},
		async noteTurnEnd() {
			const sources = options.sources().filter((source) => PASSIVE.has(source.id))
			if (sources.length === 0) return
			await Promise.all(sources.map((source) => readOne(source, false)))
			const view = await build()
			const text = JSON.stringify(view)
			if (text === lastSent) return
			lastSent = text
			try {
				options.notify(LIMITS_NOTIFICATION, { ...view })
			} catch {
				/* A closed stream must not fail the turn. */
			}
		},
	}
}
