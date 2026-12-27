import {
	type ModelInfo,
	type ProviderChainMember,
	type ReasoningEffort,
	stripModelWindowSuffix,
	withProviderFallback,
} from '@namzu/sdk'
import { type PermissionMode, isPermissionMode } from '../../permissions/mode.js'
import { modelReasoningView } from './model-reasoning.js'
import { runPickerProviderOperation } from './picker-operation.js'

import type { FastTier } from '../../tui/fast-mode.js'

export interface ComposerModelSettings {
	readonly speedTiers?: readonly { tier: FastTier; cost: string }[]
	readonly effortLevels?: readonly ReasoningEffort[]
	readonly effortDefault?: ReasoningEffort
	readonly notice?: string
	/** Dynamic workflows are off in Settings, so hypermode cannot be turned on. */
	readonly workflowsOff?: true
	/** The saved `hypermode` setting starts conversations in the mode (and workflows are on). */
	readonly hypermodeDefault?: true
	/**
	 * Set only on a `catalogue: 'skip'` answer: at least one member would have
	 * been asked for its model listing, so the levels above are what the provider
	 * itself knows (or a kept list says) and a full answer needs the listing.
	 */
	readonly catalogueSkipped?: boolean
	/**
	 * The chosen model's levels are not known because its listing did not answer
	 * and no kept list names them. Asking again can help.
	 */
	readonly effortUnread?: true
	/** No model list has said yet whether the model has a faster tier: ask again later. */
	readonly speedUnknown?: true
	/**
	 * The chain positions of fallbacks whose levels are not known. They do not
	 * narrow the menu, and the host must send them no level.
	 */
	readonly effortUncounted?: readonly number[]
	/** A listing did not answer: a kept list stands in, or a fallback is left out. */
	readonly effortKept?: true
	/** A host's answer says it outright when the levels are not known, as opposed to none. */
	readonly effortUnknown?: true
}

/** The kept model lists a lookup may answer from and add to. */
export interface EffortListings {
	/** Bring the sign-in of the member at `index` up to date before its listing is asked. */
	prepare?(index: number, signal: AbortSignal): Promise<void>
	/** The provider's last good list for the member's account, if one was kept. */
	read(index: number): Promise<readonly ModelInfo[] | undefined>
	/**
	 * Keep a list the provider just answered with, and beside it the model in use when the list
	 * leaves it off its menu.
	 */
	keep(index: number, models: readonly ModelInfo[], unlisted?: ModelInfo): void
	/** Keep the levels of a model the provider already knew, when the kept list has no row for it. */
	remember?(index: number, model: ModelInfo): void
}

export interface ResolveProviderReasoningOptions {
	/**
	 * `'wait'` (the default) asks a provider that cannot name a model's effort
	 * levels for its model listing and waits for the answer. `'skip'` answers
	 * from what each provider already knows, without a network round trip, and
	 * sets `catalogueSkipped` when the listing would have changed the answer.
	 */
	readonly catalogue?: 'wait' | 'skip'
	/** Reuse the primary's successful lookup. Never publish a fallback provider's catalogue. */
	readonly onPrimaryCatalogue?: (models: readonly ModelInfo[]) => void
	/** Kept lists: answered from when a listing is skipped, late or failed. A live answer wins. */
	readonly listings?: EffortListings
	/** How long one listing may take; the side-call deadline when absent. */
	readonly deadlineMs?: number
	/** The chosen model's own menu, as soon as it is known and fallbacks are still being asked. */
	readonly onPrimaryAnswer?: (answer: ComposerModelSettings) => void
}

