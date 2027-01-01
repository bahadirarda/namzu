/**
 * Fast mode in the terminal: the `/fast` and `/ultrafast` toggles and the `--fast` launch flag.
 *
 * Off by default. `/fast` and `--fast` choose how this conversation runs and are
 * never saved; the `fast` setting is the saved way to start with it on.
 * Fast mode bills at a multiple of the standard rate (or uses more of a
 * subscription's allowance), so nothing here turns it
 * on by itself, and a model change that cannot keep it turns it off, loudly.
 */

import { thirdPartyHost } from '../integrations/providers/anthropic-endpoint.js'

/** `fast` is the premium tier; `ultrafast` is the one above it, offered through the Codex subscription only. */
export type FastTier = 'fast' | 'ultrafast'

/** Who serves the tier, and so what using it costs. */
export type FastProvider = 'anthropic' | 'openai' | 'codex'

export interface FastRate {
	/** `billing`: a multiple of the per-token rate. `plan`: the plan allowance drains faster. */
	readonly kind: 'billing' | 'plan'
	/** Stated by a source for this model; absent when none is, and then no number is shown. */
	readonly multiplier?: number
}

export type FastModeVerdict =
	| {
			readonly ok: true
			readonly provider: FastProvider
			readonly tier: FastTier
			readonly rate: FastRate
	  }
	| {
			readonly ok: false
			readonly reason: string
			/** No model list has said either way yet: asking again may answer differently. */
			readonly unknown?: true
	  }

export interface FastModeOptions {
	/** The tier asked for; `fast` when absent. */
	readonly tier?: FastTier
	/** Epoch ms; a parameter so a removal date can be tested without waiting for it. */
	readonly now?: number
	/**
	 * The host requests go to when it is not the vendor's own. Absent reads the
	 * environment for the provider; `null` says there is none.
	 */
	readonly otherHost?: string | null
	/**
	 * The tiers a model list states for the model: the Codex subscription's own, or, with an API key,
	 * the vendor's catalogue for a model newer than this build. Absent until it has said.
	 */
	readonly advertised?: readonly FastTier[]
}

/** The host the base URL variable names, only when it is not the vendor's own. */
export function openAIThirdPartyHost(env: NodeJS.ProcessEnv = process.env): string | undefined {
	const raw = env.OPENAI_BASE_URL?.trim()
	if (!raw) return undefined
	try {
		const host = new URL(raw).hostname
		return host === 'api.openai.com' ? undefined : host
	} catch {
		return undefined
	}
}

/**
 * Whether fast mode can run on this provider, endpoint and model right now,
 * and at what rate. The endpoint matters: the same provider id also covers a
 * compatible or custom base URL, where the driver refuses `speed`. The model
 * rules live in the provider packages (one table each, shared with the request
 * path), imported only when asked, so the check costs nothing at startup.
 */
export async function fastModeVerdict(
	providerId: string | undefined,
	model: string | null | undefined,
	options: FastModeOptions = {},
): Promise<FastModeVerdict> {
	const tier = options.tier ?? 'fast'
	const now = options.now ?? Date.now()
	const refuse = (reason: string, unknown?: true): FastModeVerdict => ({
		ok: false,
		reason,
		...(unknown ? { unknown } : {}),
	})
	if (providerId !== 'anthropic' && providerId !== 'openai' && providerId !== 'codex') {
		return refuse(
			'Fast mode is available on Anthropic and OpenAI models only. Pick one with /model.',
		)
	}
	if (providerId === 'anthropic') {
		const otherHost =
			options.otherHost === undefined ? (thirdPartyHost() ?? null) : options.otherHost
		if (otherHost !== null) {
			return refuse(
				`Fast mode is offered on the vendor's own endpoint only, and requests here go to ${otherHost}.`,
			)
		}
		if (!model) return refuse('Fast mode needs a model; pick one with /model.')
		if (tier === 'ultrafast') {
			return refuse('Ultrafast is not offered on Anthropic models. /fast turns on fast mode.')
		}
		const { resolveFastModeVerdict } = await import('@namzu/anthropic')
		const verdict = resolveFastModeVerdict(model, now)
		return verdict.ok
			? { ok: true, provider: 'anthropic', tier: 'fast', rate: { kind: 'billing', multiplier: 2 } }
			: refuse(verdict.reason)
	}
	if (!model) return refuse('Fast mode needs a model; pick one with /model.')
	const otherHost =
		providerId === 'openai'
			? options.otherHost === undefined
				? (openAIThirdPartyHost() ?? null)
				: options.otherHost
			: null
	const { resolveFastModeVerdict } = await import('@namzu/openai')
	const verdict = resolveFastModeVerdict({
		route: providerId === 'openai' ? 'api' : 'subscription',
		model,
		tier,
		firstPartyEndpoint: otherHost === null,
		...(otherHost !== null ? { host: otherHost } : {}),
		...(options.advertised !== undefined ? { advertised: options.advertised } : {}),
	})
	return verdict.ok
		? { ok: true, provider: providerId, tier: verdict.tier, rate: verdict.rate }
		: refuse(verdict.reason, verdict.unknown)
}

