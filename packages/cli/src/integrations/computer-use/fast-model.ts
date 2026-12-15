/**
 * Which model looks at the screen and clicks.
 *
 * Computer use is many small steps: look at a picture, choose a control, act. A large model
 * is slow and dear for that, and the planning (what the task is, when it is done) is the part
 * that needs it. `computerUse.model` names the model the screen steps run on:
 *
 * - `auto` (the default): the fast model of the provider the conversation runs on, from the one
 *   table below;
 * - `same`: the conversation's own model, as before;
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
): string | undefined {
	const ids = fastModelIds(providerId)
	if (listing === undefined || listing.length === 0) return ids[0]
	for (const id of ids) {
		const found = listing.find((model) => sameModelId(model.id, id) && offerable(model))
		if (found) return found.id
	}
	return cheapestTextModel(providerId, listing.filter(seesScreens), offerable)?.id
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
	| { readonly kind: 'same' }
	| {
			readonly kind: 'other'
			readonly target: SideModelTarget
			/** `auto` came from the table or the listing; `named` was typed by the person. */
			readonly source: 'auto' | 'named'
	  }

export interface ComputerModelInput {
	/** `computerUse.model` as saved; absent means `auto`. */
	readonly setting?: string | undefined
	/** The provider and model the conversation runs on this turn. */
	readonly active: SideModelTarget
	readonly isKnownProvider: (providerId: string) => boolean
	/** The active provider's listing, when it has been read. */
	readonly listing?: readonly ModelInfo[] | undefined
	readonly offerable?: (model: ModelInfo) => boolean
}

/** What `computerUse.model` means right now. `same` whenever nothing different is known. */
export function resolveComputerModel(input: ComputerModelInput): ComputerModelChoice {
	const word = input.setting?.trim()
	if (word === 'same') return { kind: 'same' }
	if (word !== undefined && word !== '' && word !== 'auto') {
		const target = parseSmallModel(word, input.active.providerId, input.isKnownProvider)
		return sameTarget(target, input.active)
			? { kind: 'same' }
			: { kind: 'other', target, source: 'named' }
	}
	const model = fastModelFor(input.active.providerId, input.listing, input.offerable)
	if (model === undefined) return { kind: 'same' }
	const target = { providerId: input.active.providerId, model }
	return sameTarget(target, input.active)
		? { kind: 'same' }
		: { kind: 'other', target, source: 'auto' }
}

function sameTarget(a: SideModelTarget, b: SideModelTarget): boolean {
	return a.providerId === b.providerId && sameModelId(a.model, b.model)
}

/**
 * The model to suggest, when the person set `same` or a large model by name and the provider has a
 * faster one: the fast model, never the one already in use. `undefined` means nothing to say.
 */
export function suggestedFastModel(input: ComputerModelInput): SideModelTarget | undefined {
	const word = input.setting?.trim()
	if (word === undefined || word === '' || word === 'auto') return undefined
	const model = fastModelFor(input.active.providerId, input.listing, input.offerable)
	if (model === undefined) return undefined
	const fast = { providerId: input.active.providerId, model }
	const effective = resolveComputerModel(input)
	const running = effective.kind === 'other' ? effective.target : input.active
	return sameTarget(fast, running) || isFastModel(running.providerId, running.model, input.listing)
		? undefined
		: fast
}
