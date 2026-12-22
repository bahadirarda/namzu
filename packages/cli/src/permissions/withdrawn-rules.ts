/**
 * A permission taken away stops at once, also in the reply that is running.
 *
 * A conversation decides its calls under the rules it was built with, and takes a changed set at its
 * next message. This rule, placed before them, reads the rules as they are saved now and only ever
 * tightens: a call they deny is refused, and a call they no longer let through is asked about.
 */

import {
	AuthorizationGate,
	type AuthorizationPredicateCall,
	type AuthorizationRule,
	NOOP_LOGGER,
} from '@namzu/sdk'

/** How long one read of the saved rules answers for. */
const READ_HOLDS_MS = 1000

function verdictOf(rules: readonly AuthorizationRule[], call: AuthorizationPredicateCall) {
	const result = new AuthorizationGate(
		{
			enabled: true,
			rules: [...rules],
			allowReadOnlyTools: false,
			denyDangerousPatterns: false,
			logDecisions: false,
		},
		NOOP_LOGGER,
	).evaluate(call)
	return result.matchedRule === null ? undefined : result.decision
}

export function withdrawnPermissionRule(options: {
	/** The rules the conversation was built with. */
	readonly began: readonly AuthorizationRule[]
	/** The rules as saved now; nothing when they cannot be read, which changes nothing. */
	readonly now: () => readonly AuthorizationRule[] | undefined
	/** What the person allowed at a prompt, which a removed rule does not take away. */
	readonly answered: AuthorizationRule
}): AuthorizationRule {
	let held: { readonly at: number; readonly rules: readonly AuthorizationRule[] } | undefined
	const current = () => {
		const at = Date.now()
		if (held && at - held.at < READ_HOLDS_MS) return held.rules
		const rules = options.now()
		if (rules) held = { at, rules }
		return rules
	}
	const judge = (call: AuthorizationPredicateCall): 'deny' | 'ask' | 'unallowed' | undefined => {
		const rules = current()
		if (!rules || options.began.length + rules.length === 0) return undefined
		const now = verdictOf(rules, call)
		if (now === 'deny') return 'deny'
		const before = verdictOf(options.began, call)
		if (now === 'review') return before === 'review' || before === 'deny' ? undefined : 'ask'
		if (before !== 'allow' || now === 'allow') return undefined
		return verdictOf([options.answered], call) === 'allow' ? undefined : 'unallowed'
	}
	return {
		type: 'predicate',
		description: 'a permission changed in Settings',
		decide: (call) => {
			const found = judge(call)
			return found === undefined ? null : found === 'deny' ? 'deny' : 'review'
		},
		// A removed allow is an ordinary question, which Full access answers itself; an `ask` rule
		// the person has just written is theirs, and asks as it would in a new conversation.
		defaultAsk: (call) => judge(call) === 'unallowed',
		describe: (call) => {
			const found = judge(call)
			return found === 'deny'
				? 'Settings now denies this.'
				: found === 'ask'
					? 'Settings now asks before this.'
					: 'Settings no longer allows this without asking.'
		},
	}
}