/** Why fast mode cannot run here, or `undefined` when it can. */
export async function fastModeBlocker(
	providerId: string | undefined,
	model: string | null | undefined,
	options: FastModeOptions = {},
): Promise<string | undefined> {
	const verdict = await fastModeVerdict(providerId, model, options)
	return verdict.ok ? undefined : verdict.reason
}

/**
 * The tier `/fast` or `/ultrafast` leaves on, given the one on now; `undefined`
 * is off. Each command toggles its own tier: it turns it on, or off when it is
 * the one already on, so `/fast` on ultrafast switches to fast.
 */
export function requestedFastTier(
	current: FastTier | undefined,
	tier: FastTier,
): FastTier | undefined {
	return current === tier ? undefined : tier
}

/** 2 reads `twice`; anything else reads `<n> times`. */
export function rateWords(multiplier: number): string {
	return multiplier === 2 ? 'twice' : `${multiplier} times`
}

/** What turning the mode on costs, in plain words; a number only where a source states one. */
export function fastOnMessage(verdict?: Extract<FastModeVerdict, { ok: true }>): string {
	if (verdict === undefined) return 'Fast mode on · billed at twice the standard rate'
	const label = verdict.tier === 'ultrafast' ? 'Ultrafast' : 'Fast mode'
	return `${label} on · ${fastCost(verdict)}`
}

function fastCost({ tier, rate }: Extract<FastModeVerdict, { ok: true }>): string {
	if (rate.kind === 'billing')
		return rate.multiplier !== undefined
			? `billed at ${rateWords(rate.multiplier)} the standard rate`
			: 'billed above the standard rate'
	if (rate.multiplier !== undefined) return `using your plan allowance ${rate.multiplier}x as fast`
	return tier === 'ultrafast'
		? 'using much more of your plan allowance'
		: 'using more of your plan allowance'
}

export async function describeSpeedTiers(
	provider: string,
	model: string,
	advertised?: readonly FastTier[],
	otherHost?: string | null,
): Promise<readonly { tier: FastTier; cost: string }[]> {
	const tiers: readonly FastTier[] = ['fast', 'ultrafast']
	const verdicts = await Promise.all(
		tiers.map((tier) =>
			fastModeVerdict(provider, model, {
				tier,
				advertised,
				...(otherHost !== undefined ? { otherHost } : {}),
			}),
		),
	)
	return verdicts.flatMap((verdict) => {
		if (!verdict.ok) return []
		const cost = fastCost(verdict)
		return [{ tier: verdict.tier, cost: `${cost.charAt(0).toUpperCase()}${cost.slice(1)}.` }]
	})
}

/** The tier that was on has ended. */
export function fastOffMessage(tier: FastTier = 'fast'): string {
	return tier === 'ultrafast' ? 'Ultrafast off' : 'Fast mode off'
}

/**
 * The speed of the running reply's next request, for a reply that began at
 * `began` while `now` is chosen: `null` is standard, `undefined` leaves it as
 * it began. Going down counts at once, because it costs less. A reply never
 * goes above the tier it began at; that counts from the next one.
 */
export function runningReplySpeed(
	began: FastTier | undefined,
	now: FastTier | undefined,
): FastTier | null | undefined {
	if (began === undefined || now === began) return undefined
	if (now === undefined) return null
	return began === 'ultrafast' ? now : undefined
}

/** When a change of speed made beside a running reply counts; empty when it changes nothing there. */
export function fastTiming(
	began: FastTier | undefined,
	was: FastTier | undefined,
	now: FastTier | undefined,
): string {
	const speedOf = (chosen: FastTier | undefined): FastTier | undefined => {
		const live = runningReplySpeed(began, chosen)
		return live === undefined ? began : (live ?? undefined)
	}
	const here = speedOf(now)
	const changed = here !== speedOf(was)
	if (here === now) return changed ? " It applies from this reply's next request." : ''
	return changed
		? ' It applies from the next reply; this one goes on in fast mode.'
		: ' It applies from the next reply.'
}

/** `--fast` named a model that cannot take it; the launch continues at standard speed. */
export function fastLaunchRefusal(reason: string, source: 'flag' | 'saved' = 'flag'): string {
	const what = source === 'saved' ? 'The saved fast mode setting' : '--fast'
	return `${what} was not applied: ${reason} Continuing at standard speed.`
}

