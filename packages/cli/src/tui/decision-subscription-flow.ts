import {
	SUBSCRIPTION_OFFER_NOTICE,
	SUBSCRIPTION_OFFER_TITLE,
	SUBSCRIPTION_PRIVACY_LINE,
	type SubscriptionRouteId,
	subscriptionPlaceLabel,
} from '../integrations/decision/subscription.js'
import type { ChoicePickerOption } from './ChoicePicker.js'
import {
	DECISION_WHERE_OPTIONS,
	DECISION_WHERE_VALUES,
	type DecisionWhereValue,
} from './decision-local-flow.js'

/**
 * The words and values of the "through your subscription" choices. A route is offered only when its
 * subscription is signed in; the engine, not the screen, says which are.
 */

/** The value a subscription row has in a picker: `subscription:codex`. */
export function subscriptionValue(route: SubscriptionRouteId): string {
	return `subscription:${route}`
}

export function subscriptionFromValue(value: string): SubscriptionRouteId | undefined {
	return value === subscriptionValue('codex') ? 'codex' : undefined
}

/** The place choice of the setup flow: signed-in subscriptions first, then the usual three. */
export function decisionWhereChoices(signedIn: readonly SubscriptionRouteId[]): {
	readonly values: readonly (DecisionWhereValue | string)[]
	readonly options: readonly ChoicePickerOption[]
} {
	if (signedIn.length === 0) {
		return { values: DECISION_WHERE_VALUES, options: DECISION_WHERE_OPTIONS }
	}
	return {
		values: [...signedIn.map(subscriptionValue), ...DECISION_WHERE_VALUES],
		options: [
			...signedIn.map(
				(route): ChoicePickerOption => ({
					label: subscriptionPlaceLabel(route),
					description: `Small calls, no extra key, no download. ${SUBSCRIPTION_PRIVACY_LINE}`,
				}),
			),
			...DECISION_WHERE_OPTIONS,
		],
	}
}

export const SUBSCRIPTION_OFFER_VALUES = ['yes', 'computer', 'later', 'never'] as const
export type SubscriptionOfferValue = (typeof SUBSCRIPTION_OFFER_VALUES)[number]

export const SUBSCRIPTION_OFFER_OPTIONS: readonly ChoicePickerOption[] = [
	{ label: 'Yes', description: SUBSCRIPTION_PRIVACY_LINE },
	{
		label: 'On this computer instead',
		description:
			'Checks this computer for a small model that runs here. Quick per-step decisions are faster there; your plan handles the rest.',
	},
	{ label: 'Not now', description: 'Ask again tomorrow.' },
	{ label: "Don't ask again", description: 'You can still connect one by hand in the config.' },
]

/** What the offer says when a subscription is signed in: the title, and the notice under it. */
export function subscriptionOfferWording(route: SubscriptionRouteId): {
	readonly title: string
	readonly notice: string
	/** What is sent and where, on its own line under the notice. */
	readonly privacy: string
} {
	return {
		privacy: SUBSCRIPTION_PRIVACY_LINE,
		title:
			route === 'codex' ? SUBSCRIPTION_OFFER_TITLE : `Use your ${subscriptionPlaceLabel(route)}?`,
		notice: SUBSCRIPTION_OFFER_NOTICE,
	}
}

/**
 * Whether the privacy line must still be said before a connection attempt. The offer's "Yes" marks
 * it as said for the one attempt that follows; a declined or closed offer marks nothing, and every
 * attempt takes the mark, so a later manual connection says it again.
 */
export function createPrivacyLineGate(): { said(): void; needed(): boolean } {
	let saidForNext = false
	return {
		said: () => {
			saidForNext = true
		},
		needed: () => {
			const needed = !saidForNext
			saidForNext = false
			return needed
		},
	}
}
