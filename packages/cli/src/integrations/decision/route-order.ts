import type { SubscriptionRouteId } from './subscription.js'

/**
 * Where quick decisions run when nothing has been chosen yet, first that works wins:
 * a saved connection, then a signed-in subscription (the one the active chat model already uses
 * first, because no new party then sees the text), then an OpenRouter key Namzu already has,
 * then a model on this computer, then off.
 */
export type DecisionRoutePlan =
	| { readonly kind: 'saved' }
	| {
			readonly kind: 'subscription'
			readonly route: SubscriptionRouteId
			readonly sameAsChat: boolean
	  }
	| { readonly kind: 'openrouter' }
	| { readonly kind: 'local' }
	| { readonly kind: 'off' }

export interface DecisionRouteFacts {
	/** A connection is saved or a `decision` block names one. */
	readonly saved: boolean
	/** The subscriptions signed in now that a decision model can run through. */
	readonly signedIn: readonly SubscriptionRouteId[]
	/** The provider the active chat model runs on. */
	readonly activeProviderId?: string
	readonly hasOpenRouterKey: boolean
	/** A model server answered on this computer. */
	readonly localServerFound: boolean
}

export function planDecisionRoute(facts: DecisionRouteFacts): DecisionRoutePlan {
	if (facts.saved) return { kind: 'saved' }
	if (facts.signedIn.length > 0) {
		const same = facts.signedIn.find((id) => id === facts.activeProviderId)
		const route = same ?? (facts.signedIn[0] as SubscriptionRouteId)
		return { kind: 'subscription', route, sameAsChat: same !== undefined }
	}
	if (facts.hasOpenRouterKey) return { kind: 'openrouter' }
	if (facts.localServerFound) return { kind: 'local' }
	return { kind: 'off' }
}

/**
 * Whether a plan connects without asking. Only a subscription the active chat model already uses
 * does: the text goes to a party that already has it. Everything else is asked once through the
 * existing offer.
 */
export function connectsWithoutAsking(plan: DecisionRoutePlan): boolean {
	return plan.kind === 'subscription' && plan.sameAsChat
}
