/**
 * Which model looks at the screen and clicks.
 *
 * Computer use is many small steps: look at a picture, choose a control, act. A large model
 * is slow and dear for that, and the planning (what the task is, when it is done) is the part
 * that needs it. `computerUse.model` names the model the screen steps run on:
 *
 * - `decision` (default with a decision service): size each screen task before it starts;
 * - `same` (default without a decision service): the conversation's own model;
 * - `auto`: the fast model of the provider the conversation runs on, from the one table below
 *   (offered once per conversation while `same` stands, never switched on silently);
 * - a model id (`provider/model`, or a model of the active provider).
 *
 * The table is the only place that says which model is "fast". It lists ids that exist in the
 * provider's own catalogue and take pictures; `__tests__/fast-model.test.ts` fails when a listed id
 * leaves its catalogue or stops accepting images. A provider that is not in the table (or whose
 * listed ids are not served any more) falls back to the cheapest priced model its own listing says
 * accepts pictures and calls tools, and failing that to `same`.
 *
 * Pure of host state: the listing is passed in, so every path is testable offline.
 */

import type { ModelInfo } from '@namzu/sdk'
import { type SideModelTarget, cheapestTextModel, parseSmallModel } from '../small-model/route.js'

/** One provider's fast model: ids in order of preference, each one an id the provider's catalogue lists. */
export interface FastModelRow {
	readonly provider: string
	readonly models: readonly string[]
}

/**
 * The curated table. Chosen as the cheapest current model of each provider that takes images and
 * calls tools; a provider with no row is resolved from its own listing (see `fastModelFor`).
 */
export const FAST_MODELS: readonly FastModelRow[] = [
	{ provider: 'anthropic', models: ['claude-haiku-5-5', 'claude-haiku-4-5-20251001'] },
	{ provider: 'openai', models: ['gpt-5.4-mini'] },
	{ provider: 'google', models: ['gemini-3-flash-preview'] },
	{ provider: 'deepseek', models: ['deepseek-flash'] },
	{ provider: 'bedrock', models: ['anthropic.claude-haiku-4-5-20251001-v1:0'] },
	{ provider: 'openrouter', models: ['anthropic/claude-haiku-5.5', 'anthropic/claude-haiku-4.5'] },
]

/** The same id spelt the way two catalogues spell it differently (`5.5` and `5-5`, a date, a prefix). */
export function sameModelId(a: string, b: string): boolean {
	const key = (id: string): string => id.toLowerCase().replace(/^~/u, '').replace(/\./gu, '-')
	return key(a) === key(b)
}

/** A model that takes pictures and calls tools: the two things a screen step needs. */
function seesScreens(model: ModelInfo): boolean {
	return model.inputModalities?.includes('image') === true && model.supportsToolUse !== false
}

/** The table's ids for a provider, or none. */
export function fastModelIds(providerId: string): readonly string[] {
	return FAST_MODELS.find((row) => row.provider === providerId)?.models ?? []
}

/**
 * The fast model of a provider.
 *
 * With a listing, a table id is taken only if the provider lists it (so a retired id is skipped
 * and the next one, or the cheapest picture model, is used); without one, the table's first id
 * stands. A provider the table does not name has only its listing to go by, and gets the cheapest
 * priced model that takes pictures. `undefined` means "none known": the caller keeps the
 * conversation's model.
 */
export function fastModelFor(
	providerId: string,
	listing?: readonly ModelInfo[],
	offerable: (model: ModelInfo) => boolean = () => true,
	refused: readonly SideModelTarget[] = [],
): string | undefined {
	const usable = (id: string): boolean =>
		!refused.some((target) => target.providerId === providerId && sameModelId(target.model, id))
	const ids = fastModelIds(providerId).filter(usable)
	// A plan lists only the models the account can use. It often omits prices and
	// modalities, so look for a listed compact chat model before ranking by price.
	if (providerId === 'codex' && listing) {
		const compact = listing.find(
			(item) =>
				/(?:^|[-.])(?:mini|nano|luna|terra|spark)(?:[-.]|$)/iu.test(item.id) &&
				!/(?:realtime|image|audio|decision|classif|embed|transcrib)/iu.test(item.id) &&
				item.supportsToolUse !== false &&
				(item.inputModalities === undefined || item.inputModalities.includes('image')) &&
				usable(item.id) &&
				offerable(item),
		)
		if (compact) return compact.id
	}
	if (listing === undefined || listing.length === 0) return ids[0]
	for (const id of ids) {
		const found = listing.find((model) => sameModelId(model.id, id) && offerable(model))
		if (found) return found.id
	}
	return cheapestTextModel(
		providerId,
		listing.filter(seesScreens),
		(model) => usable(model.id) && offerable(model),
	)?.id
}

/** Whether a model is the provider's fast one, so a hint never tells a person to switch to what they use. */
export function isFastModel(
	providerId: string,
	model: string,
	listing?: readonly ModelInfo[],
): boolean {
	return (
		fastModelIds(providerId).some((id) => sameModelId(id, model)) ||
		(listing !== undefined && fastModelFor(providerId, listing) === model)
	)
}

