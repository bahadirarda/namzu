/**
 * What happened to a reply that no session update says. The desktop half of
 * `packages/cli/src/commands/desktop-turn-notices.ts`.
 */
export type RefusalOutcome = 'fallback' | 'retry' | 'withheld' | 'declined'

/** One time a model declined, and what was done then. */
export interface RefusalStep {
	outcome: RefusalOutcome
	model: string
	fallbackModel?: string
}

/** Everything the refusals of one turn add up to. */
export interface TurnRefusal {
	/** The model that was first asked. */
	model: string
	/** The other model the request went to. */
	fallbackModel?: string
	/** Set where the request went to the same model again: with a note, or with less context. */
	again?: 'retry' | 'withheld'
	/** Nothing recovered it. */
	declined?: true
}

/** Whether the conversation reaches the disk, while it does not or after it did not. */
export interface SavingState {
	state: 'failing' | 'restored'
	cause?: 'disk_full' | 'quota_exceeded' | 'read_only'
	/** Set once some unsaved parts could not be held any longer. */
	dropping?: true
	/** How many of them are gone. */
	dropped?: number
}

export function foldRefusal(prior: TurnRefusal | undefined, step: RefusalStep): TurnRefusal {
	const refusal = prior ?? { model: step.model }
	if (step.outcome === 'declined') return { ...refusal, declined: true }
	if (step.outcome === 'fallback')
		return { ...refusal, ...(step.fallbackModel ? { fallbackModel: step.fallbackModel } : {}) }
	return { ...refusal, again: step.outcome }
}

const name = (value: unknown): string | undefined =>
	typeof value === 'string' && value.length > 0 && value.length <= 200 && !/\p{Cc}/u.test(value)
		? value
		: undefined

export function readRefusalStep(value: unknown): RefusalStep | undefined {
	if (!value || typeof value !== 'object') return undefined
	const source = value as Record<string, unknown>
	const outcome = (['fallback', 'retry', 'withheld', 'declined'] as const).find(
		(known) => known === source.outcome,
	)
	const model = name(source.model)
	if (!outcome || !model) return undefined
	const fallbackModel = name(source.fallbackModel)
	return { outcome, model, ...(fallbackModel ? { fallbackModel } : {}) }
}

export type TurnNotice =
	| { sessionId: string; kind: 'refusal'; turnId?: string; step: RefusalStep }
	/** A turn is being asked again. */
	| { sessionId: string; kind: 'attempt'; turnId?: string }
	| { sessionId: string; kind: 'saving'; saving: SavingState }
	/** Instructions or memory the model was given only part of, one line for each. */
	| { sessionId: string; kind: 'context-cut'; lines: string[] }
	/** Messages sent into the running reply that the model now has. */
	| { sessionId: string; kind: 'input-delivered'; scopeId: string; inputIds: string[] }

/** How many lines a notice keeps, and how long one may be. */
const CUT_LINES = 20
const CUT_LINE_LENGTH = 1_000

export function readEngineTurnNotice(value: unknown): TurnNotice | undefined {
	if (!value || typeof value !== 'object') return undefined
	const source = value as Record<string, unknown>
	const sessionId = name(source.sessionId)
	if (!sessionId) return undefined
	if (source.kind === 'context-cut') {
		const lines = (Array.isArray(source.lines) ? source.lines : [])
			.filter(
				(line): line is string =>
					typeof line === 'string' &&
					line.length > 0 &&
					line.length <= CUT_LINE_LENGTH &&
					!/\p{Cc}/u.test(line),
			)
			.slice(0, CUT_LINES)
		return lines.length > 0 ? { sessionId, kind: 'context-cut', lines } : undefined
	}
	if (source.kind === 'input-delivered') {
		const scopeId = name(source.scopeId)
		const inputIds = (Array.isArray(source.inputIds) ? source.inputIds : []).flatMap(
			(id) => name(id) ?? [],
		)
		return scopeId && inputIds.length > 0
			? { sessionId, kind: 'input-delivered', scopeId, inputIds }
			: undefined
	}
	if (source.kind === 'attempt') {
		const turnId = name(source.turnId)
		return { sessionId, kind: 'attempt', ...(turnId ? { turnId } : {}) }
	}
	if (source.kind === 'refusal') {
		const step = readRefusalStep(source)
		const turnId = name(source.turnId)
		return step ? { sessionId, kind: 'refusal', step, ...(turnId ? { turnId } : {}) } : undefined
	}
	if (source.kind !== 'saving' || (source.state !== 'failing' && source.state !== 'restored'))
		return undefined
	const cause = (['disk_full', 'quota_exceeded', 'read_only'] as const).find(
		(known) => known === source.cause,
	)
	const dropped =
		typeof source.dropped === 'number' && Number.isSafeInteger(source.dropped) && source.dropped > 0
			? source.dropped
			: undefined
	return {
		sessionId,
		kind: 'saving',
		saving: {
			state: source.state,
			...(cause ? { cause } : {}),
			...(source.dropping === true ? { dropping: true as const } : {}),
			...(dropped ? { dropped } : {}),
		},
	}
}
