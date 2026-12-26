import type {
	LLMProvider,
	ModelInfo,
	ProviderChainMember,
	ReasoningEffort,
	ThinkingConfig,
} from '@namzu/sdk'
import { type EffortListings, resolveProviderReasoning } from './composer-settings.js'
import { REASONING_LEVELS } from './model-reasoning.js'
import { PICKER_LISTING_DEADLINE_MS } from './picker-operation.js'

/**
 * Why a session has no effort menu: its listing is being asked, it did not answer, or the
 * provider does not say. None of these says the model has no levels; that is an empty menu.
 */
export type EffortUnknown = 'loading' | 'unread' | 'unstated'

/** What a session knows about its chain's effort levels, kept current as answers arrive. */
export interface SessionEffort {
	readonly levels: readonly ReasoningEffort[] | undefined
	readonly defaultLevel: ReasoningEffort | undefined
	readonly unknown: EffortUnknown | undefined
	/** Chain positions of the fallbacks the menu does not count. */
	readonly uncounted: readonly number[]
	/** What the first answer could not establish; absent while a deferred listing is pending. */
	readonly notice: string | undefined
	/** Present when the listing was left to follow; resolves once it has been asked. */
	readonly settled?: Promise<{ readonly notice?: string }>
	/** A listing did not answer: a kept list stands in, or a fallback is left out. */
	readonly kept: boolean
	/**
	 * Ask again for levels that are not known, or that stand on a kept list. Joins an ask already
	 * on its way; never rejects.
	 */
	reread(): Promise<void>
}

export interface OpenSessionEffortOptions {
	/** Answer from what is known now and ask the listing afterwards. */
	readonly deferred?: boolean
	/** Ends with the session; a later answer is then dropped. */
	readonly signal: AbortSignal
	readonly listings?: EffortListings
	readonly onPrimaryCatalogue?: (models: readonly ModelInfo[]) => void
}

export async function openSessionEffort(
	members: readonly ProviderChainMember[],
	options: OpenSessionEffortOptions,
): Promise<SessionEffort> {
	const { deferred, signal, listings, onPrimaryCatalogue } = options
	const asked = {
		...(listings ? { listings } : {}),
		...(onPrimaryCatalogue ? { onPrimaryCatalogue } : {}),
	}
	let answer = await resolveProviderReasoning(members, undefined, {
		...asked,
		...(deferred ? { catalogue: 'skip' as const } : {}),
	})
	let pending: Promise<{ readonly notice?: string }> | undefined
	const ask = (): Promise<{ readonly notice?: string }> => {
		pending ??= resolveProviderReasoning(members, signal, {
			...asked,
			// Nothing waits for this one, so it gets the model picker's time.
			deadlineMs: PICKER_LISTING_DEADLINE_MS,
			// A fallback slow to answer does not keep the chosen model's menu waiting.
			onPrimaryAnswer: (first) => {
				if (!signal.aborted && answer.effortLevels === undefined) answer = first
			},
		})
			.then(
				(settled) => {
					if (signal.aborted) return {}
					answer = settled
					return settled.notice ? { notice: settled.notice } : {}
				},
				() => ({}),
			)
			.finally(() => {
				pending = undefined
			})
		return pending
	}
	const notice = answer.catalogueSkipped ? undefined : answer.notice
	const settled = answer.catalogueSkipped ? ask() : undefined
	return {
		get levels() {
			return answer.effortLevels
		},
		get defaultLevel() {
			return answer.effortDefault
		},
		get unknown() {
			if (answer.effortLevels !== undefined) return undefined
			if (pending) return 'loading'
			return answer.effortUnread ? 'unread' : 'unstated'
		},
		get uncounted() {
			return answer.effortUncounted ?? []
		},
		get kept() {
			return answer.effortKept === true
		},
		notice,
		...(settled ? { settled } : {}),
		async reread() {
			if ((answer.effortLevels !== undefined && !answer.effortKept) || signal.aborted) return
			await ask()
		},
	}
}

/** The one sentence for a menu that is not known. */
export function effortUnknownText(
	model: string | null | undefined,
	why: EffortUnknown | undefined,
): string {
	const name = model ?? 'this model'
	if (why === 'loading')
		return `The reasoning levels for ${name} are still loading. Try again in a moment.`
	if (why === 'unread')
		return `The reasoning levels for ${name} could not be read. Trying again now; repeat this in a moment. If it keeps failing, check the connection and sign-in.`
	return `The provider does not say which reasoning levels ${name} takes, so it runs at the provider's default.`
}

/** The same, short, beside a row in a list. */
export function effortUnknownProblem(why: EffortUnknown | undefined): string {
	if (why === 'loading') return 'Reasoning levels are still loading.'
	if (why === 'unread') return 'Reasoning levels could not be read.'
	return 'The provider does not say which reasoning levels this model takes.'
}

/**
 * A fallback the menu does not count, sent only a level its own driver names: a level chosen for
 * another model must not be what makes the fallback refuse the reply. Where the driver names none,
 * it answers with every level, so the chain's common menu is the other members' and a level is
 * still lowered to one they offer.
 */
export function onlyNamedEffort(provider: LLMProvider): LLMProvider {
	const named = (target: LLMProvider, model: string, thinking?: ThinkingConfig) =>
		target.reasoningEffortLevelsFor
			? target.reasoningEffortLevelsFor(model, thinking)
			: target.effortLevelsFor?.(model, thinking)
	return new Proxy(provider, {
		get(target, property) {
			if (property === 'reasoningEffortLevelsFor')
				return (model: string, thinking?: ThinkingConfig) =>
					named(target, model, thinking) ?? [...REASONING_LEVELS]
			if (property === 'chatStream') {
				const send: LLMProvider['chatStream'] = (params) => {
					const { effort, ...rest } = params
					if (effort === undefined) return target.chatStream(params)
					return target.chatStream(named(target, params.model)?.includes(effort) ? params : rest)
				}
				return send
			}
			const value: unknown = Reflect.get(target, property, target)
			return typeof value === 'function' ? value.bind(target) : value
		},
	})
}