/** Which model runs the screen steps. */
export type ComputerModelChoice =
	| {
			readonly kind: 'decision'
			readonly fast: SideModelTarget
			readonly reasoning: SideModelTarget
	  }
	| { readonly kind: 'same' }
	| {
			readonly kind: 'other'
			readonly target: SideModelTarget
			/** `auto` came from the table or the listing; `named` was typed by the person. */
			readonly source: 'auto' | 'named'
	  }

export interface ComputerModelInput {
	readonly decisionAvailable?: boolean
	readonly fastModel?: string
	readonly reasoningModel?: string
	/** Exclude a model the session already learned cannot take pictures. */
	readonly readsImages?: (target: SideModelTarget) => boolean
	/** `computerUse.model` as saved. */
	readonly setting?: string | undefined
	/** The provider and model the conversation runs on this turn. */
	readonly active: SideModelTarget
	readonly isKnownProvider: (providerId: string) => boolean
	/** The active provider's listing, when it has been read. */
	readonly listing?: readonly ModelInfo[] | undefined
	readonly offerable?: (model: ModelInfo) => boolean
	/**
	 * Models this account could not use in this session (not found, not allowed): never picked
	 * again, so the next table id, the next priced model or the conversation model takes over.
	 */
	readonly refused?: readonly SideModelTarget[]
}

function available(input: ComputerModelInput, target: SideModelTarget): boolean {
	return !wasRefused(input, target) && input.readsImages?.(target) !== false
}

/** Resolve the candidate models once per turn. Only the task itself can choose between them. */
export function resolveComputerModel(input: ComputerModelInput): ComputerModelChoice {
	const word = input.setting?.trim() || (input.decisionAvailable ? 'decision' : 'same')
	if (word === 'same') return { kind: 'same' }
	// A local operator may have been installed since the conversation started.
	// Never treat an offline Ollama tag as a model on the conversation's provider.
	const named = (id: string) =>
		parseSmallModel(
			id.trim(),
			input.active.providerId,
			(provider) => provider === 'ollama' || input.isKnownProvider(provider),
		)
	const fixed = (target: SideModelTarget, source: 'auto' | 'named'): ComputerModelChoice =>
		sameTarget(target, input.active) || !available(input, target)
			? { kind: 'same' }
			: { kind: 'other', target, source }
	if (word !== 'decision' && word !== 'auto') return fixed(named(word), 'named')
	const auto = () => {
		const model = fastModelFor(
			input.active.providerId,
			input.listing,
			input.offerable,
			input.refused,
		)
		return model ? { providerId: input.active.providerId, model } : undefined
	}
	if (word === 'auto') return fixed(auto() ?? input.active, 'auto')
	const large = input.reasoningModel ? named(input.reasoningModel) : input.active
	const reasoning = available(input, large) ? large : input.active
	const fast = input.fastModel ? named(input.fastModel) : auto()
	if (!input.decisionAvailable || !fast || !available(input, fast) || sameTarget(fast, reasoning))
		return fixed(reasoning, 'named')
	return { kind: 'decision', fast, reasoning }
}

function wasRefused(input: ComputerModelInput, target: SideModelTarget): boolean {
	return (input.refused ?? []).some((held) => sameTarget(held, target))
}

function sameTarget(a: SideModelTarget, b: SideModelTarget): boolean {
	return a.providerId === b.providerId && sameModelId(a.model, b.model)
}

/**
 * The model to suggest, when the setting is `same` or a large model by name and the provider has a
 * faster one: the fast model, never the one already in use. `undefined` means nothing to say.
 */
export function suggestedFastModel(input: ComputerModelInput): SideModelTarget | undefined {
	const setting = input.setting?.trim()
	if (setting === 'auto' || setting === 'decision' || (!setting && input.decisionAvailable))
		return undefined
	const model = fastModelFor(input.active.providerId, input.listing, input.offerable, input.refused)
	if (model === undefined) return undefined
	const fast = { providerId: input.active.providerId, model }
	const effective = resolveComputerModel(input)
	const running = effective.kind === 'other' ? effective.target : input.active
	return sameTarget(fast, running) || isFastModel(running.providerId, running.model, input.listing)
		? undefined
		: fast
}

/**
 * The provider listings the choice reads, one per provider. A listing that was read is kept for the
 * session; one that failed is not kept (an empty list would read as "this provider has no model") and
 * is asked for again once `retryMs` has passed, so a network that was down at the first message does
 * not leave the choice blind for the rest of the session.
 */
export function createModelListings(
	read: (providerId: string, signal?: AbortSignal) => Promise<readonly ModelInfo[] | undefined>,
	options: { readonly now?: () => number; readonly retryMs?: number } = {},
): {
	get(providerId: string): readonly ModelInfo[] | undefined
	prime(providerId: string, signal?: AbortSignal): Promise<void>
} {
	const now = options.now ?? Date.now
	const retryMs = options.retryMs ?? 60_000
	const held = new Map<string, readonly ModelInfo[]>()
	const failedAt = new Map<string, number>()
	return {
		get: (providerId) => held.get(providerId),
		async prime(providerId, signal) {
			if (held.has(providerId)) return
			const failed = failedAt.get(providerId)
			if (failed !== undefined && now() - failed < retryMs) return
			const models = await read(providerId, signal).catch(() => undefined)
			if (models === undefined) {
				failedAt.set(providerId, now())
				return
			}
			held.set(providerId, models)
			failedAt.delete(providerId)
		},
	}
}
