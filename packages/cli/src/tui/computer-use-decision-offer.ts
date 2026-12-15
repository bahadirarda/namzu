import type { ChoicePickerOption } from './ChoicePicker.js'

/**
 * The offer made the first time computer use runs with no decision model connected: a small helper
 * model on this computer can choose where to click without a trip to the internet. Pure words and
 * values; the terminal holds the state, asks for the machine check after a yes, and records the answer
 * in its own file (`computer-use-decision-offer.json`).
 */

export const COMPUTER_USE_OFFER_TITLE = 'Computer use can be quicker. Check this computer?'

export const COMPUTER_USE_OFFER_NOTICE =
	'A small helper model on this computer can choose where to click without a round trip to the internet. Computer use keeps working as it does now while you decide and while anything downloads. Nothing is installed or downloaded without a second yes that shows the size.'

export const COMPUTER_USE_OFFER_VALUES = ['yes', 'later', 'never'] as const
export type ComputerUseOfferValue = (typeof COMPUTER_USE_OFFER_VALUES)[number]

export const COMPUTER_USE_OFFER_OPTIONS: readonly ChoicePickerOption[] = [
	{
		label: 'Yes',
		description: 'Looks at this computer (graphics card, memory, disk) and suggests a model.',
	},
	{ label: 'Not now', description: 'Ask again tomorrow.' },
	{
		label: "Don't ask again",
		description: 'Computer use stays as it is.',
	},
]

/**
 * Whether a computer-use run belongs to the conversation on screen. A run by a Pal or by another
 * conversation never raises the offer here: the question is about this conversation's computer use.
 */
export function runIsForeground(
	runSessionId: string,
	foregroundSessionId: string | undefined,
): boolean {
	return foregroundSessionId !== undefined && runSessionId === foregroundSessionId
}

/** The record file an answer goes to: the offer's own, or the model pick's. */
export type DecisionRecordTarget = 'pick' | 'computer-use'

/**
 * Records an answer in the record of the flow that asked, then ends that flow's claim on the record:
 * the next answer, from any later flow, goes to the pick's record unless that flow says otherwise.
 */
export function answerDecisionFlow(
	target: { current: DecisionRecordTarget },
	answer: 'later' | 'never',
	records: Record<DecisionRecordTarget, (answer: 'later' | 'never') => void>,
	/** False when the screen goes back to an earlier step of the same flow (the flow goes on). */
	endsFlow = true,
): void {
	const which = target.current
	// Ended first, so an unwritable record never leaves a later answer pointed at this flow's file.
	if (endsFlow) target.current = 'pick'
	records[which](answer)
}
