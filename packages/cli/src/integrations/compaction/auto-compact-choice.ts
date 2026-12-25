/**
 * The size at which a conversation is summarised, and the one rule every
 * reader of it uses: the engine, the terminal's meters and the desktop's
 * report.
 *
 * A person picks a size per model. It is kept in the user's own config file
 * under {@link AUTO_COMPACT_BY_MODEL_KEY}, so it holds for every conversation
 * of that model on this computer. Strongest first:
 *
 * 1. the environment variable or the administrator's file, which fix the size;
 * 2. what `/autocompact` set for this terminal conversation;
 * 3. the pick for the model, a size or `auto`;
 * 4. `compaction.autoCompactWindowTokens`;
 * 5. the model's own window.
 *
 * A size never raises the window: the smaller of the two is what counts.
 */

import { resolveTriggerThreshold, stripModelWindowSuffix } from '@namzu/sdk'

import type { CompactionCliConfig } from '../../config/schema.js'
import type { AutoCompactOverride } from './auto-compact-switch.js'

/**
 * The top-level key of the user config that keeps the picks. Top level and not
 * under `compaction`, because an older build refuses a `compaction` key it does
 * not know and lets an unknown top-level key pass.
 */
export const AUTO_COMPACT_BY_MODEL_KEY = 'autoCompactByModel'

/** A size in tokens, or `auto`: the model's own window, whatever `compaction` says. */
export type AutoCompactChoice = 'auto' | number

/** The picks, by {@link autoCompactModelKey}. */
export type AutoCompactByModel = Readonly<Record<string, AutoCompactChoice>>

/** The fixed sizes on offer, largest first; only those that fit the model's window are listed. */
export const AUTO_COMPACT_SIZES: readonly number[] = [1_000_000, 500_000, 400_000, 300_000]

/** A model with a smaller window is offered no pick. */
export const AUTO_COMPACT_OFFER_MIN_WINDOW = 300_000

/** `provider/model`, the model without a `[1m]` suffix; undefined while either is unknown. */
export function autoCompactModelKey(
	provider: string | undefined,
	model: string | undefined,
): string | undefined {
	const name = model ? stripModelWindowSuffix(model) : ''
	return provider && name ? `${provider}/${name}` : undefined
}

export interface AutoCompactInput {
	/** The `compaction` settings as loaded. */
	readonly saved?: CompactionCliConfig | undefined
	readonly byModel?: AutoCompactByModel | undefined
	readonly modelKey?: string | undefined
	/** The model's own window; absent before anything has said it. */
	readonly modelWindow?: number | undefined
	/** The size the environment or the administrator's file fixes. */
	readonly fixedTokens?: number | undefined
	/** What `/autocompact` set for this conversation. */
	readonly override?: AutoCompactOverride | undefined
}

export interface AutoCompactReading {
	/** Whether the conversation summarises on its own. */
	readonly enabled: boolean
	/** Whether a person may pick a size for this model. */
	readonly offered: boolean
	/** The size in force, or `auto`, also where the size in force is above the model's window. */
	readonly choice: AutoCompactChoice
	/** The size in force; absent for `auto`. */
	readonly sizeTokens?: number
	/** The size in force was picked for this model. */
	readonly picked: boolean
	/** The sizes to offer beside `auto`, largest first; empty when nothing is offered. */
	readonly sizes: readonly number[]
	/** What `auto` summarises against: the model's window. */
	readonly autoTokens?: number
	/** The window a conversation is measured against: the smaller of the two. */
	readonly windowTokens?: number
}

export function autoCompactChoice(input: AutoCompactInput): AutoCompactReading {
	const { saved, byModel, modelKey, modelWindow, fixedTokens, override } = input
	const enabled = override?.autoCompact ?? saved?.autoCompact !== false
	const entry =
		modelKey !== undefined && byModel && Object.hasOwn(byModel, modelKey)
			? byModel[modelKey]
			: undefined
	let sizeTokens: number | undefined
	let picked = false
	if (fixedTokens !== undefined) sizeTokens = fixedTokens
	else if (override?.autoCompactWindowTokens !== undefined)
		sizeTokens = override.autoCompactWindowTokens ?? undefined
	else if (entry !== undefined) {
		sizeTokens = entry === 'auto' ? undefined : entry
		picked = sizeTokens !== undefined
	} else sizeTokens = saved?.autoCompactWindowTokens
	const offered =
		enabled &&
		fixedTokens === undefined &&
		modelKey !== undefined &&
		modelWindow !== undefined &&
		modelWindow >= AUTO_COMPACT_OFFER_MIN_WINDOW
	const sizes = offered ? AUTO_COMPACT_SIZES.filter((size) => size <= modelWindow) : []
	// A size above the window changes nothing here, so what is in force is the model's own window.
	// It stays kept for the model: the same name can have a wider window elsewhere.
	const beyond = sizeTokens !== undefined && modelWindow !== undefined && sizeTokens > modelWindow
	// A size written by hand is listed too, so what is in force can be seen and kept.
	if (offered && sizeTokens !== undefined && !beyond && !sizes.includes(sizeTokens)) {
		sizes.push(sizeTokens)
		sizes.sort((a, b) => b - a)
	}
	return {
		enabled,
		offered,
		choice: beyond ? 'auto' : (sizeTokens ?? 'auto'),
		...(sizeTokens !== undefined ? { sizeTokens } : {}),
		picked,
		sizes,
		...(modelWindow !== undefined
			? {
					autoTokens: modelWindow,
					windowTokens: Math.min(modelWindow, sizeTokens ?? modelWindow),
				}
			: {}),
	}
}

/** What moves the point at which summarising starts, beside the model's window. */
export interface SummaryLimits {
	/** `compaction.autoCompactPercent`. */
	readonly percent?: number
	/** The size in force; absent for the model's own window. */
	readonly sizeTokens?: number
	/** What the model may write in one reply, where its driver says. */
	readonly maxOutputTokens?: number
}

/** Where summarising starts, in tokens: the engine's rule, held to the provider's own limit. */
export function summaryThreshold(
	modelWindow: number,
	limits: SummaryLimits,
	providerCompactTokens: number | undefined,
	fixedTokens?: number,
): number {
	const rule = Math.round(
		resolveTriggerThreshold(
			limits.percent === undefined ? undefined : limits.percent / 100,
			modelWindow,
			limits.maxOutputTokens,
			limits.sizeTokens,
			fixedTokens,
		) * modelWindow,
	)
	if (providerCompactTokens === undefined) return rule
	// Beside a size the provider's limit is a ceiling; with neither a size nor a percent it is
	// the trigger itself.
	if (limits.sizeTokens !== undefined) return Math.min(rule, providerCompactTokens)
	return limits.percent === undefined ? providerCompactTokens : rule
}
