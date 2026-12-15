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