/** Resolve the same usable provider chain's menu without creating an agent or running a turn. */
export async function resolveProviderReasoning(
	members: readonly ProviderChainMember[],
	signal?: AbortSignal,
	options: ResolveProviderReasoningOptions = {},
): Promise<ComposerModelSettings> {
	let catalogueSkipped = false
	try {
		signal?.throwIfAborted()
		const primaryModel = members[0]?.model
		const answers = await Promise.all(
			members.map(async (member, index) => {
				const memberModel = member.model ?? primaryModel ?? ''
				const known = member.provider.reasoningEffortLevelsFor
					? member.provider.reasoningEffortLevelsFor(memberModel)
					: member.provider.effortLevelsFor?.(memberModel)
				let catalogue: readonly ModelInfo[] = []
				let failed = false
				/** The model in use as a row of the kept list, from what the provider names now. */
				const inUse = (): ModelInfo | undefined => {
					const named = member.provider.reasoningEffortLevelsFor?.(memberModel)
					if (!named) return undefined
					const standard = member.provider.reasoningEffortDefaultFor?.(memberModel)
					const id = stripModelWindowSuffix(memberModel)
					return {
						id,
						name: id,
						supportsToolUse: true,
						supportsStreaming: true,
						reasoningEffortLevels: named,
						...(standard ? { reasoningEffortDefault: standard } : {}),
					}
				}
				// Known because a listing answered earlier in this process: that list may have
				// left this model off its menu, so no kept row would name it after a restart.
				if (known !== undefined && member.provider.listModels) {
					const row = inUse()
					if (row) options.listings?.remember?.(index, row)
				}
				if (known === undefined && member.provider.listModels) {
					if (options.catalogue === 'skip') {
						catalogueSkipped = true
						catalogue = (await options.listings?.read(index)) ?? []
					} else {
						try {
							catalogue = await runPickerProviderOperation(
								signal,
								async (operationSignal) => {
									await options.listings?.prepare?.(index, operationSignal)
									// A strict listing throws where the plain one would answer with a
									// built-in list, which must not be kept as the provider's answer.
									const provider = member.provider as typeof member.provider & {
										listModelsStrict?(signal?: AbortSignal): Promise<ModelInfo[]>
									}
									return provider.listModelsStrict
										? provider.listModelsStrict(operationSignal)
										: (provider.listModels?.(operationSignal) ?? [])
								},
								options.deadlineMs,
							)
							const row = inUse()
							const listed = row && catalogue.some((entry) => entry.id === row.id)
							if (catalogue.length > 0 || row)
								options.listings?.keep(index, catalogue, listed ? undefined : row)
							if (index === 0 && catalogue.length > 0 && !signal?.aborted)
								options.onPrimaryCatalogue?.(catalogue)
						} catch (error) {
							if (signal?.aborted) throw error
							failed = true
							catalogue = (await options.listings?.read(index)) ?? []
						}
					}
				}
				const view = modelReasoningView(member.provider, memberModel, catalogue)
				const levels = view.reasoningEffortLevelsFor?.(memberModel)
				if (index === 0 && members.length > 1 && levels !== undefined && !signal?.aborted) {
					const standard = view.reasoningEffortDefaultFor?.(memberModel)
					options.onPrimaryAnswer?.({
						effortLevels: Object.freeze([...levels]),
						...(standard && levels.includes(standard) ? { effortDefault: standard } : {}),
						effortUncounted: members.slice(1).map((_, at) => at + 1),
					})
				}
				return { member: { ...member, provider: view }, levels, failed }
			}),
		)
		// A fallback nobody can name levels for (yet) does not take the chosen model's menu away: it
		// is sent no level instead.
		const uncounted = answers.flatMap((answer, index) =>
			index > 0 && answer.levels === undefined ? [index] : [],
		)
		const capabilityView = withProviderFallback(
			answers.filter((_, index) => !uncounted.includes(index)).map((answer) => answer.member),
		)
		signal?.throwIfAborted()
		const offered = capabilityView.reasoningEffortLevelsFor
			? capabilityView.reasoningEffortLevelsFor(primaryModel ?? '')
			: capabilityView.effortLevelsFor?.(primaryModel ?? '')
		const effortLevels = offered === undefined ? undefined : Object.freeze([...offered])
		const unread = answers[0]?.failed && answers[0].levels === undefined
		// Worth asking again: what failed was the chosen model's with a list standing in, or a
		// fallback's.
		const kept = answers.some(
			(answer, index) => answer.failed && (index > 0 || answer.levels !== undefined),
		)
		const extra = {
			...(kept ? { effortKept: true as const } : {}),
			...(catalogueSkipped ? { catalogueSkipped: true as const } : {}),
			...(unread ? { effortUnread: true as const } : {}),
			...(uncounted.length > 0 ? { effortUncounted: uncounted } : {}),
		}
		try {
			const effortDefault = capabilityView.reasoningEffortDefaultFor?.(primaryModel ?? '')
			if (
				effortDefault !== undefined &&
				effortLevels !== undefined &&
				!effortLevels.includes(effortDefault)
			) {
				return {
					effortLevels,
					...extra,
					notice: `The provider published default effort "${effortDefault}" outside its exact menu. Directional effort shortcuts require an explicit selection.`,
				}
			}
			return { effortLevels, effortDefault, ...extra }
		} catch (error) {
			return {
				effortLevels,
				...extra,
				notice: `The default reasoning effort could not be established for this session: ${describeError(error)}`,
			}
		}
	} catch (error) {
		if (signal?.aborted) throw signal.reason
		return {
			...(catalogueSkipped ? { catalogueSkipped: true as const } : {}),
			notice: `Reasoning effort levels could not be established for this session: ${describeError(error)}`,
		}
	}
}

export interface ComposerSendSettings {
	readonly speed?: FastTier
	readonly effort?: ReasoningEffort
	readonly permissionMode: PermissionMode
	/**
	 * Hypermode for this conversation, as the composer's effort option left it: `true` and `false`
	 * are the person's choice, absent follows the saved `hypermode` setting.
	 */
	readonly hypermode?: boolean
}

/** Validate after opening the exact session; a saved menu cannot authorize a different route. */
export function validateComposerSendSettings(
	value: unknown,
	session: { readonly reasoningEffortLevels?: readonly ReasoningEffort[] },
	defaultPermissionMode: PermissionMode = 'prompt',
): ComposerSendSettings {
	if (
		value !== undefined &&
		(typeof value !== 'object' || value === null || Array.isArray(value))
	) {
		throw new Error('Invalid message settings.')
	}
	const settings = value as
		| {
				readonly effort?: unknown
				readonly speed?: unknown
				readonly permissionMode?: unknown
				readonly hypermode?: unknown
		  }
		| undefined
	const permissionMode = settings?.permissionMode ?? defaultPermissionMode
	if (!isPermissionMode(permissionMode)) throw new Error('Invalid permission mode.')
	if (settings?.hypermode !== undefined && typeof settings.hypermode !== 'boolean')
		throw new Error('Invalid message settings.')
	const hypermode = settings?.hypermode === undefined ? {} : { hypermode: settings.hypermode }
	const speed = settings?.speed
	if (speed !== undefined && speed !== 'fast' && speed !== 'ultrafast')
		throw new Error('Invalid speed choice.')
	const base: ComposerSendSettings = {
		permissionMode,
		...hypermode,
		...(speed !== undefined ? { speed } : {}),
	}
	const effort = settings?.effort
	if (effort === undefined) return base
	if (
		typeof effort !== 'string' ||
		!session.reasoningEffortLevels?.includes(effort as ReasoningEffort)
	) {
		throw new Error(
			'This reasoning effort is not available for the selected model. Choose it again.',
		)
	}
	return { ...base, effort: effort as ReasoningEffort }
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}