/** The model changed under fast mode and the new one cannot take it. */
export function fastDroppedMessage(reason: string): string {
	return `Fast mode turned off: ${reason}`
}

/** What the fast-mode check needs from a session besides the model. */
export interface FastSessionView {
	readonly providerId?: string
	readonly modelSummary: string | null
	readonly speedTiersFor?: (model: string) => readonly FastTier[] | undefined
	/**
	 * For a session on a named account: the host it sends to when that is not the vendor's own,
	 * `null` when it is. Absent for the usual sign-in.
	 */
	readonly otherHost?: string | null
	readonly reasoningSettled?: Promise<unknown>
	/** Ask the model lists about `model` again; resolves once they have answered or failed. */
	readonly readModelFacts?: (model: string) => Promise<void>
}

/**
 * The tiers a model list states for the session's model. The list may still be on its way when the
 * session opens, so a first miss waits for it once, and asks again when that brought nothing: a
 * list that failed earlier must not leave the answer at "not loaded" for the whole conversation.
 */
export async function fastModeOptionsFor(
	session: FastSessionView,
	tier: FastTier,
): Promise<{
	readonly tier: FastTier
	readonly advertised?: readonly FastTier[]
	readonly otherHost?: string | null
}> {
	const model = session.modelSummary
	const { providerId } = session
	const host = sessionHost(session)
	if ((providerId !== 'codex' && providerId !== 'openai') || !model || !session.speedTiersFor) {
		return { tier, ...host }
	}
	let advertised = session.speedTiersFor(model)
	if (advertised === undefined) {
		// The built-in table decides for a model this build knows: only an unknown answer is waited for.
		const verdict = await fastModeVerdict(providerId, model, { tier, ...host })
		if (!verdict.ok && verdict.unknown) {
			await session.reasoningSettled
			advertised = session.speedTiersFor(model)
			if (advertised === undefined) {
				await session.readModelFacts?.(model)
				advertised = session.speedTiersFor(model)
			}
		}
	}
	return { tier, ...host, ...(advertised !== undefined ? { advertised } : {}) }
}

/** The host a session on a named account sends to; the environment answers for any other. */
function sessionHost(session: FastSessionView): { readonly otherHost?: string | null } {
	return session.otherHost === undefined ? {} : { otherHost: session.otherHost }
}

/**
 * What the command menu offers for the session's model, and why a missing tier is not. A tier no
 * list has spoken about yet is left out of both: the typed command then runs, asks the list and
 * says what it answered.
 */
export async function speedViewFor(session: FastSessionView): Promise<{
	readonly tiers: readonly FastTier[]
	readonly reasons: Partial<Record<FastTier, string>>
	/** A list has not spoken yet, so asking it again may change the answer. */
	readonly unknown: boolean
}> {
	const model = session.modelSummary
	const advertised = model ? session.speedTiersFor?.(model) : undefined
	const tiers: FastTier[] = []
	const reasons: Partial<Record<FastTier, string>> = {}
	let unknown = false
	for (const tier of ['fast', 'ultrafast'] as const) {
		const verdict = await fastModeVerdict(session.providerId, model, {
			tier,
			...sessionHost(session),
			...(advertised !== undefined ? { advertised } : {}),
		})
		if (verdict.ok) tiers.push(tier)
		else if (verdict.unknown) unknown = true
		else reasons[tier] = verdict.reason
	}
	return { tiers, reasons, unknown }
}

/**
 * Applies a launch request for fast mode (`--fast`, or the saved setting) to
 * the opened session: the tier to start in, if any, and the one line to say.
 * A request the model cannot take starts at standard speed and says why.
 */
export async function launchFastOutcome(
	session: FastSessionView,
	source: 'flag' | 'saved',
	tier: FastTier = 'fast',
): Promise<{ readonly tier: FastTier | undefined; readonly message: string }> {
	const verdict = await fastModeVerdict(
		session.providerId,
		session.modelSummary,
		await fastModeOptionsFor(session, tier),
	)
	return verdict.ok
		? { tier: verdict.tier, message: fastOnMessage(verdict) }
		: { tier: undefined, message: fastLaunchRefusal(verdict.reason, source) }
}

/**
 * After a model change with `current` on: the line saying it ended, or
 * `undefined` when the new model offers the tier and the mode stays.
 */
export async function fastAfterModelChange(
	session: FastSessionView,
	current: FastTier,
): Promise<string | undefined> {
	const verdict = await fastModeVerdict(
		session.providerId,
		session.modelSummary,
		await fastModeOptionsFor(session, current),
	)
	return verdict.ok ? undefined : fastDroppedMessage(verdict.reason)
}
