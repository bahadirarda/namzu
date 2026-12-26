/**
 * What the Namzu host says a turn was asked with, read before anything trusts it. The desktop half
 * of `packages/cli/src/commands/desktop-turn-choice.ts`: the notification is
 * `namzu/session/turn_choice`, one per turn, and a saved conversation's turns carry the same fields.
 */
export const TURN_CHOICE_NOTIFICATION = 'namzu/session/turn_choice'

export interface TurnChoice {
	model: string
	/** The reasoning effort the provider was handed; absent when none was sent. */
	effort?: string
}

export interface TurnChoiceNotice extends TurnChoice {
	sessionId: string
	turnId: string
}

/** A model id can be as long as the model picker accepts. */
const MAX_TEXT = 400

/** A model or effort name, or `undefined`: printable, bounded, one line. */
function name(value: unknown): string | undefined {
	return typeof value === 'string' &&
		value.length > 0 &&
		value.length <= MAX_TEXT &&
		// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
		!/[\u0000-\u001f\u007f-\u009f]/.test(value)
		? value
		: undefined
}

export function readTurnChoice(value: unknown): TurnChoice | undefined {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
	const raw = value as Record<string, unknown>
	const model = name(raw.model)
	if (!model) return undefined
	const effort = name(raw.effort)
	return { model, ...(effort ? { effort } : {}) }
}

export function readTurnChoiceNotice(value: unknown): TurnChoiceNotice | undefined {
	const choice = readTurnChoice(value)
	if (!choice) return undefined
	const raw = value as Record<string, unknown>
	const sessionId = name(raw.sessionId)
	const turnId = name(raw.turnId)
	return sessionId && turnId ? { sessionId, turnId, ...choice } : undefined
}
