import type { ReasoningEffort } from '@namzu/sdk'
import type { ThreadState } from '../shared/projection.js'
import type { TurnChoice } from '../shared/turn-choice-protocol.js'
import { effortLabel, effortOrder } from './model-choice.js'

/** What the window knows about the models behind a conversation's ids. */
export interface ModelFacts {
	name?: (model: string) => string | undefined
}

const effortName = (effort: string | undefined): string =>
	effort === undefined
		? 'Model default'
		: effortOrder.includes(effort as ReasoningEffort)
			? effortLabel(effort as ReasoningEffort)
			: effort

/** The lines for one turn asked differently from the one before it. */
function changeLines(before: TurnChoice, now: TurnChoice, facts: ModelFacts): string[] {
	const lines: string[] = []
	const nameOf = (model: string) => facts.name?.(model) || model
	const sameModel = before.model === now.model
	// Two ids of one model read the same, and are no change.
	if (!sameModel && nameOf(before.model) !== nameOf(now.model))
		lines.push(`Switched from ${nameOf(before.model)} to ${nameOf(now.model)}`)
	// With another model, no effort may mean that model has none: nothing is claimed then.
	if (before.effort !== now.effort && (sameModel || (before.effort && now.effort)))
		lines.push(`Effort changed from ${effortName(before.effort)} to ${effortName(now.effort)}`)
	return lines
}

/**
 * Where the model or effort changed, by the turn it changed at. A turn the app started itself has no
 * message of the person's, so the change is said at the person's next one.
 */
export function turnChoiceLines(
	{ turns, choiceBefore }: Pick<ThreadState, 'turns' | 'choiceBefore'>,
	facts: ModelFacts = {},
): Map<number, string[]> {
	const found = new Map<number, string[]>()
	let before = choiceBefore
	for (const turn of Object.keys(turns)
		.map(Number)
		.sort((a, b) => a - b)) {
		const state = turns[turn]
		if (!state?.choice || state.wake) continue
		const lines = before ? changeLines(before, state.choice, facts) : []
		if (lines.length) found.set(turn, lines)
		before = state.choice
	}
	return found
}
